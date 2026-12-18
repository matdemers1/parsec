import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Sql } from "../db/index.ts";
import type { AmsTray } from "../shared/telemetry.ts";
import { createDraft, discardDraft } from "./imports.ts";
import { MATERIAL_IDS, materialFilaments, parseMaterial, sameColour, type Material, materialName } from "./materials.ts";
import { movePlate, setPinned } from "./plates.ts";
import { printersLive } from "./printerLive.ts";
import { createProject, Forbidden, NotFound, projectById, projectDirs, type Project } from "./projects.ts";
import { projectModel, replan } from "./service.ts";
import { addGeneratedFile, safePath } from "./uploads.ts";
import { schedule } from "./workspace.ts";

/**
 * Common prints and run-out prints (PARSEC-T-14.3, agreed 8 Dec 2026). Common prints are the simple models the owner
 * makes over and over (a storage bin, a spool clip): files uploaded once, printed on demand in any filament. Run-out
 * prints are the same list put to a second use. A spool at 15 % or less that's about to come out of the AMS (the
 * printer's next plate changes material or needs a filament that isn't loaded) is better finished on something useful
 * than put back on the shelf with 80 g on it. The owner keeps a list of small models for that; Parsec suggests the
 * biggest one the spool can still finish, and the owner says "print it first" (or puts the spool away).
 *
 * Each material gets one hidden project per owner (projects.runout) holding the models as qty-0 parts, so they're
 * sliced like everything else and the estimates are real. Printing one adds a piece in the spool's filament (a copy
 * of the part, `<elem>-<code>`) and pins the new plate to the front of that printer's queue; dispatch puts run-out
 * plates ahead of every project (dispatch.ts, `first`).
 */

export const LOW_PERCENT = 15;

const owned = (sql: Sql, userId: string) => sql`select project_id from project_members where user_id = ${userId} and role = 'owner'`;

/** The owner's run-out project for a material, made (hidden, first on the list) the first time it's needed. */
export async function runoutProject(sql: Sql, userId: string, material: Material): Promise<Project>;
export async function runoutProject(sql: Sql, userId: string, material: Material, create: false): Promise<Project | null>;
export async function runoutProject(sql: Sql, userId: string, material: Material, create = true): Promise<Project | null> {
  const [r] = await sql<{ id: number }[]>`select id from projects where runout and material = ${material} and id in (${owned(sql, userId)}) order by id limit 1`;
  if (r) return projectById(sql, r.id);
  if (!create) return null;
  // Made in setup so it never shows in a list half-made, then hidden for good.
  const p = await createProject(sql, userId, { name: `Common prints (${materialName(material)})`, material, setup: true });
  await sql`update projects set runout = true, setup = false, rank = 0 where id = ${p.id}`;
  return (await projectById(sql, p.id))!;
}

interface TemplatePart {
  elem: string;
  qty: number;
}

