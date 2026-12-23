import { describe, expect, it } from "vitest";
import { dispatch, type DPlate, type Lane } from "../src/domain/dispatch.ts";

/** The cross-project queue rules the owner agreed on 5 Dec 2026 (PARSEC-T-16.5). Pure, no database. */

let id = 0;
const plate = (filamentCode: string, hours = 2, opts: Partial<DPlate> = {}): DPlate => ({ id: ++id, seq: id, filamentCode, filament: filamentCode, hex: "#888888", seconds: hours * 3600, grams: hours * 50, pieces: 1, short: false, ...opts });
const lane = (projectId: number, plates: DPlate[], opts: Partial<Lane> = {}): Lane => ({ projectId, slug: `p${projectId}`, project: `P${projectId}`, late: false, rank: projectId, material: "pla-basic", plates, ...opts });
const run = (lanes: Lane[], opts: Partial<Parameters<typeof dispatch>[0]> = {}) =>
  dispatch({ startAt: 0, loadedFilament: null, loadedMaterial: null, lanes, horizonHours: 1000, maxPlates: 100, spoolGrams: 1000, ...opts });
const order = (r: ReturnType<typeof run>) => r.slots.map((s) => `${s.projectId}:${s.plate.filamentCode}`);

describe("cross-project dispatch (PARSEC-T-16.5)", () => {
  it("takes projects in the owner's list order", () => {
    const r = run([lane(1, [plate("A"), plate("A")], { rank: 2 }), lane(2, [plate("B")], { rank: 1 }), lane(3, [plate("C")], { rank: 3 })]);
    expect(order(r)).toEqual(["2:B", "1:A", "1:A", "3:C"]);
    expect(r.slots[0].why).toBe("order");
  });

  it("puts guests' projects after all of the owner's, late or not (rule 10, PARSEC-P-19)", () => {
    const r = run([lane(1, [plate("A")], { rank: 1, guest: true, late: true }), lane(2, [plate("B")], { rank: 5 }), lane(3, [plate("C")], { rank: 2, guest: true })]);
    expect(order(r)).toEqual(["2:B", "1:A", "3:C"]);
  });

  it("keeps each project's own order", () => {
    const r = run([lane(1, [plate("A"), plate("B"), plate("A")])]);
    expect(order(r)).toEqual(["1:A", "1:B", "1:A"]);
  });

  it("changes material when the list says so, with no run held on the loaded one (8 Dec 2026)", () => {
    // Project 1 (PETG, Dad's risers) is listed first; the printer has PLA on and project 2 has PLA plates in the loaded colour.
    const petg = lane(1, [plate("P1", 2), plate("P1", 2)], { material: "petg-hf" });
    const pla = lane(2, Array.from({ length: 20 }, () => plate("A", 2)));
    const r = run([petg, pla], { loadedMaterial: "pla-basic", loadedFilament: "A" });
    expect(order(r).slice(0, 3)).toEqual(["1:P1", "1:P1", "2:A"]);
    expect(r.slots[0].materialChange).toBe(true);
    expect(r.slots[0].why).toBe("order");
  });

  it("prefers the filament already loaded, up to about a spool, then goes back to order", () => {
    // Project 1 needs Beige; project 2 has Silver, which is loaded. 1 kg of Silver (10 × 100 g), then project 1.
    const r = run([lane(1, [plate("Beige", 2)]), lane(2, Array.from({ length: 12 }, () => plate("Silver", 2, { grams: 100 })))], { loadedFilament: "Silver", loadedMaterial: "pla-basic" });
    expect(order(r).slice(0, 10)).toEqual(Array(10).fill("2:Silver"));
    expect(order(r)[10]).toBe("1:Beige");
    expect(r.slots[10].swap).toBe(true);
    expect(r.slots[0].why).toBe("loaded");
  });

  it("never lets an on-time project jump a late one for the loaded filament", () => {
    const r = run([lane(1, [plate("Beige")], { late: true }), lane(2, [plate("Silver")])], { loadedFilament: "Silver", loadedMaterial: "pla-basic" });
    expect(order(r)).toEqual(["1:Beige", "2:Silver"]);
  });

  it("counts the plates waiting for filament after the rest, for a finish date (PARSEC-T-38.4)", () => {
    const lanes = [lane(1, [plate("Brown", 7, { short: true }), plate("Beige", 3), plate("Brown", 7, { short: true })]), lane(2, [plate("Silver")])];
    const r = run(lanes, { countWaiting: true });
    expect(order(r)).toEqual(["1:Beige", "2:Silver", "1:Brown", "1:Brown"]);
    expect(r.slots.map((s) => !!s.waits)).toEqual([false, false, true, true]);
    // Every plate is in the date: later than it looks when the ones waiting are left out.
    expect(r.slots.at(-1)!.end).toBe(19 * 3600_000);
    expect(run(lanes).slots.at(-1)!.end).toBe(5 * 3600_000);
  });

  it("skips plates whose filament is short and lists them as waiting", () => {
    const brown = plate("Brown", 7, { short: true });
    const r = run([lane(1, [brown, plate("Beige", 3)]), lane(2, [plate("Silver")])]);
    expect(order(r)).toEqual(["1:Beige", "2:Silver"]);
    expect(r.waiting.map((w) => w.plate.id)).toEqual([brown.id]);
  });

  it("puts a project that will miss its due date ahead of the list", () => {
    const r = run([lane(1, [plate("A")]), lane(2, [plate("B")], { late: true, rank: 9 })]);
    expect(order(r)).toEqual(["2:B", "1:A"]);
    expect(r.slots[0].why).toBe("due date");
  });

  it("marks swaps and material changes, and times each plate back to back", () => {
    const r = run([lane(1, [plate("A", 1), plate("A", 2), plate("B", 3)]), lane(2, [plate("P", 1)], { material: "petg-hf" })], { startAt: 1000 });
    expect(r.slots.map((s) => [s.swap, s.materialChange])).toEqual([
      [false, false],
      [false, false],
      [true, false],
      [true, true],
    ]);
    expect(r.slots[0].start).toBe(1000);
    expect(r.slots[1].start).toBe(r.slots[0].end);
    expect(r.slots[3].end - r.slots[0].start).toBe(7 * 3600_000);
  });

  it("puts run-out prints ahead of everything on the printer, late projects included (8 Dec 2026)", () => {
    const late = lane(1, [plate("P1")], { material: "petg-hf", late: true, rank: 1 });
    const runout = lane(9, [plate("Grey", 1)], { first: true, rank: 0 });
    const r = run([late, runout], { loadedMaterial: "pla-basic", loadedFilament: "Grey" });
    expect(order(r)).toEqual(["9:Grey", "1:P1"]);
    expect(r.slots[0].why).toBe("common print");
    expect(r.slots[1].materialChange).toBe(true);
  });

  it("stops at the horizon", () => {
    const r = run([lane(1, Array.from({ length: 50 }, () => plate("A", 10)))], { horizonHours: 48 });
    expect(r.slots.length).toBe(5);
  });
});

