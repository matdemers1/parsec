import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Sql } from "../db/index.ts";
import { decodePreview } from "../shared/preview.ts";
import { stlPath } from "./assets.ts";
import { previewPath } from "./library.ts";
import { decodePaint, type PartPaint, type Tree } from "./paint.ts";
import { decimate, encodePreview } from "./preview.ts";
import type { PlateRow } from "./service.ts";
import { mul, projector, renderPng, rotX, rotZ } from "./render.ts";
import { bounds, downRotation, fitMesh, orientedSize, readStl, type FitScale, type FitZones, type Triangles } from "./stl.ts";

/**
 * A plate in 3D for Home's printer cards: every piece where the plate's 3MF puts it (scale · turn · resting face, centred
 * on its spot, standing on the bed), thinned to about PLATE_TRIS triangles in all and written in the library's preview
 * format, so the same viewer shows it. Made once per layout and kept under the data dir.
 *
 * In colour (PARSEC-T-22.7): each triangle carries the plate slot it prints in, from the part's palette and painted
 * triangles, as the plate's 3MF has it. Each colour of a piece is thinned on its own so a small painted detail keeps its
 * colour rather than melting into the body.
 */

export const PLATE_TRIS = 120_000;

/** A library part's light copy (the indexer's), back to a triangle soup: reading the whole mesh here could be 100s of MB. */
function soupFromPreview(buf: Buffer): Triangles {
  const p = decodePreview(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
  const out = new Float32Array(p.triangles.length * 3);
  for (let i = 0; i < p.triangles.length; i++) out.set(p.positions.subarray(p.triangles[i] * 3, p.triangles[i] * 3 + 3), i * 3);
  return out;
}

/** The slot that covers most of a painted triangle (its split children share it equally). */
export function mainState(tree: Tree): number {
  const share = new Map<number, number>();
  const walk = (t: Tree, w: number) => {
    if ("state" in t) share.set(t.state, (share.get(t.state) ?? 0) + w);
    else for (const c of t.children) walk(c, w / t.children.length);
  };
  walk(tree, 1);
  return [...share].sort((a, b) => b[1] - a[1])[0][0];
}

/** What a picture needs of a plate: one from the queue, or one a draft import would make. */
export type DrawnPlate = Pick<PlateRow, "id" | "project_id" | "scale" | "layout" | "filament_code" | "filaments">;

export async function platePreview(sql: Sql, plate: DrawnPlate, opts: { filesDir: string; dataDir: string }): Promise<string | null> {
  if (!plate.layout.length) return null;
  const elems = [...new Set(plate.layout.map((l) => l.elem))];
  const rows = await sql<{ elem: string; stl: string; fit_scale: number[] | null; fit_zones: FitZones; library_file_id: number | null; slug: string | null; file_id: number | null; mtime: Date | null; filament_code: string | null; palette: string[] | null; paint: string | null }[]>`
    select p.elem, p.stl, p.fit_scale, p.fit_zones, p.library_file_id, l.slug, f.id as file_id, f.mtime, p.filament_code, p.palette, p.paint from parts p
    left join library_files f on f.id = p.library_file_id left join libraries l on l.id = f.library_id
    where p.project_id = ${plate.project_id} and p.elem in ${sql(elems)}`;
  // The plate's slots and their colours, as its 3MF writes them (assets.ts plate3mf).
  const codes = plate.filaments?.length ? plate.filaments : [plate.filament_code];
  const hexes = new Map((await sql<{ code: string; hex: string }[]>`select code, hex from filaments where code = any(${codes}::text[])`).map((f) => [f.code, f.hex]));
  const palette = codes.map((c) => hexes.get(c) ?? "#808080");
  const slotOf = (code: string | null | undefined) => Math.max(0, codes.indexOf(code ?? ""));
  const scale = Number(plate.scale);
  const key = createHash("sha256")
    .update(JSON.stringify([2, scale, plate.layout, palette, rows.map((r) => [r.elem, r.stl, r.fit_scale, r.library_file_id, r.mtime, r.palette, r.paint, ...(r.fit_zones?.length ? [r.fit_zones] : [])])]))
    .digest("hex")
    .slice(0, 16);
  const dir = join(opts.dataDir, "plate-previews");
  const out = join(dir, `${plate.id}-${key}.bin`);
  if (existsSync(out)) return out;

  const byElem = new Map(rows.map((r) => [r.elem, r]));
  const budget = Math.max(1500, Math.floor(PLATE_TRIS / plate.layout.length));
  // Each element once: thinned, centred on its bounding box (as the 3MF writer centres it), with its size and each
  // triangle's plate slot.
  const meshes = new Map<string, { positions: Float32Array; triangles: Uint32Array; slots: Uint8Array; size: [number, number, number] }>();
  for (const e of elems) {
    const r = byElem.get(e);
    if (!r) continue;
    let t: Triangles | null = null;
    if (r.library_file_id) {
      const p = r.slug && r.file_id ? previewPath({ slug: r.slug }, { id: r.file_id, mtime: r.mtime }) : null;
      if (p && existsSync(p)) t = soupFromPreview(readFileSync(p));
    } else {
      const p = stlPath(opts.filesDir, r.stl);
      if (p) t = fitMesh(readStl(p), r.fit_scale as FitScale, r.fit_zones);
    }
    if (!t || t.length === 0) continue;
    const b = bounds(t);
    const c = [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2);
    const n = t.length / 9;
    // Each triangle's slot: the part's first colour, its painted triangles their own (PARSEC-T-22.4 sidecar).
    const own = r.palette && r.palette.length > 1 ? r.palette : null;
    const tri = new Uint8Array(n).fill(slotOf(own?.[0] ?? (codes.length > 1 ? r.filament_code : plate.filament_code)));
    if (own && r.paint && !r.library_file_id) {
      const file = stlPath(opts.filesDir, r.paint);
      if (file && existsSync(file)) {
        const pp = JSON.parse(readFileSync(file, "utf8")) as PartPaint;
        const base = slotOf(own[(pp.base || 1) - 1]);
        tri.fill(base);
        for (const [i, hex] of pp.tris) {
          if (i >= n) continue;
          const st = mainState(decodePaint(hex));
          tri[i] = st === 0 ? base : slotOf(own[st - 1]);
        }
      }
    }
    // Thinned a colour at a time, each its share of the budget.
    const groups = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const g = groups.get(tri[i]);
      if (g) g.push(i);
      else groups.set(tri[i], [i]);
    }
    const parts: { positions: Float32Array; triangles: Uint32Array; slot: number }[] = [];
    for (const [slot, idx] of groups) {
      const sub = new Float32Array(idx.length * 9);
      idx.forEach((ti, k) => sub.set(t!.subarray(ti * 9, ti * 9 + 9), k * 9));
      const m = groups.size === 1 ? decimate(t, budget) : decimate(sub, Math.max(200, Math.round((budget * idx.length) / n)));
      parts.push({ positions: m.positions, triangles: m.triangles, slot });
    }
    const nv = parts.reduce((a, p) => a + p.positions.length, 0), nt = parts.reduce((a, p) => a + p.triangles.length, 0);
    const positions = new Float32Array(nv), triangles = new Uint32Array(nt), slots = new Uint8Array(nt / 3);
    let vo = 0, to = 0;
    for (const p of parts) {
      positions.set(p.positions, vo);
      for (let i = 0; i < p.triangles.length; i++) triangles[to + i] = p.triangles[i] + vo / 3;
      slots.fill(p.slot, to / 3, (to + p.triangles.length) / 3);
      vo += p.positions.length;
      to += p.triangles.length;
    }
    for (let i = 0; i < positions.length; i++) positions[i] -= c[i % 3];
    meshes.set(e, { positions, triangles, slots, size: [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]] });
  }
  if (!meshes.size) return null;

  let nv = 0, nt = 0;
  for (const l of plate.layout) {
    const m = meshes.get(l.elem);
    if (!m) continue;
    nv += m.positions.length;
    nt += m.triangles.length;
  }
  const positions = new Float32Array(nv);
  const triangles = new Uint32Array(nt);
  const tri = new Uint8Array(nt / 3);
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let vo = 0, to = 0;
  for (const l of plate.layout) {
    const m = meshes.get(l.elem);
    if (!m) continue;
    // scale · Rz(rot) · R(down), then onto its spot with its lowest point on the bed: what itemTransform writes.
    const r = downRotation(l.down);
    const a = (l.rot * Math.PI) / 180, cs = Math.cos(a), sn = Math.sin(a);
    const rz = [cs, -sn, 0, sn, cs, 0, 0, 0, 1];
    const rot = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) rot[i * 3 + j] += rz[i * 3 + k] * r[k * 3 + j];
    const lift = (orientedSize(m.size, l.down)[2] * scale) / 2;
    const base = vo / 3;
    for (let i = 0; i < m.positions.length; i += 3) {
      const [x, y, z] = [m.positions[i], m.positions[i + 1], m.positions[i + 2]];
      const p = [
        scale * (rot[0] * x + rot[1] * y + rot[2] * z) + l.x,
        scale * (rot[3] * x + rot[4] * y + rot[5] * z) + l.y,
        scale * (rot[6] * x + rot[7] * y + rot[8] * z) + lift,
      ];
      for (let k = 0; k < 3; k++) {
        positions[vo + k] = p[k];
        if (p[k] < min[k]) min[k] = p[k];
        if (p[k] > max[k]) max[k] = p[k];
      }
      vo += 3;
    }
    tri.set(m.slots, to / 3);
    for (let i = 0; i < m.triangles.length; i++) triangles[to++] = m.triangles[i] + base;
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(out, encodePreview({ positions, triangles, min, max }, { palette, tri }));
  return out;
}

