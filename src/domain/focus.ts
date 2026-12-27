import type { Sql } from "../db/index.ts";

/**
 * Sticking to a colour: in each project, a printer can be given one filament to print until it's finished, so its AMS
 * can hold several rolls of it and run from one to the next (the printer's own AMS refill does the switching).
 *
 *  - The planner gives it the project's pieces in that filament first; the project's other printers leave them alone,
 *    unless a piece fits only them. Several printers can share a filament.
 *  - The shared queue prints those plates before the project's others (dispatch rule 11). Whose turn it is stays up to
 *    the owner's project order.
 *  - While the shelf covers a plate it prints, even when it can't cover the usual look-ahead, so rolls get used up.
 *  - It ends by itself when the project has no plates left in it on that printer.
 *
 * It's kept in project_printers, beside `paused`, and saved by `setProjectPrinters`.
 */

/** One-colour plates `p` of the colour their printer sticks to for their project (`pp`). */
export const IN_FOCUS = (sql: Sql) => sql`p.filament_code = pp.focus_filament and coalesce(cardinality(p.filaments), 1) = 1`;
const ACTIVE = (sql: Sql) => sql`pj.archived_at is null and not pj.setup`;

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

/**
 * Which of a project's queued plates in the colour it sticks to the shelf covers, over all its printers sticking to it.
 * `grams` is what's on the shelf less what the projects above it on the owner's list need next; what's on beds for
 * projects below it is spoken for too.
 */
export async function focusCovered(sql: Sql, ownerId: string, projectId: number, code: string, grams: number): Promise<Set<number>> {
  const rows = await sql<{ id: number; printer_id: number; grams: number; status: string }[]>`
    select p.id, p.printer_id, p.grams, p.status
    from plates p join printers pr on pr.id = p.printer_id join projects pj on pj.id = p.project_id join projects me on me.id = ${projectId}
    where pr.owner_id = ${ownerId} and p.filament_code = ${code} and coalesce(cardinality(p.filaments), 1) = 1 and ${ACTIVE(sql)}
      and ((p.status = 'printing' and (pj.rank, pj.id) >= (me.rank, me.id)) or (p.status = 'queued' and pj.id = me.id and exists (
        select 1 from project_printers pp where pp.project_id = p.project_id and pp.printer_id = p.printer_id and pp.focus_filament = ${code} and not pp.paused)))
    order by p.printer_id, p.position`;
  const onBeds = rows.filter((r) => r.status === "printing").reduce((a, r) => a + r.grams, 0);
  const queues = Map.groupBy(rows.filter((r) => r.status === "queued"), (r) => r.printer_id);
  return coveredPlates([...queues.values()], grams - onBeds);
}
