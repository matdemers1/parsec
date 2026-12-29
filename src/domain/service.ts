import { filamentProgress } from "./filamentProgress.ts";
import { endFocus } from "./focus.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Sql } from "../db/index.ts";
import { proposeMapping, spoolsFor, type Filament } from "./colours.ts";
import { buildParts, loadParts, partRows, totals, type PartView } from "./model.ts";
import { filamentSwaps, type LayoutItem } from "./planner.ts";
import { chargePlate, chargeRun, unchargePlate } from "./shelf.ts";
import { getSettings, printersOf, projectPrinters, withDefaults, type Preset, type PrinterProfile, type Settings } from "./settings.ts";
import { ensureSlices, sliceSeedDir } from "./slicing.ts";
import { cannotPrint } from "./bambuProfiles.ts";
import { colourDistance } from "../shared/colour.ts";
import type { Poly } from "../shared/geom.ts";
import { addQuantity, attachNeeds, stageReport } from "./steps.ts";
import { stlPath } from "./assets.ts";
import { offThread } from "../work/offThread.ts";
import { footprintCached } from "./footprintCache.ts";
import { DEFAULT_MATERIAL, MATERIALS, bambuColourLists, ensureColour, hasBambuColours, isLegacy, knownMaterial, materialFilaments, materialName, sameColour, type Material } from "./materials.ts";
import { Forbidden, NotFound, projectById, projectDirs } from "./projects.ts";
import { BRAND } from "../brand.ts";
import { registerWork, registerWorkError, runWork } from "../work/jobs.ts";

/** Everything the routes do to plates, colours and progress, in one place so routes stay thin. Always per project. */

export async function seedFilaments(sql: Sql, seedDir: string) {
  for (const [material, m] of Object.entries(MATERIALS)) {
    const path = join(seedDir, m.seed);
    if (!existsSync(path)) continue;
    const { filaments } = JSON.parse(readFileSync(path, "utf8")) as { filaments: Filament[] };
    for (const f of filaments) {
      await sql`insert into filaments (code, name, hex, material) values (${f.code}, ${f.name}, ${f.hex}, ${material})
        on conflict (code) do update set name = excluded.name, hex = excluded.hex, material = excluded.material`;
    }
  }
  // Every other Bambu line's colours (PLA Matte, PETG Basic, PLA Silk+…): Bambu's product codes, so they never clash.
  for (const [material, colours] of bambuColourLists(seedDir)) {
    if (isLegacy(material)) continue;
    for (const f of colours) {
      await sql`insert into filaments (code, name, hex, material) values (${f.code}, ${f.name}, ${f.hex}, ${material})
        on conflict (code) do update set name = excluded.name, hex = excluded.hex, material = excluded.material`;
    }
  }
}

/** Every filament's name and colour, by code. */
export async function filamentMap(sql: Sql): Promise<Map<string, { name: string; hex: string }>> {
  return new Map((await sql<{ code: string; name: string; hex: string }[]>`select code, name, hex from filaments`).map((f) => [f.code, { name: f.name, hex: f.hex }]));
}

/** Kilograms per LEGO colour at the current settings. */
export function kgByColour(parts: PartView[]): Map<string, number> {
  const kg = new Map<string, number>();
  for (const p of parts) kg.set(p.colour, (kg.get(p.colour) ?? 0) + (p.est.grams * p.qty) / 1000);
  return kg;
}

/** Propose a mapping for colours that have none yet. Existing (owner-edited) rows are left alone. */
export async function ensureColourMap(sql: Sql, projectId: number, all: PartView[]) {
  // Generic parts carry their own filament; only LEGO-coloured parts need mapping.
  const parts = all.filter((p) => !p.filament);
  if (parts.length === 0) return;
  const project = await projectById(sql, projectId);
  const palette = await materialFilaments(sql, project?.material ?? DEFAULT_MATERIAL, { projectId });
  if (palette.length === 0) throw new Error("no filaments seeded");
  const kg = kgByColour(parts);
  const proposals = proposeMapping([...kg].map(([lego, k]) => ({ lego, kg: k })), palette);
  for (const p of proposals) {
    await sql`insert into colour_map (project_id, lego, lego_hex, auto_code, code) values (${projectId}, ${p.lego}, ${p.legoHex}, ${p.code}, ${p.code})
      on conflict (project_id, lego) do update set lego_hex = excluded.lego_hex, auto_code = excluded.auto_code`;
  }
}

/**
 * Switch what a project prints in (PARSEC-T-13.1): every part's filament becomes the same colour in the new material,
 * its slices are dropped and queued again, and the queue is re-planned. Done and printing plates keep what they were
 * printed in. The v1 build maps LEGO colours to PLA Basic and stays PLA.
 */
export async function setProjectMaterial(sql: Sql, projectId: number, material: Material, userId: string | null): Promise<ReplanResult | null> {
  const project = await projectById(sql, projectId);
  if (!project) throw new NotFound("no such project");
  if (project.kind === "falcon") throw new Forbidden("the v1 build maps LEGO colors to PLA Basic; it stays PLA");
  if (project.material === material) return null;
  if (!knownMaterial(material)) throw new Forbidden(`${BRAND.name} doesn't know the filament ${material}`);
  const palette = await materialFilaments(sql, material, { projectId });
  const used = await sql<Filament[]>`
    select f.code, f.name, f.hex from filaments f where f.material <> ${material}
      and f.code in (select filament_code from parts where project_id = ${projectId} union select unnest(palette) from parts where project_id = ${projectId})`;
  // Each colour's twin in the new material: the nearest of Bambu's list (any Bambu line), else the same name and hex
  // added as a colour of the new material (PARSEC-T-22.2), so nothing changes colour by surprise.
  const twin = new Map<string, Filament>();
  for (const f of used) {
    if (hasBambuColours(material) && palette.length) twin.set(f.code, sameColour(f, palette)!);
    else {
      const code = await ensureColour(sql, material, f.hex, userId, f.name);
      twin.set(f.code, { code, name: f.name, hex: f.hex });
    }
  }
  // Pieces still being looked over go back to the colour their file gave them, so a poor match in the old filament
  // doesn't become a worse one in the new.
  const again = new Map<string, Filament>();
  for (const { hex } of await sql<{ hex: string }[]>`select distinct source_colour as hex from parts where project_id = ${projectId} and import_id is not null and source_colour is not null and palette is null`) {
    const near = hasBambuColours(material) ? palette.map((f) => ({ f, d: colourDistance(hex, f.hex) })).sort((a, b) => a.d - b.d)[0]?.f : undefined;
    if (near) again.set(hex, near);
  }
  await sql.begin(async (tx) => {
    await tx`update projects set material = ${material} where id = ${projectId}`;
    for (const [from, to] of twin) {
      await tx`update parts set filament_code = ${to.code}, colour = ${to.name} where project_id = ${projectId} and filament_code = ${from}`;
      await tx`update parts set palette = array_replace(palette, ${from}, ${to.code}) where project_id = ${projectId} and ${from} = any(palette)`;
    }
    // A printer sticking to a colour here sticks to its twin (focus.ts); one update, so a twin isn't swapped again.
    if (twin.size) {
      const from = [...twin.keys()], to = [...twin.values()].map((f) => f.code);
      await tx`update project_printers pp set focus_filament = t.b from unnest(${from}::text[], ${to}::text[]) t(a, b) where pp.project_id = ${projectId} and pp.focus_filament = t.a`;
    }
    for (const [hex, to] of again)
      await tx`update parts set filament_code = ${to.code}, colour = ${to.name} where project_id = ${projectId} and import_id is not null and source_colour = ${hex} and palette is null`;
    await tx`delete from part_slices where project_id = ${projectId}`;
    // Jobs for the old material go; a running one drops itself when it finishes (runJob).
    await tx`delete from slice_jobs where project_id = ${projectId} and status <> 'running'`;
    await tx`insert into events (user_id, project_id, action, before, after) values (${userId}, ${projectId}, 'material', ${tx.json({ material: project.material })}, ${tx.json({ material })})`;
  });
  return replan(sql, projectId, userId, `material ${materialName(material)}`);
}

