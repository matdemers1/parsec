import type { decodePreview } from "../../../src/shared/preview.ts";
import type { Holes } from "../../../src/domain/gridfinity.ts";

/**
 * A drawer drawn in 3D before anything is made (PARSEC-T-44.4): each bin's shape worked out here, close enough to see
 * what goes where. The files themselves are always made by the server; nothing here is printed.
 */

export type Mesh = ReturnType<typeof decodePreview>;
type P3 = [number, number, number];

const CELL = 42;
const UNIT = 7;
/** Points round each corner. */
const ROUND = 4;

export interface BinShape {
  w: number;
  d: number;
  h: number;
  divx: number;
  divy: number;
  scoop: boolean;
  tabs: boolean;
  lip: boolean;
  holes?: Holes;
}

export class MeshBuilder {
  private v: number[] = [];
  private t: number[] = [];
  private c: number[] = [];
  private palette: string[] = [];
  private at = 0;

  colour(hex: string) {
    this.at = this.palette.indexOf(hex);
    if (this.at < 0) this.at = this.palette.push(hex) - 1;
    return this;
  }
  private tri(a: P3, b: P3, c: P3) {
    const i = this.v.length / 3;
    this.v.push(...a, ...b, ...c);
    this.t.push(i, i + 1, i + 2);
    this.c.push(this.at);
  }
  quad(a: P3, b: P3, c: P3, d: P3) {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }
  /** Joins two outlines with the same number of points. */
  ring(a: P3[], b: P3[]) {
    for (let i = 0; i < a.length; i++) {
      const j = (i + 1) % a.length;
      this.quad(a[i], a[j], b[j], b[i]);
    }
  }
  cap(a: P3[]) {
    const m: P3 = [0, 0, a[0][2]];
    for (const p of a) {
      m[0] += p[0] / a.length;
      m[1] += p[1] / a.length;
    }
    for (let i = 0; i < a.length; i++) this.tri(m, a[i], a[(i + 1) % a.length]);
  }
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    const at = (z: number): P3[] => [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]];
    this.ring(at(z0), at(z1));
    this.cap(at(z1));
  }
  /** A flat outline in (y, z) pulled along x. */
  bar(x0: number, x1: number, yz: [number, number][]) {
    const a = yz.map(([y, z]): P3 => [x0, y, z]), b = yz.map(([y, z]): P3 => [x1, y, z]);
    this.ring(a, b);
    this.cap(a);
    this.cap(b);
  }
  /** Someone else's model, put with its middle at (x, y), standing on z = 0; `turned` a quarter turn. */
  model(m: Mesh, x: number, y: number, turned: boolean) {
    const mx = (m.min[0] + m.max[0]) / 2, my = (m.min[1] + m.max[1]) / 2, i0 = this.v.length / 3;
    for (let i = 0; i < m.positions.length; i += 3) {
      const [px, py] = [m.positions[i] - mx, m.positions[i + 1] - my];
      this.v.push(x + (turned ? -py : px), y + (turned ? px : py), m.positions[i + 2] - m.min[2]);
    }
    for (const k of m.triangles) this.t.push(i0 + k);
    for (let i = 0; i < m.triangles.length / 3; i++) this.c.push(this.at);
  }
  done(): Mesh {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    this.v.forEach((n, i) => {
      if (n < min[i % 3]) min[i % 3] = n;
      if (n > max[i % 3]) max[i % 3] = n;
    });
    return { positions: new Float32Array(this.v), triangles: new Uint32Array(this.t), min, max, palette: this.palette, colours: new Uint8Array(this.c) };
  }
}

/** A rounded rectangle round (x, y), at a height. */
function outline(x: number, y: number, w: number, d: number, r: number, z: number): P3[] {
  const out: P3[] = [];
  for (const [k, sx, sy] of [[0, 1, 1], [1, -1, 1], [2, -1, -1], [3, 1, -1]] as const)
    for (let i = 0; i <= ROUND; i++) {
      const a = ((k + i / ROUND) * Math.PI) / 2;
      out.push([x + sx * (w / 2 - r) + r * Math.cos(a), y + sy * (d / 2 - r) + r * Math.sin(a), z]);
    }
  return out;
}

/** The foot of one square, from the bottom up: [height, how far in from the square's edge, corner]. */
const FOOT: [number, number, number][] = [[0, 3.2, 0.8], [0.8, 2.4, 1.6], [2.6, 2.4, 1.6], [4.75, 0.25, 3.75]];

