/**
 * The bar at the top of a project (PARSEC-T-41.1): what's printed on the left, then the time until it's all done, with
 * a marker where each plate finishes. A big project has quarter marks instead, and a spool where a filament runs out.
 * Pure, so the server's tests and the page lay it out the same way.
 */

export interface RoadPlate {
  id: number;
  seq: number;
  printerId: number;
  status: "printing" | "queued";
  /** When it's planned to start and be done; null when nothing plans it (its printer is paused for this project). */
  start: string | null;
  end: string | null;
  /** Its filament isn't here: it prints once it is. */
  waits: boolean;
  pieces: number;
  /** Its filaments' codes. */
  filaments: string[];
  /** The parts on it. */
  parts: string[];
  /** Other projects' plates its printer does first, since this project's plate before it. Left out when there are none. */
  after?: Ahead[];
}

/** Plates of one other project ahead of a plate, and why they go first. */
export interface Ahead {
  /** Null when whoever is looking can't see that project. */
  project: string | null;
  plates: number;
  why: "order" | "due date" | "loaded" | "common print";
}

/** Why a plate waits, in a sentence: "Waits for 3 plates from Lamp, higher in the project order, and 1 …". */
export function waitsFor(after: Ahead[]) {
  const why = { order: "higher in the project order", "due date": "which would miss its due date", loaded: "in the filament already loaded", "common print": "asked for next" };
  const each = after.map((a) => `${a.plates} ${a.plates === 1 ? "plate" : "plates"} from ${a.project ?? "another project"}, ${why[a.why]}`);
  return `Waits for ${each.length < 3 ? each.join(", and ") : `${each.slice(0, -1).join("; ")}; and ${each.at(-1)}`}.`;
}

/** A filament the shelf can't cover to the end of the project. */
export interface RunOut {
  code: string;
  name: string;
  hex: string;
  /** The start of the first plate there isn't enough for, if the rest were all here. */
  at: string;
  /** What this project still needs of it, what's on the shelf, and what has to be bought for this project. */
  need: number;
  onHand: number;
  short: number;
}

/** GET /api/p/:slug/road */
export interface Road {
  now: string;
  /** When the last plate is done, or null with nothing left (or nothing planned). */
  finish: string | null;
  /** The finish counts plates whose filament isn't here yet. */
  needsFilament: boolean;
  /** Plates wait for this printer, and nobody has said when it's back: the finish leaves them out. */
  needsPrinter: string | null;
  pieces: number;
  of: number;
  /** Plates done. */
  done: number;
  plates: RoadPlate[];
  runsOut: RunOut[];
}

/** Up to this many plates left get a marker each. */
export const EACH = 12;

/** Along the bar, 0 to 1: the printed share first, then time from now to the finish. */
export function along(road: Pick<Road, "now" | "finish" | "pieces" | "of">, at: string | null) {
  const from = road.of ? road.pieces / road.of : 0;
  if (!at || !road.finish) return from;
  const now = Date.parse(road.now), span = Date.parse(road.finish) - now;
  return from + (1 - from) * (span > 0 ? Math.min(1, Math.max(0, (Date.parse(at) - now) / span)) : 1);
}

export type Milestone = "quarter" | "half" | "three" | "done";
export interface Mark {
  x: number;
  at: string;
  /** The plates done here, or the milestone it is. */
  plates: RoadPlate[];
  milestone: Milestone | null;
}

/** What to mark on the bar, left to right: each plate, or the quarters still ahead and the finish. */
export function marks(road: Road): Mark[] {
  const plates = road.plates.filter((p) => p.end).sort((a, b) => a.end!.localeCompare(b.end!) || a.id - b.id);
  if (!plates.length) return [];
  if (plates.length <= EACH) return plates.map((p) => ({ x: along(road, p.end), at: p.end!, plates: [p], milestone: null }));
  const out: Mark[] = [];
  let n = road.pieces;
  for (const p of plates) {
    const was = n;
    n += p.pieces;
    for (const [m, share] of [["quarter", 0.25], ["half", 0.5], ["three", 0.75]] as const)
      if (was < road.of * share && n >= road.of * share) out.push({ x: along(road, p.end), at: p.end!, plates: [p], milestone: m });
  }
  // Pieces too big to print keep a project short of its own count: the last plate is still the end of it.
  out.push({ x: 1, at: road.finish!, plates: [plates.at(-1)!], milestone: "done" });
  return out;
}

export interface Placed<T> {
  items: T[];
  /** Its middle, in pixels. */
  px: number;
  /** Its label's left edge, and how the words sit in it. */
  left: number;
  width: number;
  align: "left" | "center" | "right";
}

/**
 * Where things go on a bar `width` pixels wide so that no two labels overlap: ones too close together share a place, at
 * the last of them. `r` is half a marker, `label` a label's width, `from` where the printed part ends (pixels).
 */
export function place<T extends { x: number }>(items: T[], width: number, { r, label, from = -Infinity }: { r: number; label: number; from?: number }): Placed<T>[] {
  const w = Math.min(label, width);
  const at = (x: number, group: T[]): Placed<T> => {
    const px = Math.min(width - r, Math.max(r, from + 2 * r + 2, x));
    const left = Math.min(width - w, Math.max(0, px - w / 2));
    return { items: group, px, left, width: w, align: left < px - w / 2 - 0.5 ? "right" : left > px - w / 2 + 0.5 ? "left" : "center" };
  };
  const out: Placed<T>[] = [];
  for (const it of items.map((it, i) => ({ it, i })).sort((a, b) => b.it.x - a.it.x || b.i - a.i).map((x) => x.it)) {
    const last = out.at(-1);
    const me = at(it.x * width, [it]);
    if (last && me.left + me.width > last.left) last.items.unshift(it);
    else out.push(me);
  }
  return out.reverse();
}

/** The stretches of the bar some plates cover, joined where they touch. `gap`: how close counts as touching (0 to 1). */
export function stretches(road: Road, ids: ReadonlySet<number>, gap = 0.004): [number, number][] {
  const list = road.plates
    .filter((p) => ids.has(p.id) && p.start && p.end)
    .map((p): [number, number] => [along(road, p.start), along(road, p.end)])
    .sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const [a, b] of list) {
    const last = out.at(-1);
    if (last && a - last[1] <= gap) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/**
 * When each filament runs out: plates take from the shelf in the order they print, every project's of the same owner,
 * and it's the first of this project's that finds too little. `uses` is each plate's grams of each filament.
 */
export function runsOut(slots: { at: string; mine: boolean; uses: { code: string; grams: number }[] }[], shelf: ReadonlyMap<string, number>): Map<string, { at: string; short: number }> {
  const left = new Map(shelf);
  const out = new Map<string, { at: string; short: number }>();
  for (const s of [...slots].sort((a, b) => a.at.localeCompare(b.at)))
    for (const u of s.uses) {
      if (!left.has(u.code)) continue;
      const had = left.get(u.code)!;
      left.set(u.code, had - u.grams);
      if (!s.mine || had - u.grams >= 0) continue;
      const e = out.get(u.code) ?? { at: s.at, short: 0 };
      e.short += Math.min(u.grams, u.grams - had);
      out.set(u.code, e);
    }
  return out;
}
