import type { Sql } from "../db/index.ts";
import { NotFound } from "./projects.ts";
import type { PrinterProfile } from "./settings.ts";
import { shelfReport } from "./shelf.ts";

/**
 * Sticking to a colour: a printer can be given one filament to print until it's finished, so its AMS can hold several
 * rolls of it and run from one to the next (the printer's own AMS refill does the switching).
 *
 *  - The planner gives it every project's pieces in that filament first; the other printers leave them alone, unless a
 *    piece fits only them. Several printers can share a filament.
 *  - The shared queue prints those plates before the owner's others (dispatch rule 11).
 *  - While the shelf covers a plate it prints, even when it can't cover the usual look-ahead, so rolls get used up.
 *  - It ends by itself when the printer has no plates left in it.
 */

/** One-colour plates of a printer's own colour. */
const IN_FOCUS = (sql: Sql) => sql`p.filament_code = pr.focus_filament and coalesce(cardinality(p.filaments), 1) = 1`;
const ACTIVE = (sql: Sql) => sql`pj.archived_at is null and not pj.setup`;

/**
 * Hours other projects' plates in each printer's colour take there. They print before anything of this project's in
 * another colour, so the planner counts them when it shares out the rest.
 */
export async function focusHours(sql: Sql, projectId: number, printers: PrinterProfile[]): Promise<Map<number, number>> {
  const ids = printers.filter((p) => p.focus).map((p) => p.id);
  if (!ids.length) return new Map();
  const rows = await sql<{ id: number; hours: number }[]>`
    select pr.id, (sum(p.seconds) / 3600)::float as hours
    from printers pr join plates p on p.printer_id = pr.id join projects pj on pj.id = p.project_id
    where pr.id = any(${ids}::int[]) and p.project_id <> ${projectId} and p.status in ('queued', 'printing') and ${ACTIVE(sql)} and ${IN_FOCUS(sql)}
    group by pr.id`;
  return new Map(rows.map((r) => [r.id, r.hours]));
}

/** After a plate is done: a printer with no plates left in its colour goes back to the usual order. */
export async function endFocus(tx: Sql, printerId: number) {
  await tx`
    update printers pr set focus_filament = null where pr.id = ${printerId} and pr.focus_filament is not null and not exists (
      select 1 from plates p join projects pj on pj.id = p.project_id
      where p.printer_id = pr.id and p.status in ('queued', 'printing') and ${ACTIVE(tx)} and ${IN_FOCUS(tx)})`;
}

/**
 * The plates `grams` of filament covers, when printers sharing it take turns: each one's plates in order, a plate a
 * turn. One too big for what's left is passed over for a smaller one, so rolls get used up.
 */
export function coveredPlates(queues: { id: number; grams: number }[][], grams: number): Set<number> {
  const out = new Set<number>();
  let left = grams;
  for (let turn = 0; queues.some((q) => turn < q.length); turn++)
    for (const q of queues) {
      const p = q[turn];
      if (!p || p.grams > left) continue;
      left -= p.grams;
      out.add(p.id);
    }
  return out;
}

/** Which queued plates of a colour the owner's shelf (`onHand` grams) covers, over all their printers sticking to it. */
export async function focusCovered(sql: Sql, ownerId: string, code: string, onHand: number): Promise<Set<number>> {
  const rows = await sql<{ id: number; printer_id: number; grams: number; status: string }[]>`
    select p.id, p.printer_id, p.grams, p.status
    from plates p join printers pr on pr.id = p.printer_id join projects pj on pj.id = p.project_id
    where pr.owner_id = ${ownerId} and p.filament_code = ${code} and coalesce(cardinality(p.filaments), 1) = 1 and ${ACTIVE(sql)}
      and (p.status = 'printing' or (p.status = 'queued' and pr.focus_filament = ${code}
        and not exists (select 1 from project_printers pp where pp.project_id = pj.id and pp.printer_id = pr.id and pp.paused)))
    order by p.printer_id, pj.rank, pj.id, p.position`;
  const onBeds = rows.filter((r) => r.status === "printing").reduce((a, r) => a + r.grams, 0);
  const queues = new Map<number, typeof rows[number][]>();
  for (const r of rows) if (r.status === "queued") queues.set(r.printer_id, [...(queues.get(r.printer_id) ?? []), r]);
  return coveredPlates([...queues.values()], onHand - onBeds);
}

/** Your printers with the colour each sticks to and what's left of it there, and the colours your queued plates need. */
export async function focusView(sql: Sql, userId: string) {
  const printers = await sql<{ id: number; name: string; model: string; focus: string | null; plates: number; grams: number }[]>`
    select pr.id, pr.name, pr.model, pr.focus_filament as focus, count(pj.id)::int as plates, coalesce(sum(p.grams) filter (where pj.id is not null), 0)::float as grams
    from printers pr
      left join plates p on p.printer_id = pr.id and p.status in ('queued', 'printing') and ${IN_FOCUS(sql)}
      left join projects pj on pj.id = p.project_id and ${ACTIVE(sql)}
    where pr.owner_id = ${userId} group by pr.id order by pr.id`;
  const set = new Set(printers.map((p) => p.focus));
  const colours = (await shelfReport(sql, userId))
    .filter((c) => c.needAll > 0 || set.has(c.code))
    .map((c) => ({ code: c.code, name: c.name, hex: c.hex, material: c.material, needGrams: c.needAll, onHand: c.onHand, tracked: c.spools > 0 }))
    .sort((a, b) => b.needGrams - a.needGrams);
  return { printers, colours };
}

/** Save which colour each printer sticks to. Returns the projects to re-plan: active ones with plates queued, on a printer that changed. */
export async function setFocus(sql: Sql, userId: string, want: { id: number; code: string | null }[]): Promise<{ changed: number[]; projects: number[] }> {
  return sql.begin(async (tx) => {
    const changed: number[] = [];
    for (const w of want) {
      const [p] = await tx<{ focus: string | null }[]>`select focus_filament as focus from printers where id = ${w.id} and owner_id = ${userId} for update`;
      if (!p) throw new NotFound("no such printer");
      if (p.focus === w.code) continue;
      if (w.code !== null) {
        const [f] = await tx`select 1 from filaments where code = ${w.code} and (owner_id is null or owner_id = ${userId})`;
        if (!f) throw new NotFound("no such filament");
      }
      await tx`update printers set focus_filament = ${w.code} where id = ${w.id}`;
      changed.push(w.id);
    }
    const projects = changed.length
      ? await tx<{ id: number }[]>`
          select pj.id from projects pj where ${ACTIVE(tx as unknown as Sql)}
            and exists (select 1 from project_printers pp where pp.project_id = pj.id and pp.printer_id = any(${changed}::int[]) and not pp.paused)
            and exists (select 1 from plates p where p.project_id = pj.id and p.status = 'queued')
          order by pj.rank, pj.id`
      : [];
    return { changed, projects: projects.map((r) => r.id) };
  });
}
