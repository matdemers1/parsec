import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import type { Sql } from "../db/index.ts";
import { area, loops, section } from "./axlehole.ts";
import { CELL, UNIT } from "./gridfinity.ts";
import { read3mf, rotated } from "./importers/threemf.ts";
import { indexFile, libraryArt, libraryPath, previewPath, thumbPath, type Library } from "./library.ts";
import { Forbidden, NotFound } from "./projects.ts";
import { unzipLimited, zipEntries } from "./zipread.ts";
import { bounds, parseStl, writeStl, type Triangles } from "./stl.ts";

/**
 * Gridfinity add-ons (PARSEC-T-11.6): trays and inserts other people designed (a tray shaped for one tool kit, say),
 * uploaded into the generated library beside the bins it makes. Each object in an upload is read for its footprint:
 * a Gridfinity piece stands on one foot per 42 mm cell, so the feet a thin slice through its base cuts give the cells
 * it covers. The footprint goes in the file's folder (Custom/5x4/…), the way a generated file's name carries its
 * size, so the grid planner can place it and an index from scratch reads it back.
 */

export const ADDONS = "Custom/";
export const ACCEPTED_ADDON = /\.(stl|3mf|zip)$/i;
/** One upload: enough for a set of trays, not a whole archive (that goes in a purchased library). */
const MAX_OBJECTS = 40;
const MAX_TRIS = 4_000_000;
const MAX_MODEL_XML = 200 * 2 ** 20;

/** A foot's square where it meets the bed: 35.6 mm on the standard base, a little more on some remixes. */
const FOOT = [32, 39];

export interface Shape {
  /** Cells across (x) and front to back (y), as modelled; null if it isn't on a Gridfinity grid. */
  w: number | null;
  d: number | null;
  /** Feet found under it (fewer than w × d for an L-shaped piece). */
  feet: number;
  /** It was modelled upside down and has been turned over. */
  flipped: boolean;
  /** Height in mm, and in 7 mm units. */
  height: number;
  units: number;
  /** How the footprint was found, for the person who uploaded it. */
  how: string;
}

/** Feet in a slice just above this end of the mesh: their centres. */
function feetAt(t: Triangles, h: number): [number, number][] {
  const out: [number, number][] = [];
  for (const l of loops(section(t, [0, 1, 2], h))) {
    const us = l.map((p) => p[0]), vs = l.map((p) => p[1]);
    const w = Math.max(...us) - Math.min(...us), d = Math.max(...vs) - Math.min(...vs);
    // A rounded square: the corners take a little off a full square's area.
    if (w < FOOT[0] || w > FOOT[1] || d < FOOT[0] || d > FOOT[1] || Math.abs(area(l)) < 0.8 * w * d) continue;
    out.push([(Math.max(...us) + Math.min(...us)) / 2, (Math.max(...vs) + Math.min(...vs)) / 2]);
  }
  return out;
}

/** Feet on a 42 mm grid: how many cells they span each way, or null if they aren't on one. */
function gridOf(feet: [number, number][]): [number, number] | null {
  if (!feet.length) return null;
  const x0 = Math.min(...feet.map((f) => f[0])), y0 = Math.min(...feet.map((f) => f[1]));
  let w = 0, d = 0;
  for (const [x, y] of feet) {
    const i = (x - x0) / CELL, j = (y - y0) / CELL;
    if (Math.abs(i - Math.round(i)) * CELL > 1.5 || Math.abs(j - Math.round(j)) * CELL > 1.5) return null;
    w = Math.max(w, Math.round(i) + 1);
    d = Math.max(d, Math.round(j) + 1);
  }
  return [w, d];
}

/** Cells in a length, if it's a whole number of them (less the half millimetre Gridfinity leaves between pieces). */
const cellsOf = (mm: number) => (Math.abs(mm + 0.5 - Math.round((mm + 0.5) / CELL) * CELL) <= 1.5 && mm > 20 ? Math.round((mm + 0.5) / CELL) : null);

