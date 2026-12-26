import { rectPoly, type Poly } from "../shared/geom.ts";
import { RasterNest } from "./nest.ts";
import { centredBlock, MaxRects } from "./pack.ts";
import { orientationFor } from "./fit.ts";
import type { PartView } from "./model.ts";
import { centres, centreX, fitBed, outside, reachOf, towerSpot, type Preset, type PrinterProfile, type Settings, type Span } from "./settings.ts";
import type { Down } from "./stl.ts";

/**
 * The plate planner (PARSEC-REQ-014, PARSEC-T-7.3). Walks pieces in build order (booklet page, or step order); each plate is one filament and one preset,
 * filled with pieces of that group needed within `lookaheadPages` of the plate's first piece, packed onto the
 * printer's bed, up to `targetPlateHours`. Each plate goes to whichever printer that takes its first piece has the
 * fewest queued hours (ties: the project's first printer), so a part only one printer takes goes there. Parts
 * that fit no printer are held out ('needs split').
 *
 * Colour runs (`colourRuns`, PARSEC-T-7.5): swapping filament is the slow, fiddly part of running a printer, so each
 * printer works through about a spool (`spoolGrams`) of one filament before it changes. The printer with the fewest
 * queued hours takes the next plate; while its current run is short of a spool, that plate is the earliest-needed
 * piece in the run's filament, from anywhere in the build, and fills with that filament across steps. When the spool's
 * worth is done (or the filament runs out) the next run starts with whatever the build needs soonest. A printer's
 * first run carries on with the filament it has loaded (`loaded`). Kit groups still print in turn.
 *
 * Like parts together (`likeParts`): a plate starts with the part the build needs next and takes every piece of it, from
 * the whole build, carrying on to the next plates until that part is done. Room left on its last plate goes to the next
 * parts of the same filament and preset the build needs (from anywhere in it, so plates stay full), all of each; one
 * that runs out of room carries on at the start of the next plate. So every part prints in one stretch of consecutive
 * plates, and parts start in build order.
 *
 * Own plates (`soloMin`, with like parts together): a part with at least this many pieces to print (in its kit group)
 * keeps its plates to itself: it takes no other parts and is never used to fill another part's plate. Smaller parts
 * still share. 1 is one part per plate, always; 0 is off.
 *
 * A printer that sticks to a colour for the project (`printer.focus`, focus.ts) takes that colour's pieces first, from anywhere in the
 * build and any kit group, whatever the spool length. The other printers leave them alone, unless a piece fits only
 * them. Printers with none left, and printers with no colour, share out the rest as usual.
 */

export interface LayoutItem {
  elem: string;
  /** Centre of the piece on the bed, mm, Bambu plate coordinates (origin front-left). */
  x: number;
  y: number;
  /** Footprint and height as placed (after rotation). */
  w: number;
  d: number;
  h: number;
  /** Degrees about Z (counter-clockwise from above) after resting on `down`: 0 or 90 from the box packer, any quarter
   * turn from the outline nester, anything from the plate editor. */
  rot: number;
  down: Down;
}

export interface PlannedPlate {
  printerId: number;
  filamentCode: string;
  /** A multi-colour plate's filaments in slot order, slot 1 = filamentCode (PARSEC-T-22.5), and the grams of each. */
  filaments?: string[];
  filamentGrams?: number[] | null;
  legoColours: string[];
  preset: Preset;
  grams: number;
  seconds: number;
  minPage: number;
  layout: LayoutItem[];
  items: Map<string, number>;
}

export interface PlanInput {
  parts: PartView[];
  /** LEGO colour -> filament code. */
  colourMap: Map<string, string>;
  settings: Settings;
  /** The project's printers, in order. Part fits were computed against these. */
  printers: PrinterProfile[];
  /** Pieces already on printing or done plates: never planned again. */
  locked: Map<string, number>;
  /** Hours already committed per printer id (printing plates). */
  startHours?: Map<number, number>;
  /** Filament code each printer has loaded when this plan's plates start (colour runs). */
  loaded?: Map<number, string>;
}

export interface Plan {
  plates: PlannedPlate[];
  needsSplit: PartView[];
  /** Parts that fit only printers left out of this plan (paused for the project, PARSEC-T-13.2): not planned, not too big. */
  waiting: PartView[];
  /** Planned hours per printer id. */
  hours: Map<number, number>;
}

