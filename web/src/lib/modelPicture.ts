import { unzipSync } from "fflate";

/**
 * A look at a model file before it's sent, made in the browser (PARSEC-T-45.3): an STL's size and a small drawing of it,
 * or the picture a slicer put in a 3MF. Anything it can't read, or a very big file, simply has none.
 */
export interface ModelLook {
  /** Width, depth and height as modeled, in mm; an STL's only. */
  size: [number, number, number] | null;
  picture: string | null;
}

const NONE: ModelLook = { size: null, picture: null };
const LIMIT = 80 * 2 ** 20;

export async function lookAt(file: File): Promise<ModelLook> {
  if (file.size > LIMIT) return NONE;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (/\.3mf$/i.test(file.name)) return { size: null, picture: thumbnail(bytes) };
    if (!/\.stl$/i.test(file.name)) return NONE;
    const t = triangles(bytes);
    if (!t.length) return NONE;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < t.length; i++) {
      const k = i % 3;
      if (t[i] < lo[k]) lo[k] = t[i];
      if (t[i] > hi[k]) hi[k] = t[i];
    }
    return { size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]], picture: draw(t, lo, hi) };
  } catch {
    return NONE;
  }
}

/** Whether it goes on a bed some way up, square to it. */
export function fits(size: [number, number, number], bed: { x: number; y: number; z: number }) {
  const s = [...size].sort((a, b) => a - b), b = [bed.x, bed.y, bed.z].sort((x, y) => x - y);
  return s.every((v, i) => v <= b[i] + 0.01);
}

function thumbnail(zip: Uint8Array): string | null {
  let taken = 0;
  const pics = unzipSync(zip, { filter: (f) => /(^|\/)(plate_1|thumbnail)\.png$/i.test(f.name) && f.originalSize < 4 * 2 ** 20 && taken++ < 4 });
  const [png] = Object.values(pics);
  return png ? URL.createObjectURL(new Blob([png as Uint8Array<ArrayBuffer>], { type: "image/png" })) : null;
}

function triangles(b: Uint8Array): Float32Array {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const n = b.length >= 84 ? v.getUint32(80, true) : 0;
  if (n && 84 + n * 50 === b.length) {
    const out = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) out[i * 9 + k] = v.getFloat32(84 + i * 50 + 12 + k * 4, true);
    return out;
  }
  const text = new TextDecoder().decode(b);
  return Float32Array.from([...text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].flatMap((m) => [Number(m[1]), Number(m[2]), Number(m[3])]));
}

/** Seen from above one corner and lit from the front, with a depth for every dot so near faces cover far ones. */
function draw(t: Float32Array, lo: number[], hi: number[]): string | null {
  const px = 144;
  if (t.length / 9 > 400_000) return null;
  const c = document.createElement("canvas");
  c.width = c.height = px;
  const g = c.getContext("2d");
  if (!g) return null;
  const mid = lo.map((v, i) => (v + hi[i]) / 2);
  const [ca, sa, ce, se] = [Math.cos(-0.7), Math.sin(-0.7), Math.cos(0.6), Math.sin(0.6)];
  // Across, up, and away from the eye.
  const p = new Float32Array(t.length);
  let reach = 1e-6;
  for (let i = 0; i < t.length; i += 3) {
    const x = t[i] - mid[0], y = t[i + 1] - mid[1], z = t[i + 2] - mid[2];
    const w = x * sa + y * ca;
    p[i] = x * ca - y * sa;
    p[i + 1] = z * ce + w * se;
    p[i + 2] = w * ce - z * se;
    reach = Math.max(reach, Math.abs(p[i]), Math.abs(p[i + 1]));
  }
  const k = (px * 0.45) / reach, depth = new Float32Array(px * px).fill(Infinity), img = g.createImageData(px, px);
  for (let f = 0; f < p.length; f += 9) {
    const e = [p[f + 3] - p[f], p[f + 4] - p[f + 1], p[f + 5] - p[f + 2]], h = [p[f + 6] - p[f], p[f + 7] - p[f + 1], p[f + 8] - p[f + 2]];
    const n = [e[1] * h[2] - e[2] * h[1], e[2] * h[0] - e[0] * h[2], e[0] * h[1] - e[1] * h[0]];
    if (!n[2]) continue;
    const shade = 60 + 165 * Math.min(1, Math.abs((n[0] * -0.35 + n[1] * 0.75 - n[2] * 0.55) / Math.hypot(n[0], n[1], n[2])));
    const xs = [0, 3, 6].map((o) => px / 2 + p[f + o] * k), ys = [0, 3, 6].map((o) => px / 2 - p[f + o + 1] * k);
    const area = (xs[1] - xs[0]) * (ys[2] - ys[0]) - (xs[2] - xs[0]) * (ys[1] - ys[0]);
    if (!area) continue;
    for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= Math.min(px - 1, Math.ceil(Math.max(...ys))); y++)
      for (let x = Math.max(0, Math.floor(Math.min(...xs))); x <= Math.min(px - 1, Math.ceil(Math.max(...xs))); x++) {
        const b1 = ((x - xs[0]) * (ys[2] - ys[0]) - (xs[2] - xs[0]) * (y - ys[0])) / area, b2 = ((xs[1] - xs[0]) * (y - ys[0]) - (x - xs[0]) * (ys[1] - ys[0])) / area;
        if (b1 < -0.001 || b2 < -0.001 || b1 + b2 > 1.001) continue;
        const d = p[f + 2] + b1 * e[2] + b2 * h[2], at = y * px + x;
        if (d >= depth[at]) continue;
        depth[at] = d;
        img.data[at * 4] = img.data[at * 4 + 1] = img.data[at * 4 + 2] = shade;
        img.data[at * 4 + 3] = 255;
      }
  }
  g.putImageData(img, 0, 0);
  return c.toDataURL();
}
