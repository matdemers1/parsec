import type { Bed, Printer, Settings } from "./settings.ts";
import { DOWNS, orientedSize, type Down } from "./stl.ts";

/** How a piece sits on the bed: which model direction rests on it, and the scaled footprint and height. */
export interface Orientation {
  down: Down;
  w: number;
  d: number;
  h: number;
}

export interface Fit {
  x1c: Orientation | null;
  h2s: Orientation | null;
  needsSplit: boolean;
  /** Only the H2S takes it. */
  h2sOnly: boolean;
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
 * whichever other side fits, lowest first.
 */
export function orientationFor(size: [number, number, number], down: Down, scale: number, bed: Bed): Orientation | null {
  const option = (d: Down): Orientation => {
    const [w, dd, h] = orientedSize(size, d).map((v) => v * scale);
    return { down: d, w, d: dd, h };
  };
  const options = [option(down), ...DOWNS.filter((d) => d !== down).map(option).sort((p, q) => p.h - q.h)];
  for (const o of options) {
    if (o.h > bed.z) continue;
    if ((o.w <= bed.x && o.d <= bed.y) || (o.w <= bed.y && o.d <= bed.x)) return o;
  }
  return null;
}

export function fitPart(size: [number, number, number], down: Down, s: Pick<Settings, "scale" | "beds">): Fit {
  const x1c = orientationFor(size, down, s.scale, s.beds.x1c);
  const h2s = orientationFor(size, down, s.scale, s.beds.h2s);
  return { x1c, h2s, needsSplit: !x1c && !h2s, h2sOnly: !x1c && !!h2s };
}

export function printersFor(fit: Fit): Printer[] {
  return (["x1c", "h2s"] as const).filter((p) => fit[p] !== null);
}