interface Piece {
  part: PartView;
  group: string;
  /** When it's needed: booklet page (v1) or step rank. */
  at: number;
  /** Kit group (PARSEC-T-10.6): 0 for everything else. Batches print in turn, never on the same plate. */
  batch: number;
}

export function plan(input: PlanInput): Plan {
  const { parts, colourMap, settings: s, locked, printers } = input;
  const pieces: Piece[] = [];
  const needsSplit: PartView[] = [];
  const waiting: PartView[] = [];
  for (const p of parts) {
    if (p.fit.needsSplit) {
      needsSplit.push(p);
      continue;
    }
    if (!printers.some((pr) => p.fit.on[pr.id])) {
      waiting.push(p);
      continue;
    }
    // A multi-colour part plates with parts of the very same filaments (PARSEC-T-22.5): its palette is its "filament".
    const code = p.palette ? p.palette.join("+") : (p.filament ?? colourMap.get(p.colour));
    if (!code) throw new Error(`no filament for ${p.elem} (${p.colour})`);
    // Pieces already printing or printed cover the earliest needs first.
    let skip = locked.get(p.elem) ?? 0;
    for (const need of p.needs ?? [{ at: p.page, qty: p.qty, batch: 0 }]) {
      const take = Math.min(skip, need.qty);
      skip -= take;
      for (let i = take; i < need.qty; i++) pieces.push({ part: p, group: `${code}|${p.preset}`, at: need.at, batch: need.batch ?? 0 });
    }
  }
  // Build order; sort is stable, so a part's pieces stay together within a step.
  pieces.sort((a, b) => a.batch - b.batch || a.at - b.at || a.part.n - b.part.n);

  // Outline nesting: each part's outline at print scale, and a key that changes whenever the outline does.
  const shapes = new Map<string, [string, Poly[]]>();
  const shapeOf = (part: PartView, o: { down: Down; w: number; d: number }): [string, Poly[]] => {
    const id = `${part.elem}|${o.down}`;
    let sh = shapes.get(id);
    if (!sh) {
      // Its outline when it rests the usual way; resting another way, its box.
      const outline: Poly[] = part.outline && o.down === part.down ? part.outline.map((q) => q.map(([x, y]) => [x * s.scale, y * s.scale])) : [rectPoly(o.w, o.d)];
      sh = [`${id}|${JSON.stringify(outline)}`, outline];
      shapes.set(id, sh);
    }
    return sh;
  };
  const planned = new Uint8Array(pieces.length);
  const hours = new Map(printers.map((p) => [p.id, input.startHours?.get(p.id) ?? 0]));
  const plates: PlannedPlate[] = [];
  const target = s.targetPlateHours * 3600;
  const half = s.spacingMm / 2;
  let cursor = 0;
  /** Like parts together: the part whose pieces didn't all fit on the last plate, continued on the next. */
  let carry: string | null = null;
  // Own plates: how many pieces of each part (per kit group) are being planned.
  const runOf = new Map<string, number>();
  for (const pc of pieces) runOf.set(`${pc.part.elem}|${pc.batch}`, (runOf.get(`${pc.part.elem}|${pc.batch}`) ?? 0) + 1);
  const solo = (pc: Piece) => s.likeParts && s.soloMin > 0 && runOf.get(`${pc.part.elem}|${pc.batch}`)! >= s.soloMin;
  const codeOf = (pc: Piece) => pc.group.slice(0, pc.group.indexOf("|"));
  // Colour runs: each printer's filament and the grams of it planned since it was loaded.
  const runs = new Map(printers.map((p) => [p.id, { code: input.loaded?.get(p.id) ?? null, grams: 0 }]));

  /** The next plate's first piece and printer when printing in colour runs; null if no printer takes anything left. */
  const nextInRun = (): { at: number; printer: PrinterProfile } | null => {
    const batch = pieces[cursor].batch;
    const byHours = [...printers].sort((a, b) => hours.get(a.id)! - hours.get(b.id)! || printers.indexOf(a) - printers.indexOf(b));
    for (const pr of byHours) {
      const run = runs.get(pr.id)!;
      const going = run.code !== null && run.grams < s.spoolGrams;
      let first = -1;
      for (let i = cursor; i < pieces.length; i++) {
        const pc = pieces[i];
        if (pc.batch !== batch) break;
        if (planned[i] || !pc.part.fit.on[pr.id]) continue;
        if (going && codeOf(pc) === run.code) return { at: i, printer: pr };
        if (first < 0) first = i;
        if (!going) break;
      }
      if (first >= 0) return { at: first, printer: pr };
    }
    return null;
  };

  // Printers sticking to a colour. Each keeps its own carried-over part, as their plates are planned turn about.
  const focused = printers.some((p) => p.focus);
  const carryBy = new Map<number, string | null>();
  const nextFocused = (): { at: number; printer: PrinterProfile } | null => {
    const byHours = [...printers].sort((a, b) => hours.get(a.id)! - hours.get(b.id)! || printers.indexOf(a) - printers.indexOf(b));
    for (const pr of byHours) {
      const carried = s.likeParts ? carryBy.get(pr.id) : null;
      const run = runs.get(pr.id)!;
      const runCode = s.colourRuns && run.grams < s.spoolGrams ? run.code : null;
      let own = -1, ownCarry = -1, first = -1, inRun = -1, carry_ = -1;
      for (let i = cursor; i < pieces.length; i++) {
        const pc = pieces[i];
        if (planned[i] || !pc.part.fit.on[pr.id]) continue;
        const code = codeOf(pc);
        if (code === pr.focus) {
          if (own < 0) own = i;
          if (pc.part.elem === carried) ownCarry = i;
          if (ownCarry >= 0 || !carried) break;
          continue;
        }
        // Another printer's colour, on a part that printer takes: left to it.
        if (printers.some((o) => o.id !== pr.id && o.focus === code && pc.part.fit.on[o.id])) continue;
        if (first < 0) first = i;
        if (pc.batch !== pieces[first].batch) continue;
        if (carry_ < 0 && pc.part.elem === carried) carry_ = i;
        if (inRun < 0 && code === runCode) inRun = i;
      }
      const at = [ownCarry, own, carry_, inRun, first].find((i) => i >= 0);
      if (at !== undefined) return { at, printer: pr };
    }
    return null;
  };

  while (true) {
    while (cursor < pieces.length && planned[cursor]) cursor++;
    if (cursor >= pieces.length) break;
    let carryAt = -1;
    if (carry) for (let i = cursor; i < pieces.length && carryAt < 0; i++) if (!planned[i] && pieces[i].part.elem === carry) carryAt = i;
    carry = null;
    const pick = focused ? nextFocused() : carryAt < 0 && s.colourRuns ? nextInRun() : null;
    const seedAt = pick?.at ?? (carryAt >= 0 ? carryAt : cursor);
    const seed = pieces[seedAt];
    const printer =
      pick?.printer ??
      printers.filter((p) => seed.part.fit.on[p.id]).reduce((a, b) => (hours.get(b.id)! < hours.get(a.id)! ? b : a));
    const bed = printer.bed;
    const [code, preset] = seed.group.split("|") as [string, Preset];
    // A multi-colour plate keeps the prime tower's corner free (PARSEC-T-22.6).
    const slots = code.split("+").length;
    // Two nozzles: one filament packs into what one nozzle reaches, several into what both do.
    const reach = reachOf(printer, slots);
    const room = fitBed(printer, slots);
    const width = slots > 1 ? bed.x : reach[0][1];
    const exclude = slots > 1 ? [...printer.exclude, ...outside(reach[0], bed), towerSpot(printer)] : printer.exclude;
    const obstacles = exclude.map((r) => ({ x: r.x - half, y: r.y - half, w: r.w + s.spacingMm, h: r.h + s.spacingMm }));
    const packer = new MaxRects(width - s.spacingMm, bed.y - s.spacingMm, obstacles);
    // Outline nesting (PARSEC-T-8.4): the whole bed, pieces kept half the spacing from its edges by their own margin.
    const nest = s.nesting === "outline" ? new RasterNest(width, bed.y, exclude, { spacing: s.spacingMm, res: NEST_RES }) : null;
    const plate: PlannedPlate = { printerId: printer.id, filamentCode: code, legoColours: [], preset, grams: 0, seconds: 0, minPage: seed.at, layout: [], items: new Map() };
    // In colour runs, and with like parts together, a plate fills with its filament from anywhere in the build (within its kit group).
    const maxPage = s.colourRuns || s.likeParts || code === printer.focus ? Infinity : seed.at + s.lookaheadPages;

    /** Put piece i on the plate; false when it doesn't fit there. */
    const place = (i: number): boolean => {
      const pc = pieces[i];
      const o = orientationFor(pc.part.size, pc.part.down, s.scale, room, pc.part.fixedDown);
      if (!o) return false;
      if (nest) {
        const [key, outline] = shapeOf(pc.part, o);
        const at = nest.insert(key, outline);
        if (!at) return false;
        const turned = at.rot % 180 !== 0;
        plate.layout.push({ elem: pc.part.elem, x: at.x, y: at.y, w: turned ? o.d : o.w, d: turned ? o.w : o.d, h: o.h, rot: at.rot, down: o.down });
      } else {
        const spot = packer.insert(o.w + s.spacingMm, o.d + s.spacingMm);
        if (!spot) return false;
        const w = spot.rotated ? o.d : o.w, d = spot.rotated ? o.w : o.d;
        plate.layout.push({
          elem: pc.part.elem,
          x: half + spot.x + spot.w / 2,
          y: half + spot.y + spot.h / 2,
          w,
          d,
          h: o.h,
          rot: spot.rotated ? 90 : 0,
          down: o.down,
        });
      }
      add(plate, pc);
      planned[i] = 1;
      return true;
    };

    if (s.likeParts) {
      // Every piece of the seed's part, wherever the build needs it (in this kit group), until the plate is full.
      const elem = seed.part.elem;
      for (let i = cursor; i < pieces.length; i++) {
        const pc = pieces[i];
        if (planned[i] || pc.batch !== seed.batch || pc.part.elem !== elem) continue;
        if (plate.layout.length > 0 && plate.seconds + pc.part.est.seconds > target) break;
        if (!place(i)) break;
      }
      for (let i = cursor; i < pieces.length && !carry; i++) if (!planned[i] && pieces[i].batch === seed.batch && pieces[i].part.elem === elem) carry = elem;
      // Spare room: the next parts of this filament and preset the build needs, all of each. The one that doesn't
      // all fit carries on at the start of the next plate, so its pieces still print in one stretch.
      // A part big enough for its own plates shares with nothing, either way.
      const tried = new Set([elem]);
      for (let i = seedAt; i < pieces.length && !carry && !solo(seed); i++) {
        const pc = pieces[i];
        if (pc.at > maxPage || pc.batch !== seed.batch) break;
        if (planned[i] || pc.group !== seed.group || tried.has(pc.part.elem) || solo(pc)) continue;
        tried.add(pc.part.elem);
        let placed = 0, left = 0;
        for (let j = cursor; j < pieces.length; j++) {
          if (planned[j] || pieces[j].batch !== seed.batch || pieces[j].part.elem !== pc.part.elem) continue;
          if (left === 0 && plate.seconds + pc.part.est.seconds <= target && place(j)) placed++;
          else left++;
        }
        if (placed > 0 && left > 0) carry = pc.part.elem;
      }
    } else {
      for (let i = seedAt; i < pieces.length; i++) {
        const pc = pieces[i];
        if (pc.at > maxPage || pc.batch !== seed.batch) break;
        if (planned[i] || pc.group !== seed.group) continue;
        if (plate.layout.length > 0 && plate.seconds + pc.part.est.seconds > target) continue;
        place(i);
      }
    }
    // The packer decides what fits; the plate is then laid out the way Bambu Studio's auto-arrange would.
    const block = nest ? null : centredBlock(
      plate.layout.map((l) => ({ w: (l.rot ? l.d : l.w) + s.spacingMm, h: (l.rot ? l.w : l.d) + s.spacingMm })),
      packer.width,
      packer.height,
      obstacles,
    );
    if (block)
      plate.layout = plate.layout.map((l, i) => {
        const [w, d] = l.rot ? [l.d, l.w] : [l.w, l.d];
        const b = block[i];
        return { ...l, x: half + b.x + b.w / 2, y: half + b.y + b.h / 2, w: b.rotated ? d : w, d: b.rotated ? w : d, rot: b.rotated ? 90 : 0 };
      });
    if (nest || width < bed.x) centreNested(plate.layout, bed, exclude, half, reach);
    if (plate.layout.length === 0) {
      // Defensive: a piece that fits the bed by size but not after spacing. Place it alone, centred.
      const o = orientationFor(seed.part.size, seed.part.down, s.scale, room, seed.part.fixedDown)!;
      const turned = o.w > room.x || o.d > room.y;
      const [w, d] = turned ? [o.d, o.w] : [o.w, o.d];
      plate.layout.push({ elem: seed.part.elem, x: centreX(reach, bed, w), y: bed.y / 2, w, d, h: o.h, rot: turned ? 90 : 0, down: o.down });
      plate.items.set(seed.part.elem, 1);
      plate.grams = seed.part.est.grams;
      plate.seconds = seed.part.est.seconds;
      plate.legoColours = [seed.part.colour];
      planned[seedAt] = 1;
    }
    if (focused) carryBy.set(printer.id, carry);
    hours.set(printer.id, hours.get(printer.id)! + plate.seconds / 3600);
    const run = runs.get(printer.id)!;
    if (run.code === plate.filamentCode && run.grams < s.spoolGrams) run.grams += plate.grams;
    else Object.assign(run, { code: plate.filamentCode, grams: plate.grams });
    plates.push(plate);
  }
  const byElem = new Map(parts.map((p) => [p.elem, p]));
  for (const pl of plates) {
    if (!pl.filamentCode.includes("+")) continue;
    const fils = pl.filamentCode.split("+");
    const grams = fils.map(() => 0);
    let known = true;
    for (const [elem, count] of pl.items) {
      const shares = byElem.get(elem)?.shares;
      if (!shares) known = false;
      else shares.forEach((sh, i) => (grams[i] += sh * byElem.get(elem)!.est.grams * count));
    }
    Object.assign(pl, { filamentCode: fils[0], filaments: fils, filamentGrams: known ? grams.map((g) => Math.round(g * 100) / 100) : null });
  }
  return { plates, needsSplit, waiting, hours };
}

