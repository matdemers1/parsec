import { describe, expect, it } from "vitest";
import { readPieces, type PlacedPiece } from "../src/domain/importers/bambu3mf.ts";
import { buildParts } from "../src/domain/model.ts";
import { plan } from "../src/domain/planner.ts";
import { nozzleMapFor, projectFile, SendInput, sendRefusal } from "../src/domain/sendPlate.ts";
import { DEFAULT_SETTINGS, towerSpot } from "../src/domain/settings.ts";
import { parseTelemetry } from "../src/domain/telemetry.ts";
import { memoryZip } from "../src/domain/zipread.ts";
import { paintedProject, X1C } from "./helpers.ts";

/** P-22: multi-colour models (T-22.4) and plates (T-22.5). */

async function pieces(raw: Uint8Array, budget?: number) {
  const out: PlacedPiece[] = [];
  const it = readPieces(memoryZip(raw), budget);
  for (let r = await it.next(); ; r = await it.next()) {
    if (r.done) return { pieces: out, warnings: r.value.warnings };
    out.push(r.value);
  }
}

describe("multi-colour imports (PARSEC-T-22.4)", () => {
  it("keeps a painted, multi-part object's colours, renumbered to its own slots", async () => {
    for (const attr of ["paint_color", "slic3rpe:mmu_segmentation"]) {
      const { pieces: ps, warnings } = await pieces(paintedProject(attr));
      expect(warnings).toEqual([]);
      const badge = ps.find((p) => p.id === "3")!;
      expect(badge.colour).toBe("#000000");
      expect(badge.palette).toEqual(["#000000", "#9D432C", "#FF0000"]);
      // Body triangles 0 and 1 painted filament 3; the badge part's 12 triangles (after the body's 12) whole in slot 2.
      expect(badge.paint).toEqual({ v: 1, base: 1, slots: 3, tris: [[0, "0C"], [1, "0C"], ...Array.from({ length: 12 }, (_, i) => [12 + i, "8"])] });
      expect(badge.notes).toContain("prints in 3 colours");
      // The one-colour cube stays one colour.
      const cube = ps.find((p) => p.id === "5")!;
      expect(cube).toMatchObject({ colour: "#9D432C", palette: null, paint: null });
    }
  });

  it("thins a piece far too detailed to keep its paint, and says so", async () => {
    const { pieces: ps } = await pieces(paintedProject(), 8);
    const badge = ps.find((p) => p.id === "3")!;
    expect(badge.palette).toBeNull();
    expect(badge.notes.join()).toMatch(/too detailed to keep its 3 colours/);
  });
});

