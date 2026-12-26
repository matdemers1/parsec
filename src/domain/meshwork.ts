import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { threadId } from "node:worker_threads";
import { decodePreview } from "../shared/preview.ts";
import type { Poly } from "../shared/geom.ts";
import { axleHoleCutters } from "./axlehole.ts";
import { putTemplate, type TemplateSpec } from "./bambuProfiles.ts";
import { footprintOf } from "./footprint.ts";
import { decodePaint, remapPaint, type PartPaint, type Tree } from "./paint.ts";
import { plan, type LayoutItem } from "./planner.ts";
import { decimate, encodePreview } from "./preview.ts";
import { mul, renderPng, rotX, rotZ, THUMB_VIEW, type Mat3 } from "./render.ts";
import { bounds, downRotation, fitMesh, indexMesh, meshCentre, orientedSize, readStl, readStlIndexed, type Down, type FitScale, type FitZones, type IndexedMesh, type Triangles, writeStl } from "./stl.ts";
import { write3mf, write3mfFile, type ThreeMfInput } from "./threemf.ts";

/**
 * The heavy work on meshes (and the planner's nesting), as plain functions of files and numbers: no database, so
 * offThread.ts can run them on a thread of their own. The modules that know the database (assets.ts, platePreview.ts, footprint.ts) say what to make.
 */

