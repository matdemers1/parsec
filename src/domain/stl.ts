import { closeSync, fstatSync, openSync, readFileSync, readSync } from "node:fs";

/** A triangle soup: 9 floats per triangle (x1 y1 z1 x2 y2 z2 x3 y3 z3). */
export type Triangles = Float32Array;

export function readStl(path: string): Triangles {
  return parseStl(readFileSync(path));
}

export function parseStl(buf: Buffer): Triangles {
  if (buf.length >= 84) {
    const n = buf.readUInt32LE(80);
    if (84 + n * 50 === buf.length) {
      const out = new Float32Array(n * 9);
      for (let i = 0; i < n; i++) {
        const o = 84 + i * 50 + 12;
        for (let k = 0; k < 9; k++) out[i * 9 + k] = buf.readFloatLE(o + k * 4);
      }
      return out;
    }
  }
  // ASCII
  const vs: number[] = [];
  for (const line of buf.toString("latin1").split("\n")) {
    const t = line.trim();
    if (!t.startsWith("vertex")) continue;
    const [, x, y, z] = t.split(/\s+/);
    vs.push(Number(x), Number(y), Number(z));
  }
  return Float32Array.from(vs);
}

export interface Bounds {
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
}

export function bounds(t: Triangles): Bounds {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = t[i + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}

/** Clearance-fit multipliers in the STL's own axes (x, y, z), on top of the project scale; null is 1, 1, 1. */
export type FitScale = [number, number, number] | null;

export function fitSize(size: [number, number, number], f: FitScale): [number, number, number] {
  return f ? [size[0] * f[0], size[1] * f[1], size[2] * f[2]] : size;
}

/**
 * A fit zone: a cylinder in the STL's own axes (1:1 mm) whose vertices are drawn toward its axis by `across`, length
 * kept. For a part whose male pins print too tight while its holes fit (Technic pin connector 6055630): the pins
 * shrink, the rest stays. `at` is the axis's position in the other two axes, in order (axis y: [x, z]).
 */
export interface FitZone {
  axis: "x" | "y" | "z";
  at: [number, number];
  /** Along the axis, inclusive. */
  from: number;
  to: number;
  /** Vertices this far from the axis or nearer move; the part around the zone stays. */
  r: number;
  across: number;
}
export type FitZones = FitZone[] | null;

/** The cache key a part's fit gives: its scale alone unless it has zones, so parts without any keep their old keys. */
export const fitKey = (f: FitScale, zones?: FitZones) => JSON.stringify(zones?.length ? [f, zones] : f);

/** Fit zones first (they're in the STL's own coordinates), then the whole-part fit. Moves vertices only: a closed mesh stays closed. */
export function fitMesh(t: Triangles, f: FitScale, zones: FitZones = null): Triangles {
  if (!f && !zones?.length) return t;
  const out = new Float32Array(t);
  for (const z of zones ?? []) {
    const a = "xyz".indexOf(z.axis);
    const [u, v] = [0, 1, 2].filter((k) => k !== a);
    const eps = 1e-3;
    for (let i = 0; i < out.length; i += 3) {
      const along = out[i + a];
      if (along < z.from - eps || along > z.to + eps) continue;
      const du = out[i + u] - z.at[0];
      const dv = out[i + v] - z.at[1];
      if (du * du + dv * dv > (z.r + eps) * (z.r + eps)) continue;
      out[i + u] = z.at[0] + du * z.across;
      out[i + v] = z.at[1] + dv * z.across;
    }
  }
  if (f) for (let i = 0; i < out.length; i++) out[i] *= f[i % 3];
  return out;
}

export function volume(t: Triangles): number {
  let v = 0;
  for (let i = 0; i < t.length; i += 9) {
    const [x1, y1, z1, x2, y2, z2, x3, y3, z3] = t.subarray(i, i + 9);
    v += x1 * (y2 * z3 - z2 * y3) - y1 * (x2 * z3 - z2 * x3) + z1 * (x2 * y3 - y2 * x3);
  }
  return Math.abs(v) / 6;
}

/** The six ways a part can rest on the bed, named by the model direction that points down. */
export const DOWNS = ["-y", "+y", "-z", "+z", "-x", "+x"] as const;
export type Down = (typeof DOWNS)[number];

/**
 * Geometry features, at 1:1 in mm, in the STLs' LDraw-style axes where **+Y is up (studs up)**.
 * LEGO units: a plate is 3.2 mm, a brick 9.6 mm, a stud 1.7 mm tall and 4.8 mm across (18.1 mm² on top).
 * - topShare: flat upward area at the very top, over the footprint (X×Z).
 * - studBaseShare: flat upward area 1.7 mm below the top: the deck studs stand on.
 * - studs: top area / one stud's top area, when the part looks studded.
 * - slopeShare: share of the top-down height map tilted 15°–80° (slopes and curves seen from above; holes don't count).
 * - fill: solid volume over bounding-box volume.
 * - contact: flat area touching the bed for each resting direction.
 */
export interface Features {
  topShare: number;
  studBaseShare: number;
  studs: number;
  slopeShare: number;
  fill: number;
  contact: Record<Down, number>;
}

const STUD_TOP_MM2 = Math.PI * 2.4 * 2.4;

export function features(t: Triangles, b: Bounds, vol: number): Features {
  const footprint = Math.max(b.size[0] * b.size[2], 1e-6);
  const flatUp: [number, number][] = []; // [y, area] of faces pointing straight up
  const contact: Record<Down, number> = { "-y": 0, "+y": 0, "-z": 0, "+z": 0, "-x": 0, "+x": 0 };
  for (let i = 0; i < t.length; i += 9) {
    const ax = t[i + 3] - t[i], ay = t[i + 4] - t[i + 1], az = t[i + 5] - t[i + 2];
    const bx = t[i + 6] - t[i], by = t[i + 7] - t[i + 1], bz = t[i + 8] - t[i + 2];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz);
    if (len === 0) continue;
    const area = len / 2;
    const n = [nx / len, ny / len, nz / len];
    const mid = [(t[i] + t[i + 3] + t[i + 6]) / 3, (t[i + 1] + t[i + 4] + t[i + 7]) / 3, (t[i + 2] + t[i + 5] + t[i + 8]) / 3];
    const cy = n[1];
    if (cy >= 0.966) flatUp.push([mid[1], area]);
    for (let k = 0; k < 3; k++) {
      const axis = "xyz"[k];
      if (n[k] < -0.985 && Math.abs(mid[k] - b.min[k]) < 0.05) contact[`-${axis}` as Down] += area;
      if (n[k] > 0.985 && Math.abs(mid[k] - b.max[k]) < 0.05) contact[`+${axis}` as Down] += area;
    }
  }
  // Stud tops carry raised lettering a few tenths of a mm high, so "the top" is a band, not a plane.
  const top = flatUp.reduce((a, [fy, fa]) => (fy >= b.max[1] - 0.45 ? a + fa : a), 0);
  const base = flatUp.reduce((a, [fy, fa]) => (fy <= b.max[1] - 1.5 && fy >= b.max[1] - 2.2 ? a + fa : a), 0);
  const bboxVol = Math.max(b.size[0] * b.size[1] * b.size[2], 1e-6);
  const studded = base > top && top >= STUD_TOP_MM2 * 0.6;
  return {
    topShare: top / footprint,
    studBaseShare: base / footprint,
    studs: studded ? Math.round(top / STUD_TOP_MM2) : 0,
    slopeShare: slopeShare(t, b),
    fill: vol / bboxVol,
    contact,
  };
}

