import { describe, expect, it } from "vitest";
import { filamentProgress } from "../src/domain/filamentProgress.ts";

type Part = Parameters<typeof filamentProgress>[0][number];
const part = (elem: string, over: Partial<Part>): Part => ({ elem, colour: "", filament: null, palette: null, shares: null, qty: 1, est: { grams: 10 } as Part["est"], ...over });
const names = new Map([["g", { name: "Gray", hex: "#999999" }], ["r", { name: "Red", hex: "#cc0000" }]]);
const by = (parts: Part[], printed: [string, number][]) => Object.fromEntries(filamentProgress(parts, new Map(printed), (l) => ({ Light: "g", Medium: "g" })[l], names).map((r) => [r.code, r]));

describe("progress by filament", () => {
  it("counts LEGO colors that print in one filament together", () => {
    const r = by([part("a", { colour: "Light", qty: 4 }), part("b", { colour: "Medium", qty: 2 })], [["a", 3]]);
    expect(r).toEqual({ g: { code: "g", name: "Gray", hex: "#999999", pieces: 6, done: 3, grams: 60, gramsDone: 30 } });
  });
  it("splits a multi-color piece by its shares, evenly before it's sliced", () => {
    const badge = { filament: "g", palette: ["g", "r"], qty: 2 };
    const sliced = by([part("a", { ...badge, shares: [0.9, 0.1] })], [["a", 1]]);
    expect(sliced.g).toMatchObject({ pieces: 2, done: 1, grams: 18, gramsDone: 9 });
    expect(sliced.r).toMatchObject({ pieces: 2, done: 1, grams: 2, gramsDone: 1 });
    expect(by([part("a", badge)], []).r.grams).toBe(10);
  });
  it("never passes what's needed, and keeps a finished color", () => {
    expect(by([part("a", { filament: "r", qty: 2 }), part("gone", { filament: "g", qty: 0 })], [["a", 5]])).toEqual({ r: expect.objectContaining({ pieces: 2, done: 2, grams: 20, gramsDone: 20 }) });
  });
});
