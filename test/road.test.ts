import { describe, expect, it } from "vitest";
import { along, marks, place, runsOut, stretches, type Road, type RoadPlate } from "../src/shared/road.ts";

/** The bar at the top of a project (PARSEC-T-41.1). */

const H = 3600_000;
const T0 = Date.parse("2026-12-22T12:00:00Z");
const at = (h: number) => new Date(T0 + h * H).toISOString();

/** A project with `n` plates left, one after another on `lanes` printers, `pieces` each, some printed already. */
function road(n: number, o: { lanes?: number; hours?: number; pieces?: number; printed?: number; waits?: (i: number) => boolean } = {}): Road {
  const { lanes = 1, hours = 5, pieces = 10, printed = 0 } = o;
  const plates = Array.from({ length: n }, (_, i): RoadPlate => {
    const start = Math.floor(i / lanes) * hours;
    return { id: i + 1, seq: i + 1, printerId: i % lanes, status: "queued", start: at(start), end: at(start + hours), waits: o.waits?.(i) ?? false, pieces, filaments: ["A"], parts: [`p${i % 5}`] };
  });
  return { now: at(0), finish: n ? plates.map((p) => p.end!).sort().at(-1)! : null, needsFilament: plates.some((p) => p.waits), needsPrinter: null, pieces: printed, of: printed + n * pieces, done: printed / pieces, plates, runsOut: [] };
}

const WIDTHS = [260, 320, 380, 520, 700, 900, 1160, 1600];
const clear = (r: Road, label: number, dot: number) => {
  for (const width of WIDTHS) {
    const from = (width * r.pieces) / r.of;
    const p = place(marks(r), width, { r: dot / 2, label, from: r.pieces ? from : undefined });
    p.forEach((m, i) => {
      expect(m.left).toBeGreaterThanOrEqual(0);
      expect(m.left + m.width).toBeLessThanOrEqual(width + 0.01);
      expect(m.px - dot / 2).toBeGreaterThanOrEqual(-0.01);
      expect(m.px + dot / 2).toBeLessThanOrEqual(width + 0.01);
      if (i) {
        expect(m.left).toBeGreaterThanOrEqual(p[i - 1].left + p[i - 1].width - 0.01);
        expect(m.px - p[i - 1].px).toBeGreaterThanOrEqual(dot);
      }
    });
    // Nothing is lost: every marker is somewhere.
    expect(p.flatMap((m) => m.items)).toHaveLength(marks(r).length);
  }
};

describe("the bar at the top of a project", () => {
  it.each([[1, {}], [3, { hours: 9 }], [12, { lanes: 3 }], [12, { hours: 0.3 }], [449, { lanes: 3, pieces: 17, printed: 549 }]])("%i plates: markers and labels never overlap", (n, o) => {
    clear(road(n, o), 128, 22);
    clear(road(n, o), 24, 18);
  });

  it("marks every plate up to a dozen, and says which finish together", () => {
    const r = road(3, { lanes: 2 });
    expect(marks(r).map((m) => [m.plates[0].seq, m.milestone])).toEqual([[1, null], [2, null], [3, null]]);
    expect(place(marks(r), 900, { r: 11, label: 128 }).map((m) => m.items.flatMap((x) => x.plates.map((p) => p.seq)))).toEqual([[1, 2], [3]]);
  });

  it("a big project has the quarters still ahead, then the finish", () => {
    const m = marks(road(449, { lanes: 3 }));
    expect(m.map((x) => x.milestone)).toEqual(["quarter", "half", "three", "done"]);
    expect(m.at(-1)!.x).toBe(1);
    // A third printed: the first quarter is behind.
    expect(marks(road(400, { printed: 2000 })).map((x) => x.milestone)).toEqual(["half", "three", "done"]);
  });

  it("starts where the printed pieces end, and time runs the rest of the way", () => {
    const r = road(4, { printed: 40 });
    expect(along(r, null)).toBe(0.5);
    expect(along(r, r.now)).toBe(0.5);
    expect(along(r, at(10))).toBe(0.75);
    expect(along(r, r.finish)).toBe(1);
  });

  it("a finished project, and one nothing plans, have no markers", () => {
    expect(marks({ ...road(0), pieces: 50, of: 50 })).toEqual([]);
    const paused = road(3);
    expect(marks({ ...paused, finish: null, plates: paused.plates.map((p) => ({ ...p, start: null, end: null })) })).toEqual([]);
  });

  it("a stuck project still marks the plates that wait", () => {
    const r = road(4, { waits: (i) => i === 3 });
    expect(marks(r).at(-1)!.plates[0].waits).toBe(true);
  });

  it("lights the stretch of the picked plates, joined where they follow on", () => {
    const r = road(10);
    expect(stretches(r, new Set([1, 2, 5]))).toEqual([[0, 0.2], [0.4, 0.5]]);
    expect(stretches(r, new Set([99]))).toEqual([]);
  });
});

describe("when a filament runs out", () => {
  const use = (h: number, grams: number, mine = true, code = "A") => ({ at: at(h), mine, uses: [{ code, grams }] });

  it("is the first plate the shelf can't cover, and says how much to buy", () => {
    const r = runsOut([use(10, 400), use(0, 400), use(5, 400)], new Map([["A", 900]]));
    expect(r.get("A")).toEqual({ at: at(10), short: 300 });
  });

  it("counts what other projects take before it, but only this one's shortfall", () => {
    const r = runsOut([use(0, 700, false), use(5, 400), use(9, 100, false), use(12, 200)], new Map([["A", 900]]));
    expect(r.get("A")).toEqual({ at: at(5), short: 400 });
  });

  it("says nothing about a filament nobody keeps count of, or one there's enough of", () => {
    expect(runsOut([use(0, 400), use(1, 50, true, "B")], new Map([["B", 60]])).size).toBe(0);
  });
});
