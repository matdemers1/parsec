import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { familyPrefix, hmsIssue, jobName, mergeReport, parseTelemetry, printErrorIssue, unpackTemp } from "../src/domain/telemetry.ts";
import { jobRef } from "../src/domain/watcher.ts";

const h2s = JSON.parse(readFileSync(new URL("./fixtures/printer-h2s.json", import.meta.url), "utf8"));

/** An X1C mid-print, in the flat layout X1 firmware reports (fields as documented by OpenBambuAPI). */
const x1c = {
  gcode_state: "RUNNING",
  subtask_name: "parsec-freighter-X1C-0053-black",
  mc_percent: 62,
  mc_remaining_time: 72,
  layer_num: 148,
  total_layer_num: 240,
  gcode_start_time: "1764950400",
  stg_cur: 0,
  nozzle_temper: 219.8,
  nozzle_target_temper: 220,
  bed_temper: 55.1,
  bed_target_temper: 55,
  chamber_temper: 31,
  cooling_fan_speed: "12",
  big_fan1_speed: "0",
  big_fan2_speed: "6",
  heatbreak_fan_speed: "15",
  spd_lvl: 2,
  spd_mag: 100,
  wifi_signal: "-45dBm",
  home_flag: 0x00800000 | 0x10,
  nozzle_diameter: "0.4",
  nozzle_type: "hardened_steel",
  lights_report: [
    { node: "chamber_light", mode: "on" },
    { node: "work_light", mode: "off" },
  ],
  ipcam: { rtsp_url: "disable", timelapse: "enable", ipcam_record: "enable" },
  xcam: { spaghetti_detector: true, first_layer_inspector: true, buildplate_marker_detector: false, print_halt: true, halt_print_sensitivity: "medium" },
  ams: {
    tray_now: "0",
    ams: [
      {
        id: "0",
        humidity: "4",
        temp: "24.1",
        tray: [
          { id: "0", tray_type: "PLA", tray_sub_brands: "PLA Basic", tray_color: "161616FF", remain: 64, tray_weight: "1000" },
          { id: "1", tray_type: "PLA", tray_sub_brands: "PLA Basic", tray_color: "FFFFFFFF", remain: 31 },
          { id: "2", tray_type: "PLA", tray_sub_brands: "", tray_color: "C0392BFF", remain: -1 },
          { id: "3" },
        ],
      },
    ],
  },
  vt_tray: { id: "254", tray_type: "", tray_color: "00000000", remain: 0 },
  hms: [{ attr: 50331904, code: 65543 }, { attr: 0x0c000300, code: 0x0003000b }],
  print_error: 0,
  _modules: [{ name: "ota", sw_ver: "01.08.02.00" }],
};

describe("merging partial reports (PARSEC-T-17.2)", () => {
  it("keeps what an update leaves out, and merges listed items by id", () => {
    const prev = { gcode_state: "RUNNING", mc_percent: 10, ams: { tray_now: "0", ams: [{ id: "0", humidity: "3", tray: [{ id: "0", remain: 70 }, { id: "1", remain: 30 }] }] } };
    const next = { mc_percent: 11, ams: { ams: [{ id: "0", tray: [{ id: "1", remain: 29 }] }] } };
    const m = mergeReport(prev, next) as typeof prev;
    expect(m.gcode_state).toBe("RUNNING");
    expect(m.mc_percent).toBe(11);
    expect(m.ams.tray_now).toBe("0");
    expect(m.ams.ams[0].humidity).toBe("3");
    expect(m.ams.ams[0].tray).toEqual([{ id: "0", remain: 70 }, { id: "1", remain: 29 }]);
  });
  it("replaces lists without ids, like the HMS list, and ignores nulls", () => {
    expect(mergeReport({ hms: [{ attr: 1, code: 2 }], x: 1 }, { hms: [], x: null })).toEqual({ hms: [], x: 1 });
  });
});

