import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Sql } from "../db/index.ts";
import { decodePreview } from "../shared/preview.ts";
import { stlPath } from "./assets.ts";
import { previewPath } from "./library.ts";
import { decimate, encodePreview } from "./preview.ts";
import type { PlateRow } from "./service.ts";
import { bounds, downRotation, fitMesh, orientedSize, readStl, type FitScale, type Triangles } from "./stl.ts";

/**
 * A plate in 3D for Home's printer cards: every piece where the plate's 3MF puts it (scale · turn · resting face, centred
 * on its spot, standing on the bed), thinned to about PLATE_TRIS triangles in all and written in the library's preview
 * format, so the same viewer shows it. Made once per layout and kept under the data dir.
 */

export const PLATE_TRIS = 120_000;

/** A library part's light copy (the indexer's), back to a triangle soup: reading the whole mesh here could be 100s of MB. */
function soupFromPreview(buf: Buffer): Triangles {
  const p = decodePreview(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
  const out = new Float32Array(p.triangles.length * 3);
  for (let i = 0; i < p.triangles.length; i++) out.set(p.positions.subarray(p.triangles[i] * 3, p.triangles[i] * 3 + 3), i * 3);
  return out;
}

export async function platePreview(sql: Sql, plate: PlateRow, opts: { filesDir: string; dataDir: string }): Promise<string | null> {
  if (!plate.layout.length) return null;
  const elems = [...new Set(plate.layout.map((l) => l.elem))];
  const rows = await sql<{ elem: string; stl: string; fit_scale: number[] | null; library_file_id: number | null; slug: string | null; file_id: number | null; mtime: Date | null }[]>`
    select p.elem, p.stl, p.fit_scale, p.library_file_id, l.slug, f.id as file_id, f.mtime from parts p
    left join library_files f on f.id = p.library_file_id left join libraries l on l.id = f.library_id
    where p.project_id = ${plate.project_id} and p.elem in ${sql(elems)}`;
  const scale = Number(plate.scale);
  const key = createHash("sha256")
    .update(JSON.stringify([1, scale, plate.layout, rows.map((r) => [r.elem, r.stl, r.fit_scale, r.library_file_id, r.mtime])]))
    .digest("hex")
    .slice(0, 16);
  const dir = join(opts.dataDir, "plate-previews");
  const out = join(dir, `${plate.id}-${key}.bin`);
  if (existsSync(out)) return out;

  const byElem = new Map(rows.map((r) => [r.elem, r]));
  const budget = Math.max(1500, Math.floor(PLATE_TRIS / plate.layout.length));
  // Each element once: thinned, centred on its bounding box (as the 3MF writer centres it), with its size.
  const meshes = new Map<string, { positions: Float32Array; triangles: Uint32Array; size: [number, number, number] }>();
  for (const e of elems) {
    const r = byElem.get(e);
    if (!r) continue;
    let t: Triangles | null = null;
    if (r.library_file_id) {
      const p = r.slug && r.file_id ? previewPath({ slug: r.slug }, { id: r.file_id, mtime: r.mtime }) : null;
      if (p && existsSync(p)) t = soupFromPreview(readFileSync(p));
    } else {
      const p = stlPath(opts.filesDir, r.stl);
      if (p) t = fitMesh(readStl(p), r.fit_scale as FitScale);
    }
    if (!t || t.length === 0) continue;
    const b = bounds(t);
    const c = [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2);
    const m = decimate(t, budget);
    for (let i = 0; i < m.positions.length; i++) m.positions[i] -= c[i % 3];
    meshes.set(e, { positions: m.positions, triangles: m.triangles, size: [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]] });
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
    for (let i = 0; i < m.triangles.length; i++) triangles[to++] = m.triangles[i] + base;
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(out, encodePreview({ positions, triangles, min, max }));
  return out;
}
