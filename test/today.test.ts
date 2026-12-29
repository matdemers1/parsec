import { describe, expect, it } from "vitest";
import { dispatch, type DispatchInput, type DPlate, type Lane } from "../src/domain/dispatch.ts";
import type { HandsOn } from "../src/domain/handsOn.ts";
import { localDay, neededBy, planDays, saveATrip, tasksNow, visits } from "../src/domain/today.ts";
import type { PlanJob } from "../src/shared/today.ts";

/** The day planner (PARSEC-T-39.1): plates into visits, days, free time and a trip worth saving. Pure, no database. */

const H = 3600_000, MIN = 60_000;
const DAY = Date.parse("2026-03-04T00:00:00Z"); // A Wednesday.
const UTC: HandsOn = { tz: "UTC", week: Array.from({ length: 7 }, () => [[8 * 60, 22 * 60]]) };
let id = 0;
const job = (printerId: number, hour: number, hours = 4, more: Partial<PlanJob["plate"]> = {}, clear = true): PlanJob => ({
  printerId,
  printer: `Printer ${printerId}`,
  at: new Date(DAY + hour * H).toISOString(),
  clear,
  plate: { id: ++id, seq: id, projectId: 1, slug: "desk", project: "Desk", filamentCode: "A", filament: "A", hex: "#888888", slots: null, pieces: 1, grams: 50, hours, start: new Date(DAY + hour * H).toISOString(), end: new Date(DAY + (hour + hours) * H).toISOString(), swap: false, materialChange: false, material: "pla-basic", downloadedAt: null, ...more },
});

describe("visits", () => {
  it("puts jobs within 20 minutes of each other into one visit", () => {
    const v = visits([job(2, 9.25), job(1, 9), job(1, 13)]);
    expect(v.map((x) => x.jobs.map((j) => j.printerId))).toEqual([[1, 2], [1]]);
    // Clear and start: five minutes a printer, but never less than the visit lasts.
    expect(v.map((x) => x.minutes)).toEqual([15, 5]);
  });

  it("waits for a short plate instead of coming back", () => {
    const v = visits([job(1, 9, 0.4), job(1, 9.4)]);
    expect(v).toHaveLength(1);
    expect(v[0].stay).toBe(24);
    expect(visits([job(1, 9, 0.6), job(1, 9.6)])).toHaveLength(2);
  });

  it("counts what loading a spool and changing the material add", () => {
    expect(visits([job(1, 9, 4, { swap: true })])[0].minutes).toBe(8);
    expect(visits([job(1, 9, 4, { swap: true, materialChange: true }, false)])[0].minutes).toBe(10);
  });
});

describe("days", () => {
  it("cuts days where the person is, and keeps empty ones", () => {
    const ny: HandsOn = { ...UTC, tz: "America/New_York" };
    // 02:00 UTC on Thursday is still Wednesday evening in New York.
    const d = planDays({ now: DAY + 20 * H, handsOn: ny, visits: visits([job(1, 26)]), events: [], days: 3 });
    expect(d.map((x) => [x.date, x.away, x.visits.length])).toEqual([["2026-03-04", 0, 1], ["2026-03-05", 1, 0], ["2026-03-06", 2, 0]]);
    expect(localDay("America/New_York")(DAY)).toEqual({ date: "2026-03-03", minute: 19 * 60 });
  });

  it("finds the longest free stretch inside the hands-on hours, three hours or more", () => {
    const d = planDays({ now: DAY + 7 * H, handsOn: UTC, visits: visits([job(1, 9), job(1, 13), job(1, 20)]), events: [], days: 2 });
    expect(d[0].free).toEqual({ from: new Date(DAY + 13 * H + 5 * MIN).toISOString(), to: new Date(DAY + 20 * H).toISOString() });
    expect(d[1].free).toEqual({ from: new Date(DAY + 32 * H).toISOString(), to: new Date(DAY + 46 * H).toISOString() });
    // Late in the day there isn't one left.
    expect(planDays({ now: DAY + 20 * H, handsOn: UTC, visits: [], events: [], days: 1 })[0].free).toBeNull();
  });
});

const plate = (hours: number, more: Partial<DPlate> = {}): DPlate => ({ id: ++id, seq: id, filamentCode: "A", filament: "A", hex: "#888888", seconds: hours * 3600, grams: 50, pieces: 1, short: false, ...more });
const lane = (projectId: number, plates: DPlate[]): Lane => ({ projectId, slug: `p${projectId}`, project: `P${projectId}`, late: false, rank: projectId, material: "pla-basic", plates });
const input = (startAt: number, lanes: Lane[]): DispatchInput => ({ startAt, loadedFilament: "A", loadedMaterial: "pla-basic", lanes, horizonHours: 72, maxPlates: 100, spoolGrams: 1000 });

