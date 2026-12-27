import { describe, expect, it } from "vitest";
import { proposeMapping, type Filament } from "../src/domain/colours.ts";
import { dispatch, type DPlate, type Lane } from "../src/domain/dispatch.ts";
import { coveredPlates } from "../src/domain/focus.ts";
import { plan, type Plan } from "../src/domain/planner.ts";
import { DEFAULT_SETTINGS, type PrinterProfile, type Settings } from "../src/domain/settings.ts";
import { readFileSync } from "node:fs";
import { fixtureParts, H2S, X1C } from "./helpers.ts";

/** Printers that stick to a colour until it's finished (src/domain/focus.ts). Pure, no database. */

const H2D: PrinterProfile = { ...H2S, id: 3, code: "h2d", name: "H2D", bed: { x: 350, y: 320, z: 325 } };
const PRINTERS = [X1C, H2S, H2D];
const palette = (JSON.parse(readFileSync("seed/bambu-pla-basic.json", "utf8")) as { filaments: Filament[] }).filaments;
const parts = fixtureParts({}, PRINTERS);
const kg = new Map<string, number>();
for (const p of parts) kg.set(p.colour, (kg.get(p.colour) ?? 0) + (p.est.grams * p.qty) / 1000);
const map = new Map(proposeMapping([...kg].map(([lego, k]) => ({ lego, kg: k })), palette).map((p) => [p.lego, p.code]));
const GRAY = "10103", BLACK = "10101";
const run = (focus: Record<number, string>, s: Partial<Settings> = {}) =>
  plan({ parts, colourMap: map, settings: { ...DEFAULT_SETTINGS, ...s }, printers: PRINTERS.map((p) => ({ ...p, focus: focus[p.id] ?? null })), locked: new Map() });
const queue = (r: Plan, id: number) => r.plates.filter((p) => p.printerId === id).map((p) => p.filamentCode);
const fits = (elem: string, id: number) => parts.find((p) => p.elem === elem)!.fit.on[id];

describe("planning with a colour per printer", () => {
  const modes: [string, Partial<Settings>][] = [["build order", {}], ["colour runs", { colourRuns: true }], ["like parts together", { likeParts: true }]];
  for (const [name, s] of modes)
    it(`gives each printer its colour first and keeps it off the others: ${name}`, () => {
      const r = run({ [X1C.id]: GRAY, [H2S.id]: BLACK, [H2D.id]: GRAY }, s);
      for (const [id, code] of [[X1C.id, GRAY], [H2S.id, BLACK], [H2D.id, GRAY]] as const) {
        const q = queue(r, id);
        const n = q.filter((c) => c === code).length;
        expect(n).toBeGreaterThan(0);
        // Every plate of its colour comes before any other.
        expect(q.slice(0, n).every((c) => c === code)).toBe(true);
      }
      // Black off the H2S, or gray on it, only for what the printers of that colour can't take.
      for (const pl of r.plates) {
        const own = pl.filamentCode === BLACK ? [H2S.id] : pl.filamentCode === GRAY ? [X1C.id, H2D.id] : null;
        if (own && !own.includes(pl.printerId)) for (const e of pl.items.keys()) expect(own.some((id) => fits(e, id)), e).toBe(false);
      }
      // Every piece once.
      const counts = new Map<string, number>();
      for (const pl of r.plates) for (const [e, c] of pl.items) counts.set(e, (counts.get(e) ?? 0) + c);
      for (const p of parts) expect(counts.get(p.elem) ?? 0).toBe(p.fit.needsSplit ? 0 : p.qty);
    });

  it("leaves a part to a printer it fits when the colour's printer can't take it", () => {
    const only = parts.filter((p) => !p.fit.needsSplit && !p.fit.on[X1C.id]).map((p) => map.get(p.colour)!);
    expect(only.length).toBeGreaterThan(0);
    const r = run({ [X1C.id]: only[0] });
    expect(r.plates.some((p) => p.filamentCode === only[0] && p.printerId !== X1C.id)).toBe(true);
  });

  it("changes nothing when no printer has one", () => {
    const plain = plan({ parts, colourMap: map, settings: DEFAULT_SETTINGS, printers: PRINTERS, locked: new Map() });
    expect(run({}).plates).toEqual(plain.plates);
  });
});

