import { describe, expect, it } from "vitest";
import { closeTo, familyOf, familyWord } from "../src/shared/colour.ts";
import { buyPlan, kindOf, lineOf, needIn, toBuy } from "../src/shared/shelf.ts";

const DAY = 86400_000;
const now = Date.parse("2026-12-01T12:00:00Z");
const at = (days: number) => now + days * DAY;
const day = (iso: string | null) => (iso ? Math.round((Date.parse(iso) - now) / DAY) : null);

describe("what to buy and by when (PARSEC-T-43.2)", () => {
  it("dates each spool by the plate that runs out of the ones before it", () => {
    const p = buyPlan([{ at: at(20), grams: 900 }, { at: at(1), grams: 700 }, { at: at(5), grams: 700 }, { at: null, grams: 800 }], 500, now);
    // The 500 g on hand runs out on the first plate, the spool bought for it on the third, and the last has no date yet.
    expect(p.buyBy.map(day)).toEqual([1, 20, null]);
    expect(p.need).toEqual({ weeks: 1400, month: 2300 });
  });

  it("buys nothing when there's enough, and counts an overdrawn shelf as empty", () => {
    expect(buyPlan([{ at: at(1), grams: 400 }], 400, now).buyBy).toEqual([]);
    expect(buyPlan([{ at: at(1), grams: 400 }], -50, now).buyBy.map(day)).toEqual([1]);
    expect(buyPlan([], 0, now)).toEqual({ need: { weeks: 0, month: 0 }, buyBy: [] });
  });

  it("the spans add up to the same spools, and what's ordered comes off the soonest", () => {
    const f = buyPlan([{ at: at(1), grams: 900 }, { at: at(20), grams: 900 }, { at: at(60), grams: 900 }, { at: null, grams: 900 }], 0, now);
    const n = (span: "weeks" | "month" | "all", ordered = 0) => toBuy(f, span, ordered, now).length;
    expect([n("weeks"), n("month"), n("all")]).toEqual([1, 2, 4]);
    expect([n("weeks", 1), n("month", 1), n("all", 1)]).toEqual([0, 1, 3]);
    expect(needIn({ ...f, needAll: 3600 }, "all")).toBe(3600);
  });
});

describe("kinds and makers (PARSEC-T-43.1)", () => {
  it("puts a filament line away by what it is", () => {
    const kinds = ["Bambu PLA Basic", "Bambu PETG HF", "Generic PETG", "PolyTerra PLA Matte", "Bambu PLA Silk+", "bambu-pla-silk-plus", "Bambu PAHT-CF", "eSUN PLA+", "Bambu TPU 95A HF", "Bambu Support For PLA"].map(kindOf);
    expect(kinds).toEqual(["PLA", "PETG", "PETG", "PLA Matte", "PLA Silk", "PLA Silk", "PAHT CF", "PLA", "TPU", "Support"]);
  });
  it("leaves the maker out of the line, and reads a bare key as words", () => {
    expect(lineOf("Bambu PLA Matte", "Bambu Lab")).toBe("PLA Matte");
    expect(lineOf("bambu-pla-silk-plus", "Bambu Lab")).toBe("PLA Silk+");
    expect(lineOf("bambu-pa6-gf", "Bambu Lab")).toBe("PA6 GF");
    expect(lineOf("Generic PETG", "Generic")).toBe("PETG");
  });
});

describe("color ranges (PARSEC-T-43.1)", () => {
  it("names a color as people do", () => {
    const is = { "#FFFFFF": "White", "#000000": "Black", "#8E9089": "Gray", "#0056B8": "Blue", "#C12E1F": "Red", "#FF6A13": "Orange", "#F4EE2A": "Yellow", "#00AE42": "Green", "#AF96DC": "Purple", "#F55A74": "Pink", "#9D432C": "Brown" };
    expect(Object.keys(is).map(familyOf)).toEqual(Object.values(is));
  });
  it("finds what's close to a color, and knows the words for one", () => {
    expect(closeTo("#00B1B7", "Blue")).toBe(true);
    expect(closeTo("#C12E1F", "Blue")).toBe(false);
    expect(["blues", "grey", "gray", "matte"].map(familyWord)).toEqual(["Blue", "Gray", "Gray", null]);
  });
});
