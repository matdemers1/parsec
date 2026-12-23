import { describe, expect, it } from "vitest";
import { coverage, plateMatches } from "../src/shared/plateFilter.ts";

const black = (grams: number) => ({ filament: { code: "10101" }, grams });
const twoColour = { filament: { code: "10101" }, filaments: [{ code: "10101", grams: 60 }, { code: "10100", grams: 30 }], grams: 90 };

describe("Plates page filters", () => {
  it("by filament and by grams", () => {
    expect(plateMatches(black(150), { filament: "10101" }, null)).toBe(true);
    expect(plateMatches(black(150), { filament: "10103" }, null)).toBe(false);
    expect(plateMatches(twoColour, { filament: "10100" }, null)).toBe(true);
    expect(plateMatches(black(150), { maxGrams: 180 }, null)).toBe(true);
    expect(plateMatches(black(190), { maxGrams: 180 }, null)).toBe(false);
    expect(plateMatches({ ...black(190), hours: 2 }, { maxHours: 3 }, null)).toBe(true);
    expect(plateMatches({ ...black(190), hours: 4 }, { maxHours: 3 }, null)).toBe(false);
  });
  it("fits what's loaded: a spool of each filament with 10% to spare", () => {
    const spools = [{ filamentCode: "10101", grams: 180 }];
    expect(coverage(black(160), spools)).toBe("yes");
    expect(coverage(black(170), spools)).toBe("no"); // 170 × 1.1 = 187 > 180
    expect(coverage(black(100), [{ filamentCode: "10103", grams: 900 }])).toBe("no");
    expect(coverage(black(100), [{ filamentCode: "10101", grams: null }])).toBe("unknown");
    expect(coverage(twoColour, [...spools, { filamentCode: "10100", grams: 40 }])).toBe("yes");
    expect(coverage(twoColour, spools)).toBe("no");
    expect(plateMatches(black(100), { fitsLoaded: true }, [{ filamentCode: "10101", grams: null }])).toBe(true);
    expect(plateMatches(black(100), { fitsLoaded: true }, null)).toBe(false);
  });
});