describe("reading an X1C report", () => {
  const t = parseTelemetry(x1c, familyPrefix("x1c", "00M09A350100456"));
  it("job, stage and speed", () => {
    expect(t.state).toBe("RUNNING");
    expect(t.stage).toEqual({ code: 0, label: "Printing", attention: false });
    expect(t.job).toMatchObject({ name: "parsec-freighter-X1C-0053-black", percent: 62, remainingMin: 72, layer: 148, layers: 240 });
    expect(t.job.startedAt).toBe(new Date(1764950400 * 1000).toISOString());
    expect(t.speed).toEqual({ level: 2, name: "Standard", percent: 100 });
  });
  it("temperatures (no chamber heater) and fans in tens of percent", () => {
    expect(t.temps).toEqual({ nozzle: { current: 220, target: 220 }, bed: { current: 55, target: 55 }, chamber: { current: 31, target: null } });
    expect(t.fans).toEqual({ part: 80, aux: 0, chamber: 40, heatbreak: 100 });
  });
  it("lights, door, wifi, nozzle, camera, AI detection, firmware", () => {
    expect(t.lights).toEqual({ chamber: true, work: "off" });
    expect(t.doorOpen).toBe(true);
    expect(t.wifiDbm).toBe(-45);
    expect(t.nozzle).toEqual({ diameter: 0.4, label: "0.4 mm hardened steel", material: "hardened_steel" });
    expect(t.camera).toEqual({ liveview: false, timelapse: true, recording: true });
    expect(t.detection).toEqual({ spaghetti: true, firstLayer: true, buildPlate: false, pausesPrint: true, sensitivity: "medium" });
    expect(t.firmware).toBe("01.08.02.00");
  });
  it("the AMS: colours, what's left, the slot in use, empty slots and the external spool", () => {
    expect(t.ams.active).toEqual({ unit: 0, slot: 0 });
    const [u] = t.ams.units;
    expect(u).toMatchObject({ id: 0, name: "AMS", humidityLevel: 4, humidity: null, temp: 24.1 });
    expect(u.trays[0]).toEqual({ slot: 0, empty: false, type: "PLA", brand: "PLA Basic", colour: "#161616", remain: 64, weight: 1000, active: true });
    expect(u.trays[2]).toMatchObject({ colour: "#C0392B", remain: null, weight: null, brand: null, active: false });
    expect(u.trays[3].empty).toBe(true);
    expect(t.ams.external?.empty).toBe(true);
  });
  it("HMS codes with Bambu's text, skipping the first-layer notice", () => {
    expect(t.hms).toHaveLength(1);
    expect(t.hms[0].code).toBe("0300_0100_0001_0007");
    expect(t.hms[0].severity).toBe("fatal");
    expect(t.hms[0].url).toBe("https://wiki.bambulab.com/en/x1/troubleshooting/hmscode/0300_0100_0001_0007");
    expect(t.hms[0].text).toMatch(/heatbed/i);
    expect(t.printError).toBeNull();
  });
});

describe("reading an H2S report (packed values in `device`)", () => {
  const t = parseTelemetry(h2s, familyPrefix("h2s"));
  it("unpacks current and target temperatures, chamber included", () => {
    expect(unpackTemp(18022675)).toEqual({ current: 275, target: 275 });
    expect(t.temps).toEqual({ nozzle: { current: 275, target: 275 }, bed: { current: 105, target: 105 }, chamber: { current: 60, target: 60 } });
  });
  it("fans from the airduct, nozzle from its type code, door from stat", () => {
    expect(t.fans.part).toBe(10);
    expect(t.fans.aux).toBe(0);
    expect(t.fans.heatbreak).toBe(100);
    expect(t.nozzle).toEqual({ diameter: 0.4, label: "0.4 mm hardened steel", material: "hardened_steel" });
    expect(typeof t.doorOpen).toBe("boolean");
  });
  it("names the AMS from the firmware list and reads its humidity in percent", () => {
    expect(t.ams.units[0]).toMatchObject({ name: "AMS 2 Pro", humidity: 36, humidityLevel: 1, temp: 42.7 });
    expect(t.ams.units[0].trays[0]).toMatchObject({ type: "ABS", colour: "#FFFFFF", remain: null, active: true });
    expect(t.ams.units[0].trays[1].empty).toBe(true);
    expect(t.lights.chamber).toBe(true);
    expect(t.camera.liveview).toBe(true);
    expect(t.firmware).toBe("01.01.00.00");
  });
});

