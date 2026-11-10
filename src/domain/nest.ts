import { bbox, inside, place, type Poly } from "../shared/geom.ts";
import type { Rect } from "./pack.ts";

/**
 * Outline nesting for one plate (PARSEC-T-8.4): a raster nest. The bed is a grid of `res`-mm cells; each piece is its
 * footprint turned to each allowed angle and rasterised exactly (every cell it touches: cells inside it and every cell
 * its edges pass through), then grown by ⌈spacing / 2 / res⌉ cells. Any point within spacing/2 of the piece is then in
 * one of its cells, so two pieces whose cells don't overlap are at least `spacing` apart. A piece goes in the
 * lowest, then leftmost, spot where it fits, at whichever angle keeps it lowest. Concave and round parts nest into each
 * other's gaps, which the bounding-box packer can't do.
 *
 * Speed: `run[y][x]` is how many free cells start at x in row y, so a candidate is checked row by row in O(rows), and
 * a blocked row skips the candidate straight past the blocking cell. A shape that failed once never fits later (the
 * plate only fills up), so it's rejected without a search.
 */

export interface Mask {
  /** Size in cells, and the offset from the mask's corner to the piece's centre, in mm. */
  w: number;
  h: number;
  cx: number;
  cy: number;
  /** Per row, [start, end) runs of occupied cells. */
  rows: [number, number][][];
  /** Per row, its longest run: a bed row with no free run that long rules the position out at once. */
  widest: number[];
  cells: number;
}

/** `snap`: put the mask's corner on the bed grid, for an outline already placed in bed coordinates. */
export function rasterise(outline: Poly[], deg: number, res: number, grow: number, snap = false): Mask & { gx: number; gy: number } {
  const p = place(outline, 0, 0, deg);
  const b = bbox(p);
  const g = Math.ceil(grow / res - 1e-9);
  const ox = snap ? (Math.floor(b.x0 / res) - g) * res : b.x0 - g * res;
  const oy = snap ? (Math.floor(b.y0 / res) - g) * res : b.y0 - g * res;
  const w = Math.ceil((b.x1 - b.x0) / res) + 2 * g + 1, h = Math.ceil((b.y1 - b.y0) / res) + 2 * g + 1;
  const core = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const pt: [number, number] = [ox + (x + 0.5) * res, oy + (y + 0.5) * res];
      if (p.some((q) => inside(pt, q))) core[y * w + x] = 1;
    }
  // Every cell the outline's edges cross (grid traversal), so slivers and sharp corners are covered too.
  const mark = (x: number, y: number) => {
    if (x >= 0 && y >= 0 && x < w && y < h) core[y * w + x] = 1;
  };
  for (const q of p)
    for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
      const ax = (q[j][0] - ox) / res, ay = (q[j][1] - oy) / res, bx = (q[i][0] - ox) / res, by = (q[i][1] - oy) / res;
      let x = Math.floor(ax), y = Math.floor(ay);
      const dx = bx - ax, dy = by - ay, sx = Math.sign(dx), sy = Math.sign(dy);
      let tx = dx ? ((sx > 0 ? x + 1 - ax : ax - x) / Math.abs(dx)) : Infinity, ty = dy ? ((sy > 0 ? y + 1 - ay : ay - y) / Math.abs(dy)) : Infinity;
      const ddx = dx ? 1 / Math.abs(dx) : Infinity, ddy = dy ? 1 / Math.abs(dy) : Infinity;
      mark(x, y);
      for (let n = Math.abs(Math.floor(bx) - x) + Math.abs(Math.floor(by) - y); n > 0; n--) {
        if (tx < ty) [tx, x] = [tx + ddx, x + sx];
        else [ty, y] = [ty + ddy, y + sy];
        mark(x, y);
      }
    }
  // Grow by g cells, a square brush: two points under spacing/2 apart are at most g cells apart on either axis.
  const grown = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (core[y * w + x])
        for (let yy = Math.max(0, y - g); yy <= Math.min(h - 1, y + g); yy++) grown.fill(1, yy * w + Math.max(0, x - g), yy * w + Math.min(w, x + g + 1));
  const rows: [number, number][][] = [];
  let cells = 0;
  for (let y = 0; y < h; y++) {
    const r: [number, number][] = [];
    for (let x = 0; x < w; ) {
      if (!grown[y * w + x]) {
        x++;
        continue;
      }
      const s = x;
      while (x < w && grown[y * w + x]) x++;
      r.push([s, x]);
      cells += x - s;
    }
    rows.push(r);
  }
  return { w, h, cx: -ox, cy: -oy, rows, widest: rows.map((r) => Math.max(0, ...r.map(([a, b]) => b - a))), cells, gx: Math.round(ox / res), gy: Math.round(oy / res) };
}

export interface Nested {
  /** Centre of the piece on the bed (bin coordinates, mm) and its angle. */
  x: number;
  y: number;
  rot: number;
}

/** Shape key -> masks. A key must always name the same outline (the planner uses element and resting side, at one scale). */
const MASKS = new Map<string, Mask[]>();

