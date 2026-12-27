import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import {
  cannotPrint,

  ensureTemplate,
  loadCatalogue,
  materialKey,
  materialLine,
  nozzlesFor,
  seedCatalogue,
  setCatalogue,
  templateRequest,
  type BambuCatalogue,
  type ProfileSource,
  type TemplateRequest,
} from "../src/domain/bambuProfiles.ts";
import { allMaterials, materialDensity, materialName, parseMaterial } from "../src/domain/materials.ts";
import { parseSliceKey, sliceKey } from "../src/domain/settings.ts";
import { parseGcodeHead, saneSlice } from "../src/domain/slicing.ts";
import { fitSlots, write3mf } from "../src/domain/threemf.ts";
import { box } from "./helpers.ts";

const SEED = "seed";

/** The seed's catalogue plus what a slicer would add: a 0.6 nozzle on the X1C, PLA Matte and a carbon-fibre PLA. */
function fakeCatalogue(): BambuCatalogue {
  const cat = seedCatalogue(SEED);
  const x1c = Object.entries(cat.machines).find(([, m]) => m.model === "Bambu Lab X1 Carbon")!;
  const extra = { "Bambu PLA Matte": "Bambu PLA Matte @BBL X1C", "Bambu PLA-CF": "Bambu PLA-CF @BBL X1C" };
  cat.machines[x1c[0]].filaments = { ...x1c[1].filaments, ...extra };
  cat.machines["Bambu Lab X1 Carbon 0.6 nozzle"] = {
    ...x1c[1],
    nozzle: 0.6,
    standard: "0.30mm Standard @BBL X1C 0.6 nozzle",
    strength: null,
    strengthFill: { wall_loops: "6", sparse_infill_density: "25%" },
    filaments: { "Bambu PLA Basic": "Bambu PLA Basic @BBL X1C 0.6 nozzle", "Bambu PLA Matte": "Bambu PLA Matte @BBL X1C 0.6 nozzle" },
  };
  cat.lines["Bambu PLA Matte"] = { id: "GFA01", type: "PLA", vendor: "Bambu Lab", density: 1.32, cost: 19.99, hrc: 0, support: false, soluble: false, temp: 220 };
  cat.lines["Bambu PLA-CF"] = { id: "GFA50", type: "PLA-CF", vendor: "Bambu Lab", density: 1.22, cost: 34.99, hrc: 40, support: false, soluble: false, temp: 230 };
  return { ...cat, version: "02.09.00.89", source: "slicer" };
}

/** A slicer that answers with the seed's own PLA template, one entry per filament asked for. */
function fakeSource(cat = fakeCatalogue()) {
  const asked: TemplateRequest[] = [];
  const base = JSON.parse(readFileSync("seed/profiles/project-x1c-standard.json", "utf8")) as Record<string, unknown>;
  const src: ProfileSource = {
    catalog: async () => cat,
    template: async (req) => {
      asked.push(req);
      return { ...base, filament_settings_id: req.filaments, filament_colour: req.filaments.map(() => "#FFFFFF"), nozzle_diameter: [req.machine.includes("0.6") ? "0.6" : "0.4"] };
    },
  };
  return { src, asked };
}

afterEach(() => setCatalogue(null));

