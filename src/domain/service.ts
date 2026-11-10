import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Sql } from "../db/index.ts";
import { proposeMapping, spoolsFor, type Filament } from "./colours.ts";
import { loadParts, totals, type PartView } from "./model.ts";
import { filamentSwaps, plan, type LayoutItem } from "./planner.ts";
import { getSettings, PRINTERS, type Preset, type Printer, type Settings } from "./settings.ts";

/** Everything the routes do to plates, colours and progress, in one place so routes stay thin. */

export async function seedFilaments(sql: Sql, seedDir: string) {
  const path = join(seedDir, "bambu-pla-basic.json");
  if (!existsSync(path)) return;
  const { filaments } = JSON.parse(readFileSync(path, "utf8")) as { filaments: Filament[] };
  for (const f of filaments) {
    await sql`insert into filaments (code, name, hex) values (${f.code}, ${f.name}, ${f.hex})
      on conflict (code) do update set name = excluded.name, hex = excluded.hex`;
  }
}

/** Kilograms per LEGO colour at the current settings. */
export function kgByColour(parts: PartView[]): Map<string, number> {
  const kg = new Map<string, number>();
  for (const p of parts) kg.set(p.colour, (kg.get(p.colour) ?? 0) + (p.est.grams * p.qty) / 1000);
  return kg;
}

/** Propose a mapping for colours that have none yet. Existing (owner-edited) rows are left alone. */
export async function ensureColourMap(sql: Sql, parts: PartView[]) {
  const palette = await sql<Filament[]>`select code, name, hex from filaments`;
  if (palette.length === 0) throw new Error("no filaments seeded");
  const kg = kgByColour(parts);
  const proposals = proposeMapping([...kg].map(([lego, k]) => ({ lego, kg: k })), palette);
  for (const p of proposals) {
    await sql`insert into colour_map (lego, lego_hex, auto_code, code) values (${p.lego}, ${p.legoHex}, ${p.code}, ${p.code})
      on conflict (lego) do update set lego_hex = excluded.lego_hex, auto_code = excluded.auto_code`;
  }
}

export async function colourMap(sql: Sql): Promise<Map<string, string>> {
  const rows = await sql<{ lego: string; code: string }[]>`select lego, code from colour_map`;
  return new Map(rows.map((r) => [r.lego, r.code]));
}

/**
 * Re-plan every plate that hasn't started (PARSEC-REQ-014). Printing and done plates are never touched; their
 * pieces are subtracted first, and printing plates count towards their printer's hours.
 */
export async function replan(sql: Sql, userId: string | null = null, reason = "replan") {
  const s = await getSettings(sql);
  const parts = await loadParts(sql, s);
  await ensureColourMap(sql, parts);
  const map = await colourMap(sql);
  return sql.begin(async (tx) => {
    // One planner at a time.
    await tx`select pg_advisory_xact_lock(4242)`;
    const lockedRows = await tx<{ elem: string; n: number }[]>`
      select i.elem, sum(i.count)::int as n from plate_items i join plates p on p.id = i.plate_id where p.status in ('printing', 'done') group by i.elem`;
    const locked = new Map(lockedRows.map((r) => [r.elem, r.n]));
    const printing = await tx<{ printer: Printer; seconds: number }[]>`select printer, seconds from plates where status = 'printing'`;
    const startHours: Record<Printer, number> = { x1c: 0, h2s: 0 };
    for (const p of printing) startHours[p.printer] += p.seconds / 3600;
    const removed = await tx`delete from plates where status = 'queued'`;
    const result = plan({ parts, colourMap: map, settings: s, locked, startHours });
    const seqRows = await tx<{ printer: Printer; seq: number; pos: number }[]>`
      select printer, coalesce(max(seq), 0)::int as seq, coalesce(max(position), 0)::float as pos from plates group by printer`;
    const next: Record<Printer, { seq: number; pos: number }> = { x1c: { seq: 0, pos: 0 }, h2s: { seq: 0, pos: 0 } };
    for (const r of seqRows) next[r.printer] = { seq: r.seq, pos: r.pos };
    for (const p of result.plates) {
      const n = next[p.printer];
      n.seq++;
      n.pos++;
      const [row] = await tx<{ id: number }[]>`
        insert into plates (printer, filament_code, lego_colours, preset, position, seq, scale, grams, seconds, min_page, pieces, layout)
        values (${p.printer}, ${p.filamentCode}, ${p.legoColours}, ${p.preset}, ${n.pos}, ${n.seq}, ${s.scale}, ${p.grams}, ${p.seconds}, ${p.minPage},
          ${p.layout.length}, ${tx.json(p.layout as never)})
        returning id`;
      for (const [elem, count] of p.items) await tx`insert into plate_items (plate_id, elem, count) values (${row.id}, ${elem}, ${count})`;
    }
    await tx`insert into events (user_id, action, after) values (${userId}, 'replan', ${tx.json({ reason, removed: removed.count, plates: result.plates.length, needsSplit: result.needsSplit.map((p) => p.elem) })})`;
    return { removed: removed.count, plates: result.plates.length, needsSplit: result.needsSplit.map((p) => p.elem), swaps: filamentSwaps(result.plates) };
  });
}

