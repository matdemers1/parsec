/**
 * What each printer prints next, across every project that prints on it (PARSEC-T-16.5). The owner agreed these rules
 * on 5 Dec 2026:
 *
 *  1. One queue per printer: the next plate can come from any project that prints on it and isn't paused there.
 *  2. The owner's project order is the priority (7 Dec 2026: no more high/normal/low): the top project goes first.
 *  3. (Dropped 8 Dec 2026: "stay on a material for a 24 h run". The owner's order decides when a printer changes
 *     material; the spools left over are finished with run-out prints or put away, not by holding the list back.)
 *  4. Prefer what's loaded: within the same material, a plate in the filament already on the printer goes first,
 *     up to about a spool of it (spoolGrams), so projects share swaps.
 *  5. Skip blocked plates: a plate whose filament is short waits; the printer takes the next one.
 *  6. Due dates count: a project that would finish after its due date goes ahead of the rest of the list.
 *  7. Reorder, don't re-plan: each project's plates keep their own order and printer; this only decides which
 *     project's next plate goes first.
 *  8. Someone has to start each plate (PARSEC-T-16.8): with `startable`, a plate waits for the owner's hands-on hours.
 *  9. Common prints first (PARSEC-T-14.3, 8 Dec 2026): a plate the owner asked for next (often to finish a low spool) goes before
 *     everything else on its printer, due dates included.
 * 10. A shared printer is its owner's first (PARSEC-P-19, 8 Dec 2026): projects of people it's shared with ("guests")
 *     queue after every project of the owner's, late or not; among themselves rules 2-6 apply.
 * 11. A project can have a printer stick to a colour (23 Dec 2026; chosen per project since 26 Dec, focus.ts): its plates
 *     in it go before the project's own others until none are left. Between projects rules 2, 6, 9 and 10 decide as ever
 *     (27 Dec 2026: the owner's order wins), but while it's a sticking project's turn, rule 4 doesn't break in.
 *
 * 11. A plate put off to save a trip (PARSEC-T-39.1) keeps its place and its printer waits for it.
 * 12. Nothing prints over time blocked out on a printer (PARSEC-T-40.3): a plate that would run into it waits until it's
 *     over, a long one that starts well before it too. A time with no end (`to` is Infinity) keeps the rest waiting.
 * 13. The last plate before its owner goes away is the project's longest (29 Dec 2026), so the printer works on while
 *     nobody is there. Which project it's for is decided as ever.
 *
 * Pure: it takes the queues and returns a timeline, so it can be tested without a database.
 */

export interface DPlate {
  id: number;
  seq: number;
  filamentCode: string;
  filament: string;
  hex: string;
  /** A multi-colour plate's filaments (PARSEC-T-22.5). */
  slots?: { code: string; name: string; hex: string }[] | null;
  seconds: number;
  grams: number;
  pieces: number;
  /** Its filament is short on the shelf: it waits (rule 5). */
  short: boolean;
  /** Not started before then (ms): put off to save a trip (rule 11). */
  notBefore?: number | null;
  /** When its 3MF was last taken. */
  downloadedAt?: string | null;
}

export interface Lane {
  projectId: number;
  slug: string;
  project: string;
  /** Would finish after its due date (rule 6). */
  late: boolean;
  /** Its place in the owner's project list (rule 2): lower goes first. */
  rank: number;
  /** Run-out prints (rule 9): ahead of every other lane. */
  first?: boolean;
  /** A project of someone the printer is shared with (rule 10): after all of the owner's. */
  guest?: boolean;
  /** The filament the printer sticks to for this project until it's finished (rule 11). */
  focus?: string | null;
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
  /** The earliest a plate can start at or after a moment (hands-on hours); every moment when left out. */
  startable?: (t: number) => number;
  /** Times the printer's owner is away (rule 13), in ms; `startable` already keeps starts out of them. */
  away?: { from: number; to: number }[];
  /** Times nothing may print (rule 12), in ms. */
  blocked?: { from: number; to: number }[];
  /**
   * After every plate that can print, go on with the ones waiting for filament, as if it had arrived: what a finish
   * date has to count (PARSEC-T-38.4).
   */
  countWaiting?: boolean;
}

export type Why = "due date" | "order" | "loaded" | "common print" | "focus" | "away";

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
  /** Only prints once its filament is on the shelf (`countWaiting`). */
  waits?: boolean;
}

