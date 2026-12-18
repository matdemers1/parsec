import { describe, expect, it } from "vitest";
import { decodePaint, encodePaint, mapStates, paintStates, remapPaint, wholeTriangle, type Tree } from "../src/domain/paint.ts";

describe("paint (PARSEC-T-22.4)", () => {
  it("reads and writes whole triangles as Bambu Studio does", () => {
    expect(["4", "8", "0C", "1C", "2C"].map((h) => decodePaint(h))).toEqual([1, 2, 3, 4, 5].map((state) => ({ state })));
    expect([1, 2, 3, 4, 5, 16].map(wholeTriangle)).toEqual(["4", "8", "0C", "1C", "2C", "DC"]);
  });

  it("round-trips split triangles", () => {
    const trees: Tree[] = [
      { special: 2, children: [{ state: 1 }, { state: 0 }] },
      { special: 1, children: [{ state: 3 }, { special: 0, children: [{ state: 2 }, { state: 4 }, { state: 0 }] }, { state: 1 }] },
      { special: 0, children: [{ state: 7 }, { state: 2 }, { state: 0 }, { special: 3, children: [{ state: 1 }, { state: 9 }] }] },
    ];
    for (const t of trees) {
      const hex = encodePaint(t);
      expect(hex).toMatch(/^[0-9A-F]+$/);
      expect(decodePaint(hex)).toEqual(t);
      expect(encodePaint(decodePaint(hex))).toBe(hex);
    }
    expect([...paintStates(trees[2])].sort()).toEqual([0, 1, 2, 7, 9]);
  });

  it("renumbers slots, and leaves a string alone when nothing moves", () => {
    expect(remapPaint("8", (s) => s)).toBe("8");
    expect(remapPaint("8", (s) => (s === 2 ? 3 : s))).toBe("0C");
    const t: Tree = { special: 1, children: [{ state: 2 }, { state: 0 }] };
    const moved = decodePaint(remapPaint(encodePaint(t), (s) => (s === 2 ? 1 : s)));
    expect(moved).toEqual(mapStates(t, (s) => (s === 2 ? 1 : s)));
    expect(moved).toEqual({ special: 1, children: [{ state: 1 }, { state: 0 }] });
  });

  it("refuses data that isn't paint", () => {
    expect(() => decodePaint("zz")).toThrow();
    expect(() => decodePaint("")).toThrow();
  });
});