/** Rasterise the part seen from above (+Y) into a 0.5 mm height map and measure how much of it is tilted. */
function slopeShare(t: Triangles, b: Bounds): number {
  const cell = 0.5;
  const nx = Math.max(1, Math.ceil(b.size[0] / cell)), nz = Math.max(1, Math.ceil(b.size[2] / cell));
  const h = new Float32Array(nx * nz).fill(-Infinity);
  for (let i = 0; i < t.length; i += 9) {
    const x1 = (t[i] - b.min[0]) / cell, z1 = (t[i + 2] - b.min[2]) / cell, y1 = t[i + 1];
    const x2 = (t[i + 3] - b.min[0]) / cell, z2 = (t[i + 5] - b.min[2]) / cell, y2 = t[i + 4];
    const x3 = (t[i + 6] - b.min[0]) / cell, z3 = (t[i + 8] - b.min[2]) / cell, y3 = t[i + 7];
    const area = (x2 - x1) * (z3 - z1) - (x3 - x1) * (z2 - z1);
    if (Math.abs(area) < 1e-9) continue;
    const minX = Math.max(0, Math.floor(Math.min(x1, x2, x3))), maxX = Math.min(nx - 1, Math.ceil(Math.max(x1, x2, x3)));
    const minZ = Math.max(0, Math.floor(Math.min(z1, z2, z3))), maxZ = Math.min(nz - 1, Math.ceil(Math.max(z1, z2, z3)));
    for (let pz = minZ; pz <= maxZ; pz++) {
      for (let px = minX; px <= maxX; px++) {
        const cx = px + 0.5, cz = pz + 0.5;
        const w1 = ((x2 - cx) * (z3 - cz) - (x3 - cx) * (z2 - cz)) / area;
        const w2 = ((x3 - cx) * (z1 - cz) - (x1 - cx) * (z3 - cz)) / area;
        const w3 = 1 - w1 - w2;
        if (w1 < 0 || w2 < 0 || w3 < 0) continue;
        const y = w1 * y1 + w2 * y2 + w3 * y3;
        if (y > h[pz * nx + px]) h[pz * nx + px] = y;
      }
    }
  }
  const lo = Math.tan((15 * Math.PI) / 180), hi = Math.tan((80 * Math.PI) / 180);
  let filled = 0, tilted = 0;
  for (let z = 1; z < nz - 1; z++) {
    for (let x = 1; x < nx - 1; x++) {
      const c = h[z * nx + x];
      if (c === -Infinity) continue;
      filled++;
      const l = h[z * nx + x - 1], r = h[z * nx + x + 1], u = h[(z - 1) * nx + x], d = h[(z + 1) * nx + x];
      if ([l, r, u, d].some((v) => v === -Infinity)) continue;
      // Both sides of a step agree only on a real slope; a stud edge is a cliff on one side and flat on the other.
      const gx = Math.min(Math.abs(r - c), Math.abs(c - l)) / cell;
      const gz = Math.min(Math.abs(d - c), Math.abs(c - u)) / cell;
      const g = Math.hypot(gx, gz);
      if (g >= lo && g <= hi) tilted++;
    }
  }
  return filled === 0 ? 0 : tilted / filled;
}