export function dispatch(input: DispatchInput): { slots: Slot[]; waiting: { plate: DPlate; projectId: number; slug: string; project: string }[] } {
  // Rule 11: a plate of only the project's colour for this printer (a multi-colour plate still needs the others loaded).
  const inFocus = (l: Lane, p: DPlate) => !!l.focus && p.filamentCode === l.focus && (p.slots?.length ?? 1) < 2;
  const ordered = (l: Lane): Lane => (l.focus && !l.first ? { ...l, plates: [...l.plates.filter((p) => inFocus(l, p)), ...l.plates.filter((p) => !inFocus(l, p))] } : l);
  const queue = (ls: Lane[]) => ls.map(ordered).map((l) => ({ l, i: 0, eff: l.first ? -1 : (l.guest ? 2 : 0) + (l.late ? 0 : 1) }));
  let lanes = queue(input.lanes);
  let waits = false;
  const head = (h: (typeof lanes)[number]) => {
    while (h.i < h.l.plates.length && h.l.plates[h.i].short) h.i++;
    return h.l.plates[h.i];
  };
  const slots: Slot[] = [];
  let t = input.startAt;
  let filament = input.loadedFilament;
  let material = input.loadedMaterial;
  let filamentRun = 0; // grams of the current filament
  const startFor = (ready: number, takes: number) => {
    for (;;) {
      const start = input.startable ? input.startable(ready) : ready;
      const inWay = input.blocked?.find((b) => start < b.to && start + takes > b.from);
      if (!inWay) return start;
      ready = inWay.to;
    }
  };
  /** Rule 13: what to start instead of `plate` at `start`, when whoever starts them is gone before the next one could. */
  const longest = (h: (typeof lanes)[number], plate: DPlate, start: number): DPlate => {
    const next = startFor(start + plate.seconds * 1000, 0);
    if (h.l.first || !input.away?.some((a) => start < a.from && next >= a.to)) return plate;
    const sticks = inFocus(h.l, plate);
    return h.l.plates
      .slice(h.i)
      .filter((p) => !p.short && (p.notBefore ?? 0) <= start && (!sticks || inFocus(h.l, p)) && startFor(start, p.seconds * 1000) === start)
      .reduce((a, b) => (b.seconds > a.seconds ? b : a), plate);
  };
  const until = input.startAt + input.horizonHours * 3600_000;
  while (slots.length < input.maxPlates && t < until) {
    const cands = lanes.filter((h) => head(h));
    if (!cands.length) {
      if (waits || !input.countWaiting) break;
      waits = true;
      lanes = queue(input.lanes.map((l) => ({ ...l, plates: l.plates.filter((p) => p.short).map((p) => ({ ...p, short: false })) })));
      continue;
    }
    const level = Math.min(...cands.map((h) => h.eff));
    const tier = cands.filter((h) => h.eff === level).sort((a, b) => a.l.rank - b.l.rank || a.l.projectId - b.l.projectId);
    let pick = tier[0];
    let why: Why = pick.l.first ? "common print" : pick.l.late && tier.length < cands.length ? "due date" : "order";
    // Rule 4: prefer the filament already loaded, up to about a spool of it.
    const next = head(pick);
    if (!pick.l.first && inFocus(pick.l, next)) {
      if (why === "order") why = "focus";
    } else if (!pick.l.first && filament && next.filamentCode !== filament && filamentRun < input.spoolGrams) {
      const loaded = tier.find((h) => h.l.material === pick.l.material && head(h).filamentCode === filament);
      if (loaded) {
        pick = loaded;
        why = "loaded";
      }
    }
    const first = head(pick);
    const start = startFor(Math.max(t, first.notBefore ?? 0), first.seconds * 1000);
    if (start >= until) break;
    const plate = longest(pick, first, start);
    if (plate !== first) {
      why = "away";
      pick.l = { ...pick.l, plates: [...pick.l.plates.slice(0, pick.i), plate, ...pick.l.plates.slice(pick.i).filter((p) => p !== plate)] };
    }
    pick.i++;
    const swap = filament !== null && plate.filamentCode !== filament;
    const materialChange = material !== null && pick.l.material !== material;
    if (swap) filamentRun = 0;
    const end = start + plate.seconds * 1000;
    slots.push({ plate, projectId: pick.l.projectId, slug: pick.l.slug, project: pick.l.project, material: pick.l.material, start, end, swap, materialChange, why, ...(waits ? { waits } : {}) });
    t = end;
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
