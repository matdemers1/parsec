import { describe, expect, it } from "vitest";
import { fitPart, orientationFor } from "../src/domain/fit.ts";
import { baseplatePieces } from "../src/domain/gridfinity.ts";
import { buildParts } from "../src/domain/model.ts";
import { plan, type PlannedPlate } from "../src/domain/planner.ts";
import { reachRefusal } from "../src/domain/sendPlate.ts";
import { centreX, DEFAULT_SETTINGS, fitBed, reachOf, type PrinterProfile, type Settings } from "../src/domain/settings.ts";
import { problems, rectPoly, place } from "../src/shared/geom.ts";
import { H2S, X1C } from "./helpers.ts";

/**
 * Each nozzle of a two-nozzle printer misses a strip at one side of the bed. Bambu Studio 02.09's command line slices a
 * one-filament H2D plate at x 2-323 or 27-348 and refuses one at 15-335 or 4-345, or with pieces at both edges.
 */
const H2D: PrinterProfile = { ...X1C, id: 9, code: "h2d", name: "H2D", model: "h2d", bed: { x: 350, y: 320, z: 325 }, exclude: [] };
const X2D: PrinterProfile = { ...X1C, id: 8, code: "x2d", name: "X2D", model: "x2d", bed: { x: 256, y: 256, z: 261 }, exclude: [] };

const row = (elem: string, w: number, d: number, qty: number, palette: string[] | null = null) => ({
  elem, n: 1, name: elem, colour: "10101", filament_code: "10101", palette, qty, page: 1, steps: "All", confidence: "", stl: `${elem}.stl`,
  size_x: w, size_y: d, size_z: 5, vol_mm3: 100, down: "-z" as const, preset_auto: "standard" as const, preset_rule: "", preset_override: null,
});
const planned = (rows: ReturnType<typeof row>[], printer: PrinterProfile, more: Partial<Settings> = {}) => {
  const settings = { ...DEFAULT_SETTINGS, scale: 1, targetPlateHours: 1000, ...more };
  return plan({ parts: buildParts(rows, [], settings, [printer]), colourMap: new Map(), settings, printers: [printer], locked: new Map() });
};
const span = (p: PlannedPlate) => [Math.min(...p.layout.map((l) => l.x - l.w / 2)), Math.max(...p.layout.map((l) => l.x + l.w / 2))];
const within = (p: PlannedPlate, [from, to]: number[]) => span(p)[0] >= from - 1e-6 && span(p)[1] <= to + 1e-6;
const onBed = (p: PlannedPlate, bed: { y: number }) => p.layout.every((l) => l.y - l.d / 2 >= -1e-6 && l.y + l.d / 2 <= bed.y + 1e-6);

describe.each(["box", "outline"] as const)("plates on a two-nozzle printer, %s nesting", (nesting) => {
  it("puts two pieces too wide for one nozzle together on plates of their own", () => {
    const { plates } = planned([row("grid", 168, 294, 2)], H2D, { nesting });
    expect(plates.map((p) => p.layout.length)).toEqual([1, 1]);
    for (const p of plates) expect(within(p, [25, 325])).toBe(true);
  });

  it("keeps every one-filament plate inside one nozzle's reach, in the middle when it can be", () => {
    for (const [w, d, qty] of [[40, 40, 200], [150, 100, 9], [77, 53, 60], [310, 60, 7], [100, 312, 5]]) {
      const { plates } = planned([row("a", w, d, qty)], H2D, { nesting });
      expect(plates.reduce((n, p) => n + p.layout.length, 0)).toBe(qty);
      for (const p of plates) {
        expect(reachOf(H2D).some((r) => within(p, r)), `${w} × ${d}: ${span(p)}`).toBe(true);
        expect(onBed(p, H2D.bed)).toBe(true);
        const [x0, x1] = span(p);
        if (x1 - x0 < 290) expect((x0 + x1) / 2).toBeCloseTo(175, 3);
      }
    }
  });

  it("keeps a multi-color plate where both nozzles reach", () => {
    for (const [printer, both] of [[H2D, [25, 325]], [X2D, [20.5, 256]]] as const) {
      const { plates } = planned([row("m", 40, 40, 150, ["10101", "10200"])], printer, { nesting });
      expect(plates.length).toBeGreaterThan(1);
      for (const p of plates) expect(within(p, [...both])).toBe(true);
    }
  });

  it("places a piece that only just fits where one nozzle reaches all of it", () => {
    for (const [w, d] of [[325, 100], [100, 325], [323, 318]]) {
      const { plates, needsSplit } = planned([row("wide", w, d, 1)], H2D, { nesting });
      expect(needsSplit).toEqual([]);
      expect(reachOf(H2D).some((r) => within(plates[0], r))).toBe(true);
      expect(onBed(plates[0], H2D.bed)).toBe(true);
    }
  });
});