export async function colourMap(sql: Sql, projectId: number): Promise<Map<string, string>> {
  const rows = await sql<{ lego: string; code: string }[]>`select lego, code from colour_map where project_id = ${projectId}`;
  return new Map(rows.map((r) => [r.lego, r.code]));
}

/**
 * Settings, printers and parts of a project, everything derived from the current settings. Generic projects build in
 * step order (PARSEC-T-7.3); `stepAt` maps a planner rank back to its step.
 */
export async function projectModel(
  sql: Sql,
  projectId: number,
  // `trying`: settings somebody is looking at before saving them.
  trying?: Partial<Settings>,
  // `outlines: false` for a page that only lists the parts: reading every outline from disk is slow on a big project.
  opts: { outlines?: boolean } = {},
): Promise<{ s: Settings; printers: PrinterProfile[]; parts: PartView[]; stepAt: (number | null)[] }> {
  const [saved, printers, [{ kind }]] = await Promise.all([getSettings(sql, projectId), projectPrinters(sql, projectId), sql<{ kind: string }[]>`select kind from projects where id = ${projectId}`]);
  const s = { ...saved, ...trying };
  const parts = await loadParts(sql, projectId, s, printers);
  const stepAt = kind === "falcon" ? [] : await attachNeeds(sql, projectId, parts);
  if (s.nesting === "outline" && opts.outlines !== false) await attachOutlines(sql, projectId, parts);
  return { s, printers, parts, stepAt };
}

/** Each part's footprint on its resting side, for outline nesting (cached on disk after the first time). */
export async function attachOutlines(sql: Sql, projectId: number, parts: PartView[]) {
  const project = await projectById(sql, projectId);
  if (!project) return;
  const dirs = projectDirs(project);
  // Library parts' outlines come from the index (PARSEC-T-10.3).
  const lib = new Map(
    (await sql<{ id: number; footprint: Poly[] | null }[]>`
      select f.id, f.footprint from library_files f join parts p on p.library_file_id = f.id where p.project_id = ${projectId}`).map((r) => [r.id, r.footprint]),
  );
  for (const p of parts) {
    if (p.libraryFileId) {
      const fp = lib.get(p.libraryFileId);
      if (fp) p.outline = fp;
      continue;
    }
    const src = stlPath(dirs.files, p.stl);
    if (!src) continue;
    p.outline = await footprintCached(dirs.data, p.elem, p.down, src, p.fitScale, p.fitZones);
  }
}

/**
 * What each printer will have loaded when this project's new plates start (colour runs, PARSEC-T-7.5): the filament of
 * its last kept plate queued here, else of what it's printing or last printed for any project.
 */
async function loadedFilaments(sql: Sql, projectId: number, printerIds: number[]): Promise<Map<number, string>> {
  const loaded = new Map<number, string>();
  if (!printerIds.length) return loaded;
  for (const r of await sql<{ printer_id: number; filament_code: string }[]>`
    select distinct on (printer_id) printer_id, filament_code from plates
    where printer_id = any(${printerIds}::int[]) and status in ('printing', 'done')
    order by printer_id, (status = 'printing') desc, coalesce(done_at, started_at) desc nulls last`)
    loaded.set(r.printer_id, r.filament_code);
  for (const r of await sql<{ printer_id: number; filament_code: string }[]>`
    select distinct on (p.printer_id) p.printer_id, p.filament_code from plates p
    where ${KEPT(projectId, sql)} and p.status = 'queued' and p.printer_id = any(${printerIds}::int[])
    order by p.printer_id, p.position desc`)
    loaded.set(r.printer_id, r.filament_code);
  return loaded;
}

/**
 * Plates a re-plan leaves alone (PARSEC-T-8.3): printing, done, pinned, or holding a pinned part. Also one whose file
 * was just taken, as it's probably being printed from Bambu Studio, one put off to save a trip (PARSEC-P-39), and one
 * that stays on a printer that's going down for maintenance (away.ts).
 * Never null: it's used under `not` too, and `not null` would leave every plate in place beside its replacement.
 */
const KEPT = (projectId: number, tx: Sql) => tx`
  p.project_id = ${projectId} and (p.status <> 'queued' or p.pinned or coalesce(p.downloaded_at > now() - interval '3 hours', false) or coalesce(p.hold_until > now(), false)
    or exists (select 1 from printer_blocks b where b.printer_id = p.printer_id and (b.to_at is null or b.to_at > now()) and p.id = any(b.stays))
    or exists (select 1 from plate_items i join parts pt on pt.project_id = i.project_id and pt.elem = i.elem where i.plate_id = p.id and pt.pinned))`;

export interface ReplanResult {
  removed: number;
  plates: number;
  needsSplit: string[];
  /** Part types only a paused printer takes (PARSEC-T-13.2); they're planned when it resumes. */
  waiting: string[];
  swaps: Record<number, number>;
  /** Queued plates kept because they're pinned. */
  kept: number;
  /** The queued plates being replaced, and what replaces them. */
  before: { plates: number; grams: number; hours: number };
  after: { plates: number; grams: number; hours: number };
  dryRun?: boolean;
}