/**
 * Which way down to print. Studs up (resting on -Y) unless another face gives at least twice the bed contact,
 * as with round pins and axles that would otherwise roll.
 */
export function chooseDown(f: Features): Down {
  const best = DOWNS.reduce((a, d) => (f.contact[d] > f.contact[a] ? d : a), "-y" as Down);
  return f.contact["-y"] * 2 >= f.contact[best] ? "-y" : best;
}

/** Model-space size after resting on `down` (bed X, bed Y, height). */
export function orientedSize(size: [number, number, number], down: Down): [number, number, number] {
  const [x, y, z] = size;
  switch (down) {
    case "-y":
    case "+y":
      return [x, z, y];
    case "-z":
    case "+z":
      return [x, y, z];
    case "-x":
    case "+x":
      return [y, z, x];
  }
}

/** Row-major 3×3 rotation that turns `down` into -Z. */
export function downRotation(down: Down): number[] {
  switch (down) {
    case "-y": return [1, 0, 0, 0, 0, -1, 0, 1, 0]; // (x, y, z) -> (x, -z, y)
    case "+y": return [1, 0, 0, 0, 0, 1, 0, -1, 0]; // (x, y, z) -> (x, z, -y)
    case "-z": return [1, 0, 0, 0, 1, 0, 0, 0, 1];
    case "+z": return [1, 0, 0, 0, -1, 0, 0, 0, -1];
    case "-x": return [0, 1, 0, 0, 0, 1, 1, 0, 0]; // (x, y, z) -> (y, z, x)
    case "+x": return [0, 1, 0, 0, 0, -1, -1, 0, 0]; // (x, y, z) -> (y, -z, -x)
  }
}

/** An indexed mesh, with shared vertices, for the 3MF writer. Centred on the bounding-box centre. */
export interface IndexedMesh {
  vertices: Float32Array;
  triangles: Uint32Array;
}

