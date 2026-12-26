import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Sql } from "../db/index.ts";
import { offThread } from "../work/offThread.ts";
import { previewPath } from "./library.ts";
import { BED_SHOT, bedTriangles, soupFromPreview, stlPath, type Plate3dJob } from "./meshwork.ts";
import { projector } from "./render.ts";
import type { PlateRow } from "./service.ts";
import type { FitScale, FitZones } from "./stl.ts";

export { mainState } from "./meshwork.ts";

/**
 * A plate in 3D for Home's printer cards: every piece where the plate's 3MF puts it (scale · turn · resting face, centred
 * on its spot, standing on the bed), thinned to about PLATE_TRIS triangles in all and written in the library's preview
 * format, so the same viewer shows it. Made once per layout and kept under the data dir.
 *
 * In colour (PARSEC-T-22.7): each triangle carries the plate slot it prints in, from the part's palette and painted
 * triangles, as the plate's 3MF has it. Each colour of a piece is thinned on its own so a small painted detail keeps its
 * colour rather than melting into the body.
 */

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
  // Copies made before 1.24 were kept per plate.
  const old = join(dir, `${plate.id}-${key}.bin`);
  if (existsSync(old)) return old;
  const parts = rows.map((r): Plate3dJob["parts"][number] => {
    const src = r.library_file_id ? (r.slug && r.file_id ? previewPath({ slug: r.slug }, { id: r.file_id, mtime: r.mtime }) : null) : stlPath(opts.filesDir, r.stl);
    const own = r.palette && r.palette.length > 1 ? r.palette : null;
    return {
      elem: r.elem,
      src: src && existsSync(src) ? src : null,
      library: r.library_file_id !== null,
      fit_scale: r.fit_scale as FitScale,
      fit_zones: r.fit_zones,
      // The part's first colour, and each of its own as a slot of the plate (PARSEC-T-22.4 sidecar).
      slot: slotOf(own?.[0] ?? (codes.length > 1 ? r.filament_code : plate.filament_code)),
      paint: own && r.paint && !r.library_file_id ? stlPath(opts.filesDir, r.paint) : null,
      slots: own?.map(slotOf) ?? [],
    };
  });
  // Named by what's on it, not by plate: a re-plan makes every plate anew, mostly with the same pieces in the same
  // places. The files' own dates are in the name, for a part whose file was replaced.
  const files = parts.flatMap((x) => [x.src, x.paint]).map((f) => (f && existsSync(f) ? ((st) => [st.size, Math.round(st.mtimeMs)])(statSync(f)) : null));
  const out = join(dir, `${createHash("sha256").update(JSON.stringify([key, files])).digest("hex").slice(0, 20)}.bin`);
  if (existsSync(out)) return out;
  return (await offThread("plate3d", out, { layout: plate.layout, scale, palette, parts, out })) ? out : null;
}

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
  await offThread("picture", out, { bin, bed: opts.bed ?? null, out });
  return out;
}
