import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import { classifyPreset } from "../src/domain/presets.ts";
import { bounds, downRotation, DOWNS, fitMesh, fitSize } from "../src/domain/stl.ts";
import { box } from "./helpers.ts";
import { itemTransform, write3mf } from "../src/domain/threemf.ts";

// A 1×1×1 cube, two triangles per face.
function cube(): Float32Array {
  const v = [
    [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
    [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1],
  ];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return Float32Array.from(f.flatMap((t) => t.flatMap((i) => v[i])));
}

describe("3MF writer (PARSEC-REQ-003)", () => {
  it("writes the same studs-up transform Bambu Studio saved in the owner's own file", () => {
    // Print Plates 1.3mf, object 2: "3 0 0 0 6.66e-16 3 0 -3 6.66e-16 …" — +Y turned up at 300%.
    expect(itemTransform(3, "-y", 0, 10, 20, 5).split(" ").slice(0, 9).map(Number)).toEqual([3, 0, 0, 0, 0, 3, 0, -3, 0]);
  });
  it("turns each resting side to face down", () => {
    for (const d of DOWNS) {
      const r = downRotation(d);
      const v = [0, 0, 0];
      v["xyz".indexOf(d[1])] = d[0] === "-" ? -1 : 1;
      expect(r[6] * v[0] + r[7] * v[1] + r[8] * v[2]).toBe(-1);
    }
  });
  it("packs a Bambu project: model, objects, plate and the printer's settings", () => {
    const zip = unzipSync(
      write3mf(
        { model: "h2s", preset: "strength", scale: 2.5, filament: { name: "Silver", hex: "#a6a9aa" }, bedType: "Textured PEI Plate", pieces: [{ elem: "c", x: 50, y: 60, rot: 90, down: "-y" }, { elem: "c", x: 90, y: 60, rot: 0, down: "-y" }], meshes: new Map([["c", cube()]]), title: "t" },
        "seed",
      ),
    );
    expect(Object.keys(zip).sort()).toEqual(["3D/3dmodel.model", "3D/Objects/c.model", "3D/_rels/3dmodel.model.rels", "Metadata/model_settings.config", "Metadata/project_settings.config", "Metadata/slice_info.config", "[Content_Types].xml", "_rels/.rels"]);
    const model = strFromU8(zip["3D/3dmodel.model"]);
    expect(model).toContain("BambuStudio-02.09");
    expect(model.match(/<item /g)).toHaveLength(2);
    const project = JSON.parse(strFromU8(zip["Metadata/project_settings.config"]));
    expect(project.printer_settings_id).toBe("Bambu Lab H2S 0.4 nozzle");
    expect(project.filament_settings_id).toEqual(["Bambu PLA Basic @BBL H2S"]);
    expect(project.wall_loops).toBe("6");
    expect(project.sparse_infill_density).toBe("25%");
    expect(project.filament_colour).toEqual(["#A6A9AA"]);
    expect(strFromU8(zip["3D/Objects/c.model"]).match(/<vertex /g)).toHaveLength(8);
  });
  it("shrinks a part by its clearance fit and still rests it on the bed", () => {
    // A 2×4×6 block, 50% along x, lying on its x side: 1 mm tall at 1:1, so 2.5 mm at 250% and centred at z = 1.25.
    const fitted = fitMesh(box(2, 4, 6), [0.5, 1, 1]);
    expect(bounds(fitted).size).toEqual([1, 4, 6]);
    expect(fitSize([2, 4, 6], null)).toEqual([2, 4, 6]);
    const zip = unzipSync(write3mf({ model: "x1c", preset: "strength", scale: 2.5, filament: { name: "Black", hex: "#000000" }, bedType: "Textured PEI Plate", pieces: [{ elem: "b", x: 50, y: 60, rot: 0, down: "-x" }], meshes: new Map([["b", fitted]]), title: "t" }, "seed"));
    const t = /<item [^>]*transform="([^"]+)"/.exec(strFromU8(zip["3D/3dmodel.model"]))![1].split(" ").map(Number);
    expect(t[11]).toBeCloseTo(1.25);
  });
  it("turns the brim off only on the parts asked for", () => {
    const zip = unzipSync(write3mf({ model: "x1c", preset: "strength", scale: 2.5, filament: { name: "Black", hex: "#000000" }, bedType: "Textured PEI Plate", pieces: [{ elem: "pin", x: 50, y: 60, rot: 0, down: "-z" }, { elem: "brick", x: 90, y: 60, rot: 0, down: "-z" }], meshes: new Map([["pin", box(2, 2, 6)], ["brick", box(4, 4, 4)]]), noBrim: new Set(["pin"]), title: "t" }, "seed"));
    const objects = strFromU8(zip["Metadata/model_settings.config"]).split("<object ").slice(1);
    expect(objects.map((o) => [/value="(\w+)\.stl"/.exec(o)![1], o.includes('<metadata key="brim_type" value="no_brim"/>')])).toEqual([["pin", true], ["brick", false]]);
  });
  it("has a template for every printer in the library (PARSEC-REQ-021)", () => {
    const lib = (JSON.parse(readFileSync("seed/printer-library.json", "utf8")) as { printers: { key: string; model: string; presets: { machine: string } }[] }).printers;
    expect(lib.length).toBeGreaterThanOrEqual(15);
    for (const p of lib) {
      for (const preset of ["strength", "standard"] as const) {
        const zip = unzipSync(write3mf({ model: p.key, preset, scale: 1, filament: { name: "Black", hex: "#000000" }, bedType: "Textured PEI Plate", pieces: [{ elem: "c", x: 50, y: 60, rot: 0, down: "-y" }], meshes: new Map([["c", cube()]]), title: "t" }, "seed"));
        const project = JSON.parse(strFromU8(zip["Metadata/project_settings.config"]));
        expect(project.printer_settings_id, p.key).toBe(p.presets.machine);
        expect(project.wall_loops, `${p.key} ${preset}`).toBe(preset === "strength" ? "6" : "2");
      }
    }
  });
});

describe("preset rule (PARSEC-REQ-013)", () => {
  it("studs are Strength, smooth tiles and slopes Standard, unsure is Strength", () => {
    expect(classifyPreset([32, 4.9, 8], { studs: 4, slopeShare: 0 }).preset).toBe("strength");
    expect(classifyPreset([16, 3.2, 16], { studs: 0, topShare: 0.9 }).preset).toBe("standard");
    expect(classifyPreset([16, 11.3, 24], { studs: 1, slopeShare: 0.7 }).preset).toBe("standard");
    expect(classifyPreset([24, 20, 30], { fill: 0.4 }).preset).toBe("strength");
  });
});
