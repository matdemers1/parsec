import type { Triangles } from "./stl.ts";

/**
 * Light copies of library meshes for the in-browser 3D view (PARSEC-T-10.4). A VAULT module is up to 4 million
 * triangles (200 MB); its preview is at most ~60 thousand (well under a megabyte), made by vertex clustering: corners
 * snapped to a grid sized to hit the budget, merged per cell (averaged), and triangles that collapse dropped. Coarse
 * for a slicer, plenty to turn a part over and see what it is.
 *
 * File format, little-endian: "PRV1", vertex count (u32), triangle count (u32), bounding box min and max (6 × f32),
 * positions quantised to the box (3 × u16 each), padding to 4 bytes, triangles (3 × u32 each). The browser reads it with
 * src/shared/preview.ts.
 */

export const PREVIEW_TRIS = 60_000;

interface Mesh {
  positions: Float32Array;
  triangles: Uint32Array;
  min: [number, number, number];
  max: [number, number, number];
}

function bbox(t: Triangles): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i += 3)
    for (let k = 0; k < 3; k++) {
      if (t[i + k] < min[k]) min[k] = t[i + k];
      if (t[i + k] > max[k]) max[k] = t[i + k];
    }
  return { min, max };
}

/**
 * Cluster at `cells` grid cells along the longest side. Each cell's corners become one, put where it best fits the
 * faces that met there (the least-squares point of their planes, Lindstrom's quadric clustering), so a box's edges and
 * corners stay sharp instead of being rounded off by averaging. Flat or thin cells lean back to the average.
 */
function cluster(t: Triangles, min: number[], max: number[], cells: number): Mesh & { kept: number } {
  const size = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1;
  const cell = size / cells;
  const nx = Math.floor((max[0] - min[0]) / cell) + 1, ny = Math.floor((max[1] - min[1]) / cell) + 1;
  const ids = new Map<number, number>();
  // Per cell: corner sum (x, y, z, n), then the faces' quadric: A (xx xy xz yy yz zz) and b (x y z).
  const acc: number[] = [];
  const W = 13;
  const tris: number[] = [];
  const corner = (i: number) => {
    const key = (Math.floor((t[i + 2] - min[2]) / cell) * ny + Math.floor((t[i + 1] - min[1]) / cell)) * nx + Math.floor((t[i] - min[0]) / cell);
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
      for (let k = 0; k < W; k++) acc.push(0);
    }
    const o = id * W;
    acc[o] += t[i];
    acc[o + 1] += t[i + 1];
    acc[o + 2] += t[i + 2];
    acc[o + 3]++;
    return id;
  };
  const seen = new Set<string>();
  for (let i = 0; i < t.length; i += 9) {
    const a = corner(i), b = corner(i + 3), c = corner(i + 6);
    // This face's plane, weighted by its area, goes to all three cells, kept or not: that's what holds the edges.
    const ux = t[i + 3] - t[i], uy = t[i + 4] - t[i + 1], uz = t[i + 5] - t[i + 2];
    const vx = t[i + 6] - t[i], vy = t[i + 7] - t[i + 1], vz = t[i + 8] - t[i + 2];
    let n0 = uy * vz - uz * vy, n1 = uz * vx - ux * vz, n2 = ux * vy - uy * vx;
    const len = Math.hypot(n0, n1, n2);
    if (len > 0) {
      const area = len / 2;
      n0 /= len;
      n1 /= len;
      n2 /= len;
      const d = -(n0 * t[i] + n1 * t[i + 1] + n2 * t[i + 2]);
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
      }
    }
    if (a === b || b === c || a === c) continue;
    // The same three cells twice the same way round (at this coarseness) is drawn once.
    const k = a < b ? (a < c ? `${a},${b},${c}` : `${c},${a},${b}`) : b < c ? `${b},${c},${a}` : `${c},${a},${b}`;
    if (seen.has(k)) continue;
    seen.add(k);
    tris.push(a, b, c);
  }
  const positions = new Float32Array(ids.size * 3);
  for (let v = 0; v < ids.size; v++) {
    const o = v * W;
    const avg = [acc[o] / acc[o + 3], acc[o + 1] / acc[o + 3], acc[o + 2] / acc[o + 3]];
    // Solve (A + λI) x = b + λ·avg: λ small next to A's strength, so directions the planes pin down follow them and the
    // rest stays at the average.
    const [xx, xy, xz, yy, yz, zz] = acc.slice(o + 4, o + 10);
    const lam = (xx + yy + zz) * 1e-3 + 1e-12;
    const m = [xx + lam, xy, xz, xy, yy + lam, yz, xz, yz, zz + lam];
    const r = [acc[o + 10] + lam * avg[0], acc[o + 11] + lam * avg[1], acc[o + 12] + lam * avg[2]];
    const det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
    let p = avg;
    if (Math.abs(det) > 1e-18) {
      const x = [
        (r[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (r[1] * m[8] - m[5] * r[2]) + m[2] * (r[1] * m[7] - m[4] * r[2])) / det,
        (m[0] * (r[1] * m[8] - m[5] * r[2]) - r[0] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * r[2] - r[1] * m[6])) / det,
        (m[0] * (m[4] * r[2] - r[1] * m[7]) - m[1] * (m[3] * r[2] - r[1] * m[6]) + r[0] * (m[3] * m[7] - m[4] * m[6])) / det,
      ];
      // Only if it lands near its own cell; a wild solve (nearly parallel planes) keeps the average.
      if (Math.hypot(x[0] - avg[0], x[1] - avg[1], x[2] - avg[2]) <= cell * 1.5) p = x.map((c, k) => Math.min(max[k], Math.max(min[k], c)));
    }
    positions.set(p, v * 3);
  }
  return { positions, triangles: Uint32Array.from(tris), min: min as [number, number, number], max: max as [number, number, number], kept: tris.length / 3 };
}