describe("Bambu Studio's catalogue (PARSEC-T-22.1)", () => {
  it("falls back to the seed's printers and two filaments with no slicer", async () => {
    const dir = mkdtempSync(join(tmpdir(), "parsec-cat-"));
    const cat = await loadCatalogue(null, dir, SEED);
    expect(cat.source).toBe("seed");
    expect(Object.keys(cat.lines).sort()).toEqual(["Bambu PETG HF", "Bambu PLA Basic"]);
    expect(nozzlesFor(SEED, "x1c")).toEqual([0.4]);
    expect(existsSync(join(dir, "bambu-catalogue.json"))).toBe(false);
  });

  it("keeps the slicer's catalogue, and uses the kept copy when the slicer is down", async () => {
    const dir = mkdtempSync(join(tmpdir(), "parsec-cat-"));
    const { src } = fakeSource();
    expect((await loadCatalogue(src, dir, SEED)).version).toBe("02.09.00.89");
    expect(nozzlesFor(SEED, "x1c")).toEqual([0.4, 0.6]);
    const down: ProfileSource = { catalog: () => Promise.reject(new Error("connection refused")), template: src.template };
    setCatalogue(null);
    const again = await loadCatalogue(down, dir, SEED);
    expect(again.source).toBe("slicer");
    expect(again.lines["Bambu PLA Matte"].density).toBe(1.32);
  });

  it("names materials by line, and parses them by key or name", () => {
    setCatalogue(fakeCatalogue());
    expect(materialKey("Bambu PLA Matte")).toBe("bambu-pla-matte");
    expect(materialKey("Bambu PLA Silk+")).toBe("bambu-pla-silk-plus");
    expect(materialKey("Bambu PLA Silk")).toBe("bambu-pla-silk");
    // Another brand's line keeps the key it was saved under; spelt out finds it too.
    const plus = { ...seedCatalogue(SEED), lines: { "eSUN PLA+": { id: "GFL03", type: "PLA", vendor: "eSUN", density: 1.25, cost: 20, hrc: 0, support: false, soluble: false, temp: 220 } } };
    expect(materialLine("esun-pla", plus)).toBe("eSUN PLA+");
    expect(materialLine("esun-pla-plus", plus)).toBe("eSUN PLA+");
    expect(materialKey("eSUN PLA+")).toBe("esun-pla");
    expect(materialKey("SUNLU PLA+ 2.0")).toBe("sunlu-pla-2-0");
    expect(materialKey("Bambu PLA Basic")).toBe("pla-basic");
    expect(parseMaterial("bambu-pla-matte")).toBe("bambu-pla-matte");
    expect(parseMaterial("Bambu PLA Matte")).toBe("bambu-pla-matte");
    expect(parseMaterial("pla matte")).toBe("bambu-pla-matte");
    expect(parseMaterial("petg hf")).toBe("petg-hf");
    expect(parseMaterial("unobtainium")).toBeNull();
    expect(materialName("bambu-pla-matte")).toBe("Bambu PLA Matte");
    expect(materialName("pla-basic")).toBe("PLA Basic");
    expect(materialDensity("bambu-pla-matte")).toBe(1.32);
    expect(allMaterials().map((m) => m.id)).toEqual(expect.arrayContaining(["pla-basic", "petg-hf", "bambu-pla-matte", "bambu-pla-cf"]));
  });

  it("keeps the keys projects are saved under when a filament's name has a '+'", () => {
    const line = (vendor: string) => ({ id: "x", type: "PLA", vendor, density: 1.25, cost: 20, hrc: 0, support: false, soluble: false, temp: 220 });
    const names = ["Bambu PLA Silk", "Bambu PLA Silk+", "eSUN PLA+", "SUNLU PLA+ 2.0"];
    setCatalogue({ ...fakeCatalogue(), lines: Object.fromEntries(names.map((n) => [n, line(n.split(" ")[0])])) });
    // Every name, and every key the catalogue offers, parses to the same key and back to its line.
    const keys = ["bambu-pla-silk", "bambu-pla-silk-plus", "esun-pla", "sunlu-pla-2-0"];
    expect(names.map(parseMaterial)).toEqual(keys);
    expect(keys.map(parseMaterial)).toEqual(keys);
    expect(keys.map((k) => materialLine(k))).toEqual(names);
    expect(allMaterials().map((m) => m.id)).toEqual(expect.arrayContaining(keys));
    expect(parseMaterial("PLA Silk+")).toBe("bambu-pla-silk-plus");
  });

  it("knows which printers can't print a filament (PARSEC-T-22.3)", () => {
    setCatalogue(fakeCatalogue());
    const x1c = { model: "x1c", nozzle: 0.4 };
    expect(cannotPrint(SEED, x1c, "bambu-pla-matte")).toBeNull();
    // Carbon fibre wears out stainless steel; a hardened nozzle takes it.
    expect(cannotPrint(SEED, x1c, "bambu-pla-cf")).toMatch(/needs hardened steel/);
    expect(cannotPrint(SEED, { ...x1c, nozzleType: "hardened_steel" }, "bambu-pla-cf")).toBeNull();
    // No profile for that nozzle or filament.
    expect(cannotPrint(SEED, { model: "x1c", nozzle: 0.8 }, "pla-basic")).toMatch(/no 0.8 mm nozzle profile/);
    expect(cannotPrint(SEED, { model: "x1c", nozzle: 0.6 }, "bambu-pla-cf")).toMatch(/no Bambu PLA-CF profile/);
  });

  it("asks the slicer for a template once, and keeps it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "parsec-cat-"));
    const { src, asked } = fakeSource();
    await loadCatalogue(src, dir, SEED);
    // PLA Basic on a 0.4 nozzle in one filament is the seed's own template.
    await ensureTemplate(SEED, { model: "x1c", nozzle: 0.4, preset: "standard", material: "pla-basic", slots: 1 });
    expect(asked).toEqual([]);
    const spec = { model: "x1c", nozzle: 0.6, preset: "strength" as const, material: "bambu-pla-matte", slots: 3 };
    expect(templateRequest(SEED, spec)).toEqual({
      machine: "Bambu Lab X1 Carbon 0.6 nozzle",
      process: "0.30mm Standard @BBL X1C 0.6 nozzle",
      filaments: Array(3).fill("Bambu PLA Matte @BBL X1C 0.6 nozzle"),
      overrides: { wall_loops: "6", sparse_infill_density: "25%" },
    });
    await ensureTemplate(SEED, spec);
    await ensureTemplate(SEED, spec);
    expect(asked).toHaveLength(1);
    expect(readFileSync(join(dir, "templates", "x1c-0.6-strength-bambu-pla-matte-x3@02.09.00.89.json"), "utf8")).toContain("0.6");
  });

  it("says when there's no slicer to make a template", async () => {
    await loadCatalogue(null, mkdtempSync(join(tmpdir(), "parsec-cat-")), SEED);
    setCatalogue(fakeCatalogue());
    await expect(ensureTemplate(SEED, { model: "x1c", nozzle: 0.4, preset: "standard", material: "bambu-pla-matte", slots: 1 })).rejects.toThrow(/needs Parsec's slicer service/);
  });

  it("writes a plate in several filaments with its paint", async () => {
    const { src } = fakeSource();
    await loadCatalogue(src, mkdtempSync(join(tmpdir(), "parsec-cat-")), SEED);
    await ensureTemplate(SEED, { model: "x1c", nozzle: 0.4, preset: "standard", material: "pla-basic", slots: 2 });
    const zip = write3mf(
      {
        model: "x1c",
        preset: "standard",
        scale: 1,
        filament: { name: "Black", hex: "#000000" },
        filaments: [
          { name: "Black", hex: "#000000" },
          { name: "Red", hex: "#C12E1F" },
        ],
        material: "pla-basic",
        bedType: "Textured PEI Plate",
        pieces: [{ elem: "a", x: 100, y: 100, rot: 0, down: "-z" }],
        meshes: new Map([["a", box(10, 10, 10)]]),
        extruders: new Map([["a", 1]]),
        paint: new Map([["a", new Map([[0, "8"]])]]),
        title: "t",
      },
      SEED,
    );
    const files = unzipSync(zip);
    const project = JSON.parse(strFromU8(files["Metadata/project_settings.config"])) as Record<string, string[]>;
    expect(project.filament_colour).toEqual(["#000000", "#C12E1F"]);
    expect(project.filament_settings_id).toHaveLength(2);
    // Sized for 2 filaments, or Bambu Studio's CLI refuses the file ("Flush volumes matrix do not match").
    expect(project.flush_volumes_matrix).toHaveLength(4);
    expect(project.flush_volumes_matrix[0]).toBe("0");
    expect(project.flush_volumes_matrix[1]).not.toBe("0");
    expect(project.flush_volumes_vector).toHaveLength(4);
    expect(project.filament_map).toEqual(["1", "1"]);
    const xml = Object.entries(files).filter(([k]) => k.endsWith(".model")).map(([, v]) => strFromU8(v)).join("");
    expect(xml.match(/paint_color="8"/g)).toHaveLength(1);
    // No nozzle map or tower asked for: Bambu Studio's own.
    expect(strFromU8(files["Metadata/model_settings.config"])).not.toContain("filament_maps");
  });

  it("writes a two-nozzle plate the way Bambu Studio's CLI takes it (PARSEC-T-22.6)", async () => {
    const { src } = fakeSource();
    await loadCatalogue(src, mkdtempSync(join(tmpdir(), "parsec-cat-")), SEED);
    await ensureTemplate(SEED, { model: "x1c", nozzle: 0.4, preset: "standard", material: "pla-basic", slots: 3 });
    const zip = write3mf(
      {
        model: "x1c",
        preset: "standard",
        scale: 1,
        filament: { name: "Black", hex: "#000000" },
        filaments: ["#000000", "#C12E1F", "#FFFFFF"].map((hex) => ({ name: hex, hex })),
        material: "pla-basic",
        bedType: "Textured PEI Plate",
        pieces: [{ elem: "a", x: 100, y: 100, rot: 0, down: "-z" }],
        meshes: new Map([["a", box(10, 10, 10)]]),
        nozzleMap: [1, 2, 2],
        tower: { x: 30, y: 245 },
        title: "t",
      },
      SEED,
    );
    const files = unzipSync(zip);
    // The filament -> nozzle map is plate metadata; Bambu Studio ignores filament_map in the project settings.
    const plate = strFromU8(files["Metadata/model_settings.config"]);
    expect(plate).toContain('<metadata key="filament_map_mode" value="Manual"/>');
    expect(plate).toContain('<metadata key="filament_maps" value="1 2 2"/>');
    const project = JSON.parse(strFromU8(files["Metadata/project_settings.config"])) as Record<string, string[]>;
    expect(project.filament_map).toEqual(["1", "2", "2"]);
    expect(project.wipe_tower_x).toEqual(["35"]);
    expect(project.wipe_tower_y).toEqual(["250"]);
    // N x N purges whatever the nozzle count.
    expect(project.flush_volumes_matrix).toHaveLength(9);
  });

  it("gives a two-nozzle template its nozzle counts", () => {
    const h2d = fitSlots({ nozzle_diameter: ["0.4", "0.4"], extruder_nozzle_stats: [], extruder_nozzle_count: [], flush_volumes_matrix: ["0"], flush_volumes_vector: ["280", "280"], filament_map: ["1"] }, 2);
    expect(h2d.extruder_nozzle_count).toEqual(["1", "1"]);
    expect(h2d.extruder_nozzle_stats).toEqual(["Standard#1", "Standard#1"]);
    expect(h2d.flush_volumes_matrix).toHaveLength(4);
    expect(h2d.filament_map).toEqual(["1", "1"]);
  });
});