/**
 * Re-plan every plate of a project that hasn't started and isn't pinned (PARSEC-REQ-014, PARSEC-T-8.3). Printing,
 * done and pinned plates are never touched; their pieces are subtracted first, and the ones still to print count
 * towards their printer's hours. `dryRun` works it all out and writes nothing, so the change can be shown first.
 */
/**
 * Re-plans a project. On hosted the nesting runs on the worker, off the web's event loop (PARSEC-T-25.3); everywhere
 * else it runs here, as before.
 */
export function replan(sql: Sql, projectId: number, userId: string | null = null, reason = "replan", opts: { dryRun?: boolean; settings?: Partial<Settings> } = {}): Promise<ReplanResult> {
  return runWork<ReplanResult>(sql, "replan", { reason, dryRun: opts.dryRun === true, ...(opts.settings ? { settings: opts.settings } : {}) }, { projectId, userId });
}
registerWork("replan", (sql, job) => replanNow(sql, job.projectId!, job.userId, String(job.input.reason ?? "replan"), { dryRun: job.input.dryRun === true, settings: job.input.settings as Partial<Settings> | undefined }));

async function replanNow(sql: Sql, projectId: number, userId: string | null = null, reason = "replan", opts: { dryRun?: boolean; settings?: Partial<Settings> } = {}): Promise<ReplanResult> {
  // Plan with what's sliced now; missing slices queue, and the plan is redone when they're in.
  if (!opts.dryRun) await ensureSlices(sql, projectId);
  const { s, printers, parts, stepAt } = await projectModel(sql, projectId, opts.dryRun ? opts.settings : undefined);
  if (!opts.dryRun) await ensureColourMap(sql, projectId, parts);
  const map = await colourMap(sql, projectId);
  return sql.begin(async (tx) => {
    // One planner per project at a time.
    await tx`select pg_advisory_xact_lock(4242, ${projectId})`;
    return (await writePlan(tx as unknown as Sql, projectId, { s, printers, parts, stepAt }, map, userId, reason, opts.dryRun)).summary;
  });
}

/** The plan as rows: what the planner makes of it takes the place of every queued plate that doesn't stay. */
export async function writePlan(t: Sql, projectId: number, { s, printers, parts, stepAt }: Awaited<ReturnType<typeof projectModel>>, map: Map<string, string>, userId: string | null, reason: string, dryRun = false) {
  const { result, ahead } = await planKept(t, projectId, s, printers, parts, map);
  const [old] = await t<{ n: number; grams: number; seconds: number }[]>`
    select count(*)::int as n, coalesce(sum(grams), 0)::float as grams, coalesce(sum(seconds), 0)::float as seconds from plates p
    where p.project_id = ${projectId} and p.status = 'queued' and not (${KEPT(projectId, t)})`;
  const kept = ahead.filter((p) => p.status === "queued").length;
  const summary = {
    kept,
    before: { plates: old.n, grams: old.grams, hours: old.seconds / 3600 },
    after: { plates: result.plates.length, grams: result.plates.reduce((a, p) => a + p.grams, 0), hours: result.plates.reduce((a, p) => a + p.seconds, 0) / 3600 },
  };
  const needsSplit = result.needsSplit.map((p) => p.elem);
  const waiting = result.waiting.map((p) => p.elem);
  if (dryRun) return { result, summary: { removed: 0, plates: result.plates.length, needsSplit, waiting, swaps: filamentSwaps(result.plates), ...summary, dryRun: true } satisfies ReplanResult };
  const removed = await t`delete from plates p where p.project_id = ${projectId} and p.status = 'queued' and not (${KEPT(projectId, t)})`;
  const seqRows = await t<{ printer_id: number; seq: number; pos: number }[]>`
    select printer_id, coalesce(max(seq), 0)::int as seq, coalesce(max(position), 0)::float as pos from plates where project_id = ${projectId} group by printer_id`;
  const next = new Map(seqRows.map((r) => [r.printer_id, { seq: r.seq, pos: r.pos }]));
  for (const p of result.plates) {
    const n = next.get(p.printerId) ?? { seq: 0, pos: 0 };
    next.set(p.printerId, n);
    n.seq++;
    n.pos++;
    const [row] = await t<{ id: number }[]>`
      insert into plates (project_id, printer_id, filament_code, lego_colours, preset, position, seq, scale, grams, seconds, min_page, pieces, layout, step_id, filaments, filament_grams)
      values (${projectId}, ${p.printerId}, ${p.filamentCode}, ${p.legoColours}, ${p.preset}, ${n.pos}, ${n.seq}, ${s.scale}, ${p.grams}, ${p.seconds}, ${p.minPage},
        ${p.layout.length}, ${t.json(p.layout as never)}, ${stepAt[p.minPage] ?? null}, ${p.filaments ?? null}, ${p.filamentGrams ?? null})
      returning id`;
    for (const [elem, count] of p.items) await t`insert into plate_items (plate_id, project_id, elem, count) values (${row.id}, ${projectId}, ${elem}, ${count})`;
  }
  await t`insert into events (user_id, project_id, action, after) values (${userId}, ${projectId}, 'replan', ${t.json({ reason, removed: removed.count, plates: result.plates.length, kept, needsSplit })})`;
  return { result, summary: { removed: removed.count, plates: result.plates.length, needsSplit, waiting, swaps: filamentSwaps(result.plates), ...summary } satisfies ReplanResult };
}

/**
 * The planner's run, around the plates that stay (printing, done, pinned): their pieces are subtracted and the ones
 * still to print count towards their printer's hours. Writes nothing.
 */
async function planKept(t: Sql, projectId: number, s: Settings, printers: PrinterProfile[], parts: PartView[], map: Map<string, string>) {
  const lockedRows = await t<{ elem: string; n: number }[]>`
    select i.elem, sum(i.count - i.scrapped)::int as n from plate_items i join plates p on p.id = i.plate_id where ${KEPT(projectId, t)} group by i.elem`;
  const locked = new Map(lockedRows.map((r) => [r.elem, r.n]));
  const ahead = await t<{ printer_id: number; seconds: number; status: string }[]>`select p.printer_id, p.seconds, p.status from plates p where ${KEPT(projectId, t)} and p.status <> 'done'`;
  const startHours = new Map<number, number>();
  for (const p of ahead) startHours.set(p.printer_id, (startHours.get(p.printer_id) ?? 0) + p.seconds / 3600);
  // Paused printers keep what they have; new plates go to the rest (PARSEC-T-13.2). With every printer paused nothing
  // is queued, and nothing is called too big either: the parts are waiting, not homeless.
  // A printer whose nozzle can't take the project's filament (PARSEC-T-22.3) sits out like a paused one.
  const [{ material }] = await t<{ material: Material }[]>`select material from projects where id = ${projectId}`;
  // So does one that's down for maintenance and whose plates were moved, unless there's no other.
  const able = printers.filter((p) => !p.paused && !cannotPrint(sliceSeedDir(), p, material));
  const down = new Set((await t<{ id: number }[]>`select printer_id as id from printer_blocks where printer_id = any(${able.map((p) => p.id)}::int[]) and stays is not null and (to_at is null or to_at > now())`).map((r) => r.id));
  const up = able.filter((p) => !down.has(p.id));
  const active = up.length ? up : able;
  const loaded = await loadedFilaments(t, projectId, active.map((p) => p.id));
  const result = active.length
    ? await offThread("plan", null, { parts, colourMap: map, settings: s, printers: active, locked, startHours, loaded })
    : { plates: [], needsSplit: printers.length ? [] : parts, waiting: printers.length ? parts : [], hours: new Map<number, number>() };
  return { result, ahead };
}

