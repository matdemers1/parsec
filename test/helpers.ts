import { readFileSync } from "node:fs";
import type { Slice } from "../src/domain/estimate.ts";
import { buildParts, type PartView } from "../src/domain/model.ts";
import { DEFAULT_SETTINGS, type Preset, type Settings } from "../src/domain/settings.ts";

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

export function fixtureParts(s: Partial<Settings> = {}): PartView[] {
  return buildParts(PART_ROWS, sliceRows(), { ...DEFAULT_SETTINGS, ...s });
}
