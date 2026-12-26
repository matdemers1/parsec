import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHECKED_PAGES, checked, NOT_IN_THE_SHIP } from "../src/domain/bookletChecked.ts";
import { parsePrintOrder } from "../src/domain/catalogue.ts";
import { totals } from "../src/domain/model.ts";
import { fixtureParts } from "./helpers.ts";

describe("Print Order.md", () => {
  const { rows, unprintable } = parsePrintOrder(readFileSync("seed/print-order.md", "utf8"));
  it("has every part type and piece", () => {
    expect(rows).toHaveLength(669);
    expect(rows.reduce((a, r) => a + r.qty, 0)).toBe(7505);
    expect(new Set(rows.map((r) => r.elem)).size).toBe(669);
  });
  it("reads pages, steps and flags", () => {
    expect(rows[0]).toMatchObject({ n: 1, page: 48, elem: "4121715", colour: "Black", qty: 269, stl: "4121715.stl", steps: "steps 1–5", confidence: "" });
    expect(rows.filter((r) => r.confidence === "⚠").length).toBe(44);
    expect(rows.filter((r) => r.confidence === "⚠⚠").length).toBe(19);
  });
  it("lists the 33 elements without an STL", () => {
    expect(unprintable).toHaveLength(33);
    expect(unprintable).toContain("6124646");
  });
  it("as checked against the booklet: 15 pages moved, none in doubt, and nothing of the ship missing", () => {
    const now = checked({ rows, unprintable });
    const steps = JSON.parse(readFileSync("seed/booklet-steps.json", "utf8")) as { step: number; page: number }[];
    const moved = now.rows.filter((r, i) => r.page !== rows[i].page);
    expect(moved.map((r) => r.elem).sort()).toEqual(Object.keys(CHECKED_PAGES).sort());
    // Only pages in doubt moved, and each one's steps are its page's.
    for (const r of moved) {
      expect(rows.find((x) => x.elem === r.elem)!.confidence, r.elem).not.toBe("");
      const on = steps.filter((x) => x.page === r.page).map((x) => x.step);
      expect(r.steps, r.elem).toBe(on.length === 1 ? `step ${on[0]}` : `steps ${Math.min(...on)}–${Math.max(...on)}`);
    }
    expect(now.rows.every((r) => r.confidence === "")).toBe(true);
    expect(now.unprintable).toEqual([]);
    expect([...unprintable].sort()).toEqual(Object.keys(NOT_IN_THE_SHIP).sort());
  });
});

describe("fit and totals (PARSEC-REQ-001)", () => {
  it("250%: the three known parts need splitting, 16 pieces", () => {
    const parts = fixtureParts({ scale: 2.5 });
    const split = parts.filter((p) => p.fit.needsSplit).map((p) => p.elem).sort();
    expect(split).toEqual(["6172809", "6190258", "6191556"]);
    expect(totals(parts).split.pieces).toBe(16);
    expect(totals(parts).printablePieces).toBe(7489);
  });
  it("300%: 14 part types need splitting", () => {
    expect(totals(fixtureParts({ scale: 3 })).split.parts).toBe(14);
  });
  it("the plan's on-its-side slices still add up to its numbers", () => {
    // docs/PLAN.md: 95.4 kg Strength, 61.6 kg Standard at 250%, sliced lying as the STLs come.
    const side = JSON.parse(readFileSync("seed/strength_250_300.json", "utf8")) as { elem: string; scale: number; qty: number; g?: number }[];
    const kg = side.filter((r) => r.scale === 2.5 && r.g).reduce((a, r) => a + r.g! * r.qty, 0) / 1000;
    expect(kg).toBeCloseTo(95.2, 0);
  });
  it("every part has an estimate, and the studs-up totals are what Parsec plans with", () => {
    const t = totals(fixtureParts());
    expect(t.grams.strength / 1000).toBeGreaterThan(115);
    expect(t.grams.strength / 1000).toBeLessThan(125);
    expect(t.grams.standard / 1000).toBeGreaterThan(80);
    expect(t.grams.standard / 1000).toBeLessThan(92);
  });
});