export interface PlateRow {
  id: number;
  project_id: number;
  printer_id: number;
  filament_code: string;
  /** Every filament slot in order, slot 1 = filament_code; null on a one-colour plate (PARSEC-T-22.5). */
  filaments?: string[] | null;
  /** Grams per slot, with `filaments`. */
  filament_grams?: number[] | null;
  lego_colours: string[];
  preset: Preset;
  status: "queued" | "printing" | "done";
  position: number;
  seq: number;
  scale: number;
  grams: number;
  seconds: number;
  min_page: number;
  step_id: number | null;
  pinned: boolean;
  edited_at: Date | null;
  pieces: number;
  layout: LayoutItem[];
  fail_count: number;
  started_at: Date | null;
  done_at: Date | null;
  /** When someone said how the finished plate went; null on a done plate is waiting for an answer. */
  checked_at?: Date | null;
  outcome?: CheckInOutcome | null;
  /** When its 3MF was last taken (PARSEC-T-39.3). */
  downloaded_at?: Date | null;
  /** Not started before then (PARSEC-T-39.1). */
  hold_until?: Date | null;
  /** The pieces that failed, as places in `layout`, and what went wrong (PARSEC-T-39.4). */
  failed_at?: number[] | null;
  fail_reason?: FailReason | null;
}

export type PlateAction = "start" | "done" | "failed";

export class ConflictError extends Error {}
registerWorkError("ConflictError", ConflictError, (m) => new ConflictError(m));

const snapshot = (p: PlateRow) => ({ status: p.status, position: p.position, started_at: p.started_at, done_at: p.done_at, fail_count: p.fail_count });

/** Check-off (PARSEC-REQ-002). Every change goes in the event log with what it replaced, so it can be undone. */
export async function plateAction(sql: Sql, projectId: number, id: number, action: PlateAction, userId: string | null) {
  return sql.begin(async (tx) => {
    const [p] = await tx<PlateRow[]>`select * from plates where id = ${id} and project_id = ${projectId} for update`;
    if (!p) throw new ConflictError("no such plate");
    if (action === "start") {
      if (p.status !== "queued") throw new ConflictError(`plate is ${p.status}`);
      // A printer prints one plate at a time, whichever project it's for.
      const [busy] = await tx<{ seq: number; project: string }[]>`
        select p.seq, pr.name as project from plates p join projects pr on pr.id = p.project_id where p.printer_id = ${p.printer_id} and p.status = 'printing'`;
      if (busy) throw new ConflictError(`plate ${busy.seq}${busy.project ? ` (${busy.project})` : ""} is already printing on this printer; finish or fail it first`);
      await tx`update plates set status = 'printing', started_at = now(), hold_until = null where id = ${id}`;
    } else if (action === "done") {
      if (p.status === "done") throw new ConflictError("plate is already done");
      return finishPlate(tx as unknown as Sql, p, userId);
    } else {
      if (p.status !== "printing") throw new ConflictError("only a printing plate can fail");
      // Back to the front of the same queue.
      const [{ front }] = await tx<{ front: number | null }[]>`
        select min(position)::float as front from plates where project_id = ${projectId} and printer_id = ${p.printer_id} and status = 'queued'`;
      await tx`update plates set status = 'queued', started_at = null, downloaded_at = null, fail_count = fail_count + 1, position = ${(front ?? p.position) - 1} where id = ${id}`;
    }
    return logPlate(tx as unknown as Sql, p, action, userId);
  });
}

/** What happened to a plate, in the event log: `p` is the plate as it was. */
async function logPlate(tx: Sql, p: PlateRow, action: string, userId: string | null) {
  const [after] = await tx<PlateRow[]>`select * from plates where id = ${p.id}`;
  const [ev] = await tx<{ id: number }[]>`
    insert into events (user_id, project_id, action, plate_id, before, after)
    values (${userId}, ${p.project_id}, ${action}, ${p.id}, ${tx.json(snapshot(p) as never)}, ${tx.json(snapshot(after) as never)}) returning id`;
  return { plate: after, eventId: ev.id };
}

async function finishPlate(tx: Sql, p: PlateRow, userId: string | null) {
  // A fresh plate off the bed: the check-in asks how it went (PARSEC: print check-in).
  await tx`update plates set status = 'done', started_at = coalesce(started_at, now()), done_at = now(), checked_at = null, outcome = null, failed_at = null, fail_reason = null where id = ${p.id}`;
  await chargePlate(tx, p.id);
  await endFocus(tx, p.project_id, p.printer_id);
  return logPlate(tx, p, "done", userId);
}

/** Two plates with the same pieces in the same filament: a file printed twice makes either of them. */
const SAME_PLATE = (a: number, tx: Sql) => tx`exists (select 1 from plates a where a.id = ${a} and a.project_id = p.project_id and a.printer_id = p.printer_id and a.id <> p.id
  and a.filament_code = p.filament_code and a.filaments is not distinct from p.filaments and a.preset = p.preset and a.scale = p.scale and a.pieces = p.pieces
  and not exists (select elem, count from plate_items where plate_id = a.id except select elem, count from plate_items where plate_id = p.id)
  and not exists (select elem, count from plate_items where plate_id = p.id except select elem, count from plate_items where plate_id = a.id))`;

/**
 * The printer began a job from this plate's file: which plate the run counts for. A bed holds one print, so whatever
 * else Parsec had printing there isn't.
 * - The plate itself, when it's waiting.
 * - Printed already (someone pressed print again at the printer): an identical plate that's printing in Parsec's books,
 *   else the next identical one waiting on this printer.
 * - None waiting: the plate it's a copy of. The run is kept as `again`, and Parsec asks what it was for once it's done.
 */