/** A light copy of a mesh: itself if it's already small, else clustered down to about `budget` triangles. */
export function decimate(t: Triangles, budget = PREVIEW_TRIS): Mesh {
  const { min, max } = bbox(t);
  const n = t.length / 9;
  if (n <= budget) {
    // Small already: keep every triangle (corners within a few hundredths of a millimetre merged).
    return cluster(t, min, max, 4096);
  }
  // Cells for the budget: a surface's triangles go roughly with the square of the cells along a side.
  let cells = Math.max(16, Math.round(Math.sqrt(budget) * 1.6));
  for (let tries = 0; tries < 8; tries++) {
    const m = cluster(t, min, max, cells);
    if (m.kept <= budget * 1.15 || cells <= 16) return m;
    cells = Math.max(16, Math.floor(cells * Math.sqrt(budget / m.kept) * 0.97));
  }
  return cluster(t, min, max, cells);
}

/**
 * The light copy as bytes. With `colours` (a plate in its filaments, PARSEC-T-22.7) it's PRV2: after the triangles, the
 * palette (a count, then #RRGGBB as 3 bytes each) and each triangle's palette index, one byte.
 */
export function encodePreview(m: Mesh, colours?: { palette: string[]; tri: Uint8Array }): Buffer {
  const v = m.positions.length / 3, n = m.triangles.length / 3;
  const extra = colours ? 4 + colours.palette.length * 3 + n : 0;
  const buf = Buffer.alloc(36 + v * 6 + (v * 6) % 4 + n * 12 + extra);
  buf.write(colours ? "PRV2" : "PRV1", 0, "latin1");
  buf.writeUInt32LE(v, 4);
  buf.writeUInt32LE(n, 8);
  for (let k = 0; k < 3; k++) {
    buf.writeFloatLE(m.min[k], 12 + k * 4);
    buf.writeFloatLE(m.max[k], 24 + k * 4);
  }
  let o = 36;
  for (let i = 0; i < v; i++)
    for (let k = 0; k < 3; k++) {
      const span = m.max[k] - m.min[k] || 1;
      buf.writeUInt16LE(Math.min(65535, Math.max(0, Math.round(((m.positions[i * 3 + k] - m.min[k]) / span) * 65535))), o);
      o += 2;
    }
  o += (v * 6) % 4; // keep the triangles 4-byte aligned for a Uint32Array view
  for (let i = 0; i < m.triangles.length; i++, o += 4) buf.writeUInt32LE(m.triangles[i], o);
  if (colours) {
    buf.writeUInt32LE(colours.palette.length, o);
    o += 4;
    for (const hex of colours.palette) {
      const c = parseInt(hex.replace("#", "").slice(0, 6), 16) || 0;
      buf.writeUInt8((c >> 16) & 255, o++);
      buf.writeUInt8((c >> 8) & 255, o++);
      buf.writeUInt8(c & 255, o++);
    }
    buf.set(colours.tri, o);
  }
  return buf;
}
