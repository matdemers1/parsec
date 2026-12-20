import { describe, expect, it } from "vitest";
import { shoppingList } from "../src/shared/shopping.ts";

const f = (code: string, onHand: number, spools: number, needNext: number, needAll = needNext) => ({ code, onHand, spools, needNext, needAll });

describe("the shopping list (PARSEC-T-33.7)", () => {
  it("lists a colour with no spools logged, as none on hand", () => {
    const rows = shoppingList([f("black", 0, 0, 1700, 7700), f("white", 900, 1, 400)], "next");
    expect(rows.map((r) => [r.f.code, r.spools, r.unlogged])).toEqual([["black", 2, true]]);
    expect(shoppingList([f("black", 0, 0, 1700, 7700)], "all")[0]).toMatchObject({ need: 7700, missing: 7700, spools: 8 });
  });

  it("buys only what's missing, what the next plates lack first, and never more for an overdrawn shelf", () => {
    const rows = shoppingList([f("later", 1000, 1, 500, 9000), f("now", 200, 1, 900, 1100), f("over", -50, 1, 900)], "all");
    expect(rows.map((r) => [r.f.code, r.missing, r.spools, r.unlogged])).toEqual([
      ["now", 900, 1, false],
      ["over", 900, 1, false],
      ["later", 8000, 8, false],
    ]);
  });

  it("is empty when the shelf covers it, or nothing is queued", () => {
    expect(shoppingList([f("a", 1000, 1, 1000), f("b", 0, 0, 0)], "all")).toEqual([]);
  });
});