export interface PlateRow {
  id: number;
  printer: Printer;
  filament_code: string;
  lego_colours: string[];
  preset: Preset;
  status: "queued" | "printing" | "done";
  position: number;
  seq: number;
  scale: number;
  grams: number;
  seconds: number;
  min_page: number;
  pieces: number;
  layout: LayoutItem[];
  fail_count: number;
  started_at: Date | null;
  done_at: Date | null;
}

export type PlateAction = "start" | "done" | "failed";

export class ConflictError extends Error {}

const snapshot = (p: PlateRow) => ({ status: p.status, position: p.position, started_at: p.started_at, done_at: p.done_at, fail_count: p.fail_count });

/** Check-off (PARSEC-REQ-002). Every change goes in the event log with what it replaced, so it can be undone. */
export async function plateAction(sql: Sql, id: number, action: PlateAction, userId: string | null) {
  return sql.begin(async (tx) => {
    const [p] = await tx<PlateRow[]>`select * from plates where id = ${id} for update`;
    if (!p) throw new ConflictError("no such plate");
    const before = snapshot(p);
    if (action === "start") {
      if (p.status !== "queued") throw new ConflictError(`plate is ${p.status}`);
      const [busy] = await tx<{ id: number; seq: number }[]>`select id, seq from plates where printer = ${p.printer} and status = 'printing'`;
      if (busy) throw new ConflictError(`plate ${busy.seq} is already printing on this printer; finish or fail it first`);
      await tx`update plates set status = 'printing', started_at = now() where id = ${id}`;
    } else if (action === "done") {
      if (p.status === "done") throw new ConflictError("plate is already done");
      await tx`update plates set status = 'done', started_at = coalesce(started_at, now()), done_at = now() where id = ${id}`;
    } else {
      if (p.status !== "printing") throw new ConflictError("only a printing plate can fail");
      // Back to the front of the same queue.
      const [{ front }] = await tx<{ front: number | null }[]>`select min(position)::float as front from plates where printer = ${p.printer} and status = 'queued'`;
      await tx`update plates set status = 'queued', started_at = null, fail_count = fail_count + 1, position = ${(front ?? p.position) - 1} where id = ${id}`;
    }
    const [after] = await tx<PlateRow[]>`select * from plates where id = ${id}`;
    const [ev] = await tx<{ id: number }[]>`
      insert into events (user_id, action, plate_id, before, after) values (${userId}, ${action}, ${id}, ${tx.json(before as never)}, ${tx.json(snapshot(after) as never)}) returning id`;
    return { plate: after, eventId: ev.id };
  });
}

export const UNDO_WINDOW_MS = 10 * 60 * 1000;

export async function undo(sql: Sql, eventId: number, userId: string | null) {
  return sql.begin(async (tx) => {
    const [ev] = await tx<{ id: number; at: Date; action: string; plate_id: number | null; before: ReturnType<typeof snapshot> | null; undone_at: Date | null }[]>`
      select id, at, action, plate_id, before, undone_at from events where id = ${eventId} for update`;
    if (!ev || !ev.plate_id || !ev.before) throw new ConflictError("nothing to undo");
    if (ev.undone_at) throw new ConflictError("already undone");
    if (Date.now() - new Date(ev.at).getTime() > UNDO_WINDOW_MS) throw new ConflictError("undo is only available for 10 minutes");
    // Only the latest change to a plate can be undone, or the snapshot would overwrite later changes.
    const [later] = await tx`select 1 from events where plate_id = ${ev.plate_id} and id > ${ev.id} and undone_at is null and action <> 'undo'`;
    if (later) throw new ConflictError("a later change to this plate must be undone first");
    const b = ev.before;
    const r = await tx`update plates set status = ${b.status}, position = ${b.position}, started_at = ${b.started_at}, done_at = ${b.done_at}, fail_count = ${b.fail_count} where id = ${ev.plate_id}`;
    if (r.count === 0) throw new ConflictError("that plate was re-planned away");
    await tx`update events set undone_at = now() where id = ${ev.id}`;
    await tx`insert into events (user_id, action, plate_id, after) values (${userId}, 'undo', ${ev.plate_id}, ${tx.json({ undid: ev.id, action: ev.action })})`;
  });
}

/** Done counts per element. */
export async function printedByElem(sql: Sql): Promise<Map<string, number>> {
  const rows = await sql<{ elem: string; n: number }[]>`
    select i.elem, sum(i.count)::int as n from plate_items i join plates p on p.id = i.plate_id where p.status = 'done' group by i.elem`;
  return new Map(rows.map((r) => [r.elem, r.n]));
}

