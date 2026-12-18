import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { proposeMapping, type Filament } from "../src/domain/colours.ts";
import { totals } from "../src/domain/model.ts";
import { centredBlock, MaxRects } from "../src/domain/pack.ts";
import { filamentSwaps, plan } from "../src/domain/planner.ts";
import { DEFAULT_SETTINGS, type PrinterProfile } from "../src/domain/settings.ts";
import { readFileSync } from "node:fs";
import { FALCON_PRINTERS, fixtureParts, H2S, X1C } from "./helpers.ts";

const palette = (JSON.parse(readFileSync("seed/bambu-pla-basic.json", "utf8")) as { filaments: Filament[] }).filaments;
const parts = fixtureParts();
const kg = new Map<string, number>();
for (const p of parts) kg.set(p.colour, (kg.get(p.colour) ?? 0) + (p.est.grams * p.qty) / 1000);
const map = new Map(proposeMapping([...kg].map(([lego, k]) => ({ lego, kg: k })), palette).map((p) => [p.lego, p.code]));
const result = plan({ parts, colourMap: map, settings: DEFAULT_SETTINGS, printers: FALCON_PRINTERS, locked: new Map() });
const byId = new Map<number, PrinterProfile>(FALCON_PRINTERS.map((p) => [p.id, p]));