/** A title from a file name: "Small+Storage+Bin+PROFILE.3mf" -> "Small Storage Bin PROFILE". */
export const titleOf = (name: string) =>
  name
    .replace(/\.(3mf|stl|zip)$/i, "")
    .replace(/[+_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim() || "Run-out print";

/** Add a model (.3mf, .stl or .zip) to the list: imported into every material's run-out project, nothing queued. */
export async function addItem(sql: Sql, userId: string, name: string, bytes: Uint8Array, title?: string) {
  if (!bytes.length) throw new Forbidden("the file is empty");
  const sha = createHash("sha256").update(bytes).digest("hex");
  const [dup] = await sql<{ title: string }[]>`
    select i.title from runout_items i join runout_templates t on t.item_id = i.id join project_files f on f.project_id = t.project_id and f.sha256 = ${sha}
    where i.owner_id = ${userId} limit 1`;
  if (dup) throw new Forbidden(`that file is already on the list, as ${dup.title}`);
  const [item] = await sql<{ id: number }[]>`
    insert into runout_items (owner_id, title, file, files) values (${userId}, ${(title ?? "").trim() || titleOf(name)}, ${name}, ${[name]}) returning id`;
  try {
    for (const m of MATERIAL_IDS) {
      const p = await runoutProject(sql, userId, m);
      const path = await addGeneratedFile(sql, p, userId, `runout/${item.id}/${safePath(name).split("/").pop()}`, bytes);
      const d = await createDraft(sql, p, userId, [path]);
      if (!d.elems.length) {
        await discardDraft(sql, p, d.id);
        throw new Forbidden(["nothing in that file to print", ...d.warnings].join("; "));
      }
      const parts = await sql<TemplatePart[]>`select elem, qty from parts where project_id = ${p.id} and import_id = ${d.id} order by n`;
      // On the list, not in the queue or on a build board: nothing prints until the owner says so.
      await sql`update parts set qty = 0, from_import = import_id, import_id = null where project_id = ${p.id} and import_id = ${d.id}`;
      await sql`update imports set status = 'committed', committed_at = now() where id = ${d.id}`;
      await sql`insert into runout_templates (item_id, project_id, import_id, parts) values (${item.id}, ${p.id}, ${d.id}, ${sql.json(parts as never)})`;
    }
  } catch (e) {
    await removeItem(sql, userId, item.id).catch(() => {});
    throw e;
  }
  return item.id;
}

/** Another file for a print already on the list (a lid for the bin): its parts print with the rest. */
export async function addFile(sql: Sql, userId: string, itemId: number, name: string, bytes: Uint8Array) {
  if (!bytes.length) throw new Forbidden("the file is empty");
  const [item] = await sql<{ id: number; title: string }[]>`select id, title from runout_items where id = ${itemId} and owner_id = ${userId}`;
  if (!item) throw new NotFound("no such common print");
  const sha = createHash("sha256").update(bytes).digest("hex");
  const [dup] = await sql`
    select 1 from runout_templates t join project_files f on f.project_id = t.project_id and f.sha256 = ${sha} join runout_items i on i.id = t.item_id
    where i.owner_id = ${userId} limit 1`;
  if (dup) throw new Forbidden("that file is already on the list");
  const t = await sql<{ project_id: number; parts: TemplatePart[] }[]>`select project_id, parts from runout_templates where item_id = ${item.id}`;
  for (const x of t) {
    const p = (await projectById(sql, x.project_id))!;
    const path = await addGeneratedFile(sql, p, userId, `runout/${item.id}/${safePath(name).split("/").pop()}`, bytes);
    const d = await createDraft(sql, p, userId, [path]);
    if (!d.elems.length) {
      await discardDraft(sql, p, d.id);
      throw new Forbidden(["nothing in that file to print", ...d.warnings].join("; "));
    }
    const parts = await sql<TemplatePart[]>`select elem, qty from parts where project_id = ${p.id} and import_id = ${d.id} order by n`;
    await sql`update parts set qty = 0, from_import = import_id, import_id = null where project_id = ${p.id} and import_id = ${d.id}`;
    await sql`update imports set status = 'committed', committed_at = now() where id = ${d.id}`;
    await sql`update runout_templates set parts = ${sql.json([...x.parts, ...parts] as never)} where item_id = ${item.id} and project_id = ${p.id}`;
  }
  await sql`update runout_items set files = array_append(files, ${name}) where id = ${item.id}`;
}

export async function renameItem(sql: Sql, userId: string, itemId: number, title: string) {
  const r = await sql`update runout_items set title = ${title.trim().slice(0, 120) || "Common print"} where id = ${itemId} and owner_id = ${userId}`;
  if (!r.count) throw new NotFound("no such common print");
}

/** Take a model off the list. Pieces already queued or printed in it stay where they are. */
export async function removeItem(sql: Sql, userId: string, itemId: number) {
  const t = await sql<{ project_id: number; parts: TemplatePart[] }[]>`
    select t.project_id, t.parts from runout_templates t join runout_items i on i.id = t.item_id where i.id = ${itemId} and i.owner_id = ${userId}`;
  const r = await sql`delete from runout_items where id = ${itemId} and owner_id = ${userId}`;
  if (!r.count) throw new NotFound("no such run-out print");
  for (const x of t) {
    const elems = x.parts.map((p) => p.elem);
    await sql`
      delete from parts p where p.project_id = ${x.project_id} and p.elem in ${sql(elems.length ? elems : [""])} and p.qty = 0
        and not exists (select 1 from plate_items i where i.project_id = p.project_id and i.elem = p.elem)
        and not exists (select 1 from parts v where v.project_id = p.project_id and v.elem like p.elem || '-%')`;
  }
}

/**
 * A common print's files as they were uploaded, for downloading: each material's run-out project keeps a copy under
 * runout/<item>/, so the first one's copies serve, in upload order, under the names they came with.
 */
export async function itemFiles(sql: Sql, userId: string, itemId: number): Promise<{ title: string; files: { name: string; path: string; size: number }[] }> {
  const [item] = await sql<{ title: string; files: string[] }[]>`select title, files from runout_items where id = ${itemId} and owner_id = ${userId}`;
  if (!item) throw new NotFound("no such common print");
  const [t] = await sql<{ project_id: number }[]>`select project_id from runout_templates where item_id = ${itemId} order by project_id limit 1`;
  if (!t) throw new NotFound("that common print has no files");
  const p = (await projectById(sql, t.project_id))!;
  const rows = await sql<{ id: number; path: string }[]>`
    select id, path from project_files where project_id = ${p.id} and path like ${`runout/${itemId}/%`} order by id`;
  // The folder also holds what the importer made from each upload (a 3MF's parts as STLs). An upload is the file saved
  // under its own name, or under that name with -2, -3… when an earlier upload had the same name; it's saved before
  // anything made from it.
  const dir = projectDirs(p).files;
  const claimed = new Set<number>();
  const seen = new Set<string>();
  let after = 0;
  const files: { name: string; path: string; size: number }[] = [];
  for (const upload of item.files) {
    const want = `runout/${itemId}/${safePath(upload).split("/").pop()}`;
    const stem = want.replace(/(\.[^.]+)?$/, "");
    const ext = want.slice(stem.length);
    const row =
      rows.find((r) => !claimed.has(r.id) && r.id > after && r.path === want) ??
      rows.find((r) => !claimed.has(r.id) && r.id > after && r.path.startsWith(`${stem}-`) && r.path.endsWith(ext) && /^\d+$/.test(r.path.slice(stem.length + 1, r.path.length - ext.length)));
    if (!row) continue;
    claimed.add(row.id);
    after = row.id;
    const path = join(dir, row.path);
    if (!existsSync(path)) continue;
    // The uploaded name, kept unique inside a zip.
    const base = upload.split(/[\\/]/).pop()!;
    let name = base;
    for (let n = 2; seen.has(name.toLowerCase()); n++) name = base.replace(/(\.[^.]+)?$/, (e = "") => `-${n}${e}`);
    seen.add(name.toLowerCase());
    files.push({ name, path, size: statSync(path).size });
  }
  if (!files.length) throw new NotFound("that common print's files are missing");
  return { title: item.title, files };
}

export interface ItemEstimate {
  grams: number;
  hours: number;
  /** Every piece sliced (else estimated from the mesh, or still slicing). */
  sliced: boolean;
  /** Printers it fits on. */
  printers: number[];
}

export interface RunoutItem {
  id: number;
  title: string;
  file: string;
  createdAt: Date;
  pieces: number;
  /** The files it was made from. */
  files: string[];
  est: Partial<Record<Material, ItemEstimate>>;
}

export async function listItems(sql: Sql, userId: string): Promise<RunoutItem[]> {
  const items = await sql<{ id: number; title: string; file: string; files: string[]; createdAt: Date }[]>`
    select id, title, file, files, created_at as "createdAt" from runout_items where owner_id = ${userId} order by id`;
  const t = await sql<{ item_id: number; project_id: number; material: Material; parts: TemplatePart[] }[]>`
    select t.item_id, t.project_id, p.material, t.parts from runout_templates t join projects p on p.id = t.project_id
    where t.item_id in ${sql(items.length ? items.map((i) => i.id) : [0])}`;
  const models = new Map<number, Awaited<ReturnType<typeof projectModel>>>();
  for (const pid of new Set(t.map((x) => x.project_id))) models.set(pid, await projectModel(sql, pid));
  return items.map((i) => {
    const est: RunoutItem["est"] = {};
    let pieces = 0;
    for (const x of t.filter((x) => x.item_id === i.id)) {
      const m = models.get(x.project_id)!;
      const byElem = new Map(m.parts.map((p) => [p.elem, p]));
      const parts = x.parts.map((tp) => ({ tp, p: byElem.get(tp.elem) })).filter((a) => a.p);
      pieces = x.parts.reduce((a, tp) => a + tp.qty, 0);
      est[x.material] = {
        grams: parts.reduce((a, { tp, p }) => a + p!.est.grams * tp.qty, 0),
        hours: parts.reduce((a, { tp, p }) => a + (p!.est.seconds * tp.qty) / 3600, 0),
        sliced: parts.length === x.parts.length && parts.every(({ p }) => p!.est.source === "sliced"),
        printers: m.printers.map((pr) => pr.id).filter((id) => parts.every(({ p }) => p!.fit.on[id])),
      };
    }
    return { ...i, pieces, est };
  });
}

/** What filament an AMS spool is: its material from the tag, then the nearest colour of that material (Bambu's or the person's own). */
export async function trayFilament(sql: Sql, tray: Pick<AmsTray, "type" | "brand" | "colour">, userId: string) {
  const t = (tray.type ?? "").toUpperCase();
  const material = parseMaterial(tray.brand) ?? parseMaterial(tray.type) ?? (t.startsWith("PETG") ? "petg-hf" : t.startsWith("PLA") ? "pla-basic" : null);
  if (!material || !tray.colour) return null;
  const hex = tray.colour.slice(0, 7);
  const f = sameColour({ code: "", name: "", hex }, await materialFilaments(sql, material, { userId }));
  return f ? { material, code: f.code, name: f.name, hex: f.hex } : null;
}

/** A spool loaded on a printer, named as a filament: what the Plates page's "fits what's loaded" filter checks against. */
export interface LoadedSpool {
  filamentCode: string;
  filament: string;
  hex: string;
  /** Grams left, from the spool's tag; null when the printer can't tell. */
  grams: number | null;
  /** "AMS 1 slot 2", or "external spool". */
  where: string;
}

/** What each printer this user can see has loaded right now, by printer id. Printers that report no AMS are left out. */
export async function loadedSpools(sql: Sql, userId: string): Promise<Map<number, LoadedSpool[]>> {
  const out = new Map<number, LoadedSpool[]>();
  for (const p of await printersLive(sql, userId)) {
    const ams = p.telemetry?.ams;
    if (!ams) continue;
    const trays = [
      ...ams.units.flatMap((u, ui) => u.trays.map((t) => ({ t, where: `${ams.units.length > 1 ? `AMS ${ui + 1} ` : ""}slot ${t.slot + 1}` }))),
      ...(ams.external ? [{ t: ams.external, where: "external spool" }] : []),
    ];
    const list: LoadedSpool[] = [];
    for (const { t, where } of trays) {
      if (t.empty) continue;
      const f = await trayFilament(sql, t, userId);
      if (!f) continue;
      list.push({ filamentCode: f.code, filament: f.name, hex: f.hex, grams: t.remain !== null && t.remain >= 0 ? gramsLeft(t) : null, where });
    }
    out.set(p.id, list);
  }
  return out;
}

export interface AmsSpool {
  printerId: number;
  printer: string;
  /** "AMS 1 slot 2", or "external spool". */
  where: string;
  unit: number | null;
  slot: number | null;
  /** Null for a spool without a Bambu tag. */
  percent: number | null;
  grams: number | null;
  material: Material;
  filamentCode: string;
  filament: string;
  hex: string;
  /** At LOW_PERCENT or less. */
  low: boolean;
  /** Why it's coming out next, when it is: the printer's next plate changes material or loads another filament. */
  comingOut: string | null;
}

const gramsLeft = (t: AmsTray) => Math.round(((t.remain ?? 0) / 100) * (t.weight ?? 1000));

/** Every spool in the owner's AMS units (and external holders) Parsec can name, low ones first, and whether each is about to come out. */
export async function amsSpools(sql: Sql, userId: string): Promise<AmsSpool[]> {
  // Your own printers' spools: a printer shared with you is its owner's to load (PARSEC-P-19).
  const live = (await printersLive(sql, userId)).filter((p) => p.access === "owner" && p.telemetry?.ams);
  if (!live.length) return [];
  const sch = await schedule(sql, userId, 2);
  const common = new Set(sch.projects.filter((p) => p.runout).map((p) => p.id));
  // What the printer does next for a project: common prints queued for it don't count.
  const next = new Map(sch.printers.map((p) => [p.id, p.slots.filter((s) => !common.has(s.projectId))]));
  const out: AmsSpool[] = [];
  for (const p of live) {
    const ams = p.telemetry!.ams;
    const trays = [
      ...ams.units.flatMap((u, ui) => u.trays.map((t) => ({ t, unit: u.id, where: `${ams.units.length > 1 ? `AMS ${ui + 1} ` : ""}slot ${t.slot + 1}` }))),
      ...(ams.external ? [{ t: ams.external, unit: null as number | null, where: "external spool" }] : []),
    ];
    const loaded = new Set<string>();
    const mapped = [];
    for (const x of trays) {
      if (x.t.empty) continue;
      const f = await trayFilament(sql, x.t, userId);
      if (f) loaded.add(f.code);
      mapped.push({ ...x, f });
    }
    const slots = next.get(p.id) ?? [];
    const up = slots[0];
    for (const { t, unit, where, f } of mapped) {
      if (!f) continue;
      const known = t.remain !== null && t.remain >= 0;
      const low = known && t.remain! <= LOW_PERCENT;
      // Needed by one of the next few plates: it stays in.
      const needed = slots.slice(0, 3).some((s) => s.filamentCode === f.code);
      let comingOut: string | null = null;
      if (up && !needed) {
        if (up.materialChange || up.material !== f.material) comingOut = `${p.name} switches to ${materialName(up.material)} next, for ${up.project}`;
        else if (!loaded.has(up.filamentCode)) comingOut = `${p.name} needs ${up.filament} loaded next, for ${up.project}`;
      }
      out.push({
        printerId: p.id,
        printer: p.name,
        where,
        unit,
        slot: unit === null ? null : t.slot,
        percent: known ? t.remain! : null,
        grams: known ? gramsLeft(t) : null,
        low,
        material: f.material,
        filamentCode: f.code,
        filament: f.name,
        hex: f.hex,
        comingOut,
      });
    }
  }
  return out.sort((a, b) => Number(b.low) - Number(a.low) || Number(!!b.comingOut) - Number(!!a.comingOut) || (a.grams ?? 1e9) - (b.grams ?? 1e9));
}

/** Common-print plates still to print or printing, for the list. */
export async function runoutPlates(sql: Sql, userId: string) {
  return sql<{ id: number; slug: string; seq: number; printerId: number; printer: string; printerCode: string; status: string; filamentCode: string; filament: string; hex: string; grams: number; hours: number; pieces: number; project: string; names: string[] }[]>`
    select pl.id, pj.slug, pl.seq, pl.printer_id as "printerId", pr.name as printer, pr.code as "printerCode", pl.status, pl.filament_code as "filamentCode",
      coalesce(f.name, pl.filament_code) as filament, coalesce(f.hex, '#888888') as hex, pl.grams, pl.seconds / 3600.0 as hours, pl.pieces, pj.name as project,
      array(select distinct pa.name from plate_items i join parts pa on pa.project_id = i.project_id and pa.elem = i.elem where i.plate_id = pl.id) as names
    from plates pl join projects pj on pj.id = pl.project_id join printers pr on pr.id = pl.printer_id left join filaments f on f.code = pl.filament_code
    where pj.runout and pj.id in (${owned(sql, userId)}) and pl.status in ('queued', 'printing')
    order by pl.printer_id, pl.status = 'queued', pl.position`;
}

async function columns(sql: Sql, table: string): Promise<string[]> {
  return (await sql<{ c: string }[]>`select column_name as c from information_schema.columns where table_schema = current_schema() and table_name = ${table} order by ordinal_position`).map((r) => r.c);
}

/**
 * Print a model from the list on a printer, in a filament (the low spool's): one more of it in that filament, on a
 * plate pinned to the front of that printer's queue.
 */
export async function printFirst(sql: Sql, userId: string, input: { itemId: number; printerId: number; filamentCode: string; count?: number }) {
  const [f] = await sql<{ code: string; name: string; material: Material }[]>`select code, name, material from filaments where code = ${input.filamentCode} and (owner_id is null or owner_id = ${userId})`;
  if (!f) throw new NotFound("unknown filament");
  const [item] = await sql<{ id: number; title: string }[]>`select id, title from runout_items where id = ${input.itemId} and owner_id = ${userId}`;
  if (!item) throw new NotFound("no such run-out print");
  const [pr] = await sql<{ id: number; name: string }[]>`select id, name from printers where id = ${input.printerId} and owner_id = ${userId}`;
  if (!pr) throw new Forbidden("that printer isn't yours");
  const project = await runoutProject(sql, userId, f.material);
  const [t] = await sql<{ parts: TemplatePart[] }[]>`select parts from runout_templates where item_id = ${item.id} and project_id = ${project.id}`;
  if (!t) throw new NotFound(`${item.title} isn't set up for ${materialName(f.material)}; remove it and add it again`);
  // A printer added since the project was made joins it; a paused one is resumed, since the owner picked it.
  await sql`
    insert into project_printers (project_id, printer_id, position, paused)
    values (${project.id}, ${pr.id}, (select coalesce(max(position), -1) + 1 from project_printers where project_id = ${project.id}), false)
    on conflict (project_id, printer_id) do update set paused = false`;

  const count = Math.max(1, Math.min(10, Math.floor(input.count ?? 1)));
  const partCols = (await columns(sql, "parts")).filter((c) => !["elem", "n", "qty", "filament_code", "colour", "import_id", "from_import", "pinned"].includes(c));
  const sliceCols = (await columns(sql, "part_slices")).filter((c) => c !== "elem");
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(4243, ${project.id})`;
    for (const tp of t.parts) {
      const elem = `${tp.elem}-${f.code}`;
      const up = await tx`update parts set qty = qty + ${tp.qty * count} where project_id = ${project.id} and elem = ${elem}`;
      if (up.count) continue;
      const [src] = await tx`select 1 from parts where project_id = ${project.id} and elem = ${tp.elem}`;
      if (!src) throw new NotFound(`${item.title}'s part ${tp.elem} is gone; remove it and add it again`);
      await tx`
        insert into parts (${tx.unsafe(partCols.map((c) => `"${c}"`).join(", "))}, elem, n, qty, filament_code, colour)
        select ${tx.unsafe(partCols.map((c) => `p."${c}"`).join(", "))}, ${elem}, (select coalesce(max(n), 0) + 1 from parts where project_id = ${project.id}),
          ${tp.qty * count}, ${f.code}, ${f.name}
        from parts p where p.project_id = ${project.id} and p.elem = ${tp.elem}`;
      // Same shape, same slices: the colour doesn't change the grams or the hours.
      await tx`
        insert into part_slices (${tx.unsafe(sliceCols.map((c) => `"${c}"`).join(", "))}, elem)
        select ${tx.unsafe(sliceCols.map((c) => `s."${c}"`).join(", "))}, ${elem} from part_slices s where s.project_id = ${project.id} and s.elem = ${tp.elem}
        on conflict do nothing`;
    }
    await tx`insert into events (user_id, project_id, action, after) values (${userId}, ${project.id}, 'runout_print', ${tx.json({ item: item.id, title: item.title, printer: pr.id, filament: f.code, count })})`;
  });
  await replan(sql, project.id, userId, `run-out print: ${item.title}`);
  // Every run-out plate is pinned once it's made, so the unpinned ones are the new ones.
  const fresh = await sql<{ id: number; printer_id: number }[]>`select id, printer_id from plates where project_id = ${project.id} and status = 'queued' and not pinned order by position`;
  const out = [];
  for (const pl of fresh.reverse()) {
    if (pl.printer_id === pr.id) await setPinned(sql, project, pl.id, true, userId);
    else await movePlate(sql, project, pl.id, pr.id, "next", userId);
    out.push(pl.id);
  }
  if (!out.length) throw new Forbidden(`${item.title} didn't make a plate for ${pr.name}; it may not fit or still be slicing`);
  return { project: project.slug, plates: out.reverse(), printer: pr.name, filament: f.name, title: item.title };
}

/** Change your mind: a queued run-out plate goes, and its pieces with it. */
export async function cancelPlate(sql: Sql, userId: string, plateId: number) {
  const [pl] = await sql<{ project_id: number; status: string }[]>`
    select pl.project_id, pl.status from plates pl join projects pj on pj.id = pl.project_id
    where pl.id = ${plateId} and pj.runout and pj.id in (${owned(sql, userId)})`;
  if (!pl) throw new NotFound("no such run-out plate");
  if (pl.status !== "queued") throw new Forbidden("only a plate that hasn't started can be taken off");
  await sql.begin(async (tx) => {
    const items = await tx<{ elem: string; count: number }[]>`select elem, count from plate_items where plate_id = ${plateId}`;
    await tx`delete from plates where id = ${plateId}`;
    for (const i of items) await tx`update parts set qty = greatest(0, qty - ${i.count}) where project_id = ${pl.project_id} and elem = ${i.elem}`;
    await tx`insert into events (user_id, project_id, action, plate_id, after) values (${userId}, ${pl.project_id}, 'runout_cancel', ${plateId}, ${tx.json({ items } as never)})`;
  });
}
