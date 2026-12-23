import { deflateSync } from "node:zlib";
import { bounds, type Triangles } from "./stl.ts";

/**
 * A small software rasteriser for the public part thumbnails (PARSEC-T-0.4): flat-shaded, z-buffered,
 * transparent background, no GPU. The booklet-derived thumbnails stay owner-only; these are ours.
 */

export type Mat3 = [number, number, number, number, number, number, number, number, number];

export function rotX(a: number): Mat3 {
  const c = Math.cos(a), s = Math.sin(a);
  return [1, 0, 0, 0, c, -s, 0, s, c];
}
export function rotY(a: number): Mat3 {
  const c = Math.cos(a), s = Math.sin(a);
  return [c, 0, s, 0, 1, 0, -s, 0, c];
}
export function rotZ(a: number): Mat3 {
  const c = Math.cos(a), s = Math.sin(a);
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}
export function mul(a: Mat3, b: Mat3): Mat3 {
  const r = new Array(9).fill(0) as Mat3;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return r;
}
export function apply(m: Mat3, t: Triangles): Triangles {
  const out = new Float32Array(t.length);
  for (let i = 0; i < t.length; i += 3) {
    const x = t[i], y = t[i + 1], z = t[i + 2];
    out[i] = m[0] * x + m[1] * y + m[2] * z;
    out[i + 1] = m[3] * x + m[4] * y + m[5] * z;
    out[i + 2] = m[6] * x + m[7] * y + m[8] * z;
  }
  return out;
}

/** The camera for catalogue thumbnails: a three-quarter view from above, model Z up. */
export const THUMB_VIEW: Mat3 = mul(rotX(-Math.PI / 2 + 0.6), rotZ(-Math.PI / 4 - 0.35));

export interface RenderOptions {
  size: number;
  /** Not as tall as it is wide: a plate on its bed. */
  height?: number;
  colour: string; // #rrggbb
  /** A colour per triangle instead: an index into `palette` (a plate in its filaments). `flat` ones take no light. */
  colours?: { palette: string[]; tri: Uint8Array; flat?: Set<number> };
  view?: Mat3;
  /** Anti-alias by rendering at this multiple and box-filtering down. */
  supersample?: number;
}

function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/** Where a point of the model lands in the picture `rasterise` makes of `tris`, as fractions of its width and height. */
export function projector(tris: Triangles, opts: Pick<RenderOptions, "size" | "height" | "view">): (p: [number, number, number]) => [number, number] {
  const view = opts.view ?? THUMB_VIEW;
  const b = bounds(apply(view, tris));
  const W = opts.size, H = opts.height ?? opts.size;
  const pad = 0.06 * W;
  const k = Math.min((W - 2 * pad) / (b.size[0] || 1), (H - 2 * pad) / (b.size[1] || 1));
  const ox = pad + (W - 2 * pad - b.size[0] * k) / 2, oy = pad + (H - 2 * pad - b.size[1] * k) / 2;
  return (p) => {
    const [x, y] = apply(view, new Float32Array(p));
    return [(ox + (x - b.min[0]) * k) / W, (oy + (b.max[1] - y) * k) / H];
  };
}

