import { randomUUID } from "node:crypto";
import { closeSync, openSync, readFileSync, renameSync, writeSync } from "node:fs";
import { join } from "node:path";
import { strToU8, Zip, ZipDeflate, zipSync } from "fflate";
import { bounds, indexMesh, downRotation, orientedSize, type Down, type IndexedMesh, type Triangles } from "./stl.ts";
import { readyTemplate, seedCovers, type TemplateSpec } from "./bambuProfiles.ts";
import { DEFAULT_MATERIAL, MATERIALS, type Material } from "./materials.ts";
import type { Preset } from "./settings.ts";

/**
 * A Bambu Studio project 3MF for one plate (PARSEC-REQ-003): meshes in 3D/Objects, one build item per piece
 * carrying scale, rotation and position, and Metadata/project_settings.config taken from a template that
 * Bambu Studio's own CLI exported for that printer model, preset and material (tools/profiles/make-templates.sh). Only the
 * filament colour and bed type change, so the file opens with the right printer, preset and filament.
 *
 * Other nozzles, other filaments and plates of several filaments (PARSEC-P-22) take their settings from a template the
 * slicer made (bambuProfiles.ts ensureTemplate, which the caller awaits first). A multi-colour part keeps its painted
 * triangles (paint_color) and the filament slot its unpainted ones print in.
 */

export interface ThreeMfPiece {
  elem: string;
  x: number;
  y: number;
  /** Degrees about Z, counter-clockwise seen from above (the plate editor allows any angle). */
  rot: number;
  down: Down;
}

export interface ThreeMfInput {
  /** Printer model key in seed/printer-library.json, e.g. 'x1c'. */
  model: string;
  preset: Preset;
  scale: number;
  filament: { name: string; hex: string };
  /** Every filament slot of the plate, in order (PARSEC-T-22.5); just `filament` if left out. */
  filaments?: { name: string; hex: string; costPerKg?: number | null }[];
  /** Picks the filament profile in the template; PLA Basic if left out. */
  material?: Material;
  /** The printer's nozzle, mm; 0.4 if left out (PARSEC-T-22.3). */
  nozzle?: number;
  /** Per element: the filament slot (1-based) its unpainted triangles print in; 1 if left out. */
  extruders?: Map<string, number>;
  /** Per element: painted triangles, index -> paint_color, already numbered in this plate's slots (paint.ts). */
  paint?: Map<string, Map<number, string>>;
  /**
   * On a two-nozzle printer (H2D), the nozzle each filament prints from, in slot order: 1 = left, 2 = right, as in
   * Bambu Studio's filament_map. Sending sets it from the trays picked, since each AMS feeds one nozzle (PARSEC-T-22.6).
   * Left out, the slicer chooses ("Auto For Flush").
   */
  nozzleMap?: (1 | 2)[];
  /** A multi-colour plate's prime tower corner (settings.ts towerSpot): the tower goes 5 mm inside it (PARSEC-T-22.6). */
  tower?: { x: number; y: number };
  bedType: string;
  pieces: ThreeMfPiece[];
  /** Mesh per element, 1:1 (clearance fit already applied), in the STL's own axes. Each piece rests on the bed at its own height. */
  meshes: Map<string, Triangles>;
  /** Elements printed with no brim (Bambu's auto brim otherwise decides per object). */
  noBrim?: Set<string>;
  /** Elements printed with supports on (Bambu's per-object enable_support). */
  supports?: Set<string>;
  /** Millimetres added to each element's holes (Bambu's per-object xy_hole_compensation); left out when 0. */
  holes?: Map<string, number>;
  /**
   * Negative parts per element, centred as the element's mesh is written (indexMesh): its axle holes grown by its hole
   * allowance (axlehole.ts). An element with one gets it in place of xy_hole_compensation.
   */
  cutters?: Map<string, Triangles>;
  title: string;
}

const NS =
  'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p"';
const BAMBU_VERSION = "02.09.01.70";

