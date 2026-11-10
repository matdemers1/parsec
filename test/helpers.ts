import { readFileSync } from "node:fs";
import type { Slice } from "../src/domain/estimate.ts";
import { buildParts, type PartView } from "../src/domain/model.ts";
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
