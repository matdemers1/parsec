import { MaxRects } from "./pack.ts";
import { orientationFor } from "./fit.ts";
import type { PartView } from "./model.ts";
import type { Preset, Printer, Settings } from "./settings.ts";
import type { Down } from "./stl.ts";

/**
 * The plate planner (PARSEC-REQ-014). Walks pieces in booklet order; each plate is one filament and one
 * preset, filled with pieces of that group needed within `lookaheadPages` of the plate's first piece,
 * packed onto the printer's bed, up to `targetPlateHours`. Parts only the H2S takes go to the H2S; the rest
 * go to whichever printer has fewer queued hours. Parts that fit neither bed are held out ('needs split').
 */

/** Areas Bambu Studio won't print on, from the printers' machine profiles (front-left purge/cutter zone). */
export const BED_EXCLUDE: Record<Printer, { x: number; y: number; w: number; h: number }[]> = {
  x1c: [{ x: 0, y: 0, w: 18, h: 28 }],
  h2s: [],
};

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
  printer: Printer;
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
  /** Pieces already on printing or done plates: never planned again. */
  locked: Map<string, number>;
  /** Hours already committed per printer (printing plates). */
  startHours?: Record<Printer, number>;
}

export interface Plan {
  plates: PlannedPlate[];
  needsSplit: PartView[];
  hours: Record<Printer, number>;
}

interface Piece {
  part: PartView;
  group: string;
  idx: number;
}

export function plan(input: PlanInput): Plan {
  const { parts, colourMap, settings: s, locked } = input;
  const pieces: Piece[] = [];
  const needsSplit: PartView[] = [];
  const ordered = [...parts].sort((a, b) => a.page - b.page || a.n - b.n);
  for (const p of ordered) {
    if (p.fit.needsSplit) {
      needsSplit.push(p);
      continue;
    }
    const code = colourMap.get(p.colour);
    if (!code) throw new Error(`no filament mapped for ${p.colour}`);
    const remaining = p.qty - (locked.get(p.elem) ?? 0);
    for (let i = 0; i < remaining; i++) pieces.push({ part: p, group: `${code}|${p.preset}`, idx: pieces.length });
  }

  const planned = new Uint8Array(pieces.length);
  const hours: Record<Printer, number> = { ...(input.startHours ?? { x1c: 0, h2s: 0 }) };
  const plates: PlannedPlate[] = [];
  const target = s.targetPlateHours * 3600;
  const half = s.spacingMm / 2;
  let cursor = 0;

  while (true) {
    while (cursor < pieces.length && planned[cursor]) cursor++;
    if (cursor >= pieces.length) break;
    const seed = pieces[cursor];
    const printer: Printer = seed.part.fit.h2sOnly ? "h2s" : hours.x1c <= hours.h2s ? "x1c" : "h2s";
    const bed = s.beds[printer];
    const packer = new MaxRects(
      bed.x - s.spacingMm,
      bed.y - s.spacingMm,
      BED_EXCLUDE[printer].map((r) => ({ x: r.x - half, y: r.y - half, w: r.w + s.spacingMm, h: r.h + s.spacingMm })),
    );
    const [code, preset] = seed.group.split("|") as [string, Preset];
    const plate: PlannedPlate = { printer, filamentCode: code, legoColours: [], preset, grams: 0, seconds: 0, minPage: seed.part.page, layout: [], items: new Map() };
    const maxPage = seed.part.page + s.lookaheadPages;

    for (let i = cursor; i < pieces.length; i++) {
      const pc = pieces[i];
      if (pc.part.page > maxPage) break;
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
    hours[printer] += plate.seconds / 3600;
    plates.push(plate);
  }
  return { plates, needsSplit, hours };
}

/** Filament swaps: consecutive plates on one printer with different filaments. */
export function filamentSwaps(plates: Pick<PlannedPlate, "printer" | "filamentCode">[]): Record<Printer, number> {
  const out: Record<Printer, number> = { x1c: 0, h2s: 0 };
  const last: Partial<Record<Printer, string>> = {};
  for (const p of plates) {
    if (last[p.printer] !== undefined && last[p.printer] !== p.filamentCode) out[p.printer]++;
    last[p.printer] = p.filamentCode;
  }
  return out;
}