describe("hands-on hours (PARSEC-T-16.8)", async () => {
  const { DEFAULT_HANDS_ON, HandsOnSchema, nextStart } = await import("../src/domain/handsOn.ts");
  const ny = (iso: string) => new Date(iso).getTime();
  const at = (ms: number) => new Date(ms).toISOString();

  it("starts a plate inside the window, the next window, or the next day's", () => {
    // Weekdays 07:00-08:00 and 18:00-23:00, weekends 09:00-23:00, New York.
    const wk: [number, number][] = [[420, 480], [1080, 1380]];
    const we: [number, number][] = [[540, 1380]];
    const s = nextStart({ tz: "America/New_York", week: [we, wk, wk, wk, wk, wk, we] });
    // Friday 4 Dec 2026, 19:00 EST (00:00Z Sat): inside the evening window.
    expect(at(s(ny("2026-12-05T00:00:00Z")))).toBe("2026-12-05T00:00:00.000Z");
    // Friday 12:00 EST: waits for 18:00 EST.
    expect(at(s(ny("2026-12-04T17:00:00Z")))).toBe("2026-12-04T23:00:00.000Z");
    // Friday 23:30 EST: Saturday starts at 09:00.
    expect(at(s(ny("2026-12-05T04:30:00Z")))).toBe("2026-12-05T14:00:00.000Z");
    // Sunday 23:30 EST: Monday 07:00.
    expect(at(s(ny("2026-12-07T04:30:00Z")))).toBe("2026-12-07T12:00:00.000Z");
  });

  it("follows the clock change", () => {
    const s = nextStart(DEFAULT_HANDS_ON);
    // Sat 7 Mar 2026 23:30 EST; Sunday 8 Mar is the first day of EDT, so 08:00 is 12:00Z, not 13:00Z.
    expect(at(s(ny("2026-03-08T04:30:00Z")))).toBe("2026-03-08T12:00:00.000Z");
  });

  it("skips days away, and with no hours at all doesn't wait", () => {
    const none: [number, number][][] = Array.from({ length: 7 }, () => []);
    expect(nextStart({ tz: "UTC", week: none })(123)).toBe(123);
    const sundays = none.map((d, i) => (i === 0 ? [[600, 660]] : d)) as [number, number][][];
    // Monday 1 Dec 2026 noon UTC: next Sunday, 6 Dec, 10:00.
    expect(at(nextStart({ tz: "UTC", week: sundays })(ny("2026-11-30T12:00:00Z")))).toBe("2026-12-06T10:00:00.000Z");
  });

  it("dispatch waits for the owner before each plate", () => {
    const s = nextStart({ tz: "UTC", week: Array.from({ length: 7 }, () => [[480, 1380]]) });
    // Mon 30 Nov 2026 20:00 UTC: a 5 h plate starts now and ends at 01:00; the next waits until 08:00.
    const r = run([lane(1, [plate("A", 5), plate("A", 5)])], { startAt: ny("2026-11-30T20:00:00Z"), startable: s });
    expect(r.slots.map((x) => [at(x.start), at(x.end)])).toEqual([
      ["2026-11-30T20:00:00.000Z", "2026-12-01T01:00:00.000Z"],
      ["2026-12-01T08:00:00.000Z", "2026-12-01T13:00:00.000Z"],
    ]);
  });

  it("checks what's saved", () => {
    expect(HandsOnSchema.safeParse(DEFAULT_HANDS_ON).success).toBe(true);
    expect(HandsOnSchema.safeParse({ ...DEFAULT_HANDS_ON, tz: "Mars/Olympus" }).success).toBe(false);
    expect(HandsOnSchema.safeParse({ ...DEFAULT_HANDS_ON, week: DEFAULT_HANDS_ON.week.slice(1) }).success).toBe(false);
    expect(HandsOnSchema.safeParse({ ...DEFAULT_HANDS_ON, week: DEFAULT_HANDS_ON.week.map(() => [[600, 500]]) }).success).toBe(false);
  });
});
