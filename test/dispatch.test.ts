import { describe, expect, it } from "vitest";
import { dispatch, type DPlate, type Lane } from "../src/domain/dispatch.ts";

/** The cross-project queue rules the owner agreed on 5 Dec 2026 (PARSEC-T-16.5). Pure, no database. */

let id = 0;
const plate = (filamentCode: string, hours = 2, opts: Partial<DPlate> = {}): DPlate => ({ id: ++id, seq: id, filamentCode, filament: filamentCode, hex: "#888888", seconds: hours * 3600, grams: hours * 50, pieces: 1, short: false, ...opts });
const lane = (projectId: number, plates: DPlate[], opts: Partial<Lane> = {}): Lane => ({ projectId, slug: `p${projectId}`, project: `P${projectId}`, priority: "normal", late: false, rank: projectId, material: "pla-basic", plates, ...opts });
const run = (lanes: Lane[], opts: Partial<Parameters<typeof dispatch>[0]> = {}) =>
  dispatch({ startAt: 0, loadedFilament: null, loadedMaterial: null, lanes, horizonHours: 1000, maxPlates: 100, spoolGrams: 1000, runMinHours: 24, ...opts });
const order = (r: ReturnType<typeof run>) => r.slots.map((s) => `${s.projectId}:${s.plate.filamentCode}`);

describe("cross-project dispatch (PARSEC-T-16.5)", () => {
  it("takes the higher priority first, then the owner's order", () => {
    const r = run([lane(1, [plate("A"), plate("A")]), lane(2, [plate("B")], { priority: "high" }), lane(3, [plate("C")], { priority: "low" })]);
    expect(order(r)).toEqual(["2:B", "1:A", "1:A", "3:C"]);
    expect(r.slots[0].why).toBe("priority");
  });

  it("within a level, the project listed first goes first", () => {
    const r = run([lane(2, [plate("B")], { rank: 1 }), lane(1, [plate("A")], { rank: 2 })]);
    expect(order(r)).toEqual(["2:B", "1:A"]);
  });

  it("keeps each project's own order", () => {
    const r = run([lane(1, [plate("A"), plate("B"), plate("A")])]);
    expect(order(r)).toEqual(["1:A", "1:B", "1:A"]);
  });

  it("stays on the loaded material for a run before switching", () => {
    // Project 1 (PETG) is listed first, but the printer has PLA on and project 2 has PLA plates.
    const petg = lane(1, [plate("P1", 2), plate("P1", 2)], { material: "petg-hf" });
    const pla = lane(2, Array.from({ length: 20 }, () => plate("A", 2)));
    const r = run([petg, pla], { loadedMaterial: "pla-basic", loadedFilament: "A" });
    // 12 PLA plates make the 24 h run, then PETG gets its turn.
    expect(order(r).slice(0, 12).every((s) => s === "2:A")).toBe(true);
    expect(order(r)[12]).toBe("1:P1");
    expect(r.slots[12].materialChange).toBe(true);
    expect(r.slots[0].why).toBe("material run");
  });

  it("prefers the filament already loaded, up to about a spool, then goes back to order", () => {
    // Project 1 needs Beige; project 2 has Silver, which is loaded. 1 kg of Silver (10 × 100 g), then project 1.
    const r = run([lane(1, [plate("Beige", 2)]), lane(2, Array.from({ length: 12 }, () => plate("Silver", 2, { grams: 100 })))], { loadedFilament: "Silver", loadedMaterial: "pla-basic" });
    expect(order(r).slice(0, 10)).toEqual(Array(10).fill("2:Silver"));
    expect(order(r)[10]).toBe("1:Beige");
    expect(r.slots[10].swap).toBe(true);
    expect(r.slots[0].why).toBe("loaded");
  });

  it("never lets a lower priority jump the queue for the loaded filament", () => {
    const r = run([lane(1, [plate("Beige")], { priority: "high" }), lane(2, [plate("Silver")])], { loadedFilament: "Silver", loadedMaterial: "pla-basic" });
    expect(order(r)).toEqual(["1:Beige", "2:Silver"]);
  });

  it("skips plates whose filament is short and lists them as waiting", () => {
    const brown = plate("Brown", 7, { short: true });
    const r = run([lane(1, [brown, plate("Beige", 3)]), lane(2, [plate("Silver")])]);
    expect(order(r)).toEqual(["1:Beige", "2:Silver"]);
    expect(r.waiting.map((w) => w.plate.id)).toEqual([brown.id]);
  });

  it("treats a project that will miss its due date as high priority", () => {
    const r = run([lane(1, [plate("A")]), lane(2, [plate("B")], { late: true, rank: 9 })]);
    expect(order(r)).toEqual(["2:B", "1:A"]);
    expect(r.slots[0].why).toBe("due date");
  });

  it("marks swaps and material changes, and times each plate back to back", () => {
    const r = run([lane(1, [plate("A", 1), plate("A", 2), plate("B", 3)]), lane(2, [plate("P", 1)], { material: "petg-hf" })], { startAt: 1000 });
    expect(r.slots.map((s) => [s.swap, s.materialChange])).toEqual([
      [false, false],
      [false, false],
      [true, false],
      [true, true],
    ]);
    expect(r.slots[0].start).toBe(1000);
    expect(r.slots[1].start).toBe(r.slots[0].end);
    expect(r.slots[3].end - r.slots[0].start).toBe(7 * 3600_000);
  });

  it("stops at the horizon", () => {
    const r = run([lane(1, Array.from({ length: 50 }, () => plate("A", 10)))], { horizonHours: 48 });
    expect(r.slots.length).toBe(5);
  });
});
