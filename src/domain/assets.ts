import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Sql } from "../db/index.ts";
import { mul, renderPng, rotX, THUMB_VIEW, type Mat3 } from "./render.ts";
import type { PlateRow } from "./service.ts";
import { DEFAULT_MATERIAL, type Material } from "./materials.ts";
import { libraryFilePath } from "./library.ts";
import { axleHoleCutters } from "./axlehole.ts";
import { bounds, downRotation, fitMesh, indexMesh, meshCentre, readStl, readStlIndexed, type Down, type FitScale, type FitZones, type IndexedMesh, type Triangles } from "./stl.ts";
import { write3mf, write3mfFile } from "./threemf.ts";
import { ensureTemplate } from "./bambuProfiles.ts";
import { remapPaint, type PartPaint } from "./paint.ts";
import { towerSpot } from "./settings.ts";

/** Renders and plate 3MFs, cached on disk (tank/parsec on the server). */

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

/** v1 parts render studs up from one file per part; other parts render resting on their chosen side, in its colour. */
export function renderPath(dataDir: string, elem: string, look?: { down: Down; hex: string }) {
  const tag = look ? `.${look.down}.${look.hex.replace("#", "").toLowerCase()}` : "";
  return join(dataDir, "renders", `${elem.replace(/[^A-Za-z0-9_.-]/g, "_")}${tag}.png`);
}