describe("stages and errors", () => {
  it("drops the stage once a job has ended, and flags the ones that wait on you", () => {
    expect(parseTelemetry({ ...x1c, gcode_state: "FAILED", stg_cur: 34 }, "00M").stage).toBeNull();
    expect(parseTelemetry({ ...x1c, gcode_state: "PAUSE", stg_cur: 6 }, "00M").stage).toEqual({ code: 6, label: "Paused: filament ran out", attention: true });
    expect(parseTelemetry({ gcode_state: "RUNNING", stg_cur: 0, print_type: "idle" }, "00M").stage).toBeNull();
  });
  it("formats print errors and HMS codes", () => {
    expect(printErrorIssue(117473286, "00M")?.code).toBe("0700_8006");
    expect(printErrorIssue(0, "00M")).toBeNull();
    expect(hmsIssue(0x07002300, 0x00030001, "093")).toMatchObject({ code: "0700_2300_0003_0001", severity: "common" });
  });
  it("an empty report reads as nothing known", () => {
    const t = parseTelemetry({}, "00M");
    expect(t.state).toBeNull();
    expect(t.temps).toEqual({ nozzle: null, bed: null, chamber: null });
    expect(t.ams).toEqual({ units: [], external: null, active: null });
  });
});

describe("what real printers sent (R2D2 and Gonk, 5 Dec 2026)", () => {
  // The fields that differed from the docs, as the live X1C (current firmware) and H2S reported them.
  const x1cNow = {
    gcode_state: "RUNNING",
    stat: "47A180F0",
    home_flag: -1067072089,
    nozzle_type: "HX01",
    nozzle_diameter: "0.4",
    device: { ctc: { info: { temp: 39 }, state: 0 }, nozzle: { info: [{ id: 0, type: "HX01", diameter: 0.4 }] }, extruder: { info: [{ id: 0, temp: 14418140 }], state: 1 } },
    ams: { tray_now: "0", tray_exist_bits: "3", tray_is_bbl_bits: "0", ams: [{ id: "0", humidity: "3", humidity_raw: "24", temp: "35.9", tray: [{ id: "0", state: 9 }, { id: "1", state: 9 }, { id: "2", state: 0 }, { id: "3", state: 0 }] }] },
  };
  it("X1C: chamber from `device` without a heater, a standard-flow nozzle code, the door from home_flag", () => {
    const t = parseTelemetry(x1cNow, "00M");
    expect(t.temps.chamber).toEqual({ current: 39, target: null });
    expect(t.temps.nozzle).toEqual({ current: 220, target: 220 });
    expect(t.nozzle.label).toBe("0.4 mm hardened steel");
    expect(t.doorOpen).toBe(false);
  });
  it("X1C: spools without a tag are loaded, not empty", () => {
    const [u] = parseTelemetry(x1cNow, "00M").ams.units;
    expect(u.trays.map((x) => x.empty)).toEqual([false, false, true, true]);
    expect(u.trays[0]).toMatchObject({ type: null, colour: null, remain: null, active: true });
    expect(u).toMatchObject({ humidity: 24, humidityLevel: 3 });
  });
  it("H2S: a heated chamber that's off reads as off", () => {
    expect(parseTelemetry({ device: { ctc: { info: { temp: 30 } } } }, "093").temps.chamber).toEqual({ current: 30, target: 0 });
  });
  it("H2S: a job name sent twice shows once, and still finds its plate", () => {
    const doubled = "parsec-reindeer-for-mom-H2S-0001-beige_parsec-reindeer-for-mom-H2S-0001-beige";
    expect(jobName(doubled)).toBe("parsec-reindeer-for-mom-H2S-0001-beige");
    expect(jobName("Stackable Storage Bin")).toBe("Stackable Storage Bin");
    expect(jobRef(doubled, "h2s")).toEqual({ slug: "reindeer-for-mom", seq: 1 });
    expect(jobRef("parsec-trench-run-X1C-0042-black", "x1c")).toEqual({ slug: "trench-run", seq: 42 });
    expect(jobRef("parsec-X1C-0042-black.3mf", "x1c")).toEqual({ slug: null, seq: 42 });
    expect(jobRef("Stackable Storage Bin", "x1c")).toBeNull();
  });
  it("X1C: a Falcon job name (no slug) sent twice still finds its plate", () => {
    expect(jobRef("parsec-X1C-0007-black_parsec-X1C-0007-black", "x1c")).toEqual({ slug: null, seq: 7 });
    expect(jobRef("parsec-off-shoot-print-queue-H2S-0010-black_parsec-off-shoot-print-queue-H2S-0010-black", "h2s")).toEqual({ slug: "off-shoot-print-queue", seq: 10 });
  });
});
