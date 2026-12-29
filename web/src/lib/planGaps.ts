import { gaps, type Busy, type Gap } from "../../../src/shared/schedule.ts";
import type { ScheduleView } from "./api.ts";

export type Lane = ScheduleView["printers"][number];

/** When a printer is taken: what's on it, what's planned, and time blocked out (PARSEC-T-40.2). */
export function busyOf(p: Lane, now: number, waiting = true): Busy[] {
  return [
    ...(p.printing ? [{ start: p.printing.startedAt ? Date.parse(p.printing.startedAt) : now, end: Math.max(now, Date.parse(p.freeAt)) }] : []),
    ...(p.outside ? [{ start: now, end: Math.max(now, Date.parse(p.freeAt)) }] : []),
    ...p.slots.filter((s) => waiting || !s.waits).map((s) => ({ start: Date.parse(s.start), end: Date.parse(s.end) })),
    ...p.blocks.map((b) => ({ start: Date.parse(b.from), end: Date.parse(b.to) })),
  ];
}

export function gapsOf(p: Lane, now: number, until: number, min?: number): Gap[] {
  const all = p.slots.length >= p.queued;
  return gaps(busyOf(p, now), now, until, min).map((g) => ({ ...g, open: g.open && all }));
}

/** "20 hours", "1 day 10 h", "2 days 18 h". */
export function long(ms: number) {
  const h = Math.floor(ms / 3600_000);
  if (h < 24) return h === 1 ? "1 hour" : `${h} hours`;
  const d = Math.floor(h / 24);
  return `${d} ${d === 1 ? "day" : "days"}${h % 24 ? ` ${h % 24} h` : ""}`;
}
