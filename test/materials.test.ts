import { readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import type { Filament } from "../src/domain/colours.ts";
import { DEFAULT_RATES, defaultRates } from "../src/domain/estimate.ts";
import { readManifest, resolveFilament } from "../src/domain/importers/folder.ts";
import type { ManifestFilament } from "../src/domain/importers/types.ts";
import { MATERIALS, bambuColourLists, hasBambuColours, parseMaterial, sameColour } from "../src/domain/materials.ts";
import { write3mf } from "../src/domain/threemf.ts";
import { box } from "./helpers.ts";

const seed = (file: string) => (JSON.parse(readFileSync(`seed/${file}`, "utf8")) as { filaments: Filament[] }).filaments;
const PLA = seed("bambu-pla-basic.json");
const PETG = seed("bambu-petg-hf.json");
const ALL: ManifestFilament[] = [...PLA.map((f) => ({ ...f, material: "pla-basic" as const })), ...PETG.map((f) => ({ ...f, material: "petg-hf" as const }))];

describe("materials (PARSEC-T-13.1)", () => {
  it("knows a material by id or name", () => {
    expect(parseMaterial("petg-hf")).toBe("petg-hf");
    expect(parseMaterial("PETG HF")).toBe("petg-hf");
    expect(parseMaterial("Bambu PETG HF")).toBe("petg-hf");
    expect(parseMaterial(" pla basic ")).toBe("pla-basic");
    expect(parseMaterial("PETG")).toBeNull();
    expect(parseMaterial(3)).toBeNull();
  });

  it("has Bambu's PETG HF colours, codes apart from PLA Basic's", () => {
    const by = Object.fromEntries(PETG.map((f) => [f.name, f.code]));
    expect(by).toMatchObject({ Black: "33102", White: "33100", Gray: "33101", "Dark Gray": "33103", Orange: "33300", Blue: "33600", Red: "33200", Green: "33500", Yellow: "33400" });
    expect(PETG.every((f) => /^#[0-9A-F]{6}$/.test(f.hex))).toBe(true);
    const pla = new Set(PLA.map((f) => f.code));
    expect(PETG.some((f) => pla.has(f.code))).toBe(false);
  });

  it("has Bambu's colours for every Bambu line, each code once (PARSEC-T-22.2)", () => {
    const lists = bambuColourLists("seed");
    expect(lists.size).toBeGreaterThan(40);
    expect(lists.get("bambu-pla-matte")?.map((f) => f.name)).toEqual(expect.arrayContaining(["Charcoal", "Ivory White", "Scarlet Red"]));
    expect(lists.get("bambu-pla-silk-plus")?.length).toBeGreaterThan(5);
    expect(lists.get("bambu-pla-silk")?.some((f) => lists.get("bambu-pla-silk-plus")!.some((g) => g.code === f.code))).toBe(false);
    const all = [...lists.values()].flat();
    expect(all.every((f) => /^#[0-9A-F]{6}$/.test(f.hex) && !f.kind)).toBe(true);
    expect(new Set(all.map((f) => f.code)).size).toBe(all.length);
    // The two seeded lists agree with the full one.
    for (const f of [...PLA, ...PETG]) expect(all.find((g) => g.code === f.code)).toMatchObject({ name: f.name, hex: f.hex.toUpperCase() });
    expect(hasBambuColours("bambu-petg-basic")).toBe(true);
    expect(hasBambuColours("generic-pla")).toBe(false);
  });

  it("takes a colour across by name, or the nearest when the other material doesn't make it", () => {
    const pla = (name: string) => PLA.find((f) => f.name === name)!;
    expect(sameColour(pla("Black"), PETG)?.code).toBe("33102");
    expect(sameColour(pla("Dark Gray"), PETG)?.code).toBe("33103");
    expect(sameColour(pla("Light Gray"), PETG)?.code).toBe("33101");
    expect(sameColour(PETG.find((f) => f.name === "Lake Blue")!, PLA)).toBeTruthy();
    expect(sameColour(pla("Black"), [])).toBeNull();
  });

  it("reads a manifest's filament in the project's material", () => {
    expect(resolveFilament("33102", ALL, "petg-hf")).toEqual({ code: "33102" });
    expect(resolveFilament("Dark Gray", ALL, "petg-hf")).toEqual({ code: "33103" });
    expect(resolveFilament("PETG HF Orange", ALL, "petg-hf")).toEqual({ code: "33300" });
    expect(resolveFilament("Bambu PETG HF White", ALL, "petg-hf")).toEqual({ code: "33100" });
    // PLA Basic projects as before, the material's name optional.
    expect(resolveFilament("Black", ALL, "pla-basic")).toEqual({ code: "10101" });
    expect(resolveFilament("PLA Basic Light Gray", ALL, "pla-basic")).toEqual({ code: "10104" });
    // The other material's colour: the same colour, said out loud.
    const black = resolveFilament("10101", ALL, "petg-hf");
    expect(black.code).toBe("33102");
    expect(black.warning).toMatch(/is PLA Basic Black; this project prints PETG HF, so PETG HF Black \(33102\)$/);
    expect(resolveFilament("PETG HF Black", ALL, "pla-basic")).toMatchObject({ code: "10101" });
    expect(resolveFilament("PLA Basic Light Gray", ALL, "petg-hf")).toMatchObject({ code: "33101", warning: expect.stringMatching(/the nearest colour/) });
    // Nothing of that name anywhere.
    expect(resolveFilament("Chartreuse", ALL, "petg-hf")).toEqual({ warning: "no Bambu PETG HF filament called 'Chartreuse'" });
    expect(resolveFilament("Chartreuse", ALL, "pla-basic")).toEqual({ warning: "no Bambu PLA Basic filament called 'Chartreuse'" });
    // PETG HF has no Silver, and 'PETG HF Silver' isn't PLA Basic Silver.
    expect(resolveFilament("PETG HF Silver", ALL, "petg-hf").code).toBeUndefined();
  });

  it("a PETG HF manifest (the printer console's: PETG HF codes) imports with no warnings", () => {
    const warnings: string[] = [];
    const m = readManifest("file,name,qty,section,filament,preset\nshelf.stl,Shelf,2,Frame,33103,Strength\nlatch.stl,Latch,8,Hardware,33300,Standard\n", ALL, warnings, "manifest.csv", "petg-hf");
    expect(m.get("shelf.stl")).toEqual({ name: "Shelf", qty: 2, section: "Frame", filament: "33103", preset: "strength" });
    expect(m.get("latch.stl")).toMatchObject({ filament: "33300", preset: "standard" });
    expect(warnings).toEqual([]);
  });

  it("estimates a never-sliced PETG HF part heavier by density, same time", () => {
    expect(defaultRates("pla-basic")).toBe(DEFAULT_RATES);
    const petg = defaultRates("petg-hf");
    expect(petg.standard.gramsPerMm3 / DEFAULT_RATES.standard.gramsPerMm3).toBeCloseTo(1.28 / 1.26, 6);
    expect(petg.strength.secondsPerMm3).toBe(DEFAULT_RATES.strength.secondsPerMm3);
    expect(MATERIALS["petg-hf"].density).toBe(1.28);
  });

  it("has a PETG HF template for every printer and preset, Bambu's stock profile, and PLA's unchanged", () => {
    const lib = (JSON.parse(readFileSync("seed/printer-library.json", "utf8")) as { printers: { key: string; presets: { machine: string; filament: string; filaments: Record<string, string> } }[] }).printers;
    for (const p of lib) {
      expect(p.presets.filaments["pla-basic"]).toBe(p.presets.filament);
      for (const preset of ["strength", "standard"] as const) {
        const make = (material?: "petg-hf") =>
          JSON.parse(
            strFromU8(
              unzipSync(write3mf({ model: p.key, preset, scale: 1, filament: { name: "Black", hex: "#000000" }, material, bedType: "Textured PEI Plate", pieces: [{ elem: "c", x: 50, y: 60, rot: 0, down: "-z" }], meshes: new Map([["c", box(10, 10, 10)]]), title: "t" }, "seed"))[
                "Metadata/project_settings.config"
              ],
            ),
          );
        const petg = make("petg-hf");
        const pla = make();
        expect(petg.filament_settings_id, `${p.key} ${preset}`).toEqual([p.presets.filaments["petg-hf"]]);
        expect(petg.filament_settings_id[0]).toMatch(/^Bambu PETG HF @BBL /);
        expect(petg.filament_type).toEqual(["PETG"]);
        expect(petg.filament_density).toEqual(["1.28"]);
        expect(petg.curr_bed_type).toBe("Textured PEI Plate");
        expect(Number(petg.textured_plate_temp[0])).toBeGreaterThan(0);
        // Same printer and process; only the filament differs.
        expect([petg.printer_settings_id, petg.print_settings_id, petg.wall_loops, petg.sparse_infill_density]).toEqual([pla.printer_settings_id, pla.print_settings_id, pla.wall_loops, pla.sparse_infill_density]);
        expect(pla.filament_settings_id).toEqual([p.presets.filament]);
      }
    }
  });
});
