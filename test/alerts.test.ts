import { describe, expect, it } from "vitest";
import { alertsFor, digest, isQuiet, parseBarkUrl, type AlertState, type Held } from "../src/domain/alerts.ts";
import { parseTelemetry } from "../src/domain/telemetry.ts";

const t = (r: Record<string, unknown>) => parseTelemetry(r, "00M");
const step = (prev: AlertState | null, r: Record<string, unknown>) => alertsFor(prev, t(r), "R2D2");

describe("alerts from printer reports (PARSEC-T-17.6)", () => {
  it("the first report is the baseline: errors already showing don't alert", () => {
    const first = step(null, { gcode_state: "RUNNING", subtask_name: "Bin", hms: [{ attr: 0x03001100, code: 0x00020001 }] });
    expect(first.alerts).toEqual([]);
    // Still there next time: nothing new.
    expect(step(first.next, { gcode_state: "RUNNING", subtask_name: "Bin", hms: [{ attr: 0x03001100, code: 0x00020001 }] }).alerts).toEqual([]);
  });
  it("a new printer error alerts once, with Bambu's words", () => {
    const base = step(null, { gcode_state: "RUNNING", subtask_name: "Bin", hms: [] }).next;
    const { alerts } = step(base, { gcode_state: "RUNNING", subtask_name: "Bin", hms: [{ attr: 0x03001100, code: 0x00020001 }] });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ kind: "errors", key: "hms:0300_1100_0002_0001", body: "HMS 0300_1100_0002_0001" });
    expect(alerts[0].title).toMatch(/^R2D2: The resonance frequency of the Y axis is low/);
  });
  it("a pause that waits on someone alerts; a pause by you doesn't", () => {
    const base = step(null, { gcode_state: "RUNNING", subtask_name: "Bin", stg_cur: 0 }).next;
    expect(step(base, { gcode_state: "PAUSE", subtask_name: "Bin", stg_cur: 6, layer_num: 12, total_layer_num: 90 }).alerts).toEqual([
      { kind: "errors", title: "R2D2 paused: filament ran out", body: "Bin · layer 12 of 90", key: "stage:6" },
    ]);
    expect(step(base, { gcode_state: "PAUSE", subtask_name: "Bin", stg_cur: 16 }).alerts).toEqual([]);
  });
  it("failed, stopped and finished", () => {
    const running = step(null, { gcode_state: "RUNNING", subtask_name: "Bin" }).next;
    expect(step(running, { gcode_state: "FAILED", subtask_name: "Bin", print_error: 117473286 }).alerts[0]).toMatchObject({ kind: "failed", title: "R2D2: print failed" });
    expect(step(running, { gcode_state: "IDLE", subtask_name: "Bin" }).alerts[0]).toMatchObject({ kind: "failed", title: "R2D2: print stopped", body: "Bin ended before it finished" });
    expect(step(running, { gcode_state: "FINISH", subtask_name: "Bin" }).alerts[0]).toMatchObject({ kind: "finished", title: "R2D2 finished Bin" });
    // Idle to idle, or finished to idle (the bed cleared): nothing.
    const idle = step(null, { gcode_state: "FINISH", subtask_name: "Bin" }).next;
    expect(step(idle, { gcode_state: "IDLE", subtask_name: "Bin" }).alerts).toEqual([]);
  });
  it("Bark URLs: https, a server and a device key, nothing else", () => {
    expect(parseBarkUrl("https://bark.lab.d3cloud.io/AbCdEfGh12345678")).toEqual({ origin: "https://bark.lab.d3cloud.io", key: "AbCdEfGh12345678" });
    expect(parseBarkUrl("https://api.day.app/AbCdEfGh12345678/")).toEqual({ origin: "https://api.day.app", key: "AbCdEfGh12345678" });
    for (const bad of ["http://bark.example/AbCdEfGh12345678", "https://bark.example/", "https://u:p@bark.example/AbCdEfGh12345678", "not a url", "https://bark.example/short"]) expect(parseBarkUrl(bad), bad).toBeNull();
  });
});

describe("quiet hours (PARSEC-T-46.1)", () => {
  const night = { from: 23 * 60, to: 7 * 60, through: [] };
  const at = (iso: string) => new Date(iso);
  it("goes by the clock where you are, across midnight", () => {
    // 11 PM to 7 AM in New York (5 hours behind in December).
    expect(isQuiet(night, "America/New_York", at("2026-12-23T03:59:00Z"))).toBe(false);
    expect(isQuiet(night, "America/New_York", at("2026-12-23T04:00:00Z"))).toBe(true);
    expect(isQuiet(night, "America/New_York", at("2026-12-23T11:59:00Z"))).toBe(true);
    expect(isQuiet(night, "America/New_York", at("2026-12-23T12:00:00Z"))).toBe(false);
    // The same moment is mid-morning in London.
    expect(isQuiet(night, "Europe/London", at("2026-12-23T11:59:00Z"))).toBe(false);
    // Within one day, midnight itself, and off.
    expect(isQuiet({ ...night, from: 13 * 60, to: 14 * 60 }, "UTC", at("2026-12-23T13:30:00Z"))).toBe(true);
    expect(isQuiet({ ...night, from: 0, to: 6 * 60 }, "UTC", at("2026-12-23T00:00:00Z"))).toBe(true);
    expect(isQuiet(null, "UTC", at("2026-12-23T00:00:00Z"))).toBe(false);
  });
  it("still ends at 7 on the days the clocks change", () => {
    // Spring forward (8 March 2026): 7 AM is 11:00 UTC, an hour sooner than the day before.
    expect(isQuiet(night, "America/New_York", at("2026-03-07T11:59:00Z"))).toBe(true);
    expect(isQuiet(night, "America/New_York", at("2026-03-08T10:59:00Z"))).toBe(true);
    expect(isQuiet(night, "America/New_York", at("2026-03-08T11:00:00Z"))).toBe(false);
    // Fall back (1 November 2026): the hour from 1 to 2 happens twice, and both are quiet.
    expect(isQuiet({ ...night, to: 90 }, "America/New_York", at("2026-11-01T05:15:00Z"))).toBe(true);
    expect(isQuiet(night, "America/New_York", at("2026-11-01T11:59:00Z"))).toBe(true);
    expect(isQuiet(night, "America/New_York", at("2026-11-01T12:00:00Z"))).toBe(false);
  });
  it("says what waited in one message, the worst first", () => {
    const h = (kind: Held["kind"], title: string): Held => ({ kind, title, body: "b", link: `/x/${title}` });
    expect(digest([h("finished", "A finished")], "/")).toEqual(h("finished", "A finished"));
    const d = digest([h("finished", "A finished"), h("finished", "B finished"), h("errors", "A paused"), h("failed", "B failed"), h("note", "Shared")], "/");
    expect(d).toEqual({ title: "While it was quiet: 1 failed, 1 needs you, 2 finished, 1 message", body: "B failed\nA paused\nA finished\nB finished\nShared", link: "/" });
    expect(digest(Array.from({ length: 9 }, (_, i) => h("finished", `P${i}`)), "/").body).toMatch(/and 3 more$/);
  });
});