describe("multi-colour plates (PARSEC-T-22.5)", () => {
  const row = (elem: string, n: number, filament: string, palette: string[] | null) => ({
    elem,
    n,
    name: elem,
    colour: filament,
    filament_code: filament,
    palette,
    qty: 2,
    page: 1,
    steps: "All",
    confidence: "",
    stl: `${elem}.stl`,
    size_x: 20,
    size_y: 20,
    size_z: 20,
    vol_mm3: 8000,
    down: "-z" as const,
    preset_auto: "standard" as const,
    preset_rule: "",
    preset_override: null,
  });
  const slice = (elem: string, each: number[] | null) => ({ elem, scale: 1, preset: "standard" as const, grams: each ? each.reduce((a, b) => a + b, 0) : 10, seconds: 600, model: "x1c", grams_each: each });

  it("plates multi-colour parts only with parts of the same filaments, and adds up the grams of each", () => {
    const parts = buildParts(
      [row("a", 1, "10101", ["10101", "10200"]), row("b", 2, "10101", ["10101", "10200"]), row("c", 3, "10101", null), row("d", 4, "10101", ["10101", "10300"])],
      [slice("a", [8, 2]), slice("b", [6, 4]), slice("c", null), slice("d", null)],
      { ...DEFAULT_SETTINGS, scale: 1 },
      [X1C],
    );
    expect(parts[0].shares).toEqual([0.8, 0.2]);
    const { plates } = plan({ parts, colourMap: new Map(), settings: { ...DEFAULT_SETTINGS, scale: 1 }, printers: [X1C], locked: new Map() });
    const keyOf = (p: (typeof plates)[number]) => (p.filaments ?? [p.filamentCode]).join("+");
    expect(plates.map(keyOf).sort()).toEqual(["10101", "10101+10200", "10101+10300"]);
    const ab = plates.find((p) => keyOf(p) === "10101+10200")!;
    expect([...ab.items.keys()].sort()).toEqual(["a", "b"]);
    expect(ab.filamentCode).toBe("10101");
    expect(ab.filamentGrams).toEqual([28, 12]);
    // Not sliced yet: grams per filament aren't known.
    expect(plates.find((p) => keyOf(p) === "10101+10300")!.filamentGrams).toBeNull();
    expect(plates.find((p) => keyOf(p) === "10101")!.filaments).toBeUndefined();
  });

  const input = (over: Record<string, unknown> = {}) => SendInput.parse({ bedClear: true, tray: { unit: 0, slot: 0 }, ...over });
  const idle = parseTelemetry(
    { gcode_state: "FINISH", ams: { tray_now: "255", tray_exist_bits: "f", ams: [{ id: "0", tray: [0, 1, 2, 3].map((i) => ({ id: String(i), tray_type: "PLA" })) }] }, vt_tray: { id: "254", tray_type: "PLA", tray_color: "000000FF" } },
    "00M",
  );

  it("maps each filament to its own AMS tray", () => {
    const two = input({ trays: [{ unit: 0, slot: 2 }, { unit: 0, slot: 0 }] });
    expect(projectFile("00M", "x.3mf", two).print).toMatchObject({ use_ams: true, ams_mapping: [2, 0], ams_mapping2: [{ ams_id: 0, slot_id: 2 }, { ams_id: 0, slot_id: 0 }] });
    expect(sendRefusal({ status: "queued", filaments: ["10101", "10200"] }, idle, two)).toBeNull();
    expect(sendRefusal({ status: "queued", filaments: ["10101", "10200"] }, idle, input())).toMatch(/prints in 2 filaments: pick a tray for each/);
    expect(sendRefusal({ status: "queued", filaments: ["10101", "10200"] }, idle, input({ trays: [{ unit: 0, slot: 1 }, { unit: 0, slot: 1 }] }))).toMatch(/its own tray/);
    expect(sendRefusal({ status: "queued", filaments: ["10101", "10200"] }, idle, input({ trays: ["external", { unit: 0, slot: 1 }] }))).toMatch(/from the AMS/);
    // A one-colour plate as before.
    expect(sendRefusal({ status: "queued", filaments: null }, idle, input())).toBeNull();
  });
});