export async function startRun(sql: Sql, printerId: number, plateId: number, jobId: number): Promise<PlateRow | null> {
  return sql.begin(async (t) => {
    const tx = t as unknown as Sql;
    const [p] = await tx<PlateRow[]>`select * from plates where id = ${plateId} and printer_id = ${printerId} for update`;
    if (!p) return null;
    const count = async (id: number, again: string | null = null) => {
      await tx`update printer_jobs set plate_id = ${id}, again = ${again} where id = ${jobId}`;
      const [plate] = await tx<PlateRow[]>`select * from plates where id = ${id}`;
      return plate;
    };
    if (p.status === "printing") return count(p.id);
    const [other] = await tx<(PlateRow & { same: boolean })[]>`select p.*, ${SAME_PLATE(p.id, tx)} as same from plates p where p.printer_id = ${printerId} and p.status = 'printing' for update of p`;
    if (other?.same && p.status === "done") return count(other.id);
    if (other) await leaveBed(tx, other, jobId);
    const [target] = p.status === "queued" ? [p] : await tx<PlateRow[]>`select p.* from plates p where p.status = 'queued' and ${SAME_PLATE(p.id, tx)} order by p.position limit 1 for update of p`;
    if (!target) return count(p.id, "ask");
    await tx`update plates set status = 'printing', started_at = now(), hold_until = null where id = ${target.id}`;
    await logPlate(tx, target, "start", null);
    return count(target.id);
  });
}

/**
 * A plate Parsec had printing, on a printer that has begun something else. If a print as long as it ran there since,
 * its own or one Parsec didn't know, it's done and the check-in asks how it went. If not, it never printed: someone
 * marked it started by hand, and it goes back in line where it was.
 */
async function leaveBed(tx: Sql, p: PlateRow, jobId: number) {
  const [ran] = await tx`select 1 from printer_jobs where printer_id = ${p.printer_id} and id <> ${jobId} and source = 'watcher' and (plate_id = ${p.id} or plate_id is null)
    and result in ('finished', 'unknown') and started_at >= ${p.started_at}::timestamptz - interval '15 minutes'
    and extract(epoch from ended_at - started_at) >= ${p.seconds * 0.8} limit 1`;
  if (ran) {
    await finishPlate(tx, p, null);
    return;
  }
  await tx`update plates set status = 'queued', started_at = null where id = ${p.id}`;
  await tx`update printer_status set prompt = null, prompt_plate_id = null where prompt_plate_id = ${p.id}`;
  await logPlate(tx, p, "not_started", null);
}

export const AGAIN_ANSWERS = ["more", "replace", "extra"] as const;
export type AgainAnswer = (typeof AGAIN_ANSWERS)[number];

/** A run nobody has explained, once it's done: what the shelf lost is taken now, whatever it was for. */
export async function finishRun(sql: Sql, jobId: number) {
  await sql.begin(async (tx) => {
    const [j] = await tx<{ plate_id: number }[]>`select plate_id from printer_jobs where id = ${jobId} and again = 'ask' and result = 'finished' and plate_id is not null for update`;
    if (j) await chargeRun(tx as unknown as Sql, j.plate_id, jobId);
  });
}

/** Runs of a finished plate's file that nobody has explained, on plates this person can edit (14 days back). */
export async function pendingRuns(sql: Sql, userId: string) {
  return sql<{ jobId: number; id: number; seq: number; slug: string; project: string; printerId: number; pieces: number; filament: string; hex: string; reprint: number }[]>`
    select j.id::int as "jobId", p.id, p.seq, pj.slug, pj.name as project, j.printer_id as "printerId", p.pieces, coalesce(f.name, p.filament_code) as filament, coalesce(f.hex, '#888888') as hex,
      (select coalesce(sum(i.scrapped), 0)::int from plate_items i where i.plate_id = p.id) as reprint
    from printer_jobs j join plates p on p.id = j.plate_id join projects pj on pj.id = p.project_id left join filaments f on f.code = p.filament_code
      join project_access a on a.project_id = pj.id and a.user_id = ${userId} and a.role in ('owner', 'edit')
    where j.again = 'ask' and j.result = 'finished' and j.ended_at > now() - make_interval(days => ${CHECK_IN_DAYS}) and pj.archived_at is null
    order by j.ended_at desc limit 50`;
}

/**
 * What a run of a finished plate's file was for.
 * - more: they needed more of them. The project's counts go up by what's on the plate, and the copy is a done plate of
 *   its own, with its check-in.
 * - replace: the first one came out bad. Nothing more is needed, so pieces waiting to print again are taken back.
 * - extra: nothing changes; the filament is already taken.
 */
export async function answerRun(sql: Sql, projectId: number, jobId: number, answer: AgainAnswer, userId: string | null) {
  const label = await sql.begin(async (t) => {
    const tx = t as unknown as Sql;
    await tx`select pg_advisory_xact_lock(4242, ${projectId})`;
    const [j] = await tx<{ plate_id: number; started_at: Date; ended_at: Date }[]>`
      select j.plate_id, j.started_at, j.ended_at from printer_jobs j join plates p on p.id = j.plate_id
      where j.id = ${jobId} and p.project_id = ${projectId} and j.again = 'ask' and j.result = 'finished' for update of j`;
    if (!j) throw new ConflictError("that print has an answer already");
    const [p] = await tx<PlateRow[]>`select * from plates where id = ${j.plate_id} for update`;
    await tx`update printer_jobs set again = ${answer} where id = ${jobId}`;
    // No plate_id, like a check-in: it isn't a change to the plate to undo.
    await tx`insert into events (user_id, project_id, action, after) values (${userId}, ${projectId}, 'printed_again', ${tx.json({ plateId: p.id, plate: p.seq, answer })})`;
    const items = await tx<{ elem: string; count: number }[]>`select elem, count from plate_items where plate_id = ${p.id} order by elem`;
    if (answer === "extra") return null;
    if (answer === "replace") {
      await tx`update plates set checked_at = now(), outcome = 'good', failed_at = null, fail_reason = null where id = ${p.id}`;
      return markReprints(tx, projectId, p.id, items.map((i) => ({ elem: i.elem, count: 0 })), userId);
    }
    const [copy] = await tx<{ id: number }[]>`
      insert into plates (project_id, printer_id, filament_code, lego_colours, preset, position, seq, scale, grams, seconds, min_page, pieces, layout, step_id, filaments, filament_grams, status, started_at, done_at)
      select project_id, printer_id, filament_code, lego_colours, preset, position,
        (select max(seq) + 1 from plates where project_id = ${projectId} and printer_id = ${p.printer_id}), scale, grams, seconds, min_page, pieces, layout, step_id, filaments, filament_grams,
        'done', ${j.started_at}, ${j.ended_at} from plates where id = ${p.id} returning id`;
    for (const i of items) {
      await tx`insert into plate_items (plate_id, project_id, elem, count) values (${copy.id}, ${projectId}, ${i.elem}, ${i.count})`;
      await addQuantity(tx, projectId, i.elem, i.count, userId);
    }
    await tx`update spool_charges set plate_id = ${copy.id}, job_id = null where job_id = ${jobId}`;
    await tx`update printer_jobs set plate_id = ${copy.id} where id = ${jobId}`;
    return `plate ${p.seq} printed again: ${p.pieces} more`;
  });
  return { answer, replan: label ? await replan(sql, projectId, userId, label) : null };
}

