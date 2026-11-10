import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("booklet step map (PARSEC-T-3.1)", () => {
  const steps = JSON.parse(readFileSync("seed/booklet-steps.json", "utf8")) as { step: number; page: number }[];
  it("covers every step 1–1379 once, in page order, on the step pages", () => {
    expect(steps.map((s) => s.step)).toEqual(Array.from({ length: 1379 }, (_, i) => i + 1));
    for (let i = 1; i < steps.length; i++) expect(steps[i].page).toBeGreaterThanOrEqual(steps[i - 1].page);
    expect(steps[0].page).toBe(48);
    expect(steps.at(-1)!.page).toBeLessThanOrEqual(491);
  });
});