/** Render to RGBA pixels. Screen x right, y down; the view matrix maps model space so +z points at the viewer. */
export function rasterise(tris: Triangles, opts: RenderOptions): Uint8ClampedArray {
  const ss = opts.supersample ?? 3;
  const N = opts.size * ss;
  const H = (opts.height ?? opts.size) * ss;
  const t = apply(opts.view ?? THUMB_VIEW, tris);
  const b = bounds(t);
  const pad = 0.06 * N;
  const k = Math.min((N - 2 * pad) / (b.size[0] || 1), (H - 2 * pad) / (b.size[1] || 1));
  const ox = pad + ((N - 2 * pad) - b.size[0] * k) / 2;
  const oy = pad + ((H - 2 * pad) - b.size[1] * k) / 2;
  const zbuf = new Float32Array(N * H).fill(-Infinity);
  const shade = new Float32Array(N * H).fill(-1);
  const of = opts.colours ? new Uint8Array(N * H) : null;
  // Light from upper left, towards the viewer.
  const L = normalise([-0.45, 0.6, 0.66]);
  for (let i = 0; i < t.length; i += 9) {
    const x1 = ox + (t[i] - b.min[0]) * k, y1 = oy + (b.max[1] - t[i + 1]) * k, z1 = t[i + 2];
    const x2 = ox + (t[i + 3] - b.min[0]) * k, y2 = oy + (b.max[1] - t[i + 4]) * k, z2 = t[i + 5];
    const x3 = ox + (t[i + 6] - b.min[0]) * k, y3 = oy + (b.max[1] - t[i + 7]) * k, z3 = t[i + 8];
    // Normal in view space (y flipped back to up).
    const ax = t[i + 3] - t[i], ay = t[i + 4] - t[i + 1], az = t[i + 5] - t[i + 2];
    const bx = t[i + 6] - t[i], by = t[i + 7] - t[i + 1], bz = t[i + 8] - t[i + 2];
    const n = normalise([ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx]);
    // Two-sided: STL winding is not always trustworthy.
    const lambert = Math.abs(n[0] * L[0] + n[1] * L[1] + n[2] * L[2]);
    const c = opts.colours?.tri[i / 9] ?? 0;
    const s = opts.colours?.flat?.has(c) ? 1 : 0.38 + 0.62 * lambert;
    const minX = Math.max(0, Math.floor(Math.min(x1, x2, x3))), maxX = Math.min(N - 1, Math.ceil(Math.max(x1, x2, x3)));
    const minY = Math.max(0, Math.floor(Math.min(y1, y2, y3))), maxY = Math.min(H - 1, Math.ceil(Math.max(y1, y2, y3)));
    const area = (x2 - x1) * (y3 - y1) - (x3 - x1) * (y2 - y1);
    if (Math.abs(area) < 1e-9) continue;
    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        const cx = px + 0.5, cy = py + 0.5;
        const w1 = ((x2 - cx) * (y3 - cy) - (x3 - cx) * (y2 - cy)) / area;
        const w2 = ((x3 - cx) * (y1 - cy) - (x1 - cx) * (y3 - cy)) / area;
        const w3 = 1 - w1 - w2;
        if (w1 < 0 || w2 < 0 || w3 < 0) continue;
        const z = w1 * z1 + w2 * z2 + w3 * z3;
        const idx = py * N + px;
        if (z > zbuf[idx]) {
          zbuf[idx] = z;
          shade[idx] = s;
          if (of) of[idx] = c;
        }
      }
    }
  }
  // Very dark colours vanish on dark backgrounds; lift them to a charcoal.
  const lift = (c: number) => Math.max(c, 64);
  const inks = (opts.colours?.palette ?? [opts.colour]).map((h, i) => (opts.colours?.flat?.has(i) ? hexRgb(h) : (hexRgb(h).map(lift) as [number, number, number])));
  const rows = opts.height ?? opts.size;
  const out = new Uint8ClampedArray(opts.size * rows * 4);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < opts.size; x++) {
      let cr = 0, cg = 0, cb = 0, ca = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const at = (y * ss + sy) * N + (x * ss + sx);
          const s = shade[at];
          if (s < 0) continue;
          const ink = inks[of ? of[at] : 0] ?? inks[0];
          cr += ink[0] * s; cg += ink[1] * s; cb += ink[2] * s; ca += 1;
        }
      }
      const o = (y * opts.size + x) * 4;
      if (ca > 0) {
        out[o] = cr / ca; out[o + 1] = cg / ca; out[o + 2] = cb / ca;
      }
      out[o + 3] = (255 * ca) / (ss * ss);
    }
  }
  return out;
}

function normalise(v: number[]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** Encode RGBA pixels as a PNG. */
export function encodePng(rgba: Uint8ClampedArray, w: number, h: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function renderPng(tris: Triangles, opts: RenderOptions): Buffer {
  return encodePng(rasterise(tris, opts), opts.size, opts.height ?? opts.size);
}
