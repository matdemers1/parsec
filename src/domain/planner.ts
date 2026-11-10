import { centredBlock, MaxRects } from "./pack.ts";
import { orientationFor } from "./fit.ts";
import type { PartView } from "./model.ts";
import type { Preset, PrinterProfile, Settings } from "./settings.ts";
import type { Down } from "./stl.ts";

/**
 * The plate planner (PARSEC-REQ-014, PARSEC-T-7.3). Walks pieces in build order (booklet page, or step order); each plate is one filament and one preset,
 * filled with pieces of that group needed within `lookaheadPages` of the plate's first piece, packed onto the
 * printer's bed, up to `targetPlateHours`. Each plate goes to whichever printer that takes its first piece has the
 * fewest queued hours (ties: the project's first printer), so a part only one printer takes goes there. Parts
 * that fit no printer are held out ('needs split').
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
  /** Turned 90° about Z after resting on `down`. */
  rot: 0 | 90;
  down: Down;
}

export interface PlannedPlate {
  printerId: number;
  filamentCode: string;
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
}

export interface Plan {
  plates: PlannedPlate[];
  needsSplit: PartView[];
  /** Planned hours per printer id. */
  hours: Map<number, number>;
}

interface Piece {
  part: PartView;
  group: string;
  /** When it's needed: booklet page (v1) or step rank. */
  at: number;
}

export function plan(input: PlanInput): Plan {
  const { parts, colourMap, settings: s, locked, printers } = input;
  const pieces: Piece[] = [];
  const needsSplit: PartView[] = [];
  for (const p of parts) {
    if (p.fit.needsSplit) {
      needsSplit.push(p);
      continue;
    }
    const code = p.filament ?? colourMap.get(p.colour);
    if (!code) throw new Error(`no filament for ${p.elem} (${p.colour})`);
    // Pieces already printing or printed cover the earliest needs first.
    let skip = locked.get(p.elem) ?? 0;
    for (const need of p.needs ?? [{ at: p.page, qty: p.qty }]) {
      const take = Math.min(skip, need.qty);
      skip -= take;
      for (let i = take; i < need.qty; i++) pieces.push({ part: p, group: `${code}|${p.preset}`, at: need.at });
    }
  }
  // Build order; sort is stable, so a part's pieces stay together within a step.
  pieces.sort((a, b) => a.at - b.at || a.part.n - b.part.n);

  const planned = new Uint8Array(pieces.length);
  const hours = new Map(printers.map((p) => [p.id, input.startHours?.get(p.id) ?? 0]));
  const plates: PlannedPlate[] = [];
  const target = s.targetPlateHours * 3600;
  const half = s.spacingMm / 2;
  let cursor = 0;

  while (true) {
    while (cursor < pieces.length && planned[cursor]) cursor++;
    if (cursor >= pieces.length) break;
    const seed = pieces[cursor];
    const printer = printers
      .filter((p) => seed.part.fit.on[p.id])
      .reduce((a, b) => (hours.get(b.id)! < hours.get(a.id)! ? b : a));
    const bed = printer.bed;
    const obstacles = printer.exclude.map((r) => ({ x: r.x - half, y: r.y - half, w: r.w + s.spacingMm, h: r.h + s.spacingMm }));
    const packer = new MaxRects(bed.x - s.spacingMm, bed.y - s.spacingMm, obstacles);
    const [code, preset] = seed.group.split("|") as [string, Preset];
    const plate: PlannedPlate = { printerId: printer.id, filamentCode: code, legoColours: [], preset, grams: 0, seconds: 0, minPage: seed.at, layout: [], items: new Map() };
    const maxPage = seed.at + s.lookaheadPages;

    for (let i = cursor; i < pieces.length; i++) {
      const pc = pieces[i];
      if (pc.at > maxPage) break;
      if (planned[i] || pc.group !== seed.group) continue;
      if (plate.layout.length > 0 && plate.seconds + pc.part.est.seconds > target) continue;
      const o = orientationFor(pc.part.size, pc.part.down, s.scale, bed);
      if (!o) continue;
      const spot = packer.insert(o.w + s.spacingMm, o.d + s.spacingMm);
      if (!spot) continue;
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
      plate.items.set(pc.part.elem, (plate.items.get(pc.part.elem) ?? 0) + 1);
      plate.grams += pc.part.est.grams;
      plate.seconds += pc.part.est.seconds;
      if (!plate.legoColours.includes(pc.part.colour)) plate.legoColours.push(pc.part.colour);
      planned[i] = 1;
    }
    // The packer decides what fits; the plate is then laid out the way Bambu Studio's auto-arrange would.
    const block = centredBlock(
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
    if (plate.layout.length === 0) {
      // Defensive: a piece that fits the bed by size but not after spacing. Place it alone, centred.
      const o = orientationFor(seed.part.size, seed.part.down, s.scale, bed)!;
      plate.layout.push({ elem: seed.part.elem, x: bed.x / 2, y: bed.y / 2, w: o.w, d: o.d, h: o.h, rot: 0, down: o.down });
      plate.items.set(seed.part.elem, 1);
      plate.grams = seed.part.est.grams;
      plate.seconds = seed.part.est.seconds;
      plate.legoColours = [seed.part.colour];
      planned[cursor] = 1;
    }
    hours.set(printer.id, hours.get(printer.id)! + plate.seconds / 3600);
    plates.push(plate);
  }
  return { plates, needsSplit, hours };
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