describe("plates put off (dispatch rule 11)", () => {
  it("doesn't start a plate before its moment, and prints others first", () => {
    const later = plate(2, { notBefore: DAY + 5 * H });
    const r = dispatch(input(DAY, [lane(1, [later, plate(1)])]));
    const at = r.slots.find((s) => s.plate.id === later.id)!;
    expect(at.start).toBeGreaterThanOrEqual(DAY + 5 * H);
  });
});

describe("have these ready", () => {
  it("says when a filament that's short would first be used", () => {
    const by = neededBy([input(DAY, [lane(1, [plate(3), plate(2, { short: true, filamentCode: "B" })])])]);
    expect([...by]).toEqual([["B", DAY + 3 * H]]);
  });
});

describe("save a trip", () => {
  const two = (bFree: number) => {
    const printers = [
      { id: 1, name: "One", input: input(DAY + 10 * H, [lane(1, [plate(10)])]) },
      { id: 2, name: "Two", input: input(DAY + bFree * H, [lane(2, [plate(10)])]) },
    ];
    const jobs = printers.flatMap((p) => dispatch(p.input).slots.map((s) => job(p.id, (s.start - DAY) / H, 10, { id: s.plate.id, slug: s.slug })));
    return { printers, days: planDays({ now: DAY + 8 * H, handsOn: UTC, visits: visits(jobs), events: [], days: 2 }) };
  };

  it("offers to leave a plate for the next visit, when that visit is close", () => {
    const { printers, days } = two(12);
    expect(saveATrip(printers, days, new Map())).toMatchObject({ slug: "p1", printer: "Printer 1", from: new Date(DAY + 10 * H).toISOString(), to: new Date(DAY + 12 * H).toISOString(), with: ["Printer 2"], away: 0 });
  });

  it("doesn't when the wait is long, or a project would finish late", () => {
    const far = two(16);
    expect(saveATrip(far.printers, far.days, new Map())).toBeNull();
    const near = two(12);
    expect(saveATrip(near.printers, near.days, new Map([[1, DAY + 21 * H]]))).toBeNull();
  });
});

describe("what needs you now", () => {
  const now = DAY + 9 * H;
  const timeline = (pid: number, more: object = {}, plates = [plate(2)]) => ({ printer: { id: pid, name: `Printer ${pid}`, code: `c${pid}`, model: "x1c", access: "owner" }, live: { connected: true }, printing: null, input: input(now, [lane(1, plates)]), slots: [], ...more }) as never;
  const check = (plateId: number, printerId: number) => ({ id: plateId, seq: 3, slug: "desk", project: "Desk", pieces: 4, printer: "x", printerId, printerName: `Printer ${printerId}` }) as never;

  it("joins the check and the next plate on a free printer", () => {
    const t = tasksNow(now, [timeline(1)], [check(900, 1), check(901, 1)], new Map());
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ kind: "start", checks: [900, 901], taken: false });
    expect(t[0].off?.id).toBe(900);
  });

  it("asks about a print that stopped first, and a plate whose file you took last", () => {
    const taken = [plate(2, { downloadedAt: new Date(now - H).toISOString() })];
    const off = { id: 5, seq: 5, slug: "desk", project: "Desk", pieces: 1, filament: "A", hex: "#888888" };
    const t = tasksNow(now, [timeline(1, {}, taken), timeline(2), timeline(3)], [check(902, 9)], new Map([[3, off]]));
    expect(t.map((x) => [x.kind, x.printer.id])).toEqual([["ask", 3], ["start", 2], ["check", 9], ["start", 1]]);
    expect(t.at(-1)!.taken).toBe(true);
  });

  it("waits for a print from elsewhere, then says to lift it off first", () => {
    const busy = { outside: { name: "Benchy", plate: null, finishAt: new Date(now + H).toISOString(), percent: 40 } };
    expect(tasksNow(now, [timeline(1, busy)], [], new Map())).toEqual([]);
    const done = { live: { connected: true, state: "FINISH", job: "Benchy.gcode.3mf" } };
    expect(tasksNow(now, [timeline(1, done)], [], new Map())[0]).toMatchObject({ kind: "start", off: null, outside: "Benchy" });
    expect(tasksNow(now, [timeline(1, done)], [check(903, 1)], new Map())[0].outside).toBeNull();
  });

  it("leaves other people's printers out", () => {
    expect(tasksNow(now, [timeline(1, { printer: { id: 1, name: "Theirs", code: "c1", model: "x1c", access: "use" } })], [], new Map())).toEqual([]);
  });
});
