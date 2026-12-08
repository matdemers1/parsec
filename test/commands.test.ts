import { describe, expect, it } from "vitest";
import { buildCommand, Command, refusal } from "../src/domain/commands.ts";
import { parseTelemetry } from "../src/domain/telemetry.ts";

const tele = (r: Record<string, unknown>, prefix = "00M") => parseTelemetry(r, prefix);
const running = tele({ gcode_state: "RUNNING", fun: "20011830F9CFB" });
const paused = tele({ gcode_state: "PAUSE" });
const idle = tele({ gcode_state: "IDLE" });

describe("printer commands (PARSEC-T-17.4)", () => {
  it("print controls are the printer's own commands", () => {
    expect(buildCommand({ kind: "pause" }, "00M", {}).payloads).toEqual([{ print: { command: "pause", param: "" } }]);
    expect(buildCommand({ kind: "stop", confirm: true }, "00M", {}).label).toBe("Stopped the print");
    expect(buildCommand({ kind: "speed", level: 3 }, "00M", {})).toEqual({ label: "Speed: Sport", payloads: [{ print: { command: "print_speed", param: "3" } }] });
  });
  it("stop has to be confirmed", () => {
    expect(Command.safeParse({ kind: "stop" }).success).toBe(false);
    expect(Command.safeParse({ kind: "stop", confirm: true }).success).toBe(true);
  });
  it("camera recording goes as the printer's own ipcam_record_set, and only to a printer that reports it", () => {
    expect(buildCommand({ kind: "recording", on: false }, "00M", {})).toEqual({ label: "Camera recording off", payloads: [{ camera: { command: "ipcam_record_set", control: "disable" } }] });
    expect(buildCommand({ kind: "recording", on: true }, "00M", {}).payloads[0]).toEqual({ camera: { command: "ipcam_record_set", control: "enable" } });
    expect(refusal({ kind: "recording", on: false }, parseTelemetry({ gcode_state: "RUNNING", ipcam: { ipcam_record: "enable" } }, "00M"), "00M")).toBeNull();
    expect(refusal({ kind: "recording", on: false }, parseTelemetry({ gcode_state: "IDLE" }, "093"), "093")).toMatch(/doesn't say/);
  });
  it("the light switches both chamber lights on an H2, one on an X1", () => {
    expect(buildCommand({ kind: "light", on: true }, "093", {}).payloads.map((p) => (p.system as { led_node: string }).led_node)).toEqual(["chamber_light", "chamber_light2"]);
    expect(buildCommand({ kind: "light", on: false }, "00M", {}).payloads).toHaveLength(1);
  });
  it("temperatures and fans are G-code lines; the H2 chamber switches its airduct to heating above 40°", () => {
    expect(buildCommand({ kind: "temp", heater: "bed", target: 60 }, "00M", {}).payloads[0]).toEqual({ print: { command: "gcode_line", param: "M140 S60\n" } });
    expect(buildCommand({ kind: "temp", heater: "nozzle", target: 220 }, "00M", {}).payloads[0]).toEqual({ print: { command: "gcode_line", param: "M104 S220\n" } });
    expect((buildCommand({ kind: "temp", heater: "chamber", target: 50 }, "093", {}).payloads[0].print as { param: string }).param).toBe("M145 P1\nM141 S50\n");
    expect((buildCommand({ kind: "fan", fan: "part", percent: 74 }, "00M", {}).payloads[0].print as { param: string }).param).toBe("M106 P1 S179\n");
  });
  it("loads a slot at the spool's own temperature", () => {
    const report = { nozzle_temper: 31.2, ams: { ams: [{ id: "0", tray: [{ id: "2", tray_type: "PETG", nozzle_temp_max: "260" }] }] } };
    expect(buildCommand({ kind: "load", unit: 0, slot: 2 }, "00M", report)).toEqual({
      label: "Loading AMS 1 slot 3 (PETG)",
      payloads: [{ print: { command: "ams_change_filament", ams_id: 0, slot_id: 2, target: 2, curr_temp: 31, tar_temp: 260 } }],
    });
  });
  it("only sends what the printer's state allows", () => {
    expect(refusal({ kind: "pause" }, running, "00M")).toBeNull();
    expect(refusal({ kind: "pause" }, idle, "00M")).toMatch(/isn't printing/);
    expect(refusal({ kind: "resume" }, paused, "00M")).toBeNull();
    expect(refusal({ kind: "resume" }, running, "00M")).toMatch(/isn't paused/);
    expect(refusal({ kind: "home" }, running, "00M")).toMatch(/not while a print is on/);
    expect(refusal({ kind: "move", axis: "z", mm: 10 }, idle, "00M")).toBeNull();
    expect(refusal({ kind: "load", unit: 0, slot: 1 }, paused, "00M")).toBeNull(); // a run-out pause
    expect(refusal({ kind: "load", unit: 0, slot: 1 }, running, "00M")).toMatch(/pause first/);
    expect(refusal({ kind: "temp", heater: "chamber", target: 40 }, idle, "00M")).toMatch(/no chamber heater/);
    expect(refusal({ kind: "temp", heater: "nozzle", target: 320 }, idle, "00M")).toMatch(/up to 300°/);
    expect(refusal({ kind: "temp", heater: "nozzle", target: 320 }, tele({ gcode_state: "IDLE" }, "093"), "093")).toBeNull();
    expect(refusal({ kind: "light", on: true }, null, "00M")).toMatch(/hasn't reported/);
  });
  it("refuses everything when the printer wants signed commands (Developer Mode off)", () => {
    const signed = tele({ gcode_state: "RUNNING", fun: "20011A30F9CFB" });
    expect(signed.commandsSigned).toBe(true);
    expect(running.commandsSigned).toBe(false);
    expect(refusal({ kind: "light", on: true }, signed, "00M")).toMatch(/Developer Mode/);
  });
});