describe("plate planner (PARSEC-REQ-014)", () => {
  it("plans every non-split piece exactly once", () => {
    const counts = new Map<string, number>();
    for (const pl of result.plates) for (const l of pl.layout) counts.set(l.elem, (counts.get(l.elem) ?? 0) + 1);
    for (const p of parts) expect(counts.get(p.elem) ?? 0).toBe(p.fit.needsSplit ? 0 : p.qty);
    expect([...counts.values()].reduce((a, b) => a + b, 0)).toBe(7489);
  });
  it("holds the three split parts out", () => {
    expect(result.needsSplit.map((p) => p.elem).sort()).toEqual(["6172809", "6190258", "6191556"]);
  });
  it("keeps every piece on its bed, clear of the excluded corner, with no overlaps", () => {
    for (const pl of result.plates) {
      const printer = byId.get(pl.printerId)!;
      const bed = printer.bed;
      const boxes = pl.layout.map((l) => ({ x0: l.x - l.w / 2, x1: l.x + l.w / 2, y0: l.y - l.d / 2, y1: l.y + l.d / 2, h: l.h }));
      for (const b of boxes) {
        expect(b.x0).toBeGreaterThanOrEqual(-1e-6);
        expect(b.y0).toBeGreaterThanOrEqual(-1e-6);
        expect(b.x1).toBeLessThanOrEqual(bed.x + 1e-6);
        expect(b.y1).toBeLessThanOrEqual(bed.y + 1e-6);
        expect(b.h).toBeLessThanOrEqual(bed.z + 1e-6);
        for (const e of printer.exclude) expect(b.x0 >= e.x + e.w || b.y0 >= e.y + e.h).toBe(true);
      }
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i], b = boxes[j];
          expect(a.x1 <= b.x0 + 1e-6 || b.x1 <= a.x0 + 1e-6 || a.y1 <= b.y0 + 1e-6 || b.y1 <= a.y0 + 1e-6).toBe(true);
        }
    }
  });
  it("lays each plate out as one block in the middle of the bed, like Bambu Studio's auto-arrange", () => {
    for (const pl of result.plates) {
      const bed = byId.get(pl.printerId)!.bed;
      const x0 = Math.min(...pl.layout.map((l) => l.x - l.w / 2)), x1 = Math.max(...pl.layout.map((l) => l.x + l.w / 2));
      const y0 = Math.min(...pl.layout.map((l) => l.y - l.d / 2)), y1 = Math.max(...pl.layout.map((l) => l.y + l.d / 2));
      // Within a spacing's width: a nearly full X1C plate steps round the purge corner.
      expect(Math.abs((x0 + x1) / 2 - bed.x / 2)).toBeLessThanOrEqual(DEFAULT_SETTINGS.spacingMm + 1e-6);
      expect(Math.abs((y0 + y1) / 2 - bed.y / 2)).toBeLessThanOrEqual(DEFAULT_SETTINGS.spacingMm + 1e-6);
    }
  });
  it("makes every plate one filament and one preset", () => {
    for (const pl of result.plates) {
      const elems = new Set(pl.layout.map((l) => l.elem));
      for (const e of elems) {
        const p = parts.find((x) => x.elem === e)!;
        expect(map.get(p.colour)).toBe(pl.filamentCode);
        expect(p.preset).toBe(pl.preset);
      }
    }
  });
  it("sends H2S-only parts to the H2S and balances the rest", () => {
    for (const pl of result.plates) for (const l of pl.layout) if (parts.find((p) => p.elem === l.elem)!.fit.limited) expect(pl.printerId).toBe(H2S.id);
    const ratio = result.hours.get(X1C.id)! / result.hours.get(H2S.id)!;
    expect(ratio).toBeGreaterThan(0.95);
    expect(ratio).toBeLessThan(1.05);
  });
  it("only pulls pieces from within the look-ahead window", () => {
    for (const pl of result.plates)
      for (const l of pl.layout) expect(parts.find((p) => p.elem === l.elem)!.page).toBeLessThanOrEqual(pl.minPage + DEFAULT_SETTINGS.lookaheadPages);
  });
  it("skips pieces already printing or done", () => {
    const first = result.plates[0];
    const locked = new Map(first.items);
    const again = plan({ parts, colourMap: map, settings: DEFAULT_SETTINGS, printers: FALCON_PRINTERS, locked });
    const total = again.plates.reduce((a, p) => a + p.layout.length, 0);
    expect(total).toBe(7489 - first.layout.length);
  });
  it("counts filament swaps per printer", () => {
    expect(filamentSwaps([{ printerId: 1, filamentCode: "a" }, { printerId: 2, filamentCode: "b" }, { printerId: 1, filamentCode: "a" }, { printerId: 1, filamentCode: "c" }])).toEqual({ 1: 1, 2: 0 });
  });
  it("adds a third printer: an A1 joins the rotation and takes only what fits its bed", () => {
    const a1: PrinterProfile = { id: 3, code: "a1", name: "A1", model: "a1", bed: { x: 256, y: 256, z: 256 }, exclude: [], nozzle: 0.4 };
    const three = [...FALCON_PRINTERS, a1];
    const p3 = fixtureParts({}, three);
    const r = plan({ parts: p3, colourMap: map, settings: DEFAULT_SETTINGS, printers: three, locked: new Map() });
    expect(r.plates.some((pl) => pl.printerId === a1.id)).toBe(true);
    expect(r.plates.reduce((a, p) => a + p.layout.length, 0)).toBe(7489);
    for (const pl of r.plates.filter((x) => x.printerId === a1.id)) for (const l of pl.layout) expect(l.h).toBeLessThanOrEqual(256 + 1e-6);
    // Three printers share the hours roughly evenly.
    const hours = [...r.hours.values()];
    expect(Math.max(...hours) / Math.min(...hours)).toBeLessThan(1.1);
  });
  it("with no printer that fits, a part needs splitting", () => {
    const mini: PrinterProfile = { id: 9, code: "a1-mini", name: "A1 mini", model: "a1-mini", bed: { x: 180, y: 180, z: 180 }, exclude: [], nozzle: 0.4 };
    const small = fixtureParts({}, [mini]);
    expect(small.filter((p) => p.fit.needsSplit).length).toBeGreaterThan(3);
  });
});

describe("MaxRects", () => {
  it("rotates to fit and refuses what can't fit", () => {
    const m = new MaxRects(100, 50);
    expect(m.insert(40, 90)).toMatchObject({ rotated: true });
    expect(m.insert(200, 10)).toBeNull();
  });
});

describe("centred block", () => {
  it("packs pieces into a square in the middle, in input order", () => {
    const b = centredBlock(Array.from({ length: 4 }, () => ({ w: 20, h: 20 })), 200, 200)!;
    expect(b.map((p) => [p.x, p.y]).sort((p, q) => p[0] - q[0] || p[1] - q[1])).toEqual([[80, 80], [80, 100], [100, 80], [100, 100]]);
  });
  it("packs round a corner it can't avoid, and gives up only when the bed can't hold them", () => {
    const corner = { x: 0, y: 0, w: 30, h: 30 };
    const b = centredBlock(Array.from({ length: 24 }, () => ({ w: 40, h: 40 })), 200, 200, [corner])!;
    expect(b).toHaveLength(24);
    for (const p of b) expect(p.x >= 30 || p.y >= 30).toBe(true);
    expect(centredBlock([{ w: 250, h: 10 }], 200, 200)).toBeNull();
  });
});

