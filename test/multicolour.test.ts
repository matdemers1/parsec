import { describe, expect, it } from "vitest";
import { readPieces, type PlacedPiece } from "../src/domain/importers/bambu3mf.ts";
import { buildParts } from "../src/domain/model.ts";
import { plan } from "../src/domain/planner.ts";
import { projectFile, SendInput, sendRefusal } from "../src/domain/sendPlate.ts";
import { DEFAULT_SETTINGS } from "../src/domain/settings.ts";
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
