import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { zipSync, strToU8 } from "fflate";
import { bounds, indexMesh, downRotation, orientedSize, type Down, type Triangles } from "./stl.ts";
import type { Preset } from "./settings.ts";

/**
 * A Bambu Studio project 3MF for one plate (PARSEC-REQ-003): meshes in 3D/Objects, one build item per piece
 * carrying scale, rotation and position, and Metadata/project_settings.config taken from a template that
 * Bambu Studio's own CLI exported for that printer model and preset (tools/profiles/make-templates.sh). Only the
 * filament colour and bed type change, so the file opens with the right printer, preset and filament.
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
  bedType: string;
  pieces: ThreeMfPiece[];
  /** Mesh per element, 1:1 (clearance fit already applied), in the STL's own axes. Each piece rests on the bed at its own height. */
  meshes: Map<string, Triangles>;
  /** Elements printed with no brim (Bambu's auto brim otherwise decides per object). */
  noBrim?: Set<string>;
  title: string;
}

const NS =
  'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:BambuStudio="http://schemas.bambulab.com/package/2021" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p"';
const BAMBU_VERSION = "02.09.01.70";

const templateCache = new Map<string, Record<string, unknown>>();
export function projectTemplate(seedDir: string, model: string, preset: Preset): Record<string, unknown> {
  if (!/^[a-z0-9-]+$/.test(model)) throw new Error(`bad printer model ${model}`);
  const key = `${model}-${preset}`;
  let t = templateCache.get(key);
  if (!t) {
    t = JSON.parse(readFileSync(join(seedDir, "profiles", `project-${key}.json`), "utf8")) as Record<string, unknown>;
    templateCache.set(key, t);
  }
  return t;
}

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

function meshXml(objectId: number, tris: Triangles): { xml: string; faces: number } {
  const { vertices, triangles } = indexMesh(tris);
  const parts: string[] = [];
  parts.push(`<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" ${NS}>\n <metadata name="BambuStudio:3mfVersion">1</metadata>\n <resources>\n`);
  parts.push(`  <object id="${objectId}" p:UUID="${randomUUID()}" type="model">\n   <mesh>\n    <vertices>\n`);
  for (let i = 0; i < vertices.length; i += 3) parts.push(`     <vertex x="${num(vertices[i])}" y="${num(vertices[i + 1])}" z="${num(vertices[i + 2])}"/>\n`);
  parts.push("    </vertices>\n    <triangles>\n");
  for (let i = 0; i < triangles.length; i += 3) parts.push(`     <triangle v1="${triangles[i]}" v2="${triangles[i + 1]}" v3="${triangles[i + 2]}"/>\n`);
  parts.push("    </triangles>\n   </mesh>\n  </object>\n </resources>\n <build/>\n</model>\n");
  return { xml: parts.join(""), faces: triangles.length / 3 };
}

export function write3mf(input: ThreeMfInput, seedDir: string): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const elems = [...new Set(input.pieces.map((p) => p.elem))];
  // Mesh objects get ids 1..M inside their own files; build objects M+1.. in the main model.
  const meshIds = new Map<string, { id: number; path: string; faces: number; size: [number, number, number] }>();
  elems.forEach((e, i) => {
    const tris = input.meshes.get(e);
    if (!tris) throw new Error(`no mesh for ${e}`);
    const id = i + 1;
    const path = `3D/Objects/${e}.model`;
    const { xml, faces } = meshXml(id, tris);
    files[path] = strToU8(xml);
    meshIds.set(e, { id, path, faces, size: bounds(tris).size });
  });

  const today = new Date().toISOString().slice(0, 10);
  const objects: string[] = [];
  const items: string[] = [];
  const settings: string[] = [];
  const instances: string[] = [];
  input.pieces.forEach((p, i) => {
    const mesh = meshIds.get(p.elem)!;
    const oid = elems.length + 1 + i;
    objects.push(
      `  <object id="${oid}" p:UUID="${randomUUID()}" type="model">\n   <components>\n    <component p:path="/${mesh.path}" objectid="${mesh.id}" p:UUID="${randomUUID()}" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>\n   </components>\n  </object>\n`,
    );
    items.push(`  <item objectid="${oid}" p:UUID="${randomUUID()}" transform="${itemTransform(input.scale, p.down, p.rot, p.x, p.y, (orientedSize(mesh.size, p.down)[2] * input.scale) / 2)}" printable="1"/>\n`);
    const name = esc(`${p.elem}.stl`);
    settings.push(
      `  <object id="${oid}">\n    <metadata key="name" value="${name}"/>\n    <metadata key="extruder" value="1"/>\n${input.noBrim?.has(p.elem) ? '    <metadata key="brim_type" value="no_brim"/>\n' : ""}    <metadata face_count="${mesh.faces}"/>\n` +
        `    <part id="1" subtype="normal_part">\n      <metadata key="name" value="${name}"/>\n      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>\n` +
        `      <metadata key="source_file" value="${name}"/>\n      <metadata key="source_object_id" value="0"/>\n      <metadata key="source_volume_id" value="0"/>\n` +
        `      <mesh_stat face_count="${mesh.faces}" edges_fixed="0" degenerate_facets="0" facets_removed="0" facets_reversed="0" backwards_edges="0"/>\n    </part>\n  </object>\n`,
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
      elems.map((e, i) => ` <Relationship Target="/${meshIds.get(e)!.path}" Id="rel-${i + 1}" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n`).join("") +
      `</Relationships>\n`,
  );
  files["Metadata/model_settings.config"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?>\n<config>\n${settings.join("")}  <plate>\n    <metadata key="plater_id" value="1"/>\n` +
      `    <metadata key="plater_name" value="${esc(input.title)}"/>\n    <metadata key="locked" value="false"/>\n${instances.join("")}  </plate>\n</config>\n`,
  );
  const project = { ...projectTemplate(seedDir, input.model, input.preset) };
  project.filament_colour = [input.filament.hex.toUpperCase()];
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
  return zipSync(files, { level: 6 });
}
