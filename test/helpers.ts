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
