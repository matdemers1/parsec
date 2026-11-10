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

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w - 1e-9 && b.x < a.x + a.w - 1e-9 && a.y < b.y + b.h - 1e-9 && b.y < a.y + a.h - 1e-9;

/**
 * Bambu Studio's auto-arrange look: the pieces as one compact block in the middle of the bed, not spread along its
 * front and left edges. Packs them into the smallest bin, centred on the bed, that holds them all (packing
 * around `obstacles` where the bin covers them), then centres the block itself when that stays clear of them.
 * Returns placements in input order, or null when they don't fit the bed at all.
 */
export function centredBlock(sizes: { w: number; h: number }[], width: number, height: number, obstacles: Rect[] = []): Placed[] | null {
  if (sizes.length === 0) return [];
  // Biggest first packs tightest (ties keep input order, so a part's pieces stay together); a nearly full bed may
  // only take them in the order the caller already fitted them.
  const input = sizes.map((_, i) => i);
  const orders = [[...input].sort((a, b) => sizes[b].w * sizes[b].h - sizes[a].w * sizes[a].h || a - b), input];
  const tryOrder = (order: number[], bw: number, bh: number, ox: number, oy: number): Placed[] | null => {
    const m = new MaxRects(bw, bh, obstacles.map((o) => ({ ...o, x: o.x - ox, y: o.y - oy })));
    const out: Placed[] = new Array(sizes.length);
    for (const i of order) {
      const p = m.insert(sizes[i].w, sizes[i].h);
      if (!p) return null;
      out[i] = { ...p, x: p.x + ox, y: p.y + oy };
    }
    return out;
  };
  const tryBin = (bw: number, bh: number): Placed[] | null => {
    for (const order of orders) {
      const out = tryOrder(order, bw, bh, (width - bw) / 2, (height - bh) / 2);
      if (out) return out;
    }
    return null;
  };
  let best = tryBin(width, height);
  if (!best) return null;
  // The tightest bin, to 1–2 mm, scored by area and kept squarish (area × √aspect): rows like 8 × 7 rather than a
  // square with a corner left empty, or a long strip. For each bin width, the least depth that works.
  const score = (w: number, h: number) => w * h * Math.sqrt(Math.max(w, h) / Math.min(w, h));
  const area = sizes.reduce((a, s) => a + s.w * s.h, 0);
  const minSide = Math.max(...sizes.map((s) => Math.min(s.w, s.h)));
  let bestScore = score(width, height);
  const widths: number[] = [];
  for (let w = Math.max(minSide, area / height); w < width; w += 2) widths.push(w);
  widths.push(width);
  // Near-square first: a good bin early lets the rest be skipped.
  widths.sort((a, b) => Math.abs(a - Math.sqrt(area)) - Math.abs(b - Math.sqrt(area)));
  for (const bw of widths) {
    let lo = Math.max(minSide, area / bw), hi = height;
    if (score(bw, Math.min(lo, height)) >= bestScore) continue; // can't win even if it packs perfectly
    let fit = tryBin(bw, hi);
    if (!fit) continue;
    while (hi - lo > 1) {
      const mid = (lo + hi) / 2;
      const p = tryBin(bw, mid);
      if (p) [fit, hi] = [p, mid];
      else lo = mid;
    }
    if (score(bw, hi) < bestScore) [best, bestScore] = [fit, score(bw, hi)];
  }
  // The bin is centred; centre what's in it too, unless that runs into an obstacle.
  const x0 = Math.min(...best.map((p) => p.x)), x1 = Math.max(...best.map((p) => p.x + p.w));
  const y0 = Math.min(...best.map((p) => p.y)), y1 = Math.max(...best.map((p) => p.y + p.h));
  const dx = (width - x1 - x0) / 2, dy = (height - y1 - y0) / 2;
  const moved = best.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy }));
  return moved.every((p) => obstacles.every((o) => !overlaps(p, o))) ? moved : best;
}