describe("two AMS units on a two-nozzle H2D (PARSEC-T-22.6)", () => {
  const H2D = { ...X1C, id: 9, code: "h2d", name: "H2D", model: "h2d", bed: { x: 350, y: 320, z: 325 }, exclude: [] };
  const unit = (id: number, info: string) => ({ id: String(id), info, tray: [0, 1, 2, 3].map((i) => ({ id: String(i), tray_type: "PLA", tray_color: "FF0000FF" })) });
  // AMS 0 feeds the right nozzle (info bits 8-11 = 0), AMS 1 the left (= 1), as Bambu Studio's ParseAmsInfo reads them.
  const h2d = parseTelemetry(
    {
      gcode_state: "FINISH",
      ams: { tray_now: "255", tray_exist_bits: "ff", ams: [unit(0, "0003"), unit(1, "0103")] },
      device: { extruder: { info: [{ id: 0, temp: 0 }, { id: 1, temp: 0 }], state: 2 } },
    },
    "094",
  );
  const input = (trays: unknown[]) => SendInput.parse({ bedClear: true, tray: trays[0], trays });

  it("reads which nozzle each AMS feeds, only on a printer with two", () => {
    expect(h2d.ams.units.map((u) => u.nozzle)).toEqual(["right", "left"]);
    const one = parseTelemetry({ ams: { ams: [unit(0, "0003")] } }, "00M");
    expect(one.ams.units[0].nozzle).toBeNull();
  });

  it("maps 8 filaments across both AMS units and prints each from the nozzle its AMS feeds", () => {
    const trays = [0, 1, 2, 3].flatMap((slot) => [{ unit: 1, slot }, { unit: 0, slot }]);
    const eight = input(trays);
    expect(projectFile("094", "x.3mf", eight).print).toMatchObject({ ams_mapping: [4, 0, 5, 1, 6, 2, 7, 3] });
    expect(sendRefusal({ status: "queued", filaments: trays.map((_, i) => `1010${i}`) }, h2d, eight)).toBeNull();
    expect(nozzleMapFor(h2d, eight)).toEqual([1, 2, 1, 2, 1, 2, 1, 2]);
    // The external spool, or a one-nozzle printer: the slicer chooses.
    expect(nozzleMapFor(h2d, SendInput.parse({ bedClear: true, tray: "external" }))).toBeUndefined();
    expect(nozzleMapFor(parseTelemetry({ ams: { ams: [unit(0, "0003")] } }, "00M"), input([{ unit: 0, slot: 0 }]))).toBeUndefined();
  });

  it("keeps the prime tower's corner free on multi-colour plates, inside both nozzles' reach", () => {
    expect(towerSpot(H2D)).toMatchObject({ x: 30, w: 70, h: 70 });
    expect(towerSpot(X1C).x).toBe(5);
    const big = (elem: string, palette: string[] | null) => ({
      elem,
      n: 1,
      name: elem,
      colour: "10101",
      filament_code: "10101",
      palette,
      qty: 30,
      page: 1,
      steps: "All",
      confidence: "",
      stl: `${elem}.stl`,
      size_x: 40,
      size_y: 40,
      size_z: 10,
      vol_mm3: 100,
      down: "-z" as const,
      preset_auto: "standard" as const,
      preset_rule: "",
      preset_override: null,
    });
    const parts = buildParts([big("m", ["10101", "10200"]), big("s", null)], [], { ...DEFAULT_SETTINGS, scale: 1 }, [H2D]);
    const { plates } = plan({ parts, colourMap: new Map(), settings: { ...DEFAULT_SETTINGS, scale: 1, targetPlateHours: 1000 }, printers: [H2D], locked: new Map() });
    const t = towerSpot(H2D);
    const hits = (p: (typeof plates)[number]) => p.layout.some((l) => l.x + l.w / 2 > t.x && l.x - l.w / 2 < t.x + t.w && l.y + l.d / 2 > t.y && l.y - l.d / 2 < t.y + t.h);
    const multi = plates.filter((p) => p.filaments);
    expect(multi.length).toBeGreaterThan(0);
    expect(multi.some(hits)).toBe(false);
    // One-colour plates use the whole bed.
    expect(plates.filter((p) => !p.filaments).some(hits)).toBe(true);
  });

  it("splits a part's grams by the slice of its own preset", () => {
    const r = {
      elem: "a", n: 1, name: "a", colour: "10101", filament_code: "10101", palette: ["10101", "10200"], qty: 1, page: 1, steps: "All", confidence: "", stl: "a.stl",
      size_x: 20, size_y: 20, size_z: 20, vol_mm3: 8000, down: "-z" as const, preset_auto: "standard" as const, preset_rule: "", preset_override: null,
    };
    const sl = (preset: "standard" | "strength", each: number[]) => ({ elem: "a", scale: 1, preset, grams: each[0] + each[1], seconds: 600, model: "x1c", grams_each: each });
    const [p] = buildParts([r], [sl("standard", [9, 1]), sl("strength", [5, 5])], { ...DEFAULT_SETTINGS, scale: 1 }, [X1C]);
    expect(p.shares).toEqual([0.9, 0.1]);
  });
});

