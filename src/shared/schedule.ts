/**
 * What the Schedule says about free time (PARSEC-T-40.2): the gaps between a printer's plates, the next day with
 * nothing printing, and the day that suits maintenance on every printer. Pure, so the server's tests and the page
 * read the plan the same way.
 */
const HOUR = 3600_000;
/** A gap worth showing. */
export const GAP = 12 * HOUR;

export interface Busy {
  start: number;
  end: number;
}
export interface Gap {
  from: number;
  to: number;
  /** Nothing is planned after it. */
  open: boolean;
}

const merge = (busy: Busy[]) => {
  const out: Busy[] = [];
  for (const b of [...busy].filter((x) => x.end > x.start).sort((a, c) => a.start - c.start)) {
    const last = out.at(-1);
    if (last && b.start <= last.end) last.end = Math.max(last.end, b.end);
    else out.push({ ...b });
  }
  return out;
};

/** The free stretches of `min` or longer between `from` and `until`; the one after the last thing planned is open. */
export function gaps(busy: Busy[], from: number, until: number, min = GAP): Gap[] {
  const out: Gap[] = [];
  let t = from;
  for (const b of merge(busy)) {
    if (b.end <= from) continue;
    if (b.start >= until) break;
    if (b.start - t >= min) out.push({ from: t, to: b.start, open: false });
    t = Math.max(t, b.end);
  }
  if (until - t >= min) out.push({ from: t, to: until, open: !busy.some((b) => b.start >= until) });
  return out;
}

/** Midnight to midnight of the day `away` days from `now`, where the reader is. */
export function dayAt(now: number, away: number): { from: number; to: number } {
  const d = new Date(now);
  const at = (n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
  return { from: at(away), to: at(away + 1) };
}

/** The first whole day from tomorrow on when none of the printers is busy; null when there isn't one in `days`. */
export function quietDay(printers: Busy[][], now: number, days: number): { from: number; to: number } | null {
  if (!printers.length) return null;
  for (let away = 1; away < days; away++) {
    const d = dayAt(now, away);
    if (printers.every((busy) => busy.every((b) => b.end <= d.from || b.start >= d.to))) return d;
  }
  return null;
}
