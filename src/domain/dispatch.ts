/**
 * What each printer prints next, across every project that prints on it (PARSEC-T-16.5). The owner agreed these rules
 * on 5 Dec 2026:
 *
 *  1. One queue per printer: the next plate can come from any project that prints on it and isn't paused there.
 *  2. Priority first (high, normal, low); within a level, the owner's project order decides.
 *  3. Batch by material: once on PLA (or PETG), stay on it for a run (RUN_MIN_HOURS of printing) before switching,
 *     so a printer doesn't swing between PLA and PETG every few plates.
 *  4. Prefer what's loaded: within the same priority level and material, a plate in the filament already on the
 *     printer goes first, up to about a spool of it (spoolGrams), so equal-priority projects share swaps.
 *  5. Skip blocked plates: a plate whose filament is short waits; the printer takes the next one.
 *  6. Due dates count: a project that would finish after its due date counts as high priority.
 *  7. Reorder, don't re-plan: each project's plates keep their own order and printer; this only decides which
 *     project's next plate goes first.
 *  8. Someone has to start each plate (PARSEC-T-16.8): with `startable`, a plate waits for the owner's hands-on hours.
 *
 * Pure: it takes the queues and returns a timeline, so it can be tested without a database.
 */

export type Priority = "low" | "normal" | "high";

export interface DPlate {
  id: number;
  seq: number;
  filamentCode: string;
  filament: string;
  hex: string;
  seconds: number;
  grams: number;
  pieces: number;
  /** Its filament is short on the shelf: it waits (rule 5). */
  short: boolean;
}

export interface Lane {
  projectId: number;
  slug: string;
  project: string;
  priority: Priority;
  /** Would finish after its due date (rule 6). */
  late: boolean;
  rank: number;
  material: string;
  /** The project's own queue on this printer, in its order. */
  plates: DPlate[];
}

export interface DispatchInput {
  /** When the printer is free (ms since epoch): now, or when its current plate ends. */
  startAt: number;
  loadedFilament: string | null;
  loadedMaterial: string | null;
  lanes: Lane[];
  horizonHours: number;
  maxPlates: number;
  spoolGrams: number;
  runMinHours: number;
  /** The earliest a plate can start at or after a moment (hands-on hours); every moment when left out. */
  startable?: (t: number) => number;
}

export type Why = "priority" | "due date" | "order" | "material run" | "loaded";

export interface Slot {
  plate: DPlate;
  projectId: number;
  slug: string;
  project: string;
  material: string;
  start: number;
  end: number;
  /** A different filament from the plate before (or what's loaded). */
  swap: boolean;
  /** A different material: clean the plate, load the other spools. */
  materialChange: boolean;
  why: Why;
}

export const RUN_MIN_HOURS = 24;
export const PRIORITY_RANK: Record<Priority, number> = { high: 0, normal: 1, low: 2 };

export function dispatch(input: DispatchInput): { slots: Slot[]; waiting: { plate: DPlate; projectId: number; slug: string; project: string }[] } {
  const lanes = input.lanes.map((l) => ({ l, i: 0, eff: l.late ? 0 : PRIORITY_RANK[l.priority] }));
  const head = (h: (typeof lanes)[number]) => {
    while (h.i < h.l.plates.length && h.l.plates[h.i].short) h.i++;
    return h.l.plates[h.i];
  };
  const slots: Slot[] = [];
  let t = input.startAt;
  let filament = input.loadedFilament;
  let material = input.loadedMaterial;
  let materialRun = 0; // hours on the current material
  let filamentRun = 0; // grams of the current filament
  const until = input.startAt + input.horizonHours * 3600_000;
  while (slots.length < input.maxPlates && t < until) {
    const cands = lanes.filter((h) => head(h));
    if (!cands.length) break;
    const level = Math.min(...cands.map((h) => h.eff));
    const tier = cands.filter((h) => h.eff === level).sort((a, b) => a.l.rank - b.l.rank || a.l.projectId - b.l.projectId);
    let pick = tier[0];
    let why: Why = tier.length < cands.length ? (pick.l.late && PRIORITY_RANK[pick.l.priority] > 0 ? "due date" : "priority") : "order";
    // Rule 3: stay on the current material for a run before switching.
    if (material && pick.l.material !== material && materialRun < input.runMinHours) {
      const same = tier.find((h) => h.l.material === material);
      if (same) {
        pick = same;
        why = "material run";
      }
    }
    // Rule 4: prefer the filament already loaded, up to about a spool of it.
    const next = head(pick);
    if (filament && next.filamentCode !== filament && filamentRun < input.spoolGrams) {
      const loaded = tier.find((h) => h.l.material === pick.l.material && head(h).filamentCode === filament);
      if (loaded) {
        pick = loaded;
        why = "loaded";
      }
    }
    const plate = head(pick);
    const start = input.startable ? input.startable(t) : t;
    if (start >= until) break;
    pick.i++;
    const swap = filament !== null && plate.filamentCode !== filament;
    const materialChange = material !== null && pick.l.material !== material;
    if (materialChange) materialRun = 0;
    if (swap) filamentRun = 0;
    const end = start + plate.seconds * 1000;
    slots.push({ plate, projectId: pick.l.projectId, slug: pick.l.slug, project: pick.l.project, material: pick.l.material, start, end, swap, materialChange, why });
    t = end;
    materialRun += plate.seconds / 3600;
    filamentRun += plate.grams;
    filament = plate.filamentCode;
    material = pick.l.material;
  }
  // Plates held back for filament: the first few of each project, so the page can say what's waiting.
  const waiting = input.lanes.flatMap((l) =>
    l.plates
      .filter((p) => p.short)
      .slice(0, 3)
      .map((plate) => ({ plate, projectId: l.projectId, slug: l.slug, project: l.project })),
  );
  return { slots, waiting };
}
