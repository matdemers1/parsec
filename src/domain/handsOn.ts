import { z } from "zod";
import type { Sql } from "../db/index.ts";

/**
 * Hands-on hours (PARSEC-T-16.8): a printer finishes a plate on its own, but someone has to clear the bed and start
 * the next one. Finish dates used to divide printing hours by an assumed busy share, as if plates started the moment
 * the last one ended, overnight included. Now the shared queues (dispatch.ts) start each plate only inside its
 * owner's hands-on hours, and a project finishes when its last plate does.
 *
 * `week[0]` is Sunday; each day is a list of [from, to) windows in minutes after local midnight, in `tz`.
 */
export interface HandsOn {
  tz: string;
  week: [number, number][][];
}

export const DEFAULT_HANDS_ON: HandsOn = { tz: "America/New_York", week: Array.from({ length: 7 }, () => [[8 * 60, 23 * 60]]) };

const validTz = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const Window = z.tuple([z.number().int().min(0).max(1440), z.number().int().min(0).max(1440)]).refine(([a, b]) => a < b, "a window ends after it starts");
export const HandsOnSchema = z.object({
  tz: z.string().max(64).refine(validTz, "unknown time zone"),
  week: z.array(z.array(Window).max(6)).length(7),
});

export async function handsOn(sql: Sql, userId: string): Promise<HandsOn> {
  const [r] = await sql<{ hands_on: HandsOn | null }[]>`select hands_on from users where id = ${userId}`;
  return r?.hands_on ?? DEFAULT_HANDS_ON;
}

export async function saveHandsOn(sql: Sql, userId: string, h: HandsOn) {
  const week = h.week.map((d) => [...d].sort((a, b) => a[0] - b[0]));
  await sql`update users set hands_on = ${sql.json({ tz: h.tz, week } as never)} where id = ${userId}`;
}

/** The earliest moment at or after `t` (ms) inside a hands-on window: when the next plate can start. */
export function nextStart(h: HandsOn): (t: number) => number {
  if (h.week.every((d) => d.length === 0)) return (t) => t;
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: h.tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
  const local = (ms: number) => {
    const p = Object.fromEntries(fmt.formatToParts(ms).map((x) => [x.type, Number(x.value)]));
    return { y: p.year, m: p.month, d: p.day, wall: Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) };
  };
  // Local wall-clock time to UTC; twice, so a guess on the wrong side of a clock change settles.
  const toUtc = (y: number, m: number, d: number, minute: number) => {
    const wall = Date.UTC(y, m - 1, d, 0, minute);
    let g = wall;
    for (let i = 0; i < 2; i++) g = wall - (local(g).wall - Math.floor(g / 1000) * 1000);
    return g;
  };
  const week = h.week.map((d) => [...d].sort((a, b) => a[0] - b[0]));
  return (t) => {
    const p = local(t);
    for (let k = 0; k <= 7; k++) {
      const day = new Date(Date.UTC(p.y, p.m - 1, p.d + k));
      const [y, m, d] = [day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate()];
      for (const [from, to] of week[day.getUTCDay()]) if (t < toUtc(y, m, d, to)) return Math.max(t, toUtc(y, m, d, from));
    }
    return t;
  };
}
