import type { Sql } from "../db/index.ts";

/**
 * Per-project filament stock (PARSEC-REQ-006), as it was before the shelf (P-14): the latest count, plus spools added
 * since, minus the grams of plates finished since. Kept to offer each user's starting counts for their shelf.
 */

/** How many upcoming plates of a filament the shortfall warning looks at. */
export const WARN_PLATES = 8;

export interface StockRow {
  code: string;
  name: string;
  hex: string;
  tracked: boolean;
  onHand: number;
  usedSinceCount: number;
  needNext: number;
  nextPlates: number;
  needAll: number;
  short: boolean;
}

export async function stockReport(sql: Sql, projectId: number): Promise<StockRow[]> {
  const fil = await sql<{ code: string; name: string; hex: string }[]>`
    select distinct f.code, f.name, f.hex from filaments f
    where f.code in (select code from colour_map where project_id = ${projectId})
      or f.code in (select code from stock_moves where project_id = ${projectId})
      or f.code in (select filament_code from plates where project_id = ${projectId})
    order by f.name`;
  const moves = await sql<{ code: string; at: Date; kind: "count" | "add"; grams: number }[]>`
    select code, at, kind, grams from stock_moves where project_id = ${projectId} order by at, id`;
  const done = await sql<{ code: string; done_at: Date; grams: number }[]>`
    select filament_code as code, done_at, grams from plates where project_id = ${projectId} and status = 'done' and done_at is not null`;
  // Upcoming per filament: what's printing now, then the queue (every printer, front first).
  const upcoming = await sql<{ code: string; grams: number; status: string }[]>`
    select filament_code as code, grams, status from plates where project_id = ${projectId} and status in ('printing', 'queued')
    order by case status when 'printing' then 0 else 1 end, position`;
  return fil.map((f) => {
    const mine = moves.filter((m) => m.code === f.code);
    const lastCount = [...mine].reverse().find((m) => m.kind === "count");
    // With no count yet, tracking starts at the first spool added.
    const since = lastCount?.at ?? mine[0]?.at ?? null;
    let onHand = 0, used = 0;
    if (since) {
      onHand = (lastCount?.grams ?? 0) + mine.filter((m) => m.kind === "add" && m.at >= since && m !== lastCount).reduce((a, m) => a + m.grams, 0);
      used = done.filter((d) => d.code === f.code && d.done_at > since).reduce((a, d) => a + d.grams, 0);
      onHand -= used;
    }
    const up = upcoming.filter((u) => u.code === f.code);
    const next = up.slice(0, WARN_PLATES);
    const needNext = next.reduce((a, u) => a + u.grams, 0);
    return {
      ...f,
      tracked: since !== null,
      onHand,
      usedSinceCount: used,
      needNext,
      nextPlates: next.length,
      needAll: up.reduce((a, u) => a + u.grams, 0),
      short: since !== null && needNext > onHand,
    };
  });
}