/**
 * Share of wall-clock time printers actually print, learned from done plates once there are a few (PARSEC-T-1.6).
 * Per printer: estimated hours of done plates over the hours between its first start and last finish.
 */
export async function learnedUtilisation(sql: Sql, fallback: number): Promise<{ value: number; learned: boolean }> {
  const rows = await sql<{ printer: Printer; n: number; est: number; span: number }[]>`
    select printer, count(*)::int as n, sum(seconds)::float as est,
      extract(epoch from (max(done_at) - min(started_at)))::float as span
    from plates where status = 'done' and started_at is not null group by printer`;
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

export async function overview(sql: Sql) {
  const s = await getSettings(sql);
  const parts = await loadParts(sql, s);
  const t = totals(parts);
  const printed = await printedByElem(sql);
  const map = await colourMap(sql);
  const filaments = new Map((await sql<Filament[]>`select code, name, hex from filaments`).map((f) => [f.code, f]));
  const legoHex = new Map((await sql<{ lego: string; lego_hex: string }[]>`select lego, lego_hex from colour_map`).map((r) => [r.lego, r.lego_hex]));

  let piecesDone = 0, gramsDone = 0;
  const byColour = new Map<string, { colour: string; hex: string; pieces: number; done: number; grams: number; gramsDone: number }>();
  for (const p of parts) {
    const d = Math.min(printed.get(p.elem) ?? 0, p.qty);
    piecesDone += d;
    gramsDone += d * p.est.grams;
    const c = byColour.get(p.colour) ?? { colour: p.colour, hex: legoHex.get(p.colour) ?? "#888888", pieces: 0, done: 0, grams: 0, gramsDone: 0 };
    c.pieces += p.qty;
    c.done += d;
    c.grams += p.qty * p.est.grams;
    c.gramsDone += d * p.est.grams;
    byColour.set(p.colour, c);
  }

  const remaining = await sql<{ printer: Printer; status: string; n: number; seconds: number; grams: number }[]>`
    select printer, status, count(*)::int as n, coalesce(sum(seconds), 0)::float as seconds, coalesce(sum(grams), 0)::float as grams from plates group by printer, status`;
  const printers = Object.fromEntries(
    PRINTERS.map((pr) => {
      const rows = remaining.filter((r) => r.printer === pr);
      const get = (st: string) => rows.find((r) => r.status === st) ?? { n: 0, seconds: 0, grams: 0 };
      return [pr, { name: s.beds[pr].name, queued: get("queued"), printing: get("printing"), done: get("done") }];
    }),
  ) as Record<Printer, { name: string; queued: { n: number; seconds: number; grams: number }; printing: { n: number; seconds: number; grams: number }; done: { n: number; seconds: number; grams: number } }>;
  const util = await learnedUtilisation(sql, s.utilisation);
  const remHours = Math.max(...PRINTERS.map((pr) => (printers[pr].queued.seconds + printers[pr].printing.seconds) / 3600));
  const etaDays = remHours / 24 / util.value;
  // Print order per printer: done by finish time, then printing, then the queue.
  const allPlates = await sql<{ printer: Printer; filamentCode: string }[]>`
    select printer, filament_code as "filamentCode" from plates
    order by printer, case status when 'done' then 0 when 'printing' then 1 else 2 end, done_at nulls last, position`;

  return {
    settings: s,
    totals: t,
    progress: {
      pieces: piecesDone,
      of: t.pieces,
      printable: t.printablePieces,
      percent: t.pieces ? (100 * piecesDone) / t.pieces : 0,
      gramsDone,
      gramsTotal: t.grams.mix,
    },
    eta: { days: etaDays, date: new Date(Date.now() + etaDays * 86400_000).toISOString(), utilisation: util.value, learned: util.learned, remainingPrinterHours: remHours },
    printers,
    swaps: filamentSwaps(allPlates),
    byColour: [...byColour.values()].sort((a, b) => b.grams - a.grams).map((c) => ({ ...c, filament: filaments.get(map.get(c.colour) ?? "") ?? null })),
    needsSplit: parts.filter((p) => p.fit.needsSplit).map((p) => ({ elem: p.elem, colour: p.colour, qty: p.qty, size: p.size.map((v) => v * s.scale) })),
  };
}

export async function colourReport(sql: Sql) {
  const s = await getSettings(sql);
  const parts = await loadParts(sql, s);
  const kg = kgByColour(parts);
  const rows = await sql<{ lego: string; lego_hex: string; auto_code: string; code: string; confirmed: boolean }[]>`select * from colour_map`;
  const filaments = await sql<Filament[]>`select code, name, hex from filaments order by name`;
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

export async function settingsAndParts(sql: Sql): Promise<{ s: Settings; parts: PartView[] }> {
  const s = await getSettings(sql);
  return { s, parts: await loadParts(sql, s) };
}