describe("the v1 build as project 1 (PARSEC-REQ-019)", () => {
  // What the code deployed before P-5 computed for the same catalogue (test/fixtures/v1-plan.json). Plate contents
  // are pinned; positions on the bed are not (they became a centred block on 2026-11-10).
  const v1 = JSON.parse(readFileSync("test/fixtures/v1-plan.json", "utf8")) as Record<string, { totals: Record<string, unknown> & { h2sOnly: unknown }; needsSplit: string[]; hours: Record<string, number>; plateCount: number; contentsDigest: string }>;
  const code = new Map(FALCON_PRINTERS.map((p) => [p.id, p.code]));
  for (const scale of [2.5, 3]) {
    it(`totals and every plate are unchanged at ${scale * 100}%`, () => {
      const ps = fixtureParts({ scale });
      const kg2 = new Map<string, number>();
      for (const p of ps) kg2.set(p.colour, (kg2.get(p.colour) ?? 0) + (p.est.grams * p.qty) / 1000);
      const m = new Map(proposeMapping([...kg2].map(([lego, k]) => ({ lego, kg: k })), palette).map((p) => [p.lego, p.code]));
      const r = plan({ parts: ps, colourMap: m, settings: { ...DEFAULT_SETTINGS, scale }, printers: FALCON_PRINTERS, locked: new Map() });
      const want = v1[String(scale)];
      const { limited, ...t } = totals(ps);
      const { h2sOnly, ...wantT } = want.totals;
      expect(t).toEqual(wantT);
      expect(limited).toEqual(h2sOnly);
      expect(r.needsSplit.map((p) => p.elem)).toEqual(want.needsSplit);
      expect(Object.fromEntries([...r.hours].map(([id, h]) => [code.get(id), h]))).toEqual(want.hours);
      expect(r.plates).toHaveLength(want.plateCount);
      const plates = r.plates.map((p) => ({ printer: code.get(p.printerId), filament: p.filamentCode, preset: p.preset, grams: p.grams, seconds: p.seconds, minPage: p.minPage, pieces: p.layout.map((l) => [l.elem, l.h, l.down]) }));
      expect(createHash("sha256").update(JSON.stringify(plates)).digest("hex")).toBe(want.contentsDigest);
    });
  }
});

describe("generic step order (PARSEC-T-7.3)", () => {
  // Two small parts, one filament: 'a' is split across steps 1 and 3, 'b' is needed at step 2. Lookahead 0 keeps each
  // plate to one step, so the plates come out in step order.
  const base = fixtureParts().find((p) => !p.fit.needsSplit && p.fit.printers.length === 2)!;
  const a = { ...base, elem: "a", n: 1, qty: 5, filament: "10101", needs: [{ at: 1, qty: 2 }, { at: 3, qty: 3 }] };
  const b = { ...base, elem: "b", n: 2, qty: 4, filament: "10101", needs: [{ at: 2, qty: 4 }] };
  const s = { ...DEFAULT_SETTINGS, lookaheadPages: 0 };
  const run = (locked = new Map<string, number>()) => plan({ parts: [b, a], colourMap: new Map(), settings: s, printers: [X1C], locked });
  it("prints each step's pieces in step order, a split part at each of its steps", () => {
    const r = run();
    expect(r.plates.map((p) => [p.minPage, Object.fromEntries(p.items)])).toEqual([
      [1, { a: 2 }],
      [2, { b: 4 }],
      [3, { a: 3 }],
    ]);
  });
  it("counts pieces already printed against the earliest steps", () => {
    const r = run(new Map([["a", 3]]));
    expect(r.plates.map((p) => [p.minPage, Object.fromEntries(p.items)])).toEqual([
      [2, { b: 4 }],
      [3, { a: 2 }],
    ]);
  });
});