/** Outline nesting's grid, mm: fine enough that rounding costs under a millimetre per piece. */
export const NEST_RES = 0.5;

function add(plate: PlannedPlate, pc: Piece) {
  plate.minPage = Math.min(plate.minPage, pc.at);
  plate.items.set(pc.part.elem, (plate.items.get(pc.part.elem) ?? 0) + 1);
  plate.grams += pc.part.est.grams;
  plate.seconds += pc.part.est.seconds;
  if (!plate.legoColours.includes(pc.part.colour)) plate.legoColours.push(pc.part.colour);
}

/**
 * A nested plate is packed into the front-left; move the whole block to the middle when that stays clear. On a two-nozzle
 * printer (`reach`) that's where both nozzles reach, or the middle of what one does when it's too wide for that.
 */
export function centreNested(layout: LayoutItem[], bed: { x: number; y: number }, exclude: { x: number; y: number; w: number; h: number }[], half: number, reach: Span[] = [[0, bed.x]]) {
  if (!layout.length) return;
  const x0 = Math.min(...layout.map((l) => l.x - l.w / 2)), x1 = Math.max(...layout.map((l) => l.x + l.w / 2));
  const y0 = Math.min(...layout.map((l) => l.y - l.d / 2)), y1 = Math.max(...layout.map((l) => l.y + l.d / 2));
  const dy = (bed.y - y1 - y0) / 2;
  const clear = (dx: number, [from, to]: Span) => layout.every((l) => {
    const a = { x0: l.x + dx - l.w / 2 - half, x1: l.x + dx + l.w / 2 + half, y0: l.y + dy - l.d / 2 - half, y1: l.y + dy + l.d / 2 + half };
    return a.x0 >= from && a.y0 >= 0 && a.x1 <= to && a.y1 <= bed.y && exclude.every((e) => a.x1 <= e.x || a.x0 >= e.x + e.w || a.y1 <= e.y || a.y0 >= e.y + e.h);
  });
  const at = centres(reach, bed).find(({ x, span }) => clear(x - (x0 + x1) / 2, span));
  if (at) for (const l of layout) [l.x, l.y] = [l.x + at.x - (x0 + x1) / 2, l.y + dy];
}

/** Filament swaps per printer id: consecutive plates on one printer with different filaments. */
export function filamentSwaps(plates: Pick<PlannedPlate, "printerId" | "filamentCode">[]): Record<number, number> {
  const out: Record<number, number> = {};
  const last = new Map<number, string>();
  for (const p of plates) {
    out[p.printerId] ??= 0;
    if (last.has(p.printerId) && last.get(p.printerId) !== p.filamentCode) out[p.printerId]++;
    last.set(p.printerId, p.filamentCode);
  }
  return out;
}