export class RasterNest {
  private readonly W: number;
  private readonly H: number;
  private readonly grid: Uint8Array;
  private readonly run: Int32Array;
  /** Longest free run in each bed row. */
  private readonly rowMax: Int32Array;
  private free: number;
  private readonly failed = new Set<string>();

  constructor(
    readonly width: number,
    readonly height: number,
    obstacles: Rect[] = [],
    readonly opts: { res?: number; spacing?: number; angles?: number[] } = {},
  ) {
    const res = (this.opts.res ??= 1);
    this.opts.angles ??= [0, 90, 180, 270];
    this.W = Math.floor(width / res);
    this.H = Math.floor(height / res);
    this.grid = new Uint8Array(this.W * this.H);
    this.run = new Int32Array(this.W * this.H);
    this.rowMax = new Int32Array(this.H);
    for (const o of obstacles) {
      const x0 = Math.max(0, Math.floor(o.x / res)), x1 = Math.min(this.W, Math.ceil((o.x + o.w) / res));
      const y0 = Math.max(0, Math.floor(o.y / res)), y1 = Math.min(this.H, Math.ceil((o.y + o.h) / res));
      for (let y = y0; y < y1; y++) this.grid.fill(1, y * this.W + x0, y * this.W + x1);
    }
    for (let y = 0; y < this.H; y++) this.rerun(y);
    this.free = this.grid.reduce((a, v) => a + (v ? 0 : 1), 0);
  }

  private rerun(y: number) {
    const W = this.W, row = y * W;
    let n = 0, max = 0;
    for (let x = W - 1; x >= 0; x--) {
      n = this.grid[row + x] ? 0 : n + 1;
      this.run[row + x] = n;
      if (n > max) max = n;
    }
    this.rowMax[y] = max;
  }

  /** The piece's masks at each angle, built once per shape key, grid and spacing, and shared by every plate. */
  private shape(key: string, outline: Poly[]): Mask[] {
    const k = `${key}|${this.opts.res}|${this.opts.spacing ?? 0}|${this.opts.angles}`;
    let m = MASKS.get(k);
    if (!m) {
      // Half the spacing on each piece makes the full spacing between two.
      m = this.opts.angles!.map((a) => rasterise(outline, a, this.opts.res!, (this.opts.spacing ?? 0) / 2));
      if (MASKS.size > 20_000) MASKS.clear();
      MASKS.set(k, m);
    }
    return m;
  }

  private bottomLeft(m: Mask): [number, number] | null {
    const { W, H, run, rowMax } = this;
    rows: for (let Y = 0; Y + m.h <= H; Y++) {
      for (let r = 0; r < m.h; r++) if (rowMax[Y + r] < m.widest[r]) continue rows;
      for (let X = 0; X + m.w <= W; ) {
        let skip = 0;
        for (let r = 0; r < m.h && !skip; r++) {
          const row = (Y + r) * W + X;
          for (const [a, b] of m.rows[r]) {
            const k = run[row + a];
            if (k < b - a) {
              skip = k + 1;
              break;
            }
          }
        }
        if (!skip) return [X, Y];
        X += skip;
      }
    }
    return null;
  }

  /** A piece already on the plate, as placed (bed coordinates): its cells and margin are taken. */
  occupy(placed: Poly[]) {
    const m = rasterise(placed, 0, this.opts.res!, (this.opts.spacing ?? 0) / 2, true);
    for (let r = 0; r < m.h; r++) {
      const y = m.gy + r;
      if (y < 0 || y >= this.H) continue;
      for (const [a, b] of m.rows[r]) {
        const x0 = Math.max(0, m.gx + a), x1 = Math.min(this.W, m.gx + b);
        for (let x = x0; x < x1; x++)
          if (!this.grid[y * this.W + x]) {
            this.grid[y * this.W + x] = 1;
            this.free--;
          }
      }
      this.rerun(y);
    }
    this.failed.clear();
  }

  /** Place a piece: `key` names the shape (same key, same outline). Returns null when it doesn't fit anywhere. */
  insert(key: string, outline: Poly[]): Nested | null {
    if (this.failed.has(key)) return null;
    const masks = this.shape(key, outline);
    let best: { m: Mask; i: number; X: number; Y: number } | null = null;
    for (const [i, m] of masks.entries()) {
      if (m.cells > this.free) continue;
      const at = this.bottomLeft(m);
      if (!at) continue;
      const [X, Y] = at;
      // Lowest top edge, then lowest right edge: keeps the block compact.
      if (!best || Y + m.h < best.Y + best.m.h || (Y + m.h === best.Y + best.m.h && X + m.w < best.X + best.m.w)) best = { m, i, X, Y };
    }
    if (!best) {
      this.failed.add(key);
      return null;
    }
    const { m, X, Y } = best;
    for (let r = 0; r < m.h; r++) {
      const row = (Y + r) * this.W + X;
      for (const [a, b] of m.rows[r]) this.grid.fill(1, row + a, row + b);
      if (m.rows[r].length) this.rerun(Y + r);
    }
    this.free -= m.cells;
    const res = this.opts.res!;
    return { x: X * res + m.cx, y: Y * res + m.cy, rot: this.opts.angles![best.i] };
  }
}
