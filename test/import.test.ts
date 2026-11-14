import { describe, expect, it } from "vitest";
import { parseCsv, quantityFromName, readManifest } from "../src/domain/importers/folder.ts";
import { keyFor } from "../src/domain/importers/types.ts";
import { parseGcodeHead } from "../src/domain/slicing.ts";
import { bounds, largestFaceDown, parseStl, writeStl } from "../src/domain/stl.ts";
import { box } from "./helpers.ts";

describe("folder importer (PARSEC-REQ-022)", () => {
  it("reads quantity from a _xN suffix", () => {
    expect(quantityFromName("segment-3/wall_x12.stl")).toEqual({ name: "wall", qty: 12 });
    expect(quantityFromName("Tower-B x4.STL")).toEqual({ name: "Tower B", qty: 4 });
    expect(quantityFromName("pillar_6x.stl")).toEqual({ name: "pillar", qty: 6 });
    expect(quantityFromName("x-wing.stl")).toEqual({ name: "x wing", qty: 1 });
    expect(quantityFromName("turret.stl")).toEqual({ name: "turret", qty: 1 });
  });
  it("reads a manifest CSV: quoted fields, any column order, filament by name or code", () => {
    expect(parseCsv('a,"b, c",d\n1,"say ""hi""",3\r\n')).toEqual([
      ["a", "b, c", "d"],
      ["1", 'say "hi"', "3"],
    ]);
    const warnings: string[] = [];
    const m = readManifest("Quantity;File;Filament;Section\n8;wall.stl;Black;Trench\n2;tower.stl;10201;Towers\nx;bad.stl;;\n1;odd.stl;Chartreuse;", [{ code: "10101", name: "Black" }, { code: "10201", name: "Light Gray" }], warnings, "m.csv");
    expect(m.get("wall.stl")).toEqual({ qty: 8, filament: "10101", section: "Trench" });
    expect(m.get("tower.stl")).toEqual({ qty: 2, filament: "10201", section: "Towers" });
    expect(warnings.join("\n")).toMatch(/bad.stl: quantity 'x'/);
    expect(warnings.join("\n")).toMatch(/Chartreuse/);
  });
  it("makes stable, safe keys", () => {
    expect(keyFor("Trench Run/Segment 3/wall_x12.stl")).toBe("trench-run-segment-3-wall-x12");
  });
});

describe("geometry for generic parts (PARSEC-T-6.3)", () => {
  it("puts the largest flat face down", () => {
    expect(largestFaceDown(box(40, 30, 5), [40, 30, 5])).toBe("-z"); // a tile lies flat
    expect(largestFaceDown(box(5, 30, 40), [5, 30, 40])).toMatch(/[-+]x/); // a wall modelled standing up is laid on its side
  });
  it("lays a skin on its flat outside, not on the side its lip stands up from", () => {
    // A 2 mm panel with a 4 mm rim round its edge: as much area faces +x as -x, but only -x is all on the outside.
    const at = (t: Float32Array, dx: number, dy: number, dz: number) => t.map((v, i) => v + [dx, dy, dz][i % 3]);
    const rim = (x: number) => [at(box(4, 100, 5), x, 0, 0), at(box(4, 100, 5), x, 0, 95), at(box(4, 5, 90), x, 0, 5), at(box(4, 5, 90), x, 95, 5)];
    const skin = (x: number) => Float32Array.from([...box(2, 100, 100), ...rim(x).flatMap((t) => [...t])]);
    expect(largestFaceDown(skin(2), [6, 100, 100])).toBe("-x");
    expect(largestFaceDown(skin(-4), [6, 100, 100])).toBe("+x");
  });
  it("writes STLs that read back the same", () => {
    const t = box(10, 20, 30);
    expect(parseStl(writeStl(t))).toEqual(t);
    expect(bounds(parseStl(writeStl(t))).size).toEqual([10, 20, 30]);
  });
});

describe("slicer output (PARSEC-REQ-023)", () => {
  it("reads grams and time from a Bambu G-code header", () => {
    expect(parseGcodeHead("; total filament weight [g] : 59.57\n; model printing time: 2h 13m 8s; total estimated time: 2h 20m 1s")).toEqual({ grams: 59.57, seconds: 7988 });
    expect(parseGcodeHead("; nothing here")).toBeNull();
  });
});
