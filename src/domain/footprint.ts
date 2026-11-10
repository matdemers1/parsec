import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { area, simplify, type Poly, type Pt } from "../shared/geom.ts";
import { bounds, downRotation, type Down, type Triangles } from "./stl.ts";

/**
 * A part's top-down footprint as it rests on the bed (PARSEC-T-8.1): the mesh turned onto `down`, seen from above,
 * as simplified outer outlines (holes ignored), in mm at 1:1, centred on the oriented bounding box's centre — the
 * same centre the 3MF places the mesh by. Rasterised in 0.05 mm cells (coarser only past 2,000 cells across), closed
 * one cell outward so it never under-covers, traced and simplified to within one cell: about 0.1 mm of rounding, so
 * pieces the planner set 4 mm apart still measure 4 mm, even at 250%.
 */

const CELL_MM = 0.05;
const MAX_CELLS = 2000;
const MAX_POINTS = 96;

export function footprintOf(t: Triangles, down: Down): Poly[] {
  const b = bounds(t);
  const c = [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2);
  const r = downRotation(down);
  // Oriented x, y of every vertex, about the bounding box centre.
  const n = t.length / 3;
  const xs = new Float64Array(n), ys = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const px = t[i * 3] - c[0], py = t[i * 3 + 1] - c[1], pz = t[i * 3 + 2] - c[2];
    xs[i] = r[0] * px + r[1] * py + r[2] * pz;
    ys[i] = r[3] * px + r[4] * py + r[5] * pz;
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    x0 = Math.min(x0, xs[i]);
    x1 = Math.max(x1, xs[i]);
    y0 = Math.min(y0, ys[i]);
    y1 = Math.max(y1, ys[i]);
  }
  const res = Math.max(CELL_MM, Math.max(x1 - x0, y1 - y0) / MAX_CELLS);
  // Two empty cells all round: growing the outline takes one, and the outside must still connect all the way round.
  const W = Math.ceil((x1 - x0) / res) + 5, H = Math.ceil((y1 - y0) / res) + 5;
  const ox = x0 - 2 * res, oy = y0 - 2 * res;
  const grid = new Uint8Array(W * H);
  const mark = (gx: number, gy: number) => {
    if (gx >= 0 && gy >= 0 && gx < W && gy < H) grid[gy * W + gx] = 1;
  };
  // Every cell a triangle touches (its cells' centres inside it, plus its vertices), so slivers count too.
  for (let tri = 0; tri < n; tri += 3) {
    const ax = (xs[tri] - ox) / res, ay = (ys[tri] - oy) / res;
    const bx = (xs[tri + 1] - ox) / res, by = (ys[tri + 1] - oy) / res;
    const cx = (xs[tri + 2] - ox) / res, cy = (ys[tri + 2] - oy) / res;
    mark(Math.floor(ax), Math.floor(ay));
    mark(Math.floor(bx), Math.floor(by));
    mark(Math.floor(cx), Math.floor(cy));
    const d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(d) < 1e-12) continue;
    const gx0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), gx1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx)));
    const gy0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), gy1 = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let gy = gy0; gy <= gy1; gy++)
      for (let gx = gx0; gx <= gx1; gx++) {
        const px = gx + 0.5, py = gy + 0.5;
        const w0 = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
        const w1 = (cx - bx) * (py - by) - (cy - by) * (px - bx);
        const w2 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
        if ((w0 >= 0 && w1 >= 0 && w2 >= 0) || (w0 <= 0 && w1 <= 0 && w2 <= 0)) grid[gy * W + gx] = 1;
      }
  }
  // Close one cell outward (rounding never shrinks the outline), then fill holes: empty cells the outside can't reach.
  const grown = new Uint8Array(grid);
  for (let gy = 1; gy < H - 1; gy++)
    for (let gx = 1; gx < W - 1; gx++)
      if (grid[gy * W + gx]) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) grown[(gy + dy) * W + gx + dx] = 1;
  const outside = new Uint8Array(W * H);
  const stack = [0];
  outside[0] = 1;
  while (stack.length) {
    const i = stack.pop()!;
    const gx = i % W, gy = (i - gx) / W;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = gx + dx, ny = gy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const j = ny * W + nx;
      if (!outside[j] && !grown[j]) {
        outside[j] = 1;
        stack.push(j);
      }
    }
  }
  const solid = (gx: number, gy: number) => gx >= 0 && gy >= 0 && gx < W && gy < H && !outside[gy * W + gx];

  // Boundary edges with solid on the left, chained into loops (corners of the grid, in cell units).
  const next = new Map<number, number[]>();
  const key = (x: number, y: number) => y * (W + 1) + x;
  const add = (ax: number, ay: number, bx: number, by: number) => {
    const k = key(ax, ay);
    const l = next.get(k);
    if (l) l.push(key(bx, by));
    else next.set(k, [key(bx, by)]);
  };
  for (let gy = 0; gy < H; gy++)
    for (let gx = 0; gx < W; gx++) {
      if (!solid(gx, gy)) continue;
      if (!solid(gx, gy - 1)) add(gx, gy, gx + 1, gy);
      if (!solid(gx + 1, gy)) add(gx + 1, gy, gx + 1, gy + 1);
      if (!solid(gx, gy + 1)) add(gx + 1, gy + 1, gx, gy + 1);
      if (!solid(gx - 1, gy)) add(gx, gy + 1, gx, gy);
    }
  const loops: Poly[] = [];
  for (const start of [...next.keys()]) {
    while (next.get(start)?.length) {
      const loop: Pt[] = [];
      let k = start;
      do {
        const out = next.get(k)!;
        const to = out.pop()!;
        if (!out.length) next.delete(k);
        const gx = k % (W + 1), gy = (k - gx) / (W + 1);
        loop.push([ox + gx * res, oy + gy * res]);
        k = to;
      } while (k !== start && next.has(k));
      if (loop.length >= 3) loops.push(loop);
    }
  }
  // Outer loops only (holes are already filled), biggest first, each simplified to at most MAX_POINTS points.
  return loops
    .filter((l) => area(l) > 0)
    .sort((a, b) => area(b) - area(a))
    .map((l) => {
      let tol = res;
      let s = simplify(dropCollinear(l), tol);
      while (s.length > MAX_POINTS) s = simplify(s, (tol *= 1.6));
      return s.map(([x, y]) => [round(x), round(y)] as Pt);
    });
}

const round = (v: number) => Math.round(v * 1000) / 1000;

function dropCollinear(p: Poly): Poly {
  return p.filter((q, i) => {
    const a = p[(i + p.length - 1) % p.length], b = p[(i + 1) % p.length];
    return (q[0] - a[0]) * (b[1] - a[1]) - (q[1] - a[1]) * (b[0] - a[0]) !== 0;
  });
}

/** Cached per element, resting side and clearance fit, under the project's data folder. */
export function footprintCached(dataDir: string, elem: string, down: Down, fitKey: string, load: () => Triangles): Poly[] {
  const tag = createHash("sha256").update(`${elem}|${down}|${fitKey}|2`).digest("hex").slice(0, 16);
  const dir = join(dataDir, "footprints");
  const path = join(dir, `${elem.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 60)}-${tag}.json`);
  if (existsSync(path)) return JSON.parse(readFileSync(path, "utf8")) as Poly[];
  const fp = footprintOf(load(), down);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path, JSON.stringify(fp));
  return fp;
}
