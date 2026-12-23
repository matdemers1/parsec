import type { Sql } from "../db/index.ts";

/** How long a printer's prints take against their plans: 1.06 is 6% longer. */
export interface Pace {
  factor: number;
  /** Prints it's worked out from. */
  prints: number;
}

/** Fewer prints than this say nothing about a printer yet. */
export const PACE_MIN = 8;
const LATEST = 40;

/** The middle of what the prints took against their plans, held to where a slicer can plausibly be wrong. */
export function paceFrom(ratios: number[]): Pace | null {
  if (ratios.length < PACE_MIN) return null;
  const s = [...ratios].sort((a, b) => a - b), m = s.length >> 1;
  const mid = s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  return { factor: Math.round(Math.min(1.5, Math.max(0.75, mid)) * 1000) / 1000, prints: ratios.length };
}

/**
 * Each printer's pace, from its latest finished prints whose start and end were both seen (PARSEC-T-45.1). Finish
 * times are the plan times this. A printer with too few isn't in it: its plans are taken as they are.
 */
export async function paces(sql: Sql, printerIds: number[]): Promise<Map<number, Pace>> {
  if (!printerIds.length) return new Map();
  const rows = await sql<{ id: number; ratios: number[] }[]>`
    select x.printer_id as id, array_agg(x.ratio) as ratios from (
      select j.printer_id, extract(epoch from j.ended_at - j.started_at)::float / p.seconds as ratio,
        row_number() over (partition by j.printer_id order by j.started_at desc) as n
      from printer_jobs j join plates p on p.id = j.plate_id
      where j.printer_id = any(${printerIds}::int[]) and j.source = 'watcher' and j.result = 'finished' and j.ended_at is not null
        and not coalesce(j.ended_inferred, false) and p.seconds >= 600 and j.started_at > now() - interval '1 year') x
    where x.n <= ${LATEST} group by x.printer_id`;
  return new Map(rows.flatMap((r) => ((p) => (p ? [[r.id, p] as const] : []))(paceFrom(r.ratios))));
}