const templateCache = new Map<string, Record<string, unknown>>();
export function projectTemplate(seedDir: string, model: string, preset: Preset, material: Material = DEFAULT_MATERIAL, opts: { nozzle?: number; slots?: number } = {}): Record<string, unknown> {
  if (!/^[a-z0-9-]+$/.test(model)) throw new Error(`bad printer model ${model}`);
  const spec: TemplateSpec = { model, nozzle: opts.nozzle ?? 0.4, preset, material, slots: opts.slots ?? 1 };
  if (!seedCovers(spec)) {
    const ready = readyTemplate(spec);
    if (!ready) throw new Error(`no settings ready for ${model} with a ${spec.nozzle} mm nozzle in ${spec.slots} × ${material}: await ensureTemplate first`);
    return ready;
  }
  const key = `${model}-${preset}${MATERIALS[material as keyof typeof MATERIALS].suffix}`;
  let t = templateCache.get(key);
  if (!t) {
    t = JSON.parse(readFileSync(join(seedDir, "profiles", `project-${key}.json`), "utf8")) as Record<string, unknown>;
    templateCache.set(key, t);
  }
  return t;
}

/**
 * Fills in what Bambu Studio's window works out for itself but its CLI only checks, since a saved template keeps the
 * one-filament values (PARSEC-T-22.5, T-22.6):
 * - a two-nozzle printer (H2D) needs each extruder's nozzle count and stats ("No valid nozzle found. Please check
 *   nozzle count" otherwise), which the template export leaves empty;
 * - with `n` filaments the purge matrix is n×n, on one nozzle or two ("Flush volumes matrix do not match to the correct
 *   size"; tried against the 02.09 CLI on an X1C and an H2D), 0 on the diagonal and the template's purge volume
 *   elsewhere; the purge vector is two per filament; each filament starts on extruder 1.
 */
export function fitSlots(project: Record<string, unknown>, n: number): Record<string, unknown> {
  const extruders = Array.isArray(project.nozzle_diameter) ? project.nozzle_diameter.length : 1;
  if (extruders > 1) {
    const kinds = Array.isArray(project.nozzle_volume_type) ? (project.nozzle_volume_type as string[]) : [];
    const stats = Array.isArray(project.extruder_nozzle_stats) ? (project.extruder_nozzle_stats as string[]) : [];
    if (stats.length !== extruders) project.extruder_nozzle_stats = Array.from({ length: extruders }, (_, i) => `${kinds[i] ?? kinds[0] ?? "Standard"}#1`);
    const counts = Array.isArray(project.extruder_nozzle_count) ? (project.extruder_nozzle_count as string[]) : [];
    if (counts.length !== extruders) project.extruder_nozzle_count = Array.from({ length: extruders }, (_, i) => counts[i] ?? "1");
  }
  if (n <= 1) return project;
  const m = Array.isArray(project.flush_volumes_matrix) ? (project.flush_volumes_matrix as string[]) : [];
  if (m.length !== n * n) {
    const purge = m.find((v) => Number(v) > 0) ?? "280";
    project.flush_volumes_matrix = Array.from({ length: n * n }, (_, i) => (Math.floor(i / n) === i % n ? "0" : purge));
  }
  const v = Array.isArray(project.flush_volumes_vector) ? (project.flush_volumes_vector as string[]) : [];
  if (v.length !== 2 * n) project.flush_volumes_vector = Array.from({ length: 2 * n }, (_, i) => v[i] ?? v[0] ?? "140");
  const map = Array.isArray(project.filament_map) ? (project.filament_map as string[]) : [];
  if (map.length !== n) project.filament_map = Array.from({ length: n }, (_, i) => map[i] ?? map[0] ?? "1");
  return project;
}

/** The plate's own filament-to-nozzle map: the CLI reads it from the plate, not from project_settings (PARSEC-T-22.6). */
const nozzleMapXml = (input: { nozzleMap?: (1 | 2)[] }) =>
  input.nozzleMap?.length ? `    <metadata key="filament_map_mode" value="Manual"/>\n    <metadata key="filament_maps" value="${input.nozzleMap.join(" ")}"/>\n` : "";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (v: number) => (Math.abs(v) < 1e-12 ? "0" : String(Number(v.toFixed(6))));

