import { describe, expect, it } from "vitest";
import { proposeMapping, type Filament } from "../src/domain/colours.ts";
import { MaxRects } from "../src/domain/pack.ts";
import { BED_EXCLUDE, filamentSwaps, plan } from "../src/domain/planner.ts";
import { DEFAULT_SETTINGS } from "../src/domain/settings.ts";
import { readFileSync } from "node:fs";
import { fixtureParts } from "./helpers.ts";

const palette = (JSON.parse(readFileSync("seed/bambu-pla-basic.json", "utf8")) as { filaments: Filament[] }).filaments;
const parts = fixtureParts();
const kg = new Map<string, number>();
for (const p of parts) kg.set(p.colour, (kg.get(p.colour) ?? 0) + (p.est.grams * p.qty) / 1000);
const map = new Map(proposeMapping([...kg].map(([lego, k]) => ({ lego, kg: k })), palette).map((p) => [p.lego, p.code]));
const result = plan({ parts, colourMap: map, settings: DEFAULT_SETTINGS, locked: new Map() });

describe("plate planner (PARSEC-REQ-014)", () => {
  it("plans every non-split piece exactly once", () => {
    const counts = new Map<string, number>();
    for (const pl of result.plates) for (const l of pl.layout) counts.set(l.elem, (counts.get(l.elem) ?? 0) + 1);
    for (const p of parts) expect(counts.get(p.elem) ?? 0).toBe(p.fit.needsSplit ? 0 : p.qty);
    expect([...counts.values()].reduce((a, b) => a + b, 0)).toBe(7489);
  });
  it("holds the three split parts out", () => {
    expect(result.needsSplit.map((p) => p.elem).sort()).toEqual(["6172809", "6190258", "6191556"]);
  });
  it("keeps every piece on its bed, clear of the excluded corner, with no overlaps", () => {
    for (const pl of result.plates) {
      const bed = DEFAULT_SETTINGS.beds[pl.printer];
      const boxes = pl.layout.map((l) => ({ x0: l.x - l.w / 2, x1: l.x + l.w / 2, y0: l.y - l.d / 2, y1: l.y + l.d / 2, h: l.h }));
      for (const b of boxes) {
        expect(b.x0).toBeGreaterThanOrEqual(-1e-6);
        expect(b.y0).toBeGreaterThanOrEqual(-1e-6);
        expect(b.x1).toBeLessThanOrEqual(bed.x + 1e-6);
        expect(b.y1).toBeLessThanOrEqual(bed.y + 1e-6);
        expect(b.h).toBeLessThanOrEqual(bed.z + 1e-6);
        for (const e of BED_EXCLUDE[pl.printer]) expect(b.x0 >= e.x + e.w || b.y0 >= e.y + e.h).toBe(true);
      }
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i], b = boxes[j];
          expect(a.x1 <= b.x0 + 1e-6 || b.x1 <= a.x0 + 1e-6 || a.y1 <= b.y0 + 1e-6 || b.y1 <= a.y0 + 1e-6).toBe(true);
        }
    }
  });
  it("makes every plate one filament and one preset", () => {
    for (const pl of result.plates) {
      const elems = new Set(pl.layout.map((l) => l.elem));
      for (const e of elems) {
        const p = parts.find((x) => x.elem === e)!;
        expect(map.get(p.colour)).toBe(pl.filamentCode);
        expect(p.preset).toBe(pl.preset);
      }
    }
  });
  it("sends H2S-only parts to the H2S and balances the rest", () => {
    for (const pl of result.plates) for (const l of pl.layout) if (parts.find((p) => p.elem === l.elem)!.fit.h2sOnly) expect(pl.printer).toBe("h2s");
    const ratio = result.hours.x1c / result.hours.h2s;
    expect(ratio).toBeGreaterThan(0.95);
    expect(ratio).toBeLessThan(1.05);
  });
  it("only pulls pieces from within the look-ahead window", () => {
    for (const pl of result.plates)
      for (const l of pl.layout) expect(parts.find((p) => p.elem === l.elem)!.page).toBeLessThanOrEqual(pl.minPage + DEFAULT_SETTINGS.lookaheadPages);
  });
  it("skips pieces already printing or done", () => {
    const first = result.plates[0];
    const locked = new Map(first.items);
    const again = plan({ parts, colourMap: map, settings: DEFAULT_SETTINGS, locked });
    const total = again.plates.reduce((a, p) => a + p.layout.length, 0);
    expect(total).toBe(7489 - first.layout.length);
  });
  it("counts filament swaps per printer", () => {
    expect(filamentSwaps([{ printer: "x1c", filamentCode: "a" }, { printer: "h2s", filamentCode: "b" }, { printer: "x1c", filamentCode: "a" }, { printer: "x1c", filamentCode: "c" }])).toEqual({ x1c: 1, h2s: 0 });
  });
});

describe("MaxRects", () => {
  it("rotates to fit and refuses what can't fit", () => {
    const m = new MaxRects(100, 50);
    expect(m.insert(40, 90)).toMatchObject({ rotated: true });
    expect(m.insert(200, 10)).toBeNull();
  });
});
