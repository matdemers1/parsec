import { describe, expect, it } from "vitest";
import { drawAt, measureEnergy, profileFor, roughEnergy } from "../src/domain/power.ts";

const reading = (over: Record<string, unknown> = {}) => ({ state: "RUNNING", nozzle: 220, nozzle_target: 220, bed: 55, bed_target: 55, chamber: 30, chamber_target: null, ...over });

describe("electricity per print (domain/power.ts)", () => {
  it("draws about 110 W on an X1C holding PLA temperatures, about 200 W for ABS", () => {
    expect(Math.round(drawAt(profileFor("x1c"), reading()).total)).toBe(110);
    expect(Math.round(drawAt(profileFor("x1c"), reading({ nozzle: 260, nozzle_target: 260, bed: 100, bed_target: 100 })).total)).toBe(204);
  });
  it("runs a heater flat out while it's short of its target, and counts a chamber heater only where there is one", () => {
    const heating = drawAt(profileFor("x1c"), reading({ bed: 30 }));
    expect(heating.bed).toBe(350);
    expect(drawAt(profileFor("x1c"), reading({ chamber: 30, chamber_target: 60 })).chamber).toBe(0);
    expect(drawAt(profileFor("h2s"), reading({ chamber: 30, chamber_target: 60 })).chamber).toBe(350);
    expect(drawAt(profileFor("h2s"), reading({ chamber: 60, chamber_target: 60 })).chamber).toBe(140);
    expect(drawAt(profileFor("x1c"), reading({ state: "IDLE", bed_target: 0, nozzle_target: 0 })).total).toBe(12);
  });
  it("adds up a job's readings, each holding until the next, the first covering the start", () => {
    const t0 = Date.UTC(2026, 11, 13, 10);
    const at = (min: number) => new Date(t0 + min * 60_000);
    // Two minutes before the first reading, ten heating the bed, then 48 holding PLA.
    const e = measureEnergy([{ ...reading({ bed: 25 }), at: at(2) }, { ...reading(), at: at(12) }], at(0), at(60), "x1c")!;
    // 12 min at 30+350+19.5 W, 48 min at 30+60+19.5 W.
    expect(e.wh).toBeCloseTo((12 / 60) * 399.5 + (48 / 60) * 109.5, 0);
    expect(e.peakW).toBe(400);
    expect(e.parts!.bed).toBeCloseTo((12 / 60) * 350 + (48 / 60) * 60, 0);
    expect(e.rough).toBe(false);
    expect(measureEnergy([], at(0), at(60), "x1c")).toBeNull();
  });
  it("roughs out jobs with no readings from their length and material", () => {
    const pla = roughEnergy(3600, "x1c", "PLA")!;
    const abs = roughEnergy(3600, "x1c", "ABS")!;
    expect(pla.rough).toBe(true);
    expect(pla.wh).toBeGreaterThan(120);
    expect(pla.wh).toBeLessThan(200);
    expect(abs.wh).toBeGreaterThan(pla.wh);
    expect(roughEnergy(3600, "h2s", "ABS")!.wh).toBeGreaterThan(roughEnergy(3600, "x1c", "ABS")!.wh);
    expect(roughEnergy(null, "x1c", "PLA")).toBeNull();
  });
});