/** The bed under a plate, as flat shapes: its surface and a line every 20 mm, a hair above it. */
function bedTriangles(bed: { x: number; y: number }): { tris: number[]; lines: number } {
  const quad = (x0: number, y0: number, x1: number, y1: number, z: number) => [x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z];
  const tris = quad(0, 0, bed.x, bed.y, -0.6);
  let lines = 0;
  const w = 0.35;
  for (let x = 0; x <= bed.x; x += 20, lines++) tris.push(...quad(x - w, 0, x + w, bed.y, -0.3));
  for (let y = 0; y <= bed.y; y += 20, lines++) tris.push(...quad(0, y - w, bed.x, y + w, -0.3));
  return { tris, lines };
}

/** The size and angle of a picture on the bed: from the front and a little to the side, as you'd stand at the printer. */
const BED_SHOT = { size: 640, height: 460, view: mul(rotX(-Math.PI / 2 + 0.62), rotZ(-0.5)) };

/**
 * Where each piece sits in the picture `platePicture` draws on the bed, as fractions of its width and height, in the
 * layout's order: what the plate check puts a button on (PARSEC-T-39.4).
 */
export async function plateSpots(sql: Sql, plate: PlateRow, opts: { filesDir: string; dataDir: string; bed: { x: number; y: number } }): Promise<[number, number][] | null> {
  const bin = await platePreview(sql, plate, opts);
  if (!bin) return null;
  const soup = soupFromPreview(readFileSync(bin));
  const bed = bedTriangles(opts.bed).tris;
  const tris = new Float32Array(soup.length + bed.length);
  tris.set(soup);
  tris.set(bed, soup.length);
  const at = projector(tris, BED_SHOT);
  return plate.layout.map((l) => at([l.x, l.y, l.h / 2]));
}

