/**
 * Indexed-mesh tools for big imported models (PARSEC-T-6.4): build a mesh from transformed pieces, turn it to its
 * tightest footprint, and thin a sculpt's millions of triangles to what a 0.4 mm nozzle can show.
 */

export interface Mesh {
  /** x, y, z per vertex. */
  v: Float32Array;
  /** Three vertex indices per triangle. */
  t: Uint32Array;
}

/** A typed array that grows as values are pushed. */
export class Grow<T extends Float32Array | Uint32Array> {
  n = 0;
  constructor(
    public a: T,
    private readonly make: (n: number) => T,
  ) {}
  push(x: number) {
    if (this.n === this.a.length) {
      const b = this.make(Math.max(1024, this.a.length * 2));
      b.set(this.a);
      this.a = b;
    }
    this.a[this.n++] = x;
  }
  done(): T {
    return this.a.subarray(0, this.n).slice() as T;
  }
}
export const growF = () => new Grow(new Float32Array(3 * 4096), (n) => new Float32Array(n));
export const growU = () => new Grow(new Uint32Array(3 * 4096), (n) => new Uint32Array(n));

/** 3MF row-vector transform (12 numbers): p · m. */
export type Matrix = number[];
export const IDENTITY: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
export function compose(m1: Matrix | null, m2: Matrix | null): Matrix | null {
  if (!m1) return m2;
  if (!m2) return m1;
  const a = (r: number, c: number) => (r < 3 ? m1[r * 3 + c] : m1[9 + c]);
  const out: number[] = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) out.push(a(r, 0) * m2[c] + a(r, 1) * m2[3 + c] + a(r, 2) * m2[6 + c] + (r === 3 ? m2[9 + c] : 0));
  return out;
}

/** Meshes joined into one, each moved by its matrix. */
export function join(parts: { mesh: Mesh; m: Matrix | null }[]): Mesh {
  const nv = parts.reduce((a, p) => a + p.mesh.v.length, 0);
  const nt = parts.reduce((a, p) => a + p.mesh.t.length, 0);
  const v = new Float32Array(nv);
  const t = new Uint32Array(nt);
  let ov = 0, ot = 0;
  for (const { mesh, m } of parts) {
    const base = ov / 3;
    for (let i = 0; i < mesh.v.length; i += 3) {
      const x = mesh.v[i], y = mesh.v[i + 1], z = mesh.v[i + 2];
      if (m) {
        v[ov++] = x * m[0] + y * m[3] + z * m[6] + m[9];
        v[ov++] = x * m[1] + y * m[4] + z * m[7] + m[10];
        v[ov++] = x * m[2] + y * m[5] + z * m[8] + m[11];
      } else {
        v[ov++] = x;
        v[ov++] = y;
        v[ov++] = z;
      }
    }
    for (let i = 0; i < mesh.t.length; i++) t[ot++] = mesh.t[i] + base;
  }
  return { v, t };
}

export function meshBounds(v: Float32Array): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < v.length; i += 3)
    for (let k = 0; k < 3; k++) {
      if (v[i + k] < min[k]) min[k] = v[i + k];
      if (v[i + k] > max[k]) max[k] = v[i + k];
    }
  return { min, max };
}

/** Convex hull of the mesh seen from above (monotone chain), on points rounded to 0.01 mm. */
export function hullXY(v: Float32Array): [number, number][] {
  const seen = new Set<number>();
  const pts: [number, number][] = [];
  for (let i = 0; i < v.length; i += 3) {
    const x = Math.round(v[i] * 100), y = Math.round(v[i + 1] * 100);
    const k = x * 1_000_003 + y;
    if (seen.has(k)) continue;
    seen.add(k);
    pts.push([x / 100, y / 100]);
  }
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: [number, number][]) => {
    const h: [number, number][] = [];
    for (const p of list) {
      while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop();
      h.push(p);
    }
    h.pop();
    return h;
  };
  return [...half(pts), ...half([...pts].reverse())];
}

/**
 * The turn about Z (radians) that gives the smallest footprint rectangle: one of the hull's edges lies along an axis
 * in the best one (rotating calipers, checked edge by edge).
 */
export function tightestTurn(v: Float32Array): number {
  const h = hullXY(v);
  if (h.length < 3) return 0;
  let best = { area: Infinity, a: 0 };
  for (let i = 0; i < h.length; i++) {
    const [x0, y0] = h[i], [x1, y1] = h[(i + 1) % h.length];
    const a = -Math.atan2(y1 - y0, x1 - x0);
    const c = Math.cos(a), s = Math.sin(a);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of h) {
      const rx = x * c - y * s, ry = x * s + y * c;
      if (rx < minX) minX = rx;
      if (rx > maxX) maxX = rx;
      if (ry < minY) minY = ry;
      if (ry > maxY) maxY = ry;
    }
    const area = (maxX - minX) * (maxY - minY);
    if (area < best.area - 1e-6) best = { area, a };
  }
  // Within a hair of square-on already: leave it as modelled.
  const k = Math.round(best.a / (Math.PI / 2));
  return Math.abs(best.a - k * (Math.PI / 2)) < 1e-3 ? 0 : best.a;
}

