import { describe, expect, it } from "vitest";
import { aimLayout, feedMap } from "../src/domain/feeds.ts";
import { parseTelemetry } from "../src/domain/telemetry.ts";

/** Downloads print from the nozzle the AMS feeds, with the pieces where it reaches (feeds.ts). */
const GRAY = "#8E9089", RED = "#FF0000", BLUE = "#0000FF";
const H2D = { model: "h2d", bed: { x: 350, y: 320 } };
const unit = (id: number, info: string, colours: string[]) => ({ id: String(id), info, tray: colours.map((c, i) => ({ id: String(i), tray_type: "PLA", tray_color: `${c.slice(1)}FF` })) });
const RIGHT = "0003", LEFT = "0103";
const h2d = (ams: unknown[], more: object = {}) =>
  parseTelemetry({ gcode_state: "FINISH", ams: { tray_now: "255", tray_exist_bits: "ff", ams }, device: { extruder: { info: [{ id: 0, temp: 0 }, { id: 1, temp: 0 }], state: 2 } }, ...more }, "094");

describe("the nozzle a download prints from", () => {
  it("is the one the only AMS feeds, whatever is loaded in it", () => {
    expect(feedMap(h2d([unit(0, RIGHT, [GRAY])]), [GRAY])).toEqual([2]);
    expect(feedMap(h2d([unit(0, RIGHT, [GRAY])]), [RED])).toEqual([2]);
    expect(feedMap(h2d([unit(0, LEFT, [GRAY])]), [GRAY, RED])).toEqual([1, 1]);
  });

  it("goes by color with an AMS on each side, and leaves it to the slicer when that doesn't tell", () => {
    const both = h2d([unit(0, RIGHT, [GRAY, RED]), unit(1, LEFT, [BLUE, RED])]);
    expect(feedMap(both, [GRAY])).toEqual([2]);
    expect(feedMap(both, [GRAY.toLowerCase(), BLUE])).toEqual([2, 1]);
    expect(feedMap(both, [RED])).toBeUndefined();
    expect(feedMap(both, [GRAY, "#123456"])).toBeUndefined();
  });

  it("isn't guessed without a report, an AMS or a second nozzle", () => {
    expect(feedMap(null, [GRAY])).toBeUndefined();
    expect(feedMap(h2d([]), [GRAY])).toBeUndefined();
    expect(feedMap(parseTelemetry({ ams: { ams: [unit(0, RIGHT, [GRAY])] } }, "093"), [GRAY])).toBeUndefined();
  });
});

describe("moving a plate within reach of its nozzle", () => {
  const at = (x: number, w: number, y = 160) => ({ x, y, w, d: 100 });

  it("moves all of it together, and only when it has to", () => {
    // 315 mm at 5-320, as a drawer plate was laid out: only the left nozzle reaches its edge.
    expect(aimLayout([at(162.5, 315)], H2D, [2])).toEqual([at(187.5, 315)]);
    expect(aimLayout([at(162.5, 315)], H2D, [1])).toEqual([at(162.5, 315)]);
    expect(aimLayout([at(175, 200)], H2D, [2])).toEqual([at(175, 200)]);
    const two = aimLayout([at(60, 100), at(200, 100)], H2D, [2])!;
    expect(two[1].x - two[0].x).toBe(140);
    expect(two[0].x - 50).toBeGreaterThanOrEqual(25);
  });

  it("leaves several filaments, one nozzle or no map alone", () => {
    const l = [at(162.5, 315)];
    expect(aimLayout(l, H2D, undefined)).toBe(l);
    expect(aimLayout(l, H2D, [2, 1])).toBe(l);
    expect(aimLayout(l, { model: "h2s", bed: { x: 340, y: 320 } }, [2])).toBe(l);
  });

  it("goes only as far as it must past a kept-free corner, and says when it can't", () => {
    const p = { ...H2D, exclude: [{ x: 230, y: 0, w: 120, h: 320 }] };
    expect(aimLayout([at(60, 100)], p, [2])).toEqual([at(75, 100)]);
    expect(aimLayout([at(120, 220)], p, [2])).toBeNull();
    expect(aimLayout([at(175, 340)], H2D, [2])).toBeNull();
  });
});
