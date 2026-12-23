import { describe, expect, it } from "vitest";
import { PACE_MIN, paceFrom } from "../src/domain/pace.ts";

describe("how long prints take against their plans (PARSEC-T-45.1)", () => {
  it("says nothing until there are enough prints", () => {
    expect(paceFrom(Array(PACE_MIN - 1).fill(1.2))).toBeNull();
    expect(paceFrom(Array(PACE_MIN).fill(1.2))).toEqual({ factor: 1.2, prints: PACE_MIN });
  });
  it("goes by the middle one, so a print left paused overnight doesn't move it", () => {
    expect(paceFrom([1.04, 1.05, 1.05, 1.06, 1.06, 1.07, 1.07, 1.08, 9])!.factor).toBe(1.06);
  });
  it("never moves a finish time wildly", () => {
    expect(paceFrom(Array(10).fill(4))!.factor).toBe(1.5);
    expect(paceFrom(Array(10).fill(0.1))!.factor).toBe(0.75);
  });
});