/**
 * What a mesh is as a Gridfinity piece, and the mesh ready for the library: base down (turned over if its feet were
 * on top), centred, standing on z = 0.
 */
export function readShape(t: Triangles): { shape: Shape; mesh: Triangles } {
  let b = bounds(t);
  let feet = feetAt(t, b.min[2] + 0.3);
  let flipped = false;
  if (!feet.length) {
    const top = feetAt(t, b.max[2] - 0.3);
    if (top.length) {
      // Half a turn about x: the top comes down, front and back swap.
      const f = new Float32Array(t.length);
      for (let i = 0; i < t.length; i += 3) f.set([t[i], -t[i + 1], -t[i + 2]], i);
      t = f;
      b = bounds(t);
      feet = feetAt(t, b.min[2] + 0.3);
      flipped = true;
    }
  }
  const c = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, b.min[2]];
  const mesh = new Float32Array(t.length);
  for (let i = 0; i < t.length; i += 3) mesh.set([t[i] - c[0], t[i + 1] - c[1], t[i + 2] - c[2]], i);
  const height = b.size[2];
  const units = Math.round((height / UNIT) * 10) / 10;
  const grid = gridOf(feet);
  const box = [cellsOf(b.size[0]), cellsOf(b.size[1])];
  let w: number | null = null, d: number | null = null, how: string;
  if (grid) {
    [w, d] = grid;
    how = `${feet.length} Gridfinity feet on a ${w}×${d} grid${feet.length < w * d ? ` (${w * d - feet.length} cells have none)` : ""}`;
  } else if (box[0] && box[1]) {
    [w, d] = box as [number, number];
    how = `no feet found; ${b.size[0].toFixed(1)} × ${b.size[1].toFixed(1)} mm is ${w}×${d} cells`;
  } else how = `no Gridfinity feet, and ${b.size[0].toFixed(1)} × ${b.size[1].toFixed(1)} mm isn't a whole number of 42 mm cells`;
  if (flipped) how += "; it was modeled upside down, so it's been turned over";
  return { shape: { w, d, feet: feet.length, flipped, height, units, how }, mesh };
}