/** 3MF's 12-number transform (row-vector convention) for scale · Rz(rot) · R(down), then translate. */
export function itemTransform(scale: number, down: Down, rot: number, x: number, y: number, z: number): string {
  const r = downRotation(down);
  // Exact for quarter turns, so 0° and 90° write the same numbers they always did.
  const q = (((rot % 360) + 360) % 360) / 90;
  const [c, s] = Number.isInteger(q) ? [[1, 0], [0, 1], [-1, 0], [0, -1]][q] : [Math.cos((rot * Math.PI) / 180), Math.sin((rot * Math.PI) / 180)];
  const rz = [c, -s, 0, s, c, 0, 0, 0, 1];
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) m[i * 3 + j] += rz[i * 3 + k] * r[k * 3 + j];
  // Column-vector R maps p -> R p; 3MF stores rows of M with p' = p M, so M = (s R)^T.
  const t = [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]].map((v) => v * scale);
  return [...t, x, y, z].map(num).join(" ");
}

/** One object's model file, in pieces small enough to stream (a VAULT module's is hundreds of MB of XML). */
function* meshXml(objectId: number, mesh: IndexedMesh, paint?: Map<number, string>): Generator<string> {
  const { vertices, triangles } = mesh;
  yield `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" ${NS}>\n <metadata name="BambuStudio:3mfVersion">1</metadata>\n <resources>\n`;
  yield `  <object id="${objectId}" p:UUID="${randomUUID()}" type="model">\n   <mesh>\n    <vertices>\n`;
  const BATCH = 20_000;
  for (let i = 0; i < vertices.length; i += BATCH * 3) {
    const out: string[] = [];
    for (let k = i; k < Math.min(vertices.length, i + BATCH * 3); k += 3) out.push(`     <vertex x="${num(vertices[k])}" y="${num(vertices[k + 1])}" z="${num(vertices[k + 2])}"/>\n`);
    yield out.join("");
  }
  yield "    </vertices>\n    <triangles>\n";
  for (let i = 0; i < triangles.length; i += BATCH * 3) {
    const out: string[] = [];
    for (let k = i; k < Math.min(triangles.length, i + BATCH * 3); k += 3) {
      const p = paint?.get(k / 3);
      out.push(`     <triangle v1="${triangles[k]}" v2="${triangles[k + 1]}" v3="${triangles[k + 2]}"${p ? ` paint_color="${p}"` : ""}/>\n`);
    }
    yield out.join("");
  }
  yield "    </triangles>\n   </mesh>\n  </object>\n </resources>\n <build/>\n</model>\n";
}

interface MeshInfo {
  id: number;
  path: string;
  faces: number;
  size: [number, number, number];
  /** The element's negative part, in its own file. */
  cutter?: { id: number; path: string; faces: number };
}

/** Each element's negative part as a model file of its own, numbered after the meshes and the build objects. */
function cutterFiles(input: Omit<ThreeMfInput, "meshes">, meshIds: Map<string, MeshInfo>): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {};
  let id = meshIds.size + input.pieces.length;
  for (const [e, info] of meshIds) {
    const t = input.cutters?.get(e);
    if (!t) continue;
    const mesh = indexMesh(t, [0, 0, 0]);
    info.cutter = { id: ++id, path: `3D/Objects/${e}-hole.model`, faces: mesh.triangles.length / 3 };
    files[info.cutter.path] = strToU8([...meshXml(id, mesh)].join(""));
  }
  return files;
}