/** The middle of the mesh's bounding box: where indexMesh puts the origin. */
export function meshCentre(t: Triangles): [number, number, number] {
  const b = bounds(t);
  return [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
}

/**
 * Shared vertices, moved so `c` (the bounding box's middle unless given) is the origin. Corners merge when their floats
 * are identical (as an STL's shared corners are), found through an open-addressing table on their bits rather than
 * string keys, so a million-triangle part indexes in tens of megabytes (PARSEC-T-6.4).
 */
export function indexMesh(t: Triangles, c: [number, number, number] = meshCentre(t)): IndexedMesh {
  const n = t.length / 3;
  let cap = 1 << Math.ceil(Math.log2(Math.max(64, n)));
  let slots = new Int32Array(cap).fill(-1);
  const bits = new Uint32Array(t.buffer, t.byteOffset, t.length);
  const first = new Uint32Array(n);
  let count = 0;
  const tris = new Uint32Array(n);
  const hash = (a: number, b: number, d: number) => (Math.imul(a, 0x9e3779b1) ^ Math.imul(b ^ (b >>> 15), 0x85ebca77) ^ Math.imul(d ^ (d >>> 13), 0xc2b2ae3d)) >>> 0;
  const same = (v: number, i: number) => bits[first[v]] === bits[i] && bits[first[v] + 1] === bits[i + 1] && bits[first[v] + 2] === bits[i + 2];
  for (let i = 0; i < t.length; i += 3) {
    let s = hash(bits[i], bits[i + 1], bits[i + 2]) & (cap - 1);
    let v = slots[s];
    while (v !== -1 && !same(v, i)) {
      s = (s + 1) & (cap - 1);
      v = slots[s];
    }
    if (v === -1) {
      v = count++;
      first[v] = i;
      slots[s] = v;
      if (count * 2 > cap) {
        cap *= 2;
        slots = new Int32Array(cap).fill(-1);
        for (let u = 0; u < count; u++) {
          let q = hash(bits[first[u]], bits[first[u] + 1], bits[first[u] + 2]) & (cap - 1);
          while (slots[q] !== -1) q = (q + 1) & (cap - 1);
          slots[q] = u;
        }
      }
    }
    tris[i / 3] = v;
  }
  const vertices = new Float32Array(count * 3);
  for (let v = 0; v < count; v++) for (let k = 0; k < 3; k++) vertices[v * 3 + k] = t[first[v] + k] - c[k];
  return { vertices, triangles: tris };
}

/**
 * The side to print a generic part on (PARSEC-T-6.3): the direction with the most flat, outward-facing area on the
 * part's outside (the bounding box's face), i.e. its largest flat face goes on the bed. Faces set in from the outside
 * don't count: they can't touch the bed (a skin with a lip has more area facing in than out, and laid on it floated).
 * Ties go to -z (most STLs are modelled Z-up, sitting on z = 0), then the lowest print. The v1 build's LEGO parts use
 * chooseDown instead (studs up).
 */
export function largestFaceDown(t: Triangles, size: [number, number, number]): Down {
  const area: Record<Down, number> = { "-x": 0, "+x": 0, "-y": 0, "+y": 0, "-z": 0, "+z": 0 };
  const b = bounds(t);
  const on = (i: number, k: number, lim: number) => Math.abs(t[i + k] - lim) < 0.05 && Math.abs(t[i + 3 + k] - lim) < 0.05 && Math.abs(t[i + 6 + k] - lim) < 0.05;
  for (let i = 0; i < t.length; i += 9) {
    const ax = t[i + 3] - t[i], ay = t[i + 4] - t[i + 1], az = t[i + 5] - t[i + 2];
    const bx = t[i + 6] - t[i], by = t[i + 7] - t[i + 1], bz = t[i + 8] - t[i + 2];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz);
    if (len === 0) continue;
    const a = len / 2;
    if (nx / len < -0.995 && on(i, 0, b.min[0])) area["-x"] += a;
    else if (nx / len > 0.995 && on(i, 0, b.max[0])) area["+x"] += a;
    else if (ny / len < -0.995 && on(i, 1, b.min[1])) area["-y"] += a;
    else if (ny / len > 0.995 && on(i, 1, b.max[1])) area["+y"] += a;
    else if (nz / len < -0.995 && on(i, 2, b.min[2])) area["-z"] += a;
    else if (nz / len > 0.995 && on(i, 2, b.max[2])) area["+z"] += a;
  }
  const order: Down[] = ["-z", ...DOWNS.filter((d) => d !== "-z")];
  const best = Math.max(...Object.values(area));
  const ties = order.filter((d) => area[d] >= best * 0.98);
  return ties.sort((p, q) => (p === "-z" ? -1 : q === "-z" ? 1 : orientedSize(size, p)[2] - orientedSize(size, q)[2]))[0];
}

