import { describe, expect, it } from "vitest";
import { RasterNest } from "../src/domain/nest.ts";
import { MaxRects } from "../src/domain/pack.ts";
import { plan } from "../src/domain/planner.ts";
import { DEFAULT_SETTINGS } from "../src/domain/settings.ts";
import { bbox, place, problems, rectPoly, type Poly } from "../src/shared/geom.ts";
import { fixtureParts, X1C } from "./helpers.ts";

const L: Poly[] = [[[-30, -30], [30, -30], [30, -10], [-10, -10], [-10, 30], [-30, 30]]];
const disc = (r: number, n = 32): Poly[] => [Array.from({ length: n }, (_, i) => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n)] as [number, number])];
const ramp: Poly[] = [[[-25, -15], [25, -15], [-25, 15]]];

describe("outline nesting (PARSEC-T-8.4)", () => {
  it("never puts two pieces closer than the spacing, or off the bed, or in the purge corner", () => {
    const nest = new RasterNest(256, 256, X1C.exclude, { spacing: 4, res: 0.5 });
    const shapes: [string, Poly[]][] = [["L", L], ["disc", disc(15)], ["ramp", ramp], ["bar", [rectPoly(80, 12)]]];
    const placed = [];
    for (let i = 0; i < 60; i++) {
      const [k, s] = shapes[i % shapes.length];
      const at = nest.insert(k, s);
      if (at) placed.push({ outline: place(s, at.x, at.y, at.rot) });
    }
    expect(placed.length).toBeGreaterThan(30);
    expect(problems(placed, { x: 256, y: 256 }, X1C.exclude, 4)).toEqual([]);
  });
  it("interlocks L-shapes the box packer has to keep apart", () => {
    // A 104 × 64 bin holds one 60 × 60 box with spacing, but two Ls nest into each other's corners.
    const nest = new RasterNest(104, 64, [], { spacing: 2, res: 0.5 });
    const two = [nest.insert("L", L), nest.insert("L", L)];
    expect(two.every(Boolean)).toBe(true);
    const box = new MaxRects(104, 64);
    expect([box.insert(62, 62), box.insert(62, 62)].filter(Boolean)).toHaveLength(1);
  });
  it("fits more round tower bases on a bed than their boxes allow", () => {
    const count = (insert: () => unknown) => {
      let n = 0;
      while (insert() && n < 500) n++;
      return n;
    };
    const nest = new RasterNest(256, 256, [], { spacing: 4, res: 0.5 });
    const box = new MaxRects(252, 252);
    const nested = count(() => nest.insert("d", disc(20)));
    const boxed = count(() => box.insert(44, 44));
    expect(boxed).toBe(25);
    expect(nested).toBeGreaterThan(boxed);
  });

  it("plans a trench-run-like set in fewer plates than the box packer, every piece once", () => {
    const base = fixtureParts().find((p) => !p.fit.needsSplit && p.fit.printers.includes(X1C.id))!;
    const mk = (elem: string, n: number, outline: Poly[], qty: number) => {
      const b = bbox(outline);
      const size: [number, number, number] = [b.x1 - b.x0, 10, b.y1 - b.y0]; // resting on -y: footprint is x × z
      return { ...base, elem, n, qty, size, down: "-y" as const, outline, filament: "10101", fit: { ...base.fit, on: { [X1C.id]: { down: "-y" as const, w: size[0], d: size[2], h: 10 } }, printers: [X1C.id] }, est: { ...base.est, seconds: 600 } };
    };
    const parts = [mk("corner", 1, L, 40), mk("tower", 2, disc(25), 30), mk("ramp", 3, ramp, 40), mk("wall", 4, [rectPoly(90, 10)], 40)];
    const s = { ...DEFAULT_SETTINGS, scale: 1, targetPlateHours: 1000, lookaheadPages: 100 };
    const box = plan({ parts, colourMap: new Map(), settings: s, printers: [X1C], locked: new Map() });
    const nested = plan({ parts, colourMap: new Map(), settings: { ...s, nesting: "outline" }, printers: [X1C], locked: new Map() });
    const count = (r: typeof box) => r.plates.reduce((a, p) => a + p.layout.length, 0);
    expect(count(nested)).toBe(150);
    expect(count(box)).toBe(150);
    expect(nested.plates.length).toBeLessThan(box.plates.length);
    for (const pl of nested.plates) {
      const pieces = pl.layout.map((l) => ({ outline: place(parts.find((p) => p.elem === l.elem)!.outline!, l.x, l.y, l.rot) }));
      expect(problems(pieces, X1C.bed, X1C.exclude, s.spacingMm)).toEqual([]);
    }
  });
});