/**
 * A still picture of a plate: its pieces alone, or on their printer's bed. Drawn from the 3D copy above and kept beside
 * it, so a page can show dozens without drawing any in 3D.
 */
export async function platePicture(sql: Sql, plate: DrawnPlate, opts: { filesDir: string; dataDir: string; bed?: { x: number; y: number } | null }): Promise<string | null> {
  const bin = await platePreview(sql, plate, opts);
  if (!bin) return null;
  const out = bin.replace(/\.bin$/, opts.bed ? "-bed.png" : ".png");
  if (existsSync(out)) return out;
  const buf = readFileSync(bin);
  const p = decodePreview(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
  const soup = soupFromPreview(buf);
  const palette = p.palette ?? ["#808080"];
  const bed = opts.bed ? bedTriangles(opts.bed) : null;
  const n = soup.length / 9;
  const tris = new Float32Array(soup.length + (bed?.tris.length ?? 0));
  tris.set(soup);
  const tri = new Uint8Array(tris.length / 9);
  if (p.colours) tri.set(p.colours);
  if (bed) {
    tris.set(bed.tris, soup.length);
    tri.fill(palette.length, n, n + 2);
    tri.fill(palette.length + 1, n + 2);
  }
  const png = renderPng(tris, {
    size: 320,
    view: BED_SHOT.view,
    ...(bed ? BED_SHOT : {}),
    supersample: 2,
    colour: palette[0],
    colours: { palette: [...palette, "#3b3b3b", "#4c4c4c"], tri, flat: new Set([palette.length, palette.length + 1]) },
  });
  const tmp = `${out}.${process.pid}.tmp`;
  writeFileSync(tmp, png);
  renameSync(tmp, out);
  return out;
}