let id = 0;
const plate = (filamentCode: string, o: Partial<DPlate> = {}): DPlate => ({ id: ++id, seq: id, filamentCode, filament: filamentCode, hex: "#888888", seconds: 7200, grams: 600, pieces: 1, short: false, ...o });
const lane = (projectId: number, plates: DPlate[], o: Partial<Lane> = {}): Lane => ({ projectId, slug: `p${projectId}`, project: `P${projectId}`, late: false, rank: projectId, material: "pla-basic", plates, ...o });
/** Every project sticking to the same colour, or each lane's own when `focus` is left out. */
const order = (lanes: Lane[], focus?: string | null) =>
  dispatch({ startAt: 0, loadedFilament: null, loadedMaterial: null, lanes: focus === undefined ? lanes : lanes.map((l) => ({ ...l, focus })), horizonHours: 1000, maxPlates: 100, spoolGrams: 1000 }).slots.map((s) => `${s.projectId}:${s.plate.filamentCode}`);

describe("the shared queue with a colour per printer (dispatch rule 11)", () => {
  it("prints the colour before a project's other plates, past a spool, and leaves the order of projects alone", () => {
    const lanes = [lane(1, [plate("A"), plate("B"), plate("B"), plate("B")]), lane(2, [plate("C"), plate("B")], { late: true })];
    expect(order(lanes, "B")).toEqual(["2:B", "2:C", "1:B", "1:B", "1:B", "1:A"]);
    expect(order(lanes, null)[0]).toBe("2:C");
  });
  it("doesn't put a project ahead of one above it: only the filament already loaded does, up to a spool (rule 4)", () => {
    expect(order([lane(1, [plate("B"), plate("A")]), lane(2, [plate("A"), plate("B"), plate("B")], { focus: "B" })])).toEqual(["1:B", "2:B", "1:A", "2:B", "2:A"]);
    expect(order([lane(1, [plate("C"), plate("A"), plate("A")], { focus: "A" }), lane(2, [plate("C"), plate("B"), plate("B")], { focus: "B" })])).toEqual(["1:A", "1:A", "1:C", "2:B", "2:B", "2:C"]);
  });
  it("holds its turn: a lower project's plate in the loaded filament doesn't break in", () => {
    const lanes = [lane(1, [plate("A"), plate("B")], { focus: "B" }), lane(2, [plate("A")])];
    const r = dispatch({ startAt: 0, loadedFilament: "A", loadedMaterial: "pla-basic", lanes, horizonHours: 1000, maxPlates: 100, spoolGrams: 1000 }).slots;
    expect(r.map((s) => `${s.projectId}:${s.plate.filamentCode} ${s.why}`)).toEqual(["1:B focus", "1:A order", "2:A order"]);
  });
  it("calls it a due date only when a late project goes ahead, not when a guest's waits", () => {
    const why = (o: Partial<Lane>) => dispatch({ startAt: 0, loadedFilament: null, loadedMaterial: null, lanes: [lane(1, [plate("A")]), lane(2, [plate("A")], o)], horizonHours: 1000, maxPlates: 1, spoolGrams: 1000 }).slots[0].why;
    expect(why({ guest: true })).toBe("order");
    expect(why({ late: true })).toBe("due date");
  });
  it("still prints common prints first, and guests' plates last", () => {
    expect(order([lane(1, [plate("A"), plate("B")]), lane(2, [plate("C")], { first: true }), lane(3, [plate("B")], { guest: true })], "B")).toEqual(["2:C", "1:B", "1:A", "3:B"]);
  });
  it("skips a held plate, and leaves a multi-colour plate for later", () => {
    const two = plate("B", { slots: [{ code: "B", name: "B", hex: "#000" }, { code: "A", name: "A", hex: "#fff" }] });
    expect(order([lane(1, [two, plate("A"), plate("B", { short: true }), plate("B")])], "B")).toEqual(["1:B", "1:B", "1:A"]);
  });
  it("uses up what's on the shelf: the plates it covers, passing over one too big for a smaller one", () => {
    expect([...coveredPlates([[{ id: 1, grams: 400 }, { id: 2, grams: 700 }, { id: 3, grams: 500 }]], 1000)]).toEqual([1, 3]);
    expect(coveredPlates([[{ id: 1, grams: 400 }]], -50).size).toBe(0);
  });
  it("printers sharing a colour take turns at the shelf, and one still prints when there isn't enough for both", () => {
    expect([...coveredPlates([[{ id: 1, grams: 614 }], [{ id: 2, grams: 614 }]], 664)]).toEqual([1]);
    expect([...coveredPlates([[{ id: 1, grams: 300 }, { id: 2, grams: 300 }], [{ id: 3, grams: 300 }]], 700)]).toEqual([1, 3]);
  });
});
