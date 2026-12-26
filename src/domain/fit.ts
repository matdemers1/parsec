import { fitBed, type Bed, type PrinterProfile } from "./settings.ts";
import { DOWNS, orientedSize, type Down } from "./stl.ts";

/** How a piece sits on the bed: which model direction rests on it, and the scaled footprint and height. */
export interface Orientation {
  down: Down;
  w: number;
  d: number;
  h: number;
}

export interface Fit {
  /** Per printer id: how it prints there, or null when it doesn't fit. */
  on: Record<number, Orientation | null>;
  /** Ids of the project's printers that take it, in project order. */
  printers: number[];
  /** Fits none of the project's printers: it needs splitting (or a bigger printer). */
  needsSplit: boolean;
  /** Fits some of the project's printers but not all (v1: 'H2S only'). */
  limited: boolean;
}

const sorted = (a: number[]) => [...a].sort((p, q) => p - q);

/** Sorted dims against the sorted bed: the plan's fit test (any orientation). */
export function fitsAnyOrientation(size: [number, number, number], scale: number, bed: Bed): boolean {
  const s = sorted(size.map((v) => v * scale));
  const b = sorted([bed.x, bed.y, bed.z]);
  return s[0] <= b[0] && s[1] <= b[1] && s[2] <= b[2];
}

/**
 * The orientation to print in: the part's chosen resting side first (studs up for most), otherwise
 * whichever other side fits, lowest first. `fixed`: only the chosen side (purchased files come oriented to print).
 */
export function orientationFor(size: [number, number, number], down: Down, scale: number, bed: Bed, fixed = false): Orientation | null {
  const option = (d: Down): Orientation => {
    const [w, dd, h] = orientedSize(size, d).map((v) => v * scale);
    return { down: d, w, d: dd, h };
  };
  const options = fixed ? [option(down)] : [option(down), ...DOWNS.filter((d) => d !== down).map(option).sort((p, q) => p.h - q.h)];
  for (const o of options) {
    if (o.h > bed.z) continue;
    if ((o.w <= bed.x && o.d <= bed.y) || (o.w <= bed.y && o.d <= bed.x)) return o;
  }
  return null;
}

/**
 * `only`: the one printer to use, picked by hand (PARSEC-T-41.3). Let go if it doesn't take the piece, or isn't on the
 * project. `filaments`: how many the piece prints in; on a two-nozzle printer that decides how wide it may be.
 */
export function fitPart(size: [number, number, number], down: Down, scale: number, printers: PrinterProfile[], fixed = false, only: number | null = null, filaments = 1): Fit {
  const on: Record<number, Orientation | null> = {};
  for (const p of printers) on[p.id] = orientationFor(size, down, scale, fitBed(p, filaments), fixed);
  if (only !== null && on[only]) for (const p of printers) if (p.id !== only) on[p.id] = null;
  const ok = printers.filter((p) => on[p.id] !== null).map((p) => p.id);
  return { on, printers: ok, needsSplit: ok.length === 0, limited: ok.length > 0 && ok.length < printers.length };
}