describe("slices per nozzle (PARSEC-T-22.3)", () => {
  it("keeps a 0.4 nozzle's slices under the model, as before", () => {
    expect(sliceKey({ model: "x1c", nozzle: 0.4 })).toBe("x1c");
    expect(sliceKey({ model: "x1c", nozzle: 0.6 })).toBe("x1c@0.6");
    expect(parseSliceKey("x1c@0.6")).toEqual({ model: "x1c", nozzle: 0.6 });
    expect(parseSliceKey("h2s")).toEqual({ model: "h2s", nozzle: 0.4 });
  });

  it("reads every filament's grams from a multi-colour G-code", () => {
    expect(parseGcodeHead("; total filament weight [g] : 22.79,1.71\n; model printing time: 1h 2m 3s; total estimated time: 1h 10m 0s")).toEqual({ grams: 24.5, each: [22.79, 1.71], seconds: 3723 });
  });

  it("refuses a slice no print could be (two slicer runs crossing in one folder gave 2.7 tonnes)", () => {
    expect(saneSlice({ grams: 98, seconds: 18_000 }).grams).toBe(98);
    expect(() => saneSlice({ grams: 2_714_426, seconds: 180_000_000 })).toThrow(/can't be right/);
    expect(() => saneSlice({ grams: 0, seconds: 0 })).toThrow(/can't be right/);
  });
});