export function ensureRender(filesDir: string, dataDir: string, elem: string, stl: string, hex: string, generic?: { down: Down }): string | null {
  const out = renderPath(dataDir, elem, generic && { down: generic.down, hex });
  if (existsSync(out)) return out;
  const src = stlPath(filesDir, stl);
  if (!src) return null;
  mkdirSync(join(dataDir, "renders"), { recursive: true });
  const tris = readStl(src);
  const png = generic
    ? renderPng(tris, { size: 256, colour: hex, view: mul(THUMB_VIEW, downRotation(generic.down) as Mat3) })
    : renderPng(withoutLettering(tris), { size: 256, colour: hex, view: PART_VIEW });
  writeFileSync(out, png);
  return out;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * parsec-X1C-0042-black.3mf for the v1 build; other projects put their slug first (parsec-trench-run-X1C-0003-…), since
 * plate numbers are per project. The printer reports the job by this name, which is how the watcher finds the plate.
 */
export function plateFilename(p: Pick<PlateRow, "seq">, printerCode: string, filamentName: string, projectSlug?: string) {
  return `parsec-${projectSlug ? `${projectSlug}-` : ""}${printerCode.toUpperCase()}-${String(p.seq).padStart(4, "0")}-${slug(filamentName)}.3mf`;
}

/** Build (or reuse) a plate's 3MF. The cache key covers everything that changes the file. */
export async function plate3mf(sql: Sql, plate: PlateRow, opts: { filesDir: string; dataDir: string; seedDir: string; bedType: string; nozzleMap?: (1 | 2)[] }) {
  // Every filament slot of the plate, in order (PARSEC-T-22.5): one on most plates.
  const codes = plate.filaments?.length ? plate.filaments : [plate.filament_code];
  const known = new Map(
    (await sql<{ code: string; name: string; hex: string; cost_per_kg: number | null }[]>`select code, name, hex, cost_per_kg from filaments where code = any(${codes}::text[])`).map((f) => [f.code, f]),
  );
  const fils = codes.map((c) => known.get(c) ?? { name: c, hex: "#808080", cost_per_kg: null });
  const filament = { name: fils[0].name, hex: fils[0].hex };
  const [printer] = await sql<{ code: string; model: string; nozzle: number; bed_x: number; bed_y: number }[]>`select code, model, nozzle, bed_x, bed_y from printers where id = ${plate.printer_id}`;
  const rows = await sql<{ elem: string; stl: string; fit_scale: number[] | null; fit_zones: FitZones; no_brim: boolean; supports: boolean; hole_mm: number; library_file_id: number | null; cutter_stl: string | null; filament_code: string | null; palette: string[] | null; paint: string | null }[]>`
    select elem, stl, fit_scale, fit_zones, no_brim, supports, hole_mm, library_file_id, cutter_stl, filament_code, palette, paint from parts
    where project_id = ${plate.project_id} and elem in ${sql([...new Set(plate.layout.map((l) => l.elem))])}`;
  // Each part's slots put in the plate's order: its unpainted triangles' slot, and its paint renumbered (PARSEC-T-22.4).
  const slotOf = (code: string | null | undefined) => Math.max(1, codes.indexOf(code ?? "") + 1);
  const extruders = new Map(rows.map((r) => [r.elem, slotOf(r.palette?.[0] ?? r.filament_code)]));
  const paint = new Map<string, Map<number, string>>();
  for (const r of rows) {
    if (!r.paint || !r.palette?.length) continue;
    const file = stlPath(opts.filesDir, r.paint);
    if (!file) continue;
    const pp = JSON.parse(readFileSync(file, "utf8")) as PartPaint;
    const map = (s: number) => (s === 0 ? 0 : slotOf(r.palette![s - 1]));
    paint.set(r.elem, new Map(pp.tris.map(([i, hex]) => [i, remapPaint(hex, map)])));
  }
  const stls = new Map(rows.map((r) => [r.elem, r.stl]));
  const fits = new Map(rows.map((r) => [r.elem, r.fit_scale as FitScale]));
  const zones = new Map(rows.map((r) => [r.elem, r.fit_zones]));
  // 3: Bambu Studio 2.09 templates and per-model printers (P-5). 4: clearance fit. 5: no brim. 6: supports, library parts.
  // A hole allowance joins a part's entry only when it has one, so every other plate keeps its cached file; "cut" marks
  // the allowance cut as a negative part (migration 024) rather than written as xy_hole_compensation.
  const [project] = await sql<{ slug: string; kind: string; material: Material }[]>`select slug, kind, material from projects where id = ${plate.project_id}`;
  const material = project?.material ?? DEFAULT_MATERIAL;
  // PLA Basic projects keep the keys (and cached files) they had before materials (PARSEC-T-13.1).
  const generic = [...(project?.kind === "falcon" ? [] : [project?.slug]), ...(material === DEFAULT_MATERIAL ? [] : [material])];
  // A one-colour plate on a 0.4 nozzle keeps the key it always had; nozzle, slots and paint join it only when they're there.
  const more = [...(printer.nozzle !== 0.4 ? [["nozzle", printer.nozzle]] : []), ...(fils.length > 1 || fils.some((f) => f.cost_per_kg !== null) ? [["filaments", fils]] : []), ...(paint.size ? [["paint", rows.map((r) => [r.elem, r.paint, r.palette])]] : []), ...(opts.nozzleMap?.length ? [["nozzles", opts.nozzleMap]] : []), ...(fils.length > 1 ? [["tower", 1]] : [])];
  const key = createHash("sha256")
    .update(JSON.stringify([printer.code, printer.model, plate.preset, Number(plate.scale), plate.layout, filament, opts.bedType, rows.map((r) => [r.elem, r.fit_scale, r.no_brim, r.supports, r.library_file_id, ...(r.hole_mm ? [r.hole_mm, "cut"] : []), ...(r.cutter_stl ? [r.cutter_stl] : []), ...(r.fit_zones?.length ? [["zones", r.fit_zones]] : [])]), 6, ...generic, ...more]))
    .digest("hex")
    .slice(0, 16);
  const name = plateFilename(plate, printer.code, fils.length > 1 ? `${filament.name} ${fils.length} colour` : filament.name, project?.kind === "falcon" ? undefined : project?.slug);
  const dir = join(opts.dataDir, "plates");
  const path = join(dir, `${plate.id}-${key}.3mf`);
  if (!existsSync(path)) {
    mkdirSync(dir, { recursive: true });
    await ensureTemplate(opts.seedDir, { model: printer.model, nozzle: printer.nozzle, preset: plate.preset, material, slots: fils.length });
    const base = {
      model: printer.model,
      nozzle: printer.nozzle,
      preset: plate.preset,
      scale: Number(plate.scale),
      filament,
      filaments: fils.map((f) => ({ name: f.name, hex: f.hex, costPerKg: f.cost_per_kg === null ? null : Number(f.cost_per_kg) })),
      extruders,
      paint,
      nozzleMap: opts.nozzleMap,
      tower: fils.length > 1 ? towerSpot({ model: printer.model, bed: { x: printer.bed_x, y: printer.bed_y } }) : undefined,
      material,
      bedType: opts.bedType,
      pieces: plate.layout.map((l) => ({ elem: l.elem, x: l.x, y: l.y, rot: l.rot, down: l.down })),
      noBrim: new Set(rows.filter((r) => r.no_brim).map((r) => r.elem)),
      supports: new Set(rows.filter((r) => r.supports).map((r) => r.elem)),
      holes: new Map(rows.filter((r) => r.hole_mm).map((r) => [r.elem, r.hole_mm])),
      cutters: new Map<string, Triangles>(),
      title: name.replace(/\.3mf$/, ""),
    };
    // A part with a hole allowance and a Technic axle hole gets the hole cut wider as a negative part, centred as its
    // mesh is written; without one (or for a library part) Bambu's hole compensation does what it can.
    const cut = (r: (typeof rows)[number], t: Triangles) => {
      const c = partCutters(opts.filesDir, r, t, base.scale);
      if (c) base.cutters.set(r.elem, c);
    };
    const meshFor = async (r: (typeof rows)[number]) => {
      if (r.library_file_id) {
        const src = await libraryFilePath(sql, r.library_file_id);
        if (!src) throw new Error(`library file missing for ${r.elem}`);
        return src;
      }
      const src = stlPath(opts.filesDir, stls.get(r.elem)!);
      if (!src) throw new Error(`STL missing for ${r.elem}`);
      return src;
    };
    if (rows.some((r) => r.library_file_id)) {
      // Library parts can be millions of triangles: index each as it's read and stream the 3MF to disk (PARSEC-T-10.3).
      const meshes = new Map<string, IndexedMesh & { size: [number, number, number] }>();
      for (const r of rows) {
        const src = await meshFor(r);
        if (r.library_file_id) meshes.set(r.elem, readStlIndexed(src));
        else {
          const t = fitMesh(readStl(src), fits.get(r.elem) ?? null, zones.get(r.elem));
          meshes.set(r.elem, { ...indexMesh(t), size: bounds(t).size });
          cut(r, t);
        }
      }
      write3mfFile({ ...base, meshes }, opts.seedDir, path);
    } else {
      const meshes = new Map<string, Triangles>();
      for (const r of rows) {
        const t = fitMesh(readStl(await meshFor(r)), fits.get(r.elem) ?? null, zones.get(r.elem));
        meshes.set(r.elem, t);
        cut(r, t);
      }
      writeFileSync(path, write3mf({ ...base, meshes }, opts.seedDir));
    }
  }
  return { path, name, bytes: () => readFileSync(path) };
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