/** Turn about Z by `a`, then sit the mesh at the origin (its lowest corner at 0, 0, 0). */
export function turnAndSettle(mesh: Mesh, a: number, also: Mesh[] = []): void {
  const c = Math.cos(a), s = Math.sin(a);
  const all = [mesh, ...also];
  for (const m of all)
    for (let i = 0; i < m.v.length; i += 3) {
      const x = m.v[i], y = m.v[i + 1];
      m.v[i] = x * c - y * s;
      m.v[i + 1] = x * s + y * c;
    }
  const { min } = meshBounds(mesh.v);
  for (const m of all) for (let i = 0; i < m.v.length; i += 3) for (let k = 0; k < 3; k++) m.v[i + k] -= min[k];
}

/**
 * Fewer triangles by quadric clustering (Lindstrom): corners in one `cell` (mm) of a grid merge into one, placed at the
 * least-squares point of the planes of the faces that met there, so surfaces and edges stay where they were; triangles
 * that collapse are dropped. Cells are found by sorting, not hashing, so a 3-million-triangle sculpt fits in ~100 MB.
 * `error` is how far the merged corners sit from those planes (area-weighted RMS per corner): the shape's error.
 */
export function cluster(mesh: Mesh, cell: number): { mesh: Mesh; error: { rms: number; worst: number } } {
  const { min, max } = meshBounds(mesh.v);
  const nv = mesh.v.length / 3;
  const nx = Math.floor((max[0] - min[0]) / cell) + 1, ny = Math.floor((max[1] - min[1]) / cell) + 1;
  const key = new Float64Array(nv);
  for (let i = 0; i < nv; i++)
    key[i] = (Math.floor((mesh.v[i * 3 + 2] - min[2]) / cell) * ny + Math.floor((mesh.v[i * 3 + 1] - min[1]) / cell)) * nx + Math.floor((mesh.v[i * 3] - min[0]) / cell);
  const order = new Uint32Array(nv);
  for (let i = 0; i < nv; i++) order[i] = i;
  order.sort((a, b) => key[a] - key[b]);
  const remap = new Uint32Array(nv);
  let n = 0;
  for (let i = 0; i < nv; i++) {
    if (i > 0 && key[order[i]] !== key[order[i - 1]]) n++;
    remap[order[i]] = n;
  }
  n = nv ? n + 1 : 0;
  // Per cluster: corner sum (x y z count), then the faces' quadric A (xx xy xz yy yz zz), b (x y z), c and area.
  const W = 15;
  const acc = new Float64Array(n * W);
  for (let i = 0; i < nv; i++) {
    const o = remap[i] * W;
    acc[o] += mesh.v[i * 3];
    acc[o + 1] += mesh.v[i * 3 + 1];
    acc[o + 2] += mesh.v[i * 3 + 2];
    acc[o + 3]++;
  }
  const t = growU();
  const tv = mesh.t, v = mesh.v;
  for (let i = 0; i < tv.length; i += 3) {
    const p = tv[i] * 3, q = tv[i + 1] * 3, r = tv[i + 2] * 3;
    const ux = v[q] - v[p], uy = v[q + 1] - v[p + 1], uz = v[q + 2] - v[p + 2];
    const wx = v[r] - v[p], wy = v[r + 1] - v[p + 1], wz = v[r + 2] - v[p + 2];
    let n0 = uy * wz - uz * wy, n1 = uz * wx - ux * wz, n2 = ux * wy - uy * wx;
    const len = Math.hypot(n0, n1, n2);
    const a = remap[tv[i]], b = remap[tv[i + 1]], c = remap[tv[i + 2]];
    if (len > 0) {
      const area = len / 2;
      n0 /= len;
      n1 /= len;
      n2 /= len;
      const d = -(n0 * v[p] + n1 * v[p + 1] + n2 * v[p + 2]);
      for (const id of a === b && b === c ? [a] : a === b ? [a, c] : b === c || a === c ? [a, b] : [a, b, c]) {
        const o = id * W + 4;
        acc[o] += area * n0 * n0;
        acc[o + 1] += area * n0 * n1;
        acc[o + 2] += area * n0 * n2;
        acc[o + 3] += area * n1 * n1;
        acc[o + 4] += area * n1 * n2;
        acc[o + 5] += area * n2 * n2;
        acc[o + 6] -= area * n0 * d;
        acc[o + 7] -= area * n1 * d;
        acc[o + 8] -= area * n2 * d;
        acc[o + 9] += area * d * d;
        acc[o + 10] += area;
      }
    }
    if (a === b || b === c || a === c) continue;
    t.push(a);
    t.push(b);
    t.push(c);
  }
  const out = new Float32Array(n * 3);
  let sq = 0, areaAll = 0, worst = 0;
  for (let id = 0; id < n; id++) {
    const o = id * W;
    const avg = [acc[o] / acc[o + 3], acc[o + 1] / acc[o + 3], acc[o + 2] / acc[o + 3]];
    const xx = acc[o + 4], xy = acc[o + 5], xz = acc[o + 6], yy = acc[o + 7], yz = acc[o + 8], zz = acc[o + 9];
    // (A + λI) x = b + λ·avg: directions the planes pin down follow them, the rest stays at the corners' average.
    const lam = (xx + yy + zz) * 1e-3 + 1e-12;
    const m = [xx + lam, xy, xz, xy, yy + lam, yz, xz, yz, zz + lam];
    const rhs = [acc[o + 10] + lam * avg[0], acc[o + 11] + lam * avg[1], acc[o + 12] + lam * avg[2]];
    const det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
    let x = avg;
    if (Math.abs(det) > 1e-18) {
      const sol = [
        (rhs[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (rhs[1] * m[8] - m[5] * rhs[2]) + m[2] * (rhs[1] * m[7] - m[4] * rhs[2])) / det,
        (m[0] * (rhs[1] * m[8] - m[5] * rhs[2]) - rhs[0] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * rhs[2] - rhs[1] * m[6])) / det,
        (m[0] * (m[4] * rhs[2] - rhs[1] * m[7]) - m[1] * (m[3] * rhs[2] - rhs[1] * m[6]) + rhs[0] * (m[3] * m[7] - m[4] * m[6])) / det,
      ];
      // A wild solve (nearly parallel planes) keeps the average.
      if (Math.hypot(sol[0] - avg[0], sol[1] - avg[1], sol[2] - avg[2]) <= cell * 1.5) x = sol;
    }
    out[id * 3] = x[0];
    out[id * 3 + 1] = x[1];
    out[id * 3 + 2] = x[2];
    // Squared distance to the planes: xᵀAx − 2bᵀx + c, over the area.
    const area = acc[o + 14];
    if (area > 0) {
      const e = Math.max(0, xx * x[0] * x[0] + yy * x[1] * x[1] + zz * x[2] * x[2] + 2 * (xy * x[0] * x[1] + xz * x[0] * x[2] + yz * x[1] * x[2]) - 2 * (acc[o + 10] * x[0] + acc[o + 11] * x[1] + acc[o + 12] * x[2]) + acc[o + 13]);
      sq += e;
      areaAll += area;
      worst = Math.max(worst, Math.sqrt(e / area));
    }
  }
  return { mesh: { v: out, t: t.done() }, error: { rms: areaAll > 0 ? Math.sqrt(sq / areaAll) : 0, worst } };
}