describe("colour runs (PARSEC-T-7.5)", () => {
  // One piece per plate (10 h each against a 14 h plate): the order of plates is the order of colours.
  const base = fixtureParts().find((p) => !p.fit.needsSplit && p.fit.printers.length === 2)!;
  const BROWN = "10800", BEIGE = "10201";
  const mk = (elem: string, n: number, filament: string, at: number, grams: number, batch = 0) => ({
    ...base,
    elem,
    n,
    qty: 1,
    filament,
    needs: [{ at, qty: 1, batch }],
    est: { ...base.est, grams, seconds: 10 * 3600 },
  });
  // Build order alternates brown and beige, the way a figure's pieces come.
  const parts = [mk("b1", 1, BROWN, 1, 600), mk("e1", 2, BEIGE, 2, 300), mk("b2", 3, BROWN, 3, 500), mk("e2", 4, BEIGE, 4, 300), mk("b3", 5, BROWN, 5, 400)];
  const s = { ...DEFAULT_SETTINGS, lookaheadPages: 3, colourRuns: true, spoolGrams: 1000 };
  const colours = (r: ReturnType<typeof plan>, printer = X1C.id) => r.plates.filter((p) => p.printerId === printer).map((p) => [...p.items.keys()].join("+"));

  it("off, plates follow build order and swap filament every plate", () => {
    const r = plan({ parts, colourMap: new Map(), settings: { ...s, colourRuns: false }, printers: [X1C], locked: new Map() });
    expect(colours(r)).toEqual(["b1", "e1", "b2", "e2", "b3"]);
    expect(filamentSwaps(r.plates)).toEqual({ [X1C.id]: 4 });
  });

  it("on, a printer stays on a filament for about a spool, then takes what the build needs next", () => {
    const r = plan({ parts, colourMap: new Map(), settings: s, printers: [X1C], locked: new Map() });
    // Brown 600 + 500 g is a spool's worth; then beige (both); then the last brown.
    expect(colours(r)).toEqual(["b1", "b2", "e1", "e2", "b3"]);
    expect(filamentSwaps(r.plates)).toEqual({ [X1C.id]: 2 });
    expect(r.plates.length).toBe(5);
  });

  it("a bigger spool keeps the run going", () => {
    const r = plan({ parts, colourMap: new Map(), settings: { ...s, spoolGrams: 2000 }, printers: [X1C], locked: new Map() });
    expect(colours(r)).toEqual(["b1", "b2", "b3", "e1", "e2"]);
    expect(filamentSwaps(r.plates)).toEqual({ [X1C.id]: 1 });
  });

  it("carries on with the filament the printer has loaded", () => {
    const r = plan({ parts, colourMap: new Map(), settings: s, printers: [X1C], locked: new Map(), loaded: new Map([[X1C.id, BEIGE]]) });
    expect(colours(r)).toEqual(["e1", "e2", "b1", "b2", "b3"]);
    expect(filamentSwaps(r.plates)).toEqual({ [X1C.id]: 1 });
  });

  it("two printers each run their own filament and every piece is planned once", () => {
    // Three filaments in turn: alternating printers can't keep each on one colour.
    const GREEN = "10501";
    const more = Array.from({ length: 9 }, (_, i) => mk(`p${i}`, i + 1, [BROWN, BEIGE, GREEN][i % 3], i + 1, 300));
    const off = plan({ parts: more, colourMap: new Map(), settings: { ...s, colourRuns: false }, printers: [X1C, H2S], locked: new Map() });
    const on = plan({ parts: more, colourMap: new Map(), settings: s, printers: [X1C, H2S], locked: new Map() });
    const total = (r: ReturnType<typeof plan>) => Object.values(filamentSwaps(r.plates)).reduce((a, b) => a + b, 0);
    expect(total(off)).toBeGreaterThan(3);
    expect(total(on)).toBeLessThan(total(off));
    expect(on.plates.flatMap((p) => [...p.items.keys()]).sort()).toEqual(more.map((p) => p.elem).sort());
    for (const pr of [X1C, H2S]) expect(on.plates.some((p) => p.printerId === pr.id)).toBe(true);
  });

  it("kit groups still print in turn: a run never reaches into the next group", () => {
    const kits = [mk("k1", 1, BROWN, 1, 300, 1), mk("k2", 2, BEIGE, 2, 300, 1), mk("k3", 3, BROWN, 3, 300, 2)];
    const r = plan({ parts: kits, colourMap: new Map(), settings: s, printers: [X1C], locked: new Map() });
    expect(colours(r)).toEqual(["k1", "k2", "k3"]);
  });

  it("fills a plate with its filament from later steps", () => {
    const small = [mk("s1", 1, BROWN, 1, 50), mk("s2", 2, BEIGE, 2, 50), mk("s3", 3, BROWN, 9, 50)].map((p) => ({ ...p, est: { ...p.est, seconds: 3600 } }));
    const r = plan({ parts: small, colourMap: new Map(), settings: s, printers: [X1C], locked: new Map() });
    expect(colours(r)).toEqual(["s1+s3", "s2"]);
    expect(r.plates[0].minPage).toBe(1);
  });
});

