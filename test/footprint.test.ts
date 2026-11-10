import { describe, expect, it } from "vitest";
import { footprintOf } from "../src/domain/footprint.ts";
import { area, bbox, gap, place, problems, rectPoly } from "../src/shared/geom.ts";
import { box } from "./helpers.ts";

/** Two boxes side by side make an L seen from above. */
function lShape(): Float32Array {
  const a = box(60, 20, 10);
  const b = box(20, 40, 10).map((v, i) => (i % 3 === 1 ? v + 20 : v));
  return Float32Array.from([...a, ...b]);
}

/** A closed cylinder of radius r, height h, standing on z = 0. */
function cylinder(r: number, h: number, n = 64): Float32Array {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n, b = (2 * Math.PI * (i + 1)) / n;
    const p = [r * Math.cos(a), r * Math.sin(a)], q = [r * Math.cos(b), r * Math.sin(b)];
    out.push(0, 0, 0, q[0], q[1], 0, p[0], p[1], 0);
    out.push(0, 0, h, p[0], p[1], h, q[0], q[1], h);
    out.push(p[0], p[1], 0, q[0], q[1], 0, q[0], q[1], h, p[0], p[1], 0, q[0], q[1], h, p[0], p[1], h);
  }
  return Float32Array.from(out);
}

describe("footprints (PARSEC-T-8.1)", () => {
  it("a box is its rectangle, centred, never smaller", () => {
    const [f, ...rest] = footprintOf(box(40, 30, 10), "-z");
    expect(rest).toEqual([]);
    const b = bbox([f]);
    expect(b.x1 - b.x0).toBeGreaterThanOrEqual(40);
    expect(b.x1 - b.x0).toBeLessThan(40 * 1.03);
    expect(b.y1 - b.y0).toBeGreaterThanOrEqual(30);
    expect(Math.abs(b.x0 + b.x1)).toBeLessThan(0.5);
    expect(f.length).toBeLessThanOrEqual(8);
  });
  it("turns with the resting side: a tall box lying on its front shows width × height", () => {
    const b = bbox(footprintOf(box(40, 30, 10), "-y"));
    // Rounded outward by under a cell (1/160 of the part) on each side.
    expect(b.x1 - b.x0).toBeGreaterThanOrEqual(40);
    expect(b.x1 - b.x0).toBeLessThan(40.8);
    expect(b.y1 - b.y0).toBeGreaterThanOrEqual(10);
    expect(b.y1 - b.y0).toBeLessThan(10.8);
  });
  it("keeps an L's notch: about 2,000 mm², not the 2,400 of its box", () => {
    const f = footprintOf(lShape(), "-z");
    const a = f.reduce((s, p) => s + area(p), 0);
    expect(a).toBeGreaterThan(2000);
    expect(a).toBeLessThan(2000 * 1.08);
  });
  it("a cylinder comes out round: close to πr², well under its square", () => {
    const f = footprintOf(cylinder(20, 30), "-z");
    const a = area(f[0]);
    expect(a).toBeGreaterThan(Math.PI * 400);
    expect(a).toBeLessThan(1600 * 0.85);
    expect(f[0].length).toBeLessThanOrEqual(96);
  });
  it("lies a cylinder on its side when asked: a rectangle, length × diameter", () => {
    const b = bbox(footprintOf(cylinder(20, 30), "-y"));
    expect(b.x1 - b.x0).toBeGreaterThanOrEqual(40);
    expect(b.x1 - b.x0).toBeLessThan(40.8);
    expect(b.y1 - b.y0).toBeGreaterThanOrEqual(30);
    expect(b.y1 - b.y0).toBeLessThan(30.8);
  });
});

describe("layout checks (PARSEC-T-8.2)", () => {
  const sq = [rectPoly(20, 20)];
  it("measures the gap between outlines, turned or not", () => {
    expect(gap(place(sq, 0, 0, 0), place(sq, 30, 0, 0))).toBeCloseTo(10);
    // Turned 45°, the corner reaches out √2·10 ≈ 14.1 from the centre.
    expect(gap(place(sq, 0, 0, 45), place(sq, 30, 0, 0))).toBeCloseTo(30 - 10 - 10 * Math.SQRT2);
    expect(gap(place(sq, 0, 0, 0), place(sq, 5, 5, 0))).toBe(0);
  });
  it("flags pieces off the bed, in the purge corner, or too close", () => {
    const at = (x: number, y: number, rot = 0) => ({ outline: place(sq, x, y, rot) });
    const r = problems([at(15, 40), at(37, 40), at(250, 100), at(15, 15)], { x: 256, y: 256 }, [{ x: 0, y: 0, w: 18, h: 28 }], 4);
    expect(r).toEqual([
      { i: 2, kind: "edge" },
      { i: 3, kind: "exclude" },
      { i: 0, kind: "overlap", j: 1 },
    ]);
  });
});