export const UNDO_WINDOW_MS = 10 * 60 * 1000;

export async function undo(sql: Sql, projectId: number, eventId: number, userId: string | null) {
  return sql.begin(async (tx) => {
    const [ev] = await tx<{ id: number; at: Date; action: string; plate_id: number | null; before: ReturnType<typeof snapshot> | null; undone_at: Date | null }[]>`
      select id, at, action, plate_id, before, undone_at from events where id = ${eventId} and project_id = ${projectId} for update`;
    if (!ev || !ev.plate_id || !ev.before) throw new ConflictError("nothing to undo");
    if (ev.undone_at) throw new ConflictError("already undone");
    if (Date.now() - new Date(ev.at).getTime() > UNDO_WINDOW_MS) throw new ConflictError("undo is only available for 10 minutes");
    // Only the latest change to a plate can be undone, or the snapshot would overwrite later changes.
    const [later] = await tx`select 1 from events where plate_id = ${ev.plate_id} and id > ${ev.id} and undone_at is null and action <> 'undo'`;
    if (later) throw new ConflictError("a later change to this plate must be undone first");
    const b = ev.before;
    if (b.status === "printing") {
      const [busy] = await tx`select 1 from plates p join plates me on me.id = ${ev.plate_id} where p.printer_id = me.printer_id and p.status = 'printing' and p.id <> me.id`;
      if (busy) throw new ConflictError("another plate is printing on that printer now");
    }
    const r = await tx`update plates set status = ${b.status}, position = ${b.position}, started_at = ${b.started_at}, done_at = ${b.done_at}, fail_count = ${b.fail_count} where id = ${ev.plate_id}`;
    if (r.count === 0) throw new ConflictError("that plate was re-planned away");
    // Back from done: the grams go back on the shelf (PARSEC-T-14.1). Back to done: taken again.
    if (b.status !== "done") await unchargePlate(tx as unknown as Sql, ev.plate_id);
    else await chargePlate(tx as unknown as Sql, ev.plate_id);
    await tx`update events set undone_at = now() where id = ${ev.id}`;
    await tx`insert into events (user_id, project_id, action, plate_id, after) values (${userId}, ${projectId}, 'undo', ${ev.plate_id}, ${tx.json({ undid: ev.id, action: ev.action })})`;
  });
}

/**
 * Reprint some of a plate's pieces: `count` of `elem` came out unusable, so they're printed again (0 takes it back).
 * The plate keeps them, as it's still what was printed; the re-plan queues them with the part's fit as it is now.
 */
export async function reprintPieces(sql: Sql, projectId: number, plateId: number, elem: string, count: number, userId: string | null) {
  const label = await sql.begin(async (tx) => markReprints(tx as unknown as Sql, projectId, plateId, [{ elem, count }], userId));
  return replan(sql, projectId, userId, label ?? `reprint ${count} × ${elem}: nothing new`);
}

/** Set how many of each part on a started plate print again, in one transaction: the reprint label for the re-plan, or null when nothing changed. */
async function markReprints(tx: Sql, projectId: number, plateId: number, items: { elem: string; count: number }[], userId: string | null) {
  const done: string[] = [];
  let name = "";
  for (const { elem, count } of items) {
    const [p] = await tx<{ seq: number; status: string; code: string; n: number; scrapped: number }[]>`
      select p.seq, p.status, pr.code, i.count as n, i.scrapped from plates p join printers pr on pr.id = p.printer_id
      join plate_items i on i.plate_id = p.id and i.elem = ${elem} where p.id = ${plateId} and p.project_id = ${projectId} for update of i`;
    if (!p) throw new ConflictError(`plate has no ${elem}`);
    if (p.status === "queued") throw new ConflictError("this plate hasn't printed yet");
    if (count > p.n) throw new ConflictError(`the plate only has ${p.n} of ${elem}`);
    name = `${p.code.toUpperCase()} plate ${p.seq}`;
    // A check-in lists every part on the plate: only the ones that change are news.
    if (p.scrapped === count) continue;
    await tx`update plate_items set scrapped = ${count} where plate_id = ${plateId} and elem = ${elem}`;
    await tx`insert into events (user_id, project_id, action, after) values (${userId}, ${projectId}, 'reprint',
      ${tx.json({ plateId, plate: name, elem, from: p.scrapped, to: count })})`;
    done.push(`${count} × ${elem}`);
  }
  return done.length ? `reprint ${done.join(", ")} from ${name}` : null;
}

export type CheckInOutcome = "good" | "some";
export const FAIL_REASONS = ["lifted", "stringy", "snapped", "supports", "other"] as const;
export type FailReason = (typeof FAIL_REASONS)[number];

/**
 * How a finished plate went (PARSEC: print check-in). "good": every piece is fine. "some": the pieces in `failed`
 * (part and how many) came out unusable, so they're sent to print again, all in one re-plan. Answering again replaces
 * the last answer: a part left out of "failed" keeps the reprint it has; one given with 0 has it taken back, which
 * "good" may do too. Nothing re-plans when no count changes. `more.at` says exactly which pieces (places in the
 * plate's layout) and `more.reason` what went wrong, both optional.
 */
