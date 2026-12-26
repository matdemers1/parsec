import type { Sql } from "../db/index.ts";
import type { PrinterProfile } from "./settings.ts";

/**
 * Sticking to a colour: in each project, a printer can be given one filament to print until it's finished, so its AMS
 * can hold several rolls of it and run from one to the next (the printer's own AMS refill does the switching).
 *
 *  - The planner gives it the project's pieces in that filament first; the project's other printers leave them alone,
 *    unless a piece fits only them. Several printers can share a filament.
 *  - The shared queue prints those plates before the owner's others (dispatch rule 11), other projects' included.
 *  - While the shelf covers a plate it prints, even when it can't cover the usual look-ahead, so rolls get used up.
 *  - It ends by itself when the project has no plates left in it on that printer.
 *
 * It's kept in project_printers, beside `paused`, and saved by `setProjectPrinters`.
 */

/** One-colour plates `p` of the colour their printer sticks to for their project (`pp`). */
export const IN_FOCUS = (sql: Sql) => sql`p.filament_code = pp.focus_filament and coalesce(cardinality(p.filaments), 1) = 1`;
const ACTIVE = (sql: Sql) => sql`pj.archived_at is null and not pj.setup`;
const LINK = (sql: Sql) => sql`project_printers pp on pp.project_id = p.project_id and pp.printer_id = p.printer_id and not pp.paused`;

/**
 * Hours other projects' plates in the colours they gave each printer take there. They print before anything of this
 * project's in another colour, so the planner counts them when it shares out the rest.
 */
export async function focusHours(sql: Sql, projectId: number, printers: PrinterProfile[]): Promise<Map<number, number>> {
  if (!printers.length) return new Map();
  const rows = await sql<{ id: number; hours: number }[]>`
    select p.printer_id as id, (sum(p.seconds) / 3600)::float as hours
    from plates p join ${LINK(sql)} join projects pj on pj.id = p.project_id
    where p.printer_id = any(${printers.map((p) => p.id)}::int[]) and p.project_id <> ${projectId} and p.status in ('queued', 'printing') and ${ACTIVE(sql)} and ${IN_FOCUS(sql)}
    group by p.printer_id`;
  return new Map(rows.map((r) => [r.id, r.hours]));
}

/** After a plate is done: a printer with none of the project's plates left in its colour goes back to the usual order. */
export async function endFocus(tx: Sql, projectId: number, printerId: number) {
  await tx`
    update project_printers pp set focus_filament = null
    where pp.project_id = ${projectId} and pp.printer_id = ${printerId} and pp.focus_filament is not null and not pp.paused and not exists (
      select 1 from plates p where p.project_id = pp.project_id and p.printer_id = pp.printer_id and p.status in ('queued', 'printing') and ${IN_FOCUS(tx)})`;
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
      and (p.status = 'printing' or (p.status = 'queued' and exists (
        select 1 from project_printers pp where pp.project_id = p.project_id and pp.printer_id = p.printer_id and pp.focus_filament = ${code} and not pp.paused)))
    order by p.printer_id, pj.rank, pj.id, p.position`;
  const onBeds = rows.filter((r) => r.status === "printing").reduce((a, r) => a + r.grams, 0);
  const queues = new Map<number, typeof rows[number][]>();
  for (const r of rows) if (r.status === "queued") queues.set(r.printer_id, [...(queues.get(r.printer_id) ?? []), r]);
  return coveredPlates([...queues.values()], onHand - onBeds);
}