/** Every file but the meshes: the build (one item per piece), per-object settings, and the printer/preset/filament settings. */
function packageFiles(input: Omit<ThreeMfInput, "meshes">, meshIds: Map<string, MeshInfo>, seedDir: string): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {};
  const elems = [...meshIds.keys()];
  const today = new Date().toISOString().slice(0, 10);
  const objects: string[] = [];
  const items: string[] = [];
  const settings: string[] = [];
  const instances: string[] = [];
  input.pieces.forEach((p, i) => {
    const mesh = meshIds.get(p.elem)!;
    const oid = elems.length + 1 + i;
    objects.push(
      `  <object id="${oid}" p:UUID="${randomUUID()}" type="model">\n   <components>\n    <component p:path="/${mesh.path}" objectid="${mesh.id}" p:UUID="${randomUUID()}" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>\n` +
        (mesh.cutter ? `    <component p:path="/${mesh.cutter.path}" objectid="${mesh.cutter.id}" p:UUID="${randomUUID()}" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>\n` : "") +
        `   </components>\n  </object>\n`,
    );
    items.push(`  <item objectid="${oid}" p:UUID="${randomUUID()}" transform="${itemTransform(input.scale, p.down, p.rot, p.x, p.y, (orientedSize(mesh.size, p.down)[2] * input.scale) / 2)}" printable="1"/>\n`);
    const name = esc(`${p.elem}.stl`);
    settings.push(
      `  <object id="${oid}">\n    <metadata key="name" value="${name}"/>\n    <metadata key="extruder" value="${input.extruders?.get(p.elem) ?? 1}"/>\n${input.noBrim?.has(p.elem) ? '    <metadata key="brim_type" value="no_brim"/>\n' : ""}${input.supports?.has(p.elem) ? '    <metadata key="enable_support" value="1"/>\n' : ""}${input.holes?.get(p.elem) && !mesh.cutter ? `    <metadata key="xy_hole_compensation" value="${input.holes.get(p.elem)}"/>\n` : ""}    <metadata face_count="${mesh.faces}"/>\n` +
        `    <part id="${mesh.id}" subtype="normal_part">\n      <metadata key="name" value="${name}"/>\n      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>\n` +
        `      <metadata key="source_file" value="${name}"/>\n      <metadata key="source_object_id" value="0"/>\n      <metadata key="source_volume_id" value="0"/>\n` +
        `      <mesh_stat face_count="${mesh.faces}" edges_fixed="0" degenerate_facets="0" facets_removed="0" facets_reversed="0" backwards_edges="0"/>\n    </part>\n` +
        (mesh.cutter
          ? `    <part id="${mesh.cutter.id}" subtype="negative_part">\n      <metadata key="name" value="${esc(`${p.elem} axle hole +${input.holes?.get(p.elem) ?? 0} mm`)}"/>\n      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>\n` +
            `      <mesh_stat face_count="${mesh.cutter.faces}" edges_fixed="0" degenerate_facets="0" facets_removed="0" facets_reversed="0" backwards_edges="0"/>\n    </part>\n`
          : "") +
        `  </object>\n`,
    );
    instances.push(`    <model_instance>\n      <metadata key="object_id" value="${oid}"/>\n      <metadata key="instance_id" value="0"/>\n      <metadata key="identify_id" value="${100 + i}"/>\n    </model_instance>\n`);
  });

  files["3D/3dmodel.model"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" ${NS}>\n` +
      ` <metadata name="Application">BambuStudio-${BAMBU_VERSION}</metadata>\n <metadata name="BambuStudio:3mfVersion">1</metadata>\n` +
      ` <metadata name="CreationDate">${today}</metadata>\n <metadata name="ModificationDate">${today}</metadata>\n <metadata name="Title">${esc(input.title)}</metadata>\n` +
      ` <resources>\n${objects.join("")} </resources>\n <build p:UUID="${randomUUID()}">\n${items.join("")} </build>\n</model>\n`,
  );
  files["3D/_rels/3dmodel.model.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n` +
      [...elems.map((e) => meshIds.get(e)!.path), ...elems.flatMap((e) => meshIds.get(e)!.cutter?.path ?? [])]
        .map((path, i) => ` <Relationship Target="/${path}" Id="rel-${i + 1}" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n`)
        .join("") +
      `</Relationships>\n`,
  );
  files["Metadata/model_settings.config"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?>\n<config>\n${settings.join("")}  <plate>\n    <metadata key="plater_id" value="1"/>\n` +
      `    <metadata key="plater_name" value="${esc(input.title)}"/>\n    <metadata key="locked" value="false"/>\n${nozzleMapXml(input)}${instances.join("")}  </plate>\n</config>\n`,
  );
  const fils = input.filaments?.length ? input.filaments : [input.filament];
  const project = fitSlots({ ...projectTemplate(seedDir, input.model, input.preset, input.material, { nozzle: input.nozzle, slots: fils.length }) }, fils.length);
  project.filament_colour = fils.map((f) => f.hex.toUpperCase());
  if (input.tower && fils.length > 1) {
    project.wipe_tower_x = [String(input.tower.x + 5)];
    project.wipe_tower_y = [String(input.tower.y + 5)];
  }
  // Your own price for a colour (PARSEC-T-22.2) over Bambu's list price; the printer's history reads it back for cost.
  const listed = Array.isArray(project.filament_cost) ? (project.filament_cost as string[]) : [];
  if (input.filaments?.some((f) => f.costPerKg != null)) project.filament_cost = fils.map((f, i) => ("costPerKg" in f && f.costPerKg != null ? String(f.costPerKg) : (listed[i] ?? listed[0] ?? "0")));
  project.curr_bed_type = input.bedType;
  files["Metadata/project_settings.config"] = strToU8(JSON.stringify(project, null, 4));
  files["Metadata/slice_info.config"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?>\n<config>\n  <header>\n    <header_item key="X-BBL-Client-Type" value="slicer"/>\n    <header_item key="X-BBL-Client-Version" value="${BAMBU_VERSION}"/>\n  </header>\n</config>\n`,
  );
  files["[Content_Types].xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n` +
      ` <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n` +
      ` <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n` +
      ` <Default Extension="png" ContentType="image/png"/>\n <Default Extension="gcode" ContentType="text/x.gcode"/>\n</Types>\n`,
  );
  files["_rels/.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n` +
      ` <Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n</Relationships>\n`,
  );
  return files;
}