export async function checkInPlate(sql: Sql, projectId: number, plateId: number, outcome: CheckInOutcome, failed: { elem: string; count: number }[], userId: string | null, more: { at?: number[]; reason?: FailReason | null } = {}) {
  // Every part given is set as given, 0 included: changing an answer can take a part's reprint back.
  const items = failed;
  const any = items.some((f) => f.count > 0);
  if (outcome === "some" && !any) throw new ConflictError("say which pieces failed, or answer that it all went well");
  if (outcome === "good" && any) throw new ConflictError("some pieces are marked failed: answer 'some', or take them off");
  const label = await sql.begin(async (tx) => {
    const [p] = await tx<{ status: string; seq: number; layout: LayoutItem[] }[]>`select status, seq, layout from plates where id = ${plateId} and project_id = ${projectId} for update`;
    if (!p) throw new ConflictError("no such plate");
    if (p.status !== "done") throw new ConflictError(`plate is ${p.status}: check in once it's done`);
    const at = any ? [...new Set(more.at ?? [])].filter((i) => i < p.layout.length) : [];
    const reason = any ? (more.reason ?? null) : null;
    await tx`update plates set checked_at = now(), outcome = ${outcome}, failed_at = ${at.length ? at : null}, fail_reason = ${reason} where id = ${plateId}`;
    // No plate_id, like a reprint: a check-in isn't a change to undo, and mustn't block undoing the plate's "done".
    await tx`insert into events (user_id, project_id, action, after) values (${userId}, ${projectId}, 'check_in',
      ${tx.json({ plateId, plate: p.seq, outcome, failed: items.filter((f) => f.count > 0), ...(reason ? { reason } : {}) })})`;
    return items.length ? markReprints(tx as unknown as Sql, projectId, plateId, items, userId) : null;
  });
  return { outcome, replan: label ? await replan(sql, projectId, userId, label) : null };
}

/** How long after a plate is done it still asks how it went. */
const CHECK_IN_DAYS = 14;

/**
 * Every finished plate nobody has checked yet, across the projects this person can edit that ask (print check-in),
 * newest first: what the app's "did every piece come out?" window goes through. `reprint` is what's already queued again.
 */
export async function pendingCheckIns(sql: Sql, userId: string) {
  return sql<
    { id: number; seq: number; slug: string; project: string; projectId: number; printerId: number; printer: string; printerName: string; pieces: number; doneAt: Date; items: { elem: string; name: string; count: number; reprint: number }[] }[]
  >`
    select p.id, p.seq, pj.slug, pj.name as project, pj.id as "projectId", p.printer_id as "printerId", pr.code as printer, pr.name as "printerName",
      p.pieces, p.done_at as "doneAt",
      (select coalesce(json_agg(json_build_object('elem', i.elem, 'count', i.count, 'reprint', i.scrapped,
          'name', case when pj.kind = 'falcon' then i.elem else coalesce(nullif(pt.name, ''), i.elem) end) order by i.count desc, i.elem), '[]'::json)
        from plate_items i left join parts pt on pt.project_id = pj.id and pt.elem = i.elem where i.plate_id = p.id) as items
    from plates p
      join projects pj on pj.id = p.project_id
      join printers pr on pr.id = p.printer_id
      join project_access a on a.project_id = pj.id and a.user_id = ${userId} and a.role in ('owner', 'edit')
    where p.status = 'done' and p.checked_at is null and p.done_at > now() - make_interval(days => ${CHECK_IN_DAYS})
      and pj.archived_at is null and not pj.setup and coalesce((pj.settings->>'checkIn')::boolean, true)
    order by p.done_at desc, p.id desc limit 50`;
}

/** Done counts per element, less the pieces being reprinted. */
export async function printedByElem(sql: Sql, projectId: number): Promise<Map<string, number>> {
  return (await printedIn(sql, [projectId])).get(projectId) ?? new Map();
}

async function printedIn(sql: Sql, projectIds: number[]): Promise<Map<number, Map<string, number>>> {
  const rows = await sql<{ project_id: number; elem: string; n: number }[]>`
    select p.project_id, i.elem, sum(i.count - i.scrapped)::int as n from plate_items i join plates p on p.id = i.plate_id
    where p.project_id = any(${projectIds}::int[]) and p.status = 'done' group by p.project_id, i.elem`;
  return new Map([...Map.groupBy(rows, (r) => r.project_id)].map(([id, l]) => [id, new Map(l.map((r) => [r.elem, r.n]))]));
}

/** A printer's finished plates of one project: how many, their estimated seconds, and the seconds they were spread over. */
type DoneSpan = { n: number; est: number; span: number };

/**
 * Share of wall-clock time printers actually print, learned from done plates once there are a few (PARSEC-T-1.6).
 * Per printer: estimated hours of done plates over the hours between its first start and last finish.
 */
function utilisationFrom(rows: DoneSpan[], fallback: number): { value: number; learned: boolean } {
  let est = 0, span = 0, n = 0;
  for (const r of rows) {
    if (r.span > 0) {
      est += r.est;
      span += r.span;
      n += r.n;
    }
  }
  if (n < 4 || span <= 0) return { value: fallback, learned: false };
  return { value: Math.min(0.95, Math.max(0.15, est / span)), learned: true };
}

type Agg = { n: number; seconds: number; grams: number };

/**
 * What an overview is worked out from, for several projects in the same few queries. The pages that plan the whole
 * workshop need every project's, and asking project by project took hundreds of round trips to the database.
 */
