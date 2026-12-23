import { describe, expect, it } from "vitest";
import { hours, plateNo } from "../src/shared/format.ts";
import { plateName } from "../web/src/lib/format.ts";

describe("how numbers read on screen", () => {
  it("writes every duration one way", () => {
    const min = (m: number) => hours(m / 60);
    expect([0, 1, 45, 60, 477, 47 * 60, 48 * 60, 52 * 60].map(min)).toEqual(["0m", "1m", "45m", "1h", "7h 57m", "47h", "2d", "2d 4h"]);
  });
  it("never rounds up to 60 minutes or 24 hours", () => {
    expect(hours(0.9999)).toBe("1h");
    expect(hours(7.9999)).toBe("8h");
    expect(hours(71.99)).toBe("3d");
  });
  it("gives a plate one name", () => {
    expect(plateNo(42)).toBe("plate 42");
    expect(plateNo(12345)).toBe("plate 12345");
    expect(plateName({ printer: "x1c", seq: 42 })).toBe("X1C plate 42");
  });
});