/** Largest cell `thin` uses (mm). A merged corner moves well under a cell from the surface; see `cluster`'s error. */
export const THIN_MAX_CELL = Number(process.env.IMPORT_THIN_MAX_CELL ?? 0.4);

/**
 * Thin a mesh to about `budget` triangles with the finest cell that gets there, never coarser than THIN_MAX_CELL (then
 * it stays over budget). Meshes already within budget are left alone.
 */
export function thin(mesh: Mesh, budget: number): { mesh: Mesh; cell: number | null; error: { rms: number; worst: number } | null } {
  const before = mesh.t.length / 3;
  if (before <= budget) return { mesh, cell: null, error: null };
  // Typical edge length: a surface's triangle count goes with the inverse square of the cell.
  let edge = 0;
  const step = Math.max(1, Math.floor(before / 20_000));
  let k = 0;
  for (let i = 0; i < mesh.t.length; i += 3 * step, k++) {
    const p = mesh.t[i] * 3, q = mesh.t[i + 1] * 3;
    edge += Math.hypot(mesh.v[q] - mesh.v[p], mesh.v[q + 1] - mesh.v[p + 1], mesh.v[q + 2] - mesh.v[p + 2]);
  }
  edge /= Math.max(1, k);
  let cell = Math.min(THIN_MAX_CELL, Math.max(0.005, edge * Math.sqrt(before / budget) * 0.9));
  let best = cluster(mesh, cell);
  for (let tries = 0; tries < 6 && best.mesh.t.length / 3 > budget && cell < THIN_MAX_CELL; tries++) {
    cell = Math.min(THIN_MAX_CELL, cell * Math.max(1.1, Math.sqrt(best.mesh.t.length / 3 / budget)));
    best = cluster(mesh, cell);
  }
  return { mesh: best.mesh, cell: Math.round(cell * 1000) / 1000, error: best.error };
}

/** Triangle soup (nine floats per triangle), as the STL writer takes it. */
export function soup(mesh: Mesh): Float32Array {
  const out = new Float32Array(mesh.t.length * 3);
  for (let i = 0; i < mesh.t.length; i++) {
    const s = mesh.t[i] * 3;
    out[i * 3] = mesh.v[s];
    out[i * 3 + 1] = mesh.v[s + 1];
    out[i * 3 + 2] = mesh.v[s + 2];
  }
  return out;
}