/** Write a file whole or not at all: someone may be asking for it while it's made. */
export function save(path: string, bytes: Uint8Array | string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}-${threadId}.tmp`;
  writeFileSync(tmp, bytes);
  renameSync(tmp, path);
}

const listings = new Map<string, string[]>();
/** A file in a project's source folder, case-insensitively (the v1 folder has both .stl and .STL). */
export function stlPath(filesDir: string, stl: string): string | null {
  // Uploaded projects keep their folders; the v1 folder is flat.
  if (stl.includes("/")) return existsSync(join(filesDir, stl)) && !stl.split("/").includes("..") ? join(filesDir, stl) : null;
  let listing = listings.get(filesDir);
  if (!listing || !listing.some((f) => f.toLowerCase() === stl.toLowerCase())) {
    if (!existsSync(filesDir)) return null;
    listing = readdirSync(filesDir);
    listings.set(filesDir, listing);
  }
  const hit = listing.find((f) => f.toLowerCase() === stl.toLowerCase());
  return hit ? join(filesDir, hit) : null;
}

/**
 * Drop the raised lettering on stud tops: near-vertical faces under 0.3 mm tall (+Y up). At thumbnail size
 * that removes the logo and nothing else visible. The public side shows no LEGO logos (PARSEC-REQ-005).
 */
export function withoutLettering(t: Triangles): Triangles {
  const keep: number[] = [];
  for (let i = 0; i < t.length; i += 9) {
    const ys = [t[i + 1], t[i + 4], t[i + 7]];
    const ext = Math.max(...ys) - Math.min(...ys);
    const ax = t[i + 3] - t[i], ay = t[i + 4] - t[i + 1], az = t[i + 5] - t[i + 2];
    const bx = t[i + 6] - t[i], by = t[i + 7] - t[i + 1], bz = t[i + 8] - t[i + 2];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz) || 1;
    if (ext < 0.3 && Math.abs(ny / len) < 0.5) continue;
    for (let k = 0; k < 9; k++) keep.push(t[i + k]);
  }
  return Float32Array.from(keep);
}

/** Studs up, three-quarter view. */
export const PART_VIEW = mul(THUMB_VIEW, rotX(Math.PI / 2));

export interface RenderJob {
  src: string;
  hex: string;
  /** The side it rests on; null draws it studs up, with no lettering (the v1 build). */
  down: Down | null;
  out: string;
}

function render({ src, hex, down, out }: RenderJob): void {
  const tris = readStl(src);
  save(out, down ? renderPng(tris, { size: 256, colour: hex, view: mul(THUMB_VIEW, downRotation(down) as Mat3) }) : renderPng(withoutLettering(tris), { size: 256, colour: hex, view: PART_VIEW }));
}

export interface OutlineJob {
  src: string;
  down: Down;
  fit_scale: FitScale;
  fit_zones: FitZones;
  out: string;
}

function outline({ src, down, fit_scale, fit_zones, out }: OutlineJob): Poly[] {
  const fp = footprintOf(fitMesh(readStl(src), fit_scale, fit_zones), down);
  save(out, JSON.stringify(fp));
  return fp;
}

export interface Plate3mfJob {
  /** Everything in the file but its meshes. */
  base: Omit<ThreeMfInput, "meshes" | "paint" | "cutters">;
  parts: { elem: string; src: string; library: boolean; fit_scale: FitScale; fit_zones: FitZones; hole_mm: number; cutter_stl: string | null }[];
  /** Painted parts: the sidecar file, and the plate's slot for each of the part's own colours. */
  paint: { elem: string; file: string; slots: number[] }[];
  filesDir: string;
  seedDir: string;
  /** Settings the slicer made (ensureTemplate), which a thread doesn't have; null when they're the seed's. */
  template: { spec: TemplateSpec; settings: Record<string, unknown> | null };
  out: string;
}

function plateFile({ base, parts, paint, filesDir, seedDir, template, out }: Plate3mfJob): void {
  if (template.settings) putTemplate(template.spec, template.settings);
  const input = { ...base, paint: new Map<string, Map<number, string>>(), cutters: new Map<string, Triangles>() };
  for (const p of paint) {
    const pp = JSON.parse(readFileSync(p.file, "utf8")) as PartPaint;
    input.paint.set(p.elem, new Map(pp.tris.map(([i, hex]) => [i, remapPaint(hex, (s) => (s === 0 ? 0 : (p.slots[s - 1] ?? 1)))])));
  }
  const read = (p: Plate3mfJob["parts"][number]) => {
    const t = fitMesh(readStl(p.src), p.fit_scale, p.fit_zones);
    // A part with a hole allowance and a Technic axle hole gets the hole cut wider as a negative part, centred as its
    // mesh is written; without one (or for a library part) Bambu's hole compensation does what it can.
    const c = partCutters(filesDir, p, t, base.scale);
    if (c) input.cutters.set(p.elem, c);
    return t;
  };
  if (parts.some((p) => p.library)) {
    // Library parts can be millions of triangles: index each as it's read and stream the 3MF to disk (PARSEC-T-10.3).
    const meshes = new Map<string, IndexedMesh & { size: [number, number, number] }>();
    for (const p of parts) {
      if (p.library) meshes.set(p.elem, readStlIndexed(p.src));
      else {
        const t = read(p);
        meshes.set(p.elem, { ...indexMesh(t), size: bounds(t).size });
      }
    }
    mkdirSync(dirname(out), { recursive: true });
    write3mfFile({ ...input, meshes }, seedDir, out);
  } else save(out, write3mf({ ...input, meshes: new Map(parts.map((p) => [p.elem, read(p)])) }, seedDir));
}

/**
 * A part's negative parts, centred as its mesh is written: a Technic axle hole grown by its allowance, and a negative
 * part its 3MF import kept (a cut connector's hole, PARSEC-T-6.4). Null when it has neither.
 */
export function partCutters(filesDir: string, r: { hole_mm: number; cutter_stl: string | null; fit_scale: number[] | null }, t: Triangles, scale: number): Triangles | null {
  const parts: Triangles[] = [];
  if (r.hole_mm) {
    const c = axleHoleCutters(t, r.hole_mm / scale);
    if (c) parts.push(c);
  }
  if (r.cutter_stl) {
    const src = stlPath(filesDir, r.cutter_stl);
    if (src) parts.push(fitMesh(readStl(src), (r.fit_scale as FitScale) ?? null));
  }
  if (!parts.length) return null;
  const m = meshCentre(t);
  const out = new Float32Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) for (let i = 0; i < p.length; i++) out[o++] = p[i] - m[i % 3];
  return out;
}

export const PLATE_TRIS = 120_000;

/** A library part's light copy (the indexer's), back to a triangle soup: reading the whole mesh here could be 100s of MB. */
export function soupFromPreview(buf: Buffer): Triangles {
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

export interface Plate3dJob {
  layout: LayoutItem[];
  scale: number;
  palette: string[];
  parts: { elem: string; src: string | null; library: boolean; fit_scale: FitScale; fit_zones: FitZones; slot: number; paint: string | null; slots: number[] }[];
  out: string;
}

/** A plate's pieces where they sit, thinned and in colour (platePreview.ts); false when it has none to show. */
function plate3d(job: Plate3dJob): boolean {
  const { layout, scale, palette, out } = job;
  const elems = [...new Set(layout.map((l) => l.elem))];
  const byElem = new Map(job.parts.map((r) => [r.elem, r]));
  const budget = Math.max(1500, Math.floor(PLATE_TRIS / layout.length));
  // Each element once: thinned, centred on its bounding box (as the 3MF writer centres it), with its size and each
  // triangle's plate slot.
  const meshes = new Map<string, { positions: Float32Array; triangles: Uint32Array; slots: Uint8Array; size: [number, number, number] }>();
  for (const e of elems) {
    const r = byElem.get(e);
    if (!r?.src) continue;
    const t = r.library ? soupFromPreview(readFileSync(r.src)) : fitMesh(readStl(r.src), r.fit_scale, r.fit_zones);
    if (t.length === 0) continue;
    const b = bounds(t);
    const c = [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2);
    const n = t.length / 9;
    // Each triangle's slot: the part's first colour, its painted triangles their own (PARSEC-T-22.4 sidecar).
    const tri = new Uint8Array(n).fill(r.slot);
    if (r.paint && existsSync(r.paint)) {
      const pp = JSON.parse(readFileSync(r.paint, "utf8")) as PartPaint;
      // A colour the part doesn't have is the plate's first, as it is in the 3MF.
      const base = r.slots[(pp.base || 1) - 1] ?? 0;
      tri.fill(base);
      for (const [i, hex] of pp.tris) {
        if (i >= n) continue;
        const st = mainState(decodePaint(hex));
        tri[i] = st === 0 ? base : (r.slots[st - 1] ?? 0);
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
      idx.forEach((ti, k) => sub.set(t.subarray(ti * 9, ti * 9 + 9), k * 9));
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
  if (!meshes.size) return false;

  let nv = 0, nt = 0;
  for (const l of layout) {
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
  for (const l of layout) {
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
  save(out, encodePreview({ positions, triangles, min, max }, { palette, tri }));
  return true;
}

/** The bed under a plate, as flat shapes: its surface and a line every 20 mm, a hair above it. */
export function bedTriangles(bed: { x: number; y: number }): { tris: number[]; lines: number } {
  const quad = (x0: number, y0: number, x1: number, y1: number, z: number) => [x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z];
  const tris = quad(0, 0, bed.x, bed.y, -0.6);
  let lines = 0;
  const w = 0.35;
  for (let x = 0; x <= bed.x; x += 20, lines++) tris.push(...quad(x - w, 0, x + w, bed.y, -0.3));
  for (let y = 0; y <= bed.y; y += 20, lines++) tris.push(...quad(0, y - w, bed.x, y + w, -0.3));
  return { tris, lines };
}

/** The size and angle of a picture on the bed: from the front and a little to the side, as you'd stand at the printer. */
export const BED_SHOT = { size: 640, height: 460, view: mul(rotX(-Math.PI / 2 + 0.62), rotZ(-0.5)) };

export interface PictureJob {
  /** The plate in 3D, as plate3d wrote it. */
  bin: string;
  bed: { x: number; y: number } | null;
  out: string;
}

function picture(job: PictureJob): void {
  const buf = readFileSync(job.bin);
  const p = decodePreview(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
  const soup = soupFromPreview(buf);
  const palette = p.palette ?? ["#808080"];
  const bed = job.bed ? bedTriangles(job.bed) : null;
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
  save(job.out, png);
}

export interface PrintStlJob {
  src: string;
  scale: number;
  fit_scale: FitScale;
  fit_zones: FitZones;
}

/** A piece's STL at the size it prints here: its own fit, then the project's scale (the stored files are 1:1). */
function printStl({ src, scale, fit_scale, fit_zones }: PrintStlJob): Uint8Array {
  const fit = (fit_scale ?? [1, 1, 1]).map((v) => v * scale) as [number, number, number];
  return new Uint8Array(writeStl(fitMesh(readStl(src), fit, fit_zones)));
}

export const MESHWORK = { render, outline, plateFile, plate3d, picture, plan, printStl };
export type MeshWork = typeof MESHWORK;
