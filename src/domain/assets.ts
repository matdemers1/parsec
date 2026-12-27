import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Sql } from "../db/index.ts";
import type { PlateRow } from "./service.ts";
import { DEFAULT_MATERIAL, type Material } from "./materials.ts";
import { libraryFilePath } from "./library.ts";
import type { Down, FitScale, FitZones } from "./stl.ts";
import { ensureTemplate, readyTemplate } from "./bambuProfiles.ts";
import { towerSpot, type Rect } from "./settings.ts";
import { stlPath, type Plate3mfJob } from "./meshwork.ts";
import { aimLayout } from "./feeds.ts";
import { offThread } from "../work/offThread.ts";

export { partCutters, stlPath } from "./meshwork.ts";

/** Renders and plate 3MFs, cached on disk (tank/parsec on the server). */

/** v1 parts render studs up from one file per part; other parts render resting on their chosen side, in its colour. */
export function renderPath(dataDir: string, elem: string, look?: { down: Down; hex: string }) {
  const tag = look ? `.${look.down}.${look.hex.replace("#", "").toLowerCase()}` : "";
  return join(dataDir, "renders", `${elem.replace(/[^A-Za-z0-9_.-]/g, "_")}${tag}.png`);
}

export async function ensureRender(filesDir: string, dataDir: string, elem: string, stl: string, hex: string, generic?: { down: Down }): Promise<string | null> {
  const out = renderPath(dataDir, elem, generic && { down: generic.down, hex });
  if (existsSync(out)) return out;
  const src = stlPath(filesDir, stl);
  if (!src) return null;
  await offThread("render", out, { src, hex, down: generic?.down ?? null, out });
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
  const [printer] = await sql<{ code: string; model: string; nozzle: number; bed_x: number; bed_y: number; exclude: Rect[] }[]>`select code, model, nozzle, bed_x, bed_y, exclude from printers where id = ${plate.printer_id}`;
  const rows = await sql<{ elem: string; stl: string; fit_scale: number[] | null; fit_zones: FitZones; no_brim: boolean; supports: boolean; hole_mm: number; library_file_id: number | null; cutter_stl: string | null; filament_code: string | null; palette: string[] | null; paint: string | null }[]>`
    select elem, stl, fit_scale, fit_zones, no_brim, supports, hole_mm, library_file_id, cutter_stl, filament_code, palette, paint from parts
    where project_id = ${plate.project_id} and elem in ${sql([...new Set(plate.layout.map((l) => l.elem))])}`;
  // Each part's slots put in the plate's order: its unpainted triangles' slot, and its paint renumbered (PARSEC-T-22.4).
  const slotOf = (code: string | null | undefined) => Math.max(1, codes.indexOf(code ?? "") + 1);
  const extruders = new Map(rows.map((r) => [r.elem, slotOf(r.palette?.[0] ?? r.filament_code)]));
  const paint: Plate3mfJob["paint"] = [];
  for (const r of rows) {
    if (!r.paint || !r.palette?.length) continue;
    const file = stlPath(opts.filesDir, r.paint);
    if (file) paint.push({ elem: r.elem, file, slots: r.palette.map(slotOf) });
  }
  // 3: Bambu Studio 2.09 templates and per-model printers (P-5). 4: clearance fit. 5: no brim. 6: supports, library parts.
  // A hole allowance joins a part's entry only when it has one, so every other plate keeps its cached file; "cut" marks
  // the allowance cut as a negative part (migration 024) rather than written as xy_hole_compensation.
  const [project] = await sql<{ slug: string; kind: string; material: Material }[]>`select slug, kind, material from projects where id = ${plate.project_id}`;
  const material = project?.material ?? DEFAULT_MATERIAL;
  // PLA Basic projects keep the keys (and cached files) they had before materials (PARSEC-T-13.1).
  const generic = [...(project?.kind === "falcon" ? [] : [project?.slug]), ...(material === DEFAULT_MATERIAL ? [] : [material])];
  // A one-colour plate on a 0.4 nozzle keeps the key it always had; nozzle, slots and paint join it only when they're there.
  const more = [...(printer.nozzle !== 0.4 ? [["nozzle", printer.nozzle]] : []), ...(fils.length > 1 || fils.some((f) => f.cost_per_kg !== null) ? [["filaments", fils]] : []), ...(paint.length ? [["paint", rows.map((r) => [r.elem, r.paint, r.palette])]] : []), ...(opts.nozzleMap?.length ? [["nozzles", opts.nozzleMap, "aimed"]] : []), ...(fils.length > 1 ? [["tower", 1]] : [])];
  const key = createHash("sha256")
    .update(JSON.stringify([printer.code, printer.model, plate.preset, Number(plate.scale), plate.layout, filament, opts.bedType, rows.map((r) => [r.elem, r.fit_scale, r.no_brim, r.supports, r.library_file_id, ...(r.hole_mm ? [r.hole_mm, "cut"] : []), ...(r.cutter_stl ? [r.cutter_stl] : []), ...(r.fit_zones?.length ? [["zones", r.fit_zones]] : [])]), 6, ...generic, ...more]))
    .digest("hex")
    .slice(0, 16);
  const name = plateFilename(plate, printer.code, fils.length > 1 ? `${filament.name} ${fils.length} color` : filament.name, project?.kind === "falcon" ? undefined : project?.slug);
  const dir = join(opts.dataDir, "plates");
  const path = join(dir, `${plate.id}-${key}.3mf`);
  if (!existsSync(path)) {
    const spec = { model: printer.model, nozzle: printer.nozzle, preset: plate.preset, material, slots: fils.length };
    await ensureTemplate(opts.seedDir, spec);
    const base = {
      model: printer.model,
      nozzle: printer.nozzle,
      preset: plate.preset,
      scale: Number(plate.scale),
      filament,
      filaments: fils.map((f) => ({ name: f.name, hex: f.hex, costPerKg: f.cost_per_kg === null ? null : Number(f.cost_per_kg) })),
      extruders,
      nozzleMap: opts.nozzleMap,
      tower: fils.length > 1 ? towerSpot({ model: printer.model, bed: { x: printer.bed_x, y: printer.bed_y } }) : undefined,
      material,
      bedType: opts.bedType,
      // Moved within reach of the nozzle it prints from, when that's set; the map is in the key.
      pieces: (aimLayout(plate.layout, { model: printer.model, bed: { x: printer.bed_x, y: printer.bed_y }, exclude: printer.exclude }, opts.nozzleMap) ?? plate.layout).map((l) => ({ elem: l.elem, x: l.x, y: l.y, rot: l.rot, down: l.down })),
      noBrim: new Set(rows.filter((r) => r.no_brim).map((r) => r.elem)),
      supports: new Set(rows.filter((r) => r.supports).map((r) => r.elem)),
      holes: new Map(rows.filter((r) => r.hole_mm).map((r) => [r.elem, r.hole_mm])),
      title: name.replace(/\.3mf$/, ""),
    };
    const parts: Plate3mfJob["parts"] = [];
    for (const r of rows) {
      const src = r.library_file_id ? await libraryFilePath(sql, r.library_file_id) : stlPath(opts.filesDir, r.stl);
      if (!src) throw new Error(r.library_file_id ? `library file missing for ${r.elem}` : `STL missing for ${r.elem}`);
      parts.push({ elem: r.elem, src, library: r.library_file_id !== null, fit_scale: r.fit_scale as FitScale, fit_zones: r.fit_zones, hole_mm: r.hole_mm, cutter_stl: r.cutter_stl });
    }
    await offThread("plateFile", path, { base, parts, paint, filesDir: opts.filesDir, seedDir: opts.seedDir, template: { spec, settings: readyTemplate(spec) }, out: path });
  }
  return { path, name, bytes: () => readFileSync(path) };
}

