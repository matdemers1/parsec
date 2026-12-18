import { readFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import type { Slice } from "../src/domain/estimate.ts";
import { buildParts, type PartView } from "../src/domain/model.ts";
import { indexMesh } from "../src/domain/stl.ts";
import { DEFAULT_SETTINGS, type Preset, type PrinterProfile, type Settings } from "../src/domain/settings.ts";

/** The catalogue as imported (sizes, orientation, preset rules), so tests don't need the STL files. */
export const PART_ROWS = JSON.parse(readFileSync("test/fixtures/parts.json", "utf8"));

export function sliceRows(): (Slice & { elem: string })[] {
  const out = new Map<string, Slice & { elem: string }>();
  const files: [string, Preset][] = [
    ["strength_250_300.json", "strength"],
    ["standard_250_300.json", "standard"],
    ["strength_200.json", "strength"],
    ["oriented_250.json", "strength"],
  ];
  for (const [f, preset] of files) {
    for (const r of JSON.parse(readFileSync(`seed/${f}`, "utf8")) as { elem: string; scale: number; g?: number; sec?: number; preset?: Preset }[]) {
      if (r.g === undefined || r.sec === undefined) continue;
      const p = r.preset ?? preset;
      out.set(`${r.elem}|${r.scale}|${p}`, { elem: r.elem, scale: r.scale, preset: p, grams: r.g, seconds: r.sec });
    }
  }
  return [...out.values()];
}

/** The owner's two printers as migration 003 creates them. */
export const X1C: PrinterProfile = { id: 1, code: "x1c", name: "X1 Carbon", model: "x1c", bed: { x: 256, y: 256, z: 250 }, exclude: [{ x: 0, y: 0, w: 18, h: 28 }], nozzle: 0.4 };
export const H2S: PrinterProfile = { id: 2, code: "h2s", name: "H2S", model: "h2s", bed: { x: 340, y: 320, z: 340 }, exclude: [], nozzle: 0.4 };
export const FALCON_PRINTERS = [X1C, H2S];

export function fixtureParts(s: Partial<Settings> = {}, printers = FALCON_PRINTERS): PartView[] {
  return buildParts(PART_ROWS, sliceRows(), { ...DEFAULT_SETTINGS, ...s }, printers);
}

/** An axis-aligned box from (0,0,0) to (w,d,h), outward-facing triangles. */
export function box(w: number, d: number, h: number): Float32Array {
  const v = (x: number, y: number, z: number) => [x * w, y * d, z * h];
  const quads = [
    [v(0, 0, 0), v(0, 1, 0), v(1, 1, 0), v(1, 0, 0)], // bottom (-z)
    [v(0, 0, 1), v(1, 0, 1), v(1, 1, 1), v(0, 1, 1)], // top (+z)
    [v(0, 0, 0), v(1, 0, 0), v(1, 0, 1), v(0, 0, 1)], // front (-y)
    [v(0, 1, 0), v(0, 1, 1), v(1, 1, 1), v(1, 1, 0)], // back (+y)
    [v(0, 0, 0), v(0, 0, 1), v(0, 1, 1), v(0, 1, 0)], // left (-x)
    [v(1, 0, 0), v(1, 1, 0), v(1, 1, 1), v(1, 0, 1)], // right (+x)
  ];
  const out: number[] = [];
  for (const [a, b, c, d] of quads) out.push(...a, ...b, ...c, ...a, ...c, ...d);
  return Float32Array.from(out);
}

/** A box as indexed mesh XML, offset so the object's origin isn't at a corner. */
function meshXml(id: number, w: number, d: number, h: number, at = [0, 0, 0]): string {
  const m = indexMesh(box(w, d, h), [0, 0, 0]);
  let s = `<object id="${id}" type="model"><mesh><vertices>`;
  for (let i = 0; i < m.vertices.length; i += 3) s += `<vertex x="${m.vertices[i] + at[0]}" y="${m.vertices[i + 1] + at[1]}" z="${m.vertices[i + 2] + at[2]}"/>`;
  s += "</vertices><triangles>";
  for (let i = 0; i < m.triangles.length; i += 3) s += `<triangle v1="${m.triangles[i]}" v2="${m.triangles[i + 1]}" v3="${m.triangles[i + 2]}"/>`;
  return s + "</triangles></mesh></object>";
}

/**
 * A Bambu Studio project as it saves one: meshes in Objects/ files, components in the main model, build items placing
 * them (one turned to stand on its end), plates and extruders in model_settings, colours and supports in project_settings.
 */
export function bambuProject(): Uint8Array {
  const head = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"><resources>`;
  const main =
    head +
    `<object id="3" type="model"><components><component p:path="/3D/Objects/object_1.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/><component p:path="/3D/Objects/object_1.model" objectid="2" transform="1 0 0 0 1 0 0 0 1 5 5 0"/></components></object>` +
    `<object id="5" type="model"><components><component p:path="/3D/Objects/object_2.model" objectid="4" transform="1 0 0 0 1 0 0 0 1 0 0 0"/></components></object>` +
    `</resources><build>` +
    // Object 3 turned 90° about X: its 40 mm depth stands up.
    `<item objectid="3" transform="1 0 0 0 0 1 0 -1 0 100 100 20" printable="1"/>` +
    `<item objectid="5" transform="1 0 0 0 1 0 0 0 1 200 100 5" printable="1"/>` +
    `<item objectid="5" transform="1 0 0 0 1 0 0 0 1 230 100 5" printable="1"/>` +
    `</build></model>`;
  const obj1 = head + meshXml(1, 30, 40, 10) + meshXml(2, 4, 4, 4) + `</resources><build/></model>`;
  const obj2 = head + meshXml(4, 10, 10, 10) + `</resources><build/></model>`;
  const settings = `<?xml version="1.0" encoding="UTF-8"?><config>
  <object id="3"><metadata key="name" value="body-placed.obj_3_A"/><metadata key="extruder" value="2"/><metadata key="brim_type" value="no_brim"/>
    <part id="1" subtype="normal_part"><metadata key="name" value="body"/></part>
    <part id="2" subtype="negative_part"><metadata key="name" value="Connector"/></part></object>
  <object id="5"><metadata key="name" value="Nose &amp; Tip"/><metadata key="extruder" value="3"/><metadata key="enable_support" value="0"/>
    <part id="4" subtype="normal_part"><metadata key="name" value="nose"/></part></object>
  <plate><metadata key="plater_id" value="1"/><metadata key="plater_name" value="Belly &amp; Back"/><model_instance><metadata key="object_id" value="3"/></model_instance></plate>
  <plate><metadata key="plater_id" value="2"/><metadata key="plater_name" value=""/><model_instance><metadata key="object_id" value="5"/></model_instance></plate>
</config>`;
  const project = JSON.stringify({ filament_colour: ["#000000", "#9D432C", "#FF0000"], enable_support: "1", brim_type: "auto_brim" });
  return zipSync({
    "3D/3dmodel.model": strToU8(main),
    "3D/Objects/object_1.model": strToU8(obj1),
    "3D/Objects/object_2.model": strToU8(obj2),
    "Metadata/model_settings.config": strToU8(settings),
    "Metadata/project_settings.config": strToU8(project),
    // A fixed time, so two copies are the same bytes even when they're made either side of a second.
  }, { mtime: new Date(2026, 0, 1) });
}

const paintHead = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"><resources>`;
function paintedMeshXml(id: number, size: number, paint: Record<number, string> = {}, attr = "paint_color"): string {
  const m = indexMesh(box(size, size, size), [0, 0, 0]);
  let s = `<object id="${id}" type="model"><mesh><vertices>`;
  for (let i = 0; i < m.vertices.length; i += 3) s += `<vertex x="${m.vertices[i]}" y="${m.vertices[i + 1]}" z="${m.vertices[i + 2]}"/>`;
  s += "</vertices><triangles>";
  for (let i = 0; i < m.triangles.length; i += 3) {
    const k = i / 3;
    s += `<triangle v1="${m.triangles[i]}" v2="${m.triangles[i + 1]}" v3="${m.triangles[i + 2]}"${paint[k] ? ` ${attr}="${paint[k]}"` : ""}/>`;
  }
  return s + "</triangles></mesh></object>";
}

/**
 * A Bambu project with one object in two parts: a 20 mm body in filament 1, two of its triangles painted filament 3,
 * and a 5 mm badge part in filament 2. Plus a one-colour cube in filament 2.
 */
export function paintedProject(attr = "paint_color"): Uint8Array {
  const main =
    paintHead +
    `<object id="3" type="model"><components><component p:path="/3D/Objects/o.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 0 0 0"/><component p:path="/3D/Objects/o.model" objectid="2" transform="1 0 0 0 1 0 0 0 1 20 0 0"/></components></object>` +
    `<object id="5" type="model"><components><component p:path="/3D/Objects/o.model" objectid="4" transform="1 0 0 0 1 0 0 0 1 0 0 0"/></components></object>` +
    `</resources><build><item objectid="3" transform="1 0 0 0 1 0 0 0 1 100 100 10" printable="1"/><item objectid="5" transform="1 0 0 0 1 0 0 0 1 200 100 5" printable="1"/></build></model>`;
  const objects = paintHead + paintedMeshXml(1, 20, { 0: "0C", 1: "0C" }, attr) + paintedMeshXml(2, 5) + paintedMeshXml(4, 10) + `</resources><build/></model>`;
  const settings = `<?xml version="1.0" encoding="UTF-8"?><config>
  <object id="3"><metadata key="name" value="Badge box"/><metadata key="extruder" value="1"/>
    <part id="1" subtype="normal_part"><metadata key="name" value="box"/></part>
    <part id="2" subtype="normal_part"><metadata key="name" value="badge"/><metadata key="extruder" value="2"/></part></object>
  <object id="5"><metadata key="name" value="Cube"/><metadata key="extruder" value="2"/>
    <part id="4" subtype="normal_part"><metadata key="name" value="cube"/></part></object>
</config>`;
  return zipSync({
    "3D/3dmodel.model": strToU8(main),
    "3D/Objects/o.model": strToU8(objects),
    "Metadata/model_settings.config": strToU8(settings),
    "Metadata/project_settings.config": strToU8(JSON.stringify({ filament_colour: ["#000000", "#9D432C", "#FF0000"] })),
  });
}