/** Where an add-on lives: its footprint is its folder. */
export function addonPath(name: string, w: number | null, d: number | null): string {
  const clean = name.replace(/\.(stl|3mf|obj|step)$/i, "").replace(/[^\w ()+,.&'-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Add-on";
  return `${ADDONS}${w && d ? `${w}x${d}` : "Other"}/${clean}.stl`;
}

/** The footprint an add-on's path gives, or null (not an add-on, or not on the grid). */
export function addonCells(path: string): [number, number] | null {
  const m = /^Custom\/(\d+)x(\d+)\//.exec(path);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** A path nothing in the library has yet: "Tray (2).stl" after "Tray.stl". */
async function freePath(sql: Sql, lib: Library, path: string, skip?: number): Promise<string> {
  for (let n = 1; ; n++) {
    const p = n === 1 ? path : path.replace(/\.stl$/, ` (${n}).stl`);
    const [taken] = await sql`select 1 from library_files where library_id = ${lib.id} and path = ${p} and id is distinct from ${skip ?? null}`;
    if (!taken && (!existsSync(libraryPath(lib, p)) || skip !== undefined)) return p;
  }
}

interface Found {
  name: string;
  mesh: Triangles;
}

/** The objects in an upload: an STL is one, a 3MF one per placed object (as it sits on the plate), a zip whatever's in it. */
function objectsIn(name: string, raw: Uint8Array, notes: string[], meta: Record<string, string>, depth = 0): Found[] {
  const stem = basename(name).replace(/\.[^.]+$/, "");
  if (/\.stl$/i.test(name)) return [{ name: stem, mesh: parseStl(Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength)) }];
  if (/\.3mf$/i.test(name)) {
    // Its meshes are XML, about 80 bytes a triangle: past this the app would run short of memory reading it.
    let xml = 0;
    for (const f of zipEntries(raw)) xml += /\.model$/i.test(f.name) ? f.originalSize : 0;
    if (xml > MAX_MODEL_XML) throw new Forbidden(`${name}: ${Math.round(xml / 2 ** 20)} MB of model inside; ${MAX_MODEL_XML / 2 ** 20} MB at most`);
    const r = read3mf(raw);
    if (!r) throw new Forbidden(`${name}: no 3D model inside; is it a 3MF?`);
    for (const k of ["Title", "Designer", "License"]) if (r.meta[k] && !meta[k]) meta[k] = r.meta[k];
    if (r.missing.length) notes.push(`${name}: ${r.missing.length} object${r.missing.length === 1 ? " has" : "s have"} no mesh and ${r.missing.length === 1 ? "was" : "were"} skipped`);
    // Copies of one object are one add-on.
    const seen = new Set<string>();
    const objs = r.objects.filter((o) => {
      const key = `${o.mesh.length}:${o.mesh.slice(0, 9).join()}`;
      return !seen.has(key) && !!seen.add(key);
    });
    // One object takes the design's title (a 3MF's object names are usually the STL it was made from).
    return objs.map((o) => ({ name: objs.length === 1 ? r.meta.Title || stem : `${r.meta.Title || stem} - ${o.name.replace(/\.(stl|obj|step)$/i, "")}`, mesh: rotated(o.mesh, o.placed) }));
  }
  if (/\.zip$/i.test(name) && depth === 0) {
    const files = unzipLimited(raw, (f) => /\.(stl|3mf)$/i.test(f.name) && !f.name.startsWith("__MACOSX/") && f.originalSize < 512 * 2 ** 20);
    const out = Object.entries(files).flatMap(([n, b]) => objectsIn(n, b, notes, meta, 1));
    if (!out.length) throw new Forbidden(`${name}: no .stl or .3mf files inside`);
    return out;
  }
  throw new Forbidden(`${name}: add-ons come as .stl, .3mf or .zip`);
}

export interface Added {
  id: number;
  path: string;
  shape: Shape;
}

/**
 * An upload into the library: every object read, measured, written as an STL under Custom/ and indexed (thumbnail and
 * 3D preview too). `source` says where it came from; a 3MF's own title, designer and licence are added to it.
 */
export async function addAddons(sql: Sql, lib: Library, userId: string, name: string, raw: Uint8Array, source = ""): Promise<{ added: Added[]; notes: string[] }> {
  if (!ACCEPTED_ADDON.test(name)) throw new Forbidden(`${name}: add-ons come as .stl, .3mf or .zip`);
  const notes: string[] = [];
  const meta: Record<string, string> = {};
  const found = objectsIn(name, raw, notes, meta);
  if (found.length > MAX_OBJECTS) throw new Forbidden(`${found.length} objects; ${MAX_OBJECTS} at most in one upload`);
  const tris = found.reduce((a, f) => a + f.mesh.length / 9, 0);
  if (tris > MAX_TRIS) throw new Forbidden(`${(tris / 1e6).toFixed(1)} million triangles; ${MAX_TRIS / 1e6} million at most in one upload`);
  const from = [meta.Title && meta.Designer ? `${meta.Title} by ${meta.Designer}` : meta.Title || meta.Designer, meta.License, source.trim() || `uploaded as ${basename(name)}`].filter(Boolean).join(" · ");
  const added: Added[] = [];
  for (const f of found) {
    if (!f.mesh.length) {
      notes.push(`${f.name}: empty; skipped`);
      continue;
    }
    const { shape, mesh } = readShape(f.mesh);
    const path = await freePath(sql, lib, addonPath(f.name, shape.w, shape.d));
    const out = libraryPath(lib, path);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, writeStl(mesh, basename(path, ".stl")));
    await indexFile(sql, lib, path);
    const [row] = await sql<{ id: number; path: string; mtime: Date | null }[]>`
      update library_files set source = ${from}, added_by = ${userId} where library_id = ${lib.id} and path = ${path} returning id, path, mtime`;
    libraryArt(lib, row);
    added.push({ id: row.id, path, shape });
  }
  return { added, notes };
}

async function addonOf(sql: Sql, lib: Library, id: number) {
  const [f] = await sql<{ id: number; path: string; bytes: number; mtime: Date | null; size_x: number; size_y: number }[]>`
    select id, path, bytes, mtime, size_x, size_y from library_files where id = ${id} and library_id = ${lib.id} and path like ${`${ADDONS}%`}`;
  if (!f) throw new NotFound("no such add-on");
  return f;
}

/** Rename an add-on, set its footprint by hand (one the feet didn't give), or say where it came from. */
export async function updateAddon(sql: Sql, lib: Library, id: number, input: { title?: string; w?: number | null; d?: number | null; source?: string }) {
  const f = await addonOf(sql, lib, id);
  const cells = addonCells(f.path);
  const w = input.w !== undefined ? input.w : (cells?.[0] ?? null), d = input.d !== undefined ? input.d : (cells?.[1] ?? null);
  if ((w === null) !== (d === null)) throw new Forbidden("give both cells across and front to back, or neither");
  // Cells it covers, as modelled: no empty row, and a few millimetres over at most (a handle, a lip).
  const covers = (a: number, b: number) => f.size_x > (a - 1) * CELL && f.size_x <= a * CELL + 4 && f.size_y > (b - 1) * CELL && f.size_y <= b * CELL + 4;
  let cw = w, cd = d;
  if (w !== null && d !== null && !covers(w, d)) {
    // Given turned: the folder says it as modelled.
    if (covers(d, w)) [cw, cd] = [d, w];
    else throw new Forbidden(`it's ${f.size_x.toFixed(1)} × ${f.size_y.toFixed(1)} mm, which isn't ${w}×${d} cells (${w * CELL - 0.5} × ${d * CELL - 0.5} mm)`);
  }
  const title = input.title?.trim() || basename(f.path, ".stl");
  const want = addonPath(title, cw, cd);
  if (want !== f.path) {
    const path = await freePath(sql, lib, want, f.id);
    mkdirSync(dirname(libraryPath(lib, path)), { recursive: true });
    renameSync(libraryPath(lib, f.path), libraryPath(lib, path));
    await sql`update library_files set path = ${path} where id = ${f.id}`;
    // Same bytes and time: only the name is read again.
    await indexFile(sql, lib, path, { bytes: f.bytes, mtime: f.mtime, outlined: true, type: "stl" });
  }
  if (input.source !== undefined) await sql`update library_files set source = ${input.source.trim()} where id = ${f.id}`;
}

/** Take an add-on out of the library, if no kit or project uses it. */
export async function deleteAddon(sql: Sql, lib: Library, id: number) {
  const f = await addonOf(sql, lib, id);
  const kits = await sql<{ name: string }[]>`select distinct k.name from kit_items i join kits k on k.id = i.kit_id where i.file_id = ${f.id} order by k.name`;
  if (kits.length) throw new Forbidden(`${kits.length === 1 ? "the kit" : "kits"} ${kits.map((k) => `“${k.name}”`).join(", ")} use${kits.length === 1 ? "s" : ""} it; take it out of ${kits.length === 1 ? "that kit" : "them"} first`);
  const [used] = await sql<{ name: string }[]>`select p.name from parts pt join projects p on p.id = pt.project_id where pt.library_file_id = ${f.id} limit 1`;
  if (used) throw new Forbidden(`the project “${used.name}” prints it`);
  await sql`delete from library_files where id = ${f.id}`;
  for (const p of [libraryPath(lib, f.path), thumbPath(lib, f), previewPath(lib, f)]) rmSync(p, { force: true });
}