/** A plate 3MF in memory, for meshes given as triangle soups (the v1 build's parts: small). */
export function write3mf(input: ThreeMfInput, seedDir: string): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const meshIds = new Map<string, MeshInfo>();
  // Mesh objects get ids 1..M inside their own files; build objects M+1.. in the main model.
  [...new Set(input.pieces.map((p) => p.elem))].forEach((e, i) => {
    const tris = input.meshes.get(e);
    if (!tris) throw new Error(`no mesh for ${e}`);
    const path = `3D/Objects/${e}.model`;
    const mesh = indexMesh(tris);
    files[path] = strToU8([...meshXml(i + 1, mesh, input.paint?.get(e))].join(""));
    meshIds.set(e, { id: i + 1, path, faces: mesh.triangles.length / 3, size: bounds(tris).size });
  });
  const cutters = cutterFiles(input, meshIds);
  return zipSync({ ...files, ...cutters, ...packageFiles(input, meshIds, seedDir) }, { level: 6 });
}

/**
 * The same 3MF streamed to a file, for meshes already indexed (readStlIndexed): the XML is generated and deflated a
 * batch at a time, so a plate with a 4-million-triangle part never holds more than the indexed mesh in memory.
 */
export function write3mfFile(input: Omit<ThreeMfInput, "meshes"> & { meshes: Map<string, IndexedMesh & { size: [number, number, number] }> }, seedDir: string, outPath: string) {
  const tmp = `${outPath}.part`;
  const fd = openSync(tmp, "w");
  try {
    let failed: Error | null = null;
    const zip = new Zip((err, chunk) => {
      if (err) failed = err;
      else writeSync(fd, chunk);
    });
    const meshIds = new Map<string, MeshInfo>();
    [...new Set(input.pieces.map((p) => p.elem))].forEach((e, i) => {
      const mesh = input.meshes.get(e);
      if (!mesh) throw new Error(`no mesh for ${e}`);
      const path = `3D/Objects/${e}.model`;
      const entry = new ZipDeflate(path, { level: 6 });
      zip.add(entry);
      for (const piece of meshXml(i + 1, mesh, input.paint?.get(e))) entry.push(strToU8(piece));
      entry.push(new Uint8Array(0), true);
      meshIds.set(e, { id: i + 1, path, faces: mesh.triangles.length / 3, size: mesh.size });
    });
    const cutters = cutterFiles(input, meshIds);
    for (const [path, bytes] of Object.entries({ ...cutters, ...packageFiles(input, meshIds, seedDir) })) {
      const entry = new ZipDeflate(path, { level: 6 });
      zip.add(entry);
      entry.push(bytes, true);
    }
    zip.end();
    if (failed) throw failed;
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, outPath);
}
