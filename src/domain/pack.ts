/**
 * MaxRects bin packing (best short-side fit, 90° rotation) for one plate. Rectangles carry their spacing:
 * each piece reserves its footprint plus `spacing` and the bin is the bed less a half-spacing margin.
 */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Placed extends Rect {
  rotated: boolean;
}

export class MaxRects {
  private free: Rect[];
  readonly used: Rect[] = [];

  constructor(
    readonly width: number,
    readonly height: number,
    obstacles: Rect[] = [],
  ) {
    this.free = [{ x: 0, y: 0, w: width, h: height }];
    for (const o of obstacles) this.occupy(o);
  }

  /** Place a w×h rectangle, rotating if that fits better. Returns null when it doesn't fit anywhere. */
  insert(w: number, h: number, allowRotate = true): Placed | null {
    let best: Placed | null = null;
    let bestShort = Infinity, bestLong = Infinity;
    for (const f of this.free) {
      for (const [rw, rh, rotated] of allowRotate && w !== h ? ([[w, h, false], [h, w, true]] as const) : ([[w, h, false]] as const)) {
        if (rw <= f.w + 1e-9 && rh <= f.h + 1e-9) {
          const short = Math.min(f.w - rw, f.h - rh), long = Math.max(f.w - rw, f.h - rh);
          // Prefer the front-left, then best fit: keeps plates tidy and leaves big free areas.
          if (short < bestShort || (short === bestShort && long < bestLong)) {
            best = { x: f.x, y: f.y, w: rw, h: rh, rotated };
            bestShort = short;
            bestLong = long;
          }
        }
      }
    }
    if (best) this.occupy(best);
    return best;
  }

  private occupy(r: Rect) {
    const next: Rect[] = [];
    for (const f of this.free) {
      if (r.x >= f.x + f.w || r.x + r.w <= f.x || r.y >= f.y + f.h || r.y + r.h <= f.y) {
        next.push(f);
        continue;
      }
      if (r.x > f.x) next.push({ x: f.x, y: f.y, w: r.x - f.x, h: f.h });
      if (r.x + r.w < f.x + f.w) next.push({ x: r.x + r.w, y: f.y, w: f.x + f.w - (r.x + r.w), h: f.h });
      if (r.y > f.y) next.push({ x: f.x, y: f.y, w: f.w, h: r.y - f.y });
      if (r.y + r.h < f.y + f.h) next.push({ x: f.x, y: r.y + r.h, w: f.w, h: f.y + f.h - (r.y + r.h) });
    }
    // Drop free rectangles contained in another.
    this.free = next.filter((a, i) => !next.some((b, j) => j !== i && a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h && (j < i || a.x !== b.x || a.y !== b.y || a.w !== b.w || a.h !== b.h)));
    this.used.push(r);
  }

  usedArea(): number {
    return this.used.reduce((a, r) => a + r.w * r.h, 0);
  }
}
