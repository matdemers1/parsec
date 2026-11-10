import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { deltaE00, hexToLab, MERGE_KG, proposeMapping, spoolsFor, type Filament } from "../src/domain/colours.ts";

describe("CIEDE2000", () => {
  it("matches Sharma et al.'s published test pairs", () => {
    expect(deltaE00([50, 2.6772, -79.7751], [50, 0, -82.7485])).toBeCloseTo(2.0425, 3);
    expect(deltaE00([50, -1.3802, -84.2814], [50, 0, -82.7485])).toBeCloseTo(1.0, 3);
    expect(deltaE00([60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387])).toBeCloseTo(1.2644, 3);
  });
  it("is zero for the same colour", () => {
    expect(deltaE00(hexToLab("#A0A5A9"), hexToLab("#A0A5A9"))).toBe(0);
  });
});

describe("colour mapper (PARSEC-REQ-017)", () => {
  const palette = (JSON.parse(readFileSync("seed/bambu-pla-basic.json", "utf8")) as { filaments: Filament[] }).filaments;
  const colours = [
    { lego: "Light Bluish Gray", kg: 50 },
    { lego: "White", kg: 6 },
    { lego: "Black", kg: 8 },
    { lego: "Pink", kg: 0.01 },
  ];
  const m = proposeMapping(colours, palette);
  it("maps big colours to their nearest filament", () => {
    expect(palette.find((f) => f.code === m[1].code)!.name).toBe("Jade White");
    expect(palette.find((f) => f.code === m[2].code)!.name).toBe("Black");
  });
  it(`folds colours under ${MERGE_KG} kg into a filament already bought`, () => {
    expect([m[0].code, m[1].code, m[2].code]).toContain(m[3].code);
    expect(m[3].reason).toBe("merged");
  });
  it("adds 15% when counting spools", () => {
    expect(spoolsFor(870)).toBe(2);
    expect(spoolsFor(860)).toBe(1);
  });
});