describe("what fits a two-nozzle printer", () => {
  it("holds out a piece wider than one nozzle reaches", () => {
    const { plates, needsSplit } = planned([row("wide", 326, 100, 1)], H2D);
    expect(plates).toEqual([]);
    expect(needsSplit.map((p) => p.elem)).toEqual(["wide"]);
  });

  it("holds out a multi-color piece wider than both reach", () => {
    // Lying flat: it could still stand on its edge if it were free to.
    const flat = (filaments: number) => fitPart([310, 310, 5], "-z", 1, [H2D], true, null, filaments).needsSplit;
    expect(flat(2)).toBe(true);
    expect(flat(1)).toBe(false);
    // A palette counts as its filaments.
    const [m] = buildParts([{ ...row("m", 310, 310, 1, ["10101", "10200"]), fixed_down: true }], [], { ...DEFAULT_SETTINGS, scale: 1 }, [H2D]);
    expect(m.fit.needsSplit).toBe(true);
  });

  it("cuts a baseplate to what a nozzle reaches", () => {
    expect(baseplatePieces({ w: 8, d: 7 }, H2D.bed).cut).toEqual([1, 1]);
    expect(baseplatePieces({ w: 8, d: 7 }, fitBed(H2D)).cut).toEqual([2, 1]);
  });

  it("leaves one-nozzle printers the whole bed", () => {
    for (const p of [X1C, H2S]) {
      expect(reachOf(p)).toEqual([[0, p.bed.x]]);
      expect(reachOf(p, 3)).toEqual([[0, p.bed.x]]);
      expect(fitBed(p, 2)).toEqual(p.bed);
      expect(centreX(reachOf(p), p.bed, 100)).toBe(p.bed.x / 2);
    }
    // The pair that has to be split on an H2D still shares an H2S, over nearly all of its 340 mm.
    const { plates } = planned([row("grid", 160, 294, 2)], H2S);
    expect(plates.map((p) => p.layout.length)).toEqual([2]);
    expect(span(plates[0])[1] - span(plates[0])[0]).toBeCloseTo(324, 3);
    expect(orientationFor([335, 100, 5], "-z", 1, fitBed(H2S))).not.toBeNull();
  });
});

describe("checking a layout and a send against the nozzles", () => {
  const at = (x0: number, x1: number) => ({ outline: place([rectPoly(x1 - x0, 50)], (x0 + x1) / 2, 100, 0) });
  const check = (pieces: { outline: [number, number][][] }[], filaments = 1) => problems(pieces, H2D.bed, [], 1, reachOf(H2D, filaments));

  it("names the pieces to move, and allows either side", () => {
    expect(check([at(4, 172), at(177, 345)])).toEqual([{ i: 1, kind: "reach" }]);
    expect(check([at(0, 100), at(200, 325)])).toEqual([]);
    expect(check([at(25, 100), at(200, 350)])).toEqual([]);
    // The odd one out, whichever side it's on.
    expect(check([at(2, 20), at(200, 250), at(300, 348)])).toEqual([{ i: 2, kind: "reach" }]);
  });

  it("keeps several colors where both nozzles reach", () => {
    expect(check([at(0, 100)], 2)).toEqual([{ i: 0, kind: "reach" }]);
    expect(check([at(25, 325)], 2)).toEqual([]);
  });

  it("says once that a piece is off the bed", () => {
    expect(check([at(100, 150), at(330, 360)])).toEqual([{ i: 1, kind: "edge" }]);
  });

  it("refuses a tray whose nozzle can't reach the plate even moved over, and takes the other", () => {
    const layout = [{ elem: "a", x: 162.5, y: 100, w: 320, d: 50, h: 5, rot: 0, down: "-z" as const }];
    // Moving it over is enough on an empty bed, and not with a corner in the way.
    expect(reachRefusal(layout, H2D, [2])).toBeNull();
    const blocked = { ...H2D, exclude: [{ x: 330, y: 0, w: 20, h: 320 }] };
    expect(reachRefusal(layout, blocked, [2])).toMatch(/feeds the right nozzle.*pick a tray for the left one/);
    expect(reachRefusal(layout, H2D, [1])).toBeNull();
    expect(reachRefusal(layout, H2D, undefined)).toBeNull();
    expect(reachRefusal(layout, H2S, [2])).toBeNull();
  });
});