async function overviewBasis(sql: Sql, projectIds: number[]) {
  const [projects, printers, { rows, slices }, printed, plates, spans] = await Promise.all([
    sql<{ id: number; settings: Record<string, unknown>; material: Material }[]>`select id, settings, material from projects where id = any(${projectIds}::int[])`,
    printersOf(sql, projectIds),
    partRows(sql, projectIds),
    printedIn(sql, projectIds),
    sql<{ project_id: number; printer_id: number; status: string; n: number; seconds: number; grams: number }[]>`
      select project_id, printer_id, status, count(*)::int as n, coalesce(sum(seconds), 0)::float as seconds, coalesce(sum(grams), 0)::float as grams
      from plates where project_id = any(${projectIds}::int[]) group by project_id, printer_id, status`,
    sql<(DoneSpan & { project_id: number })[]>`
      select project_id, count(*)::int as n, sum(seconds)::float as est, extract(epoch from (max(done_at) - min(started_at)))::float as span
      from plates where project_id = any(${projectIds}::int[]) and status = 'done' and started_at is not null group by project_id, printer_id`,
  ]);
  const zero: Agg = { n: 0, seconds: 0, grams: 0 };
  return new Map(
    projects.map((project) => {
      const id = project.id, material = project.material ?? DEFAULT_MATERIAL;
      const s = withDefaults(project.settings ?? {});
      const profiles = printers.get(id) ?? [];
      const parts = buildParts(rows.get(id) ?? [], slices.get(id) ?? [], s, profiles, project.material);
      const done = printed.get(id) ?? new Map<string, number>();
      const t = totals(parts);
      let pieces = 0, gramsDone = 0;
      for (const p of parts) {
        const d = Math.min(done.get(p.elem) ?? 0, p.qty);
        pieces += d;
        gramsDone += d * p.est.grams;
      }
      const at = plates.filter((r) => r.project_id === id);
      const pr = profiles.map((pr) => {
        const get = (st: string): Agg => {
          const r = at.find((r) => r.printer_id === pr.id && r.status === st);
          if (!r) return zero;
          const { project_id: _, ...agg } = r;
          return agg;
        };
        return {
          id: pr.id,
          code: pr.code,
          name: pr.name,
          model: pr.model,
          bed: pr.bed,
          exclude: pr.exclude,
          nozzle: pr.nozzle,
          nozzleType: pr.nozzleType ?? null,
          paused: pr.paused ?? false,
          /** The colour it sticks to here (focus.ts); `overview` leaves it out, as visitors read that. */
          focus: pr.focus ?? null,
          // Why it can't print this project's filament (PARSEC-T-22.3); null when it can.
          unable: cannotPrint(sliceSeedDir(), pr, material),
          queued: get("queued"),
          printing: get("printing"),
          done: get("done"),
        };
      });
      const util = utilisationFrom(spans.filter((r) => r.project_id === id), s.utilisation);
      const remHours = Math.max(0, ...pr.map((x) => (x.queued.seconds + x.printing.seconds) / 3600));
      const etaDays = remHours / 24 / util.value;
      const glance = {
        settings: s,
        material: { id: material, name: materialName(material) },
        totals: t,
        progress: {
          pieces,
          of: t.pieces,
          printable: t.printablePieces,
          percent: t.pieces ? (100 * pieces) / t.pieces : 0,
          gramsDone,
          gramsTotal: t.grams.mix,
        },
        eta: { days: etaDays, date: new Date(Date.now() + etaDays * 86400_000).toISOString(), utilisation: util.value, learned: util.learned, remainingPrinterHours: remHours, handsOn: false as boolean, /** The date counts plates whose filament isn't here yet. */ needsFilament: false as boolean, /** A printer with plates of it that nobody knows the return of: the date leaves those out. */ needsPrinter: null as string | null },
        printers: pr,
        needsSplit: parts.filter((p) => p.fit.needsSplit).map((p) => ({ elem: p.elem, colour: p.colour, qty: p.qty, size: p.size.map((v) => v * s.scale) })),
      };
      return [id, { glance, parts, printed: done }] as const;
    }),
  );
}

/** The part of an overview that planning every project's queue needs: no colours, swaps, stages or steps. */
export async function glances(sql: Sql, projectIds: number[]) {
  return new Map([...(await overviewBasis(sql, projectIds))].map(([id, b]) => [id, b.glance]));
}

export async function overview(sql: Sql, projectId: number) {
  const [basis, colours, filamentRows, report, allPlates] = await Promise.all([
    overviewBasis(sql, [projectId]),
    sql<{ lego: string; lego_hex: string; code: string }[]>`select lego, lego_hex, code from colour_map where project_id = ${projectId}`,
    sql<Filament[]>`select code, name, hex from filaments`,
    stageReport(sql, projectId),
    // Print order per printer: done by finish time, then printing, then the queue.
    sql<{ printerId: number; filamentCode: string }[]>`
      select printer_id as "printerId", filament_code as "filamentCode" from plates where project_id = ${projectId}
      order by printer_id, case status when 'done' then 0 when 'printing' then 1 else 2 end, done_at nulls last, position`,
  ]);
  const { glance, parts, printed } = basis.get(projectId)!;
  const filaments = new Map(filamentRows.map((f) => [f.code, f]));
  const mapped = new Map(colours.map((r) => [r.lego, r]));
  const byColour = new Map<string, { colour: string; hex: string; code: string | null; pieces: number; done: number; grams: number; gramsDone: number }>();
  for (const p of parts) {
    const d = Math.min(printed.get(p.elem) ?? 0, p.qty);
    // Generic parts are grouped by their filament; v1 parts by LEGO colour.
    const code = p.filament ?? mapped.get(p.colour)?.code ?? null;
    const hex = mapped.get(p.colour)?.lego_hex ?? (p.filament ? filaments.get(p.filament)?.hex : undefined) ?? "#888888";
    const c = byColour.get(p.colour) ?? { colour: p.colour, hex, code, pieces: 0, done: 0, grams: 0, gramsDone: 0 };
    c.pieces += p.qty;
    c.done += d;
    c.grams += p.qty * p.est.grams;
    c.gramsDone += d * p.est.grams;
    byColour.set(p.colour, c);
  }
  const { needsSplit, ...head } = glance;
  return {
    ...head,
    printers: head.printers.map(({ focus: _, ...p }) => p),
    swaps: filamentSwaps(allPlates),
    // Progress by stage (PARSEC-T-7.4): pieces and whole steps.
    stages: report.stages,
    steps: report.steps,
    byColour: [...byColour.values()].sort((a, b) => b.grams - a.grams).map(({ code, ...c }) => ({ ...c, filament: filaments.get(code ?? "") ?? null })),
    // By what it prints in, finished ones too: LEGO colors that share a filament count together.
    byFilament: filamentProgress(parts, printed, (lego) => mapped.get(lego)?.code, filaments),
    needsSplit,
  };
}

export async function colourReport(sql: Sql, projectId: number) {
  const { parts } = await projectModel(sql, projectId, undefined, { outlines: false });
  const kg = kgByColour(parts);
  const rows = await sql<{ lego: string; lego_hex: string; auto_code: string; code: string; confirmed: boolean }[]>`select * from colour_map where project_id = ${projectId}`;
  const project = await projectById(sql, projectId);
  const filaments = await materialFilaments(sql, project?.material ?? DEFAULT_MATERIAL, { projectId });
  const pieces = new Map<string, number>();
  for (const p of parts) pieces.set(p.colour, (pieces.get(p.colour) ?? 0) + p.qty);
  const perFilament = new Map<string, { code: string; kg: number; colours: string[] }>();
  for (const r of rows) {
    const f = perFilament.get(r.code) ?? { code: r.code, kg: 0, colours: [] };
    f.kg += kg.get(r.lego) ?? 0;
    f.colours.push(r.lego);
    perFilament.set(r.code, f);
  }
  return {
    mapping: rows
      .map((r) => ({ lego: r.lego, legoHex: r.lego_hex, autoCode: r.auto_code, code: r.code, confirmed: r.confirmed, kg: kg.get(r.lego) ?? 0, pieces: pieces.get(r.lego) ?? 0 }))
      .sort((a, b) => b.kg - a.kg),
    filaments,
    used: [...perFilament.values()].map((f) => ({ ...f, spools: spoolsFor(f.kg * 1000) })).sort((a, b) => b.kg - a.kg),
    confirmed: rows.length > 0 && rows.every((r) => r.confirmed),
  };
}
