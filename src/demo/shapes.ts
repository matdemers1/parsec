/**
 * Simple solids for the demo data (PARSEC-T-37.1): boxes, cylinders, tubes and brackets as binary STL, so demo parts
 * have real sizes, volumes and outlines without shipping model files.
 */

type V = [number, number, number];

/** Outward-facing triangles of a convex quad (a, b, c, d counter-clockwise seen from outside). */
const quad = (out: number[], a: V, b: V, c: V, d: V) => out.push(...a, ...b, ...c, ...a, ...c, ...d);

function cuboid(out: number[], x0: number, y0: number, z0: number, w: number, d: number, h: number) {
  const v = (x: number, y: number, z: number): V => [x0 + x * w, y0 + y * d, z0 + z * h];
  quad(out, v(0, 0, 0), v(0, 1, 0), v(1, 1, 0), v(1, 0, 0));
  quad(out, v(0, 0, 1), v(1, 0, 1), v(1, 1, 1), v(0, 1, 1));
  quad(out, v(0, 0, 0), v(1, 0, 0), v(1, 0, 1), v(0, 0, 1));
  quad(out, v(0, 1, 0), v(0, 1, 1), v(1, 1, 1), v(1, 1, 0));
  quad(out, v(0, 0, 0), v(0, 0, 1), v(0, 1, 1), v(0, 1, 0));
  quad(out, v(1, 0, 0), v(1, 1, 0), v(1, 1, 1), v(1, 0, 1));
}

/** A ring wall between radii `ri` (0 for a solid cylinder) and `ro`, from z0 up h. */
function ring(out: number[], cx: number, cy: number, z0: number, ro: number, ri: number, h: number, seg = 40) {
  const at = (r: number, i: number, z: number): V => [cx + r * Math.cos((2 * Math.PI * i) / seg), cy + r * Math.sin((2 * Math.PI * i) / seg), z];
  const top = z0 + h;
  for (let i = 0; i < seg; i++) {
    const j = i + 1;
    quad(out, at(ro, i, z0), at(ro, j, z0), at(ro, j, top), at(ro, i, top));
    if (ri > 0) {
      quad(out, at(ri, j, z0), at(ri, i, z0), at(ri, i, top), at(ri, j, top));
      quad(out, at(ri, i, top), at(ro, i, top), at(ro, j, top), at(ri, j, top));
      quad(out, at(ri, j, z0), at(ro, j, z0), at(ro, i, z0), at(ri, i, z0));
    } else {
      out.push(cx, cy, top, ...at(ro, i, top), ...at(ro, j, top));
      out.push(cx, cy, z0, ...at(ro, j, z0), ...at(ro, i, z0));
    }
  }
}

export type Shape =
  | { box: [number, number, number] }
  | { cylinder: [number, number] }
  | { tube: [number, number, number] }
  | { bracket: [number, number, number, number] }
  | { tray: [number, number, number, number] };

/** Triangles for a shape, in mm. */
export function triangles(s: Shape): number[] {
  const out: number[] = [];
  if ("box" in s) cuboid(out, 0, 0, 0, ...s.box);
  else if ("cylinder" in s) ring(out, s.cylinder[0], s.cylinder[0], 0, s.cylinder[0], 0, s.cylinder[1]);
  else if ("tube" in s) ring(out, s.tube[0], s.tube[0], 0, s.tube[0], s.tube[1], s.tube[2]);
  else if ("bracket" in s) {
    // An L: a base plate and an upright, `t` thick.
    const [w, d, h, t] = s.bracket;
    cuboid(out, 0, 0, 0, w, d, t);
    cuboid(out, 0, 0, t, w, t, h - t);
  } else {
    // An open-topped tray: floor and four walls, `t` thick.
    const [w, d, h, t] = s.tray;
    cuboid(out, 0, 0, 0, w, d, t);
    cuboid(out, 0, 0, t, w, t, h - t);
    cuboid(out, 0, d - t, t, w, t, h - t);
    cuboid(out, 0, t, t, t, d - 2 * t, h - t);
    cuboid(out, w - t, t, t, t, d - 2 * t, h - t);
  }
  return out;
}

/** A binary STL of the shape. */
export function stl(s: Shape): Uint8Array {
  const t = triangles(s);
  const n = t.length / 9;
  const b = Buffer.alloc(84 + n * 50);
  b.write("parsec demo", 0);
  b.writeUInt32LE(n, 80);
  for (let i = 0; i < n; i++) {
    let o = 84 + i * 50 + 12;
    for (let k = 0; k < 9; k++, o += 4) b.writeFloatLE(t[i * 9 + k], o);
  }
  return new Uint8Array(b.buffer, b.byteOffset, b.length);
}