/** Binary STL. */
export function writeStl(t: Triangles, name = "parsec"): Buffer {
  const n = t.length / 9;
  const buf = Buffer.alloc(84 + n * 50);
  buf.write(name.slice(0, 79), 0, "ascii");
  buf.writeUInt32LE(n, 80);
  for (let i = 0; i < n; i++) {
    const o = 84 + i * 50;
    for (let k = 0; k < 9; k++) buf.writeFloatLE(t[i * 9 + k], o + 12 + k * 4);
  }
  return buf;
}

/**
 * An indexed mesh straight from an STL file, without holding the file or a triangle soup in memory (PARSEC-T-10.3):
 * binary STLs are read in blocks and their corners merged by exact float value in an open-addressing table, so a
 * 4-million-triangle VAULT module takes ~150 MB rather than the gigabytes a soup plus string keys would. Centred on the
 * bounding box like indexMesh. ASCII files (small, in practice) go the ordinary way.
 */
export function readStlIndexed(path: string): IndexedMesh & { size: [number, number, number] } {
  const fd = openSync(path, "r");
  try {
    const head = Buffer.alloc(84);
    readSync(fd, head, 0, 84, 0);
    const n = head.readUInt32LE(80);
    if (84 + n * 50 !== fstatSync(fd).size) {
      const t = readStl(path);
      return { ...indexMesh(t), size: bounds(t).size };
    }
    // Table of vertex ids, sized to a power of two at least twice the likely vertex count (a closed mesh has ~n/2).
    let cap = 1 << Math.ceil(Math.log2(Math.max(64, n * 2)));
    let slots = new Int32Array(cap).fill(-1);
    let verts = new Float32Array(Math.max(48, Math.ceil(n * 0.6) * 3));
    let bits = new Uint32Array(verts.buffer);
    let count = 0;
    const tris = new Uint32Array(n * 3);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    const f32 = new Float32Array(3), u32 = new Uint32Array(f32.buffer);
    const hash = (a: number, b: number, c: number) => (Math.imul(a, 0x9e3779b1) ^ Math.imul(b ^ (b >>> 15), 0x85ebca77) ^ Math.imul(c ^ (c >>> 13), 0xc2b2ae3d)) >>> 0;
    const grow = () => {
      cap *= 2;
      slots = new Int32Array(cap).fill(-1);
      for (let v = 0; v < count; v++) {
        let s = hash(bits[v * 3], bits[v * 3 + 1], bits[v * 3 + 2]) & (cap - 1);
        while (slots[s] !== -1) s = (s + 1) & (cap - 1);
        slots[s] = v;
      }
    };
    const vertex = (): number => {
      const a = u32[0], b = u32[1], c = u32[2];
      let s = hash(a, b, c) & (cap - 1);
      for (;;) {
        const v = slots[s];
        if (v === -1) break;
        if (bits[v * 3] === a && bits[v * 3 + 1] === b && bits[v * 3 + 2] === c) return v;
        s = (s + 1) & (cap - 1);
      }
      if ((count + 1) * 3 > verts.length) {
        const bigger = new Float32Array(verts.length * 2);
        bigger.set(verts);
        verts = bigger;
        bits = new Uint32Array(verts.buffer);
      }
      verts.set(f32, count * 3);
      for (let k = 0; k < 3; k++) {
        if (f32[k] < lo[k]) lo[k] = f32[k];
        if (f32[k] > hi[k]) hi[k] = f32[k];
      }
      slots[s] = count;
      if (++count * 2 > cap) grow();
      return count - 1;
    };
    const BLOCK = 50 * 160_000;
    const buf = Buffer.alloc(BLOCK);
    for (let t = 0; t < n; ) {
      const take = Math.min(n - t, BLOCK / 50);
      readSync(fd, buf, 0, take * 50, 84 + t * 50);
      for (let i = 0; i < take; i++) {
        const o = i * 50 + 12;
        for (let corner = 0; corner < 3; corner++) {
          f32[0] = buf.readFloatLE(o + corner * 12);
          f32[1] = buf.readFloatLE(o + corner * 12 + 4);
          f32[2] = buf.readFloatLE(o + corner * 12 + 8);
          tris[(t + i) * 3 + corner] = vertex();
        }
      }
      t += take;
    }
    const c = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
    const vertices = verts.slice(0, count * 3);
    for (let v = 0; v < count; v++) for (let k = 0; k < 3; k++) vertices[v * 3 + k] -= c[k];
    return { vertices, triangles: tris, size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]] };
  } finally {
    closeSync(fd);
  }
}