describe("like parts together", () => {
  const s = { ...DEFAULT_SETTINGS, likeParts: true };
  const together = plan({ parts, colourMap: map, settings: s, printers: FALCON_PRINTERS, locked: new Map() });
  /** For each part, the plates (by plan order) holding its pieces. */
  const platesOf = new Map<string, number[]>();
  together.plates.forEach((pl, i) => {
    for (const elem of pl.items.keys()) platesOf.set(elem, [...(platesOf.get(elem) ?? []), i]);
  });

  it("still plans every non-split piece exactly once, within the bed and one filament per plate", () => {
    const counts = new Map<string, number>();
    for (const pl of together.plates) for (const l of pl.layout) counts.set(l.elem, (counts.get(l.elem) ?? 0) + 1);
    for (const p of parts) expect(counts.get(p.elem) ?? 0).toBe(p.fit.needsSplit ? 0 : p.qty);
    for (const pl of together.plates) {
      const bed = byId.get(pl.printerId)!.bed;
      for (const l of pl.layout) expect(l.x + l.w / 2).toBeLessThanOrEqual(bed.x + 1e-6);
      for (const e of pl.items.keys()) expect(map.get(parts.find((p) => p.elem === e)!.colour)).toBe(pl.filamentCode);
    }
  });

  it("prints each part in one go: its plates follow one another, and only its first and last share with other parts", () => {
    for (const [elem, idx] of platesOf) {
      for (let k = 1; k < idx.length; k++) expect(idx[k], elem).toBe(idx[k - 1] + 1);
      for (const i of idx.slice(1, -1)) expect([...together.plates[i].items.keys()], elem).toEqual([elem]);
    }
  });

  it("mixes less than build order does, and needs no more plates", () => {
    const kinds = (r: typeof result) => r.plates.reduce((a, pl) => a + pl.items.size, 0) / r.plates.length;
    expect(kinds(together)).toBeLessThan(kinds(result) * 0.8);
    expect(together.plates.length).toBeLessThanOrEqual(result.plates.length);
    // The many-piece Technic pin is no longer spread over the build: all 269 print on consecutive plates.
    const pin = platesOf.get("4121715")!;
    expect(pin.length).toBeGreaterThan(1);
    expect(pin[pin.length - 1] - pin[0]).toBe(pin.length - 1);
  });

  it("off by default, so the v1 plan doesn't change", () => {
    expect(DEFAULT_SETTINGS.likeParts).toBe(false);
    expect(DEFAULT_SETTINGS.soloMin).toBe(0);
  });

  const countPieces = (r: typeof result) => {
    const counts = new Map<string, number>();
    for (const pl of r.plates) for (const l of pl.layout) counts.set(l.elem, (counts.get(l.elem) ?? 0) + 1);
    for (const p of parts) expect(counts.get(p.elem) ?? 0).toBe(p.fit.needsSplit ? 0 : p.qty);
  };

  it("one part per plate: no plate holds two parts, and every piece is planned once", () => {
    const single = plan({ parts, colourMap: map, settings: { ...s, soloMin: 1 }, printers: FALCON_PRINTERS, locked: new Map() });
    for (const pl of single.plates) expect(pl.items.size).toBe(1);
    countPieces(single);
  });

  it("own plates for big runs: a part with n or more pieces never shares; smaller parts still do", () => {
    const n = 20;
    const big = plan({ parts, colourMap: map, settings: { ...s, soloMin: n }, printers: FALCON_PRINTERS, locked: new Map() });
    const qty = new Map(parts.map((p) => [p.elem, p.qty]));
    let shared = 0;
    for (const pl of big.plates) {
      if (pl.items.size > 1) shared++;
      for (const elem of pl.items.keys()) if (qty.get(elem)! >= n) expect([...pl.items.keys()], elem).toEqual([elem]);
    }
    expect(shared).toBeGreaterThan(0);
    countPieces(big);
    // Each part still prints in one stretch of consecutive plates.
    const idx = new Map<string, number[]>();
    big.plates.forEach((pl, i) => pl.items.forEach((_, e) => idx.set(e, [...(idx.get(e) ?? []), i])));
    for (const [elem, list] of idx) for (let k = 1; k < list.length; k++) expect(list[k], elem).toBe(list[k - 1] + 1);
  });
});