/** One bin with its near left corner at (x, y), standing on z = 0. */
export function addBin(m: MeshBuilder, x: number, y: number, b: BinShape) {
  const W = b.w * CELL - 0.5, D = b.d * CELL - 0.5, cx = x + (b.w * CELL) / 2, cy = y + (b.d * CELL) / 2, top = b.h * UNIT;
  for (let i = 0; i < b.w; i++)
    for (let j = 0; j < b.d; j++) {
      const loops = FOOT.map(([z, inset, r]) => outline(x + (i + 0.5) * CELL, y + (j + 0.5) * CELL, CELL - 2 * inset, CELL - 2 * inset, r, z));
      m.cap(loops[0]);
      for (let k = 1; k < loops.length; k++) m.ring(loops[k - 1], loops[k]);
    }
  const at = (inset: number, z: number) => outline(cx, cy, W - 2 * inset, D - 2 * inset, Math.max(0.6, 3.75 - inset), z);
  const high = top + (b.lip ? 3.8 : 0);
  m.cap(at(0, 4.75));
  m.ring(at(0, 4.75), at(0, high));
  if (!b.divx || !b.divy) {
    m.cap(at(b.lip ? 2.6 : 0, top));
    if (b.lip) {
      m.ring(at(2.6, top), at(0.6, high));
      m.ring(at(0.6, high), at(0, high));
    }
    return;
  }
  const wall = 1.2, floor = UNIT, under = b.lip ? top - 2 : top;
  const inner = b.lip ? [at(wall, floor), at(wall, under), at(2.6, top), at(2.6, top + 1.2), at(0.6, high)] : [at(wall, floor), at(wall, top)];
  m.cap(inner[0]);
  for (let k = 1; k < inner.length; k++) m.ring(inner[k - 1], inner[k]);
  m.ring(inner[inner.length - 1], at(0, high));
  const x0 = cx - W / 2 + wall, x1 = cx + W / 2 - wall, y0 = cy - D / 2 + wall, y1 = cy + D / 2 - wall;
  for (let i = 1; i < b.divx; i++) {
    const at = x0 + ((x1 - x0) * i) / b.divx;
    m.box(at - 0.6, y0, floor, at + 0.6, y1, under);
  }
  for (let j = 1; j < b.divy; j++) {
    const at = y0 + ((y1 - y0) * j) / b.divy;
    m.box(x0, at - 0.6, floor, x1, at + 0.6, under);
  }
  const deep = (y1 - y0) / b.divy, tall = under - floor;
  for (let j = 0; j < b.divy; j++) {
    const front = y0 + deep * j + (j ? 0.6 : 0), back = y0 + deep * (j + 1) - (j < b.divy - 1 ? 0.6 : 0);
    const tab = Math.min(13, tall * 0.8, deep * 0.5);
    if (b.tabs) m.bar(x0, x1, [[back, under], [back - tab, under], [back - tab, under - 1.2], [back, under - 1.2 - tab]]);
    const r = Math.min(tall * 0.5, deep * 0.4, 14);
    if (b.scoop)
      m.bar(x0, x1, [[front, floor], ...Array.from({ length: 7 }, (_, i): [number, number] => {
        const a = (i / 6) * (Math.PI / 2);
        return [front + r - r * Math.sin(a), floor + r - r * Math.cos(a)];
      })]);
  }
}

/** A grid floor of W × D squares. */
export function addFloor(m: MeshBuilder, w: number, d: number) {
  const z = 4.65;
  for (let i = 0; i < w; i++)
    for (let j = 0; j < d; j++) {
      const cx = (i + 0.5) * CELL, cy = (j + 0.5) * CELL;
      const loops = [[z, 0.25, 3.75], [2.5, 2.4, 1.6], [0.7, 2.4, 1.6], [0, 3.1, 0.8]].map(([h, inset, r]) => outline(cx, cy, CELL - 2 * inset, CELL - 2 * inset, r, h));
      // The rim's top: from the hole's edge out to the square's own corners.
      const corners = loops[0].map((_, k): P3 => {
        const q = Math.floor(k / (ROUND + 1));
        return [cx + (q === 0 || q === 3 ? 1 : -1) * (CELL / 2), cy + (q < 2 ? 1 : -1) * (CELL / 2), z];
      });
      m.ring(corners, loops[0]);
      for (let k = 1; k < loops.length; k++) m.ring(loops[k - 1], loops[k]);
    }
  const [W, D] = [w * CELL, d * CELL];
  const side = (h: number): P3[] => [[0, 0, h], [W, 0, h], [W, D, h], [0, D, h]];
  m.ring(side(0), side(z));
}

/** About how much plastic a bin is, in mm³, before it's made and measured. */
export function binVolume(b: BinShape): number {
  const W = b.w * CELL - 0.5, D = b.d * CELL - 0.5, top = b.h * UNIT;
  const base = b.w * b.d * 6900 + W * D * 2.25;
  if (!b.divx || !b.divy) return base + W * D * (top - UNIT);
  const wall = 0.95, tall = top - UNIT;
  const sides = 2 * (W + D) * wall * tall, lip = b.lip ? 2 * (W + D) * 7.5 : 0;
  const inside = ((b.divx - 1) * D + (b.divy - 1) * W) * 1.2 * tall;
  const r = Math.min(tall * 0.5, 14);
  return base + sides + lip + inside + (b.tabs ? W * b.divy * 85 : 0) + (b.scoop ? W * b.divy * r * r * 0.215 : 0);
}
