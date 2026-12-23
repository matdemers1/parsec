import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate, sql } from "../src/db/index.ts";
import { diffFacts, facts, RawArchive, record, newRecorderState, sampleRow, shouldSample, summarize, summarizeJob, type SampleRow } from "../src/domain/history.ts";
import { cardKind, clockOffset, hms, nameClock, parseSliceInfo, printStem, reconcileJobs } from "../src/domain/printerArchive.ts";
import { buildChecks } from "../src/domain/stats.ts";
import { familyPrefix, parseTelemetry } from "../src/domain/telemetry.ts";
import { applyReport, recordJob, type Seen } from "../src/domain/watcher.ts";
import type { StatsJob, StatsPrinter } from "../src/shared/stats.ts";

const X1C_PREFIX = familyPrefix("x1c", "00M09A350100456");

/** An X1C report, flat layout, with an AMS of two spools. */
const report = (over: Record<string, unknown> = {}) => ({
  gcode_state: "RUNNING",
  subtask_name: "parsec-freighter-X1C-0053-black",
  task_id: "6255",
  gcode_file: "/data/Metadata/plate_1.gcode",
  print_type: "local",
  mc_percent: 40,
  mc_remaining_time: 72,
  layer_num: 100,
  total_layer_num: 240,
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
  wifi_signal: "-56dBm",
  home_flag: 0x100,
  printer: { print_time: 1339 },
  care: [{ id: "cr", info: "20631064" }],
  lights_report: [{ node: "chamber_light", mode: "on" }],
  ams: {
    tray_now: "0",
    tray_exist_bits: "3",
    ams: [
      {
        id: "0",
        humidity: "2",
        humidity_raw: "28",
        temp: "35.4",
        tray: [
          { id: "0", tray_type: "PLA", tray_sub_brands: "PLA Basic", tray_color: "161616FF", remain: 64, tray_weight: "1000", tray_uuid: "AAAA" },
          { id: "1", tray_type: "PLA", tray_sub_brands: "PLA Basic", tray_color: "FFFFFFFF", remain: 31, tray_weight: "1000", tray_uuid: "BBBB" },
          { id: "2" },
          { id: "3" },
        ],
      },
    ],
  },
  hms: [],
  print_error: 0,
  _modules: [{ name: "ota", sw_ver: "01.12.01.00" }],
  ...over,
});
const tele = (r: Record<string, unknown>) => parseTelemetry(r, X1C_PREFIX);

describe("the change log (PARSEC-T-20.1)", () => {
  it("logs a baseline on connecting, with the counters", () => {
    const r = report();
    const [e] = diffFacts(null, facts(r, tele(r)));
    expect(e.kind).toBe("connected");
    expect(e.detail).toMatchObject({ printHours: 1339, care: { cr: "20631064" }, firmware: { ota: "01.12.01.00" } });
    expect(Object.keys(e.detail.spools as object)).toEqual(["0.0", "0.1"]);
  });
  it("names what changed: state, stage, errors, filament, spools, speed, counters", () => {
    const a = report();
    const b = report({
      gcode_state: "PAUSE",
      stg_cur: 6,
      spd_lvl: 3,
      printer: { print_time: 1340 },
      hms: [{ attr: 50331904, code: 65543 }],
      ams: { ...(a.ams as object), tray_now: "1", ams: [{ ...(a.ams as { ams: object[] }).ams[0], tray: [{ id: "0" }, { id: "1", tray_type: "PLA", tray_color: "FFFFFFFF", remain: 30, tray_uuid: "BBBB" }, { id: "2", tray_type: "PETG", tray_color: "FF0000FF", remain: 100, tray_uuid: "CCCC" }, { id: "3" }] }], tray_exist_bits: "6" },
    });
    const kinds = diffFacts(facts(a, tele(a)), facts(b, tele(b))).map((e) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(["state", "stage", "hms_on", "tray", "spool_in", "spool_out", "speed", "print_hours"]));
    // Nothing changed: nothing logged.
    expect(diffFacts(facts(a, tele(a)), facts(a, tele(a)))).toEqual([]);
  });
  it("logs a job starting once, when the printer goes from idle to active", () => {
    const idle = report({ gcode_state: "IDLE" });
    const prep = report({ gcode_state: "PREPARE" });
    const run = report({ gcode_state: "RUNNING" });
    expect(diffFacts(facts(idle, tele(idle)), facts(prep, tele(prep))).map((e) => e.kind)).toContain("job_start");
    expect(diffFacts(facts(prep, tele(prep)), facts(run, tele(run))).map((e) => e.kind)).not.toContain("job_start");
  });
});

describe("readings (PARSEC-T-20.2)", () => {
  it("keeps every 10 s while printing, every minute idle, and on any change of state, stage or spool", () => {
    const r = report();
    const row = sampleRow(r, tele(r));
    expect(row).toMatchObject({ state: "RUNNING", nozzle: 220, bed: 55, chamber: 31, wifi_dbm: -56, tray_now: 0, layer: 100, layers: 240 });
    expect(row.ams[0]).toMatchObject({ id: 0, level: 2, humidity: 28, temp: 35.4, trays: [64, 31, null, null] });
    const prev = { at: 0, row };
    expect(shouldSample(prev, row, 5_000)).toBe(false);
    expect(shouldSample(prev, row, 10_000)).toBe(true);
    expect(shouldSample(prev, { ...row, stage: 4 }, 1_000)).toBe(true);
    const idle = { ...row, state: "IDLE" };
    expect(shouldSample({ at: 0, row: idle }, idle, 30_000)).toBe(false);
    expect(shouldSample({ at: 0, row: idle }, idle, 60_000)).toBe(true);
  });
  it("sums a job's pauses, stages, speeds and spool use from its readings", () => {
    const base: SampleRow = sampleRow(report(), tele(report()));
    const t0 = Date.UTC(2026, 11, 11, 10);
    const at = (s: number) => new Date(t0 + s * 1000);
    const samples = [
      { ...base, at: at(0), state: "PREPARE", stage: 2 },
      { ...base, at: at(300), state: "RUNNING", stage: 0 },
      { ...base, at: at(600), state: "PAUSE", stage: 6 },
      { ...base, at: at(900), state: "RUNNING", stage: 0, speed_level: 3 },
      { ...base, at: at(1200), state: "RUNNING", stage: 0, ams: [{ ...base.ams[0], trays: [60, 31, null, null] }] },
    ];
    const s = summarize(samples, [{ at: at(650), kind: "hms_on", detail: { code: "0300_0100_0001_0007", severity: "common", text: "x" } }, { at: at(700), kind: "tray", detail: { from: 0, to: 1 } }], at(0), at(1500));
    expect(s.prepareS).toBe(300);
    expect(s.pauseS).toBe(300);
    expect(s.pauses).toBe(1);
    expect(s.attentionS).toBe(300);
    expect(s.stages).toMatchObject({ "2": 300, "0": 900, "6": 300 });
    expect(s.speeds).toMatchObject({ "2": 1200, "3": 300 });
    expect(s.filamentSwaps).toBe(1);
    expect(s.hms.map((h) => h.code)).toEqual(["0300_0100_0001_0007"]);
    expect(s.trays["0.0"]).toEqual({ start: 64, end: 60 });
  });
});

describe("the card (PARSEC-T-20.3)", () => {
  it("knows its folders", () => {
    expect(cardKind("/foo_foo.gcode.3mf")).toBe("print");
    expect(cardKind("/timelapse/video_2024-11-28_07-42-13.mp4")).toBe("timelapse");
    expect(cardKind("/timelapse/thumbnail/video_2024-11-28_07-42-13.jpg")).toBe("timelapse_thumb");
    expect(cardKind("/ipcam/ipcam-record.2026-12-07_09-13-40.93.mp4")).toBe("recording");
    expect(cardKind("/ipcam/thumbnail/ipcam-record.2026-12-07_09-13-40.93.jpg")).toBe("recording_thumb");
    expect(cardKind("/verify_job")).toBe("other");
    expect(printStem("/parsec-reindeer-X1C-0005-red_parsec-reindeer-X1C-0005-red.gcode.3mf")).toBe("parsec-reindeer-X1C-0005-red");
    expect(printStem("/ITX-Fit-Test.gcode.3mf")).toBe("ITX-Fit-Test");
  });
  it("works out the printer's clock from its recordings (R2D2 runs 8 hours ahead of UTC)", () => {
    expect(nameClock("ipcam-record.2026-12-07_09-13-40.93.mp4")?.toISOString()).toBe("2026-12-07T09:13:40.000Z");
    const files = [
      { kind: "recording_thumb" as const, path: "/ipcam/thumbnail/ipcam-record.2026-12-07_09-13-40.93.jpg", modified_at: new Date("2026-12-07T01:13:41Z") },
      { kind: "recording_thumb" as const, path: "/ipcam/thumbnail/ipcam-record.2026-12-07_09-18-47.94.jpg", modified_at: new Date("2026-12-07T01:18:48Z") },
      { kind: "recording" as const, path: "/ipcam/ipcam-record.2026-12-07_09-13-40.93.mp4", modified_at: new Date("2026-12-07T01:18:44Z") },
    ];
    expect(clockOffset(files)).toBe(480);
    expect(clockOffset(files.filter((f) => f.kind === "recording"))).toBe(480);
    expect(clockOffset([])).toBeNull();
  });
  it("reads a print file's slice info and settings", () => {
    expect(hms("1h 41m 4s")).toBe(6064);
    expect(hms("2d 3h")).toBe(183600);
    const info = `<config><header><header_item key="X-BBL-Client-Version" value="02.04.00.70"/></header><plate>
      <metadata key="index" value="1"/><metadata key="printer_model_id" value="BL-P001"/><metadata key="prediction" value="6064"/>
      <metadata key="weight" value="94.82"/><metadata key="support_used" value="false"/>
      <object identify_id="72" name="Part &amp; 1" skipped="false" />
      <filament id="1" tray_info_idx="GFA00" type="PLA" color="#FFFFFF" used_m="31.29" used_g="94.82" />
      <warning msg="bed_temperature_too_high_than_filament" level="3" error_code ="1000C001"  /></plate></config>`;
    const m = parseSliceInfo(info, { layer_height: "0.28", filament_cost: ["24.99"], filament_settings_id: ["Bambu PLA Basic @BBL X1C"], enable_support: "0", sparse_infill_density: "10%" }, '<metadata name="Title">Ammo box</metadata>', "; total estimated time: 1h 41m 4s\n; total layer number: 29\n; max_z_height: 8.04", { bed_type: "textured_plate" });
    expect(m).toMatchObject({ plate: 1, predictionS: 6064, weightG: 94.82, slicer: "02.04.00.70", objects: ["Part & 1"], cost: 2.37, gcode: { layers: 29, totalS: 6064, maxZ: 8.04 } });
    expect(m.filaments[0]).toMatchObject({ type: "PLA", colour: "#FFFFFF", grams: 94.82, metres: 31.29, costPerKg: 24.99, profile: "Bambu PLA Basic @BBL X1C" });
    expect(m.settings).toMatchObject({ layerHeight: 0.28, supports: false, infill: "10%", bedType: "textured_plate" });
    expect(m.model.title).toBe("Ammo box");
  });
});

describe("raw messages (PARSEC-T-20.1)", () => {
  it("writes a line per message, a file per day, and gzips finished days", async () => {
    const dir = mkdtempSync(join(tmpdir(), "parsec-raw-"));
    const a = new RawArchive(dir);
    a.write(7, { print: { a: 1 } }, new Date("2026-12-09T10:00:00Z"));
    a.write(7, { print: { a: 2 } }, new Date("2026-12-09T10:00:01Z"));
    a.write(7, { print: { a: 3 } }, new Date("2026-12-10T00:00:01Z"));
    a.close();
    await new Promise((r) => setTimeout(r, 50));
    await a.compress(7);
    const gz = join(a.folder(7), "2026-12-09.ndjson.gz");
    expect(existsSync(gz)).toBe(true);
    const lines = gunzipSync(readFileSync(gz)).toString().trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.map((l) => l.m.print.a)).toEqual([1, 2]);
    expect(a.days(7).map((d) => d.day)).toEqual(["2026-12-09", "2026-12-10"]);
  });
});

const job = (over: Partial<StatsJob> = {}): StatsJob => ({
  id: 1,
  printerId: 1,
  name: "parsec-x-X1C-0001-black",
  source: "watcher",
  startedAt: "2026-12-08T10:00:00.000Z",
  endedAt: "2026-12-08T14:00:00.000Z",
  endedInferred: false,
  runningAt: "2026-12-08T10:10:00.000Z",
  result: "finished",
  printError: null,
  layers: 100,
  lastLayer: 100,
  lastPercent: 100,
  firstRemainingMin: 230,
  estSeconds: 14000,
  estGrams: 100,
  filaments: null,
  cost: null,
  energy: null,
  fileId: null,
  thumb: false,
  timelapseId: null,
  plate: { id: 10, seq: 1, slug: "x", project: "X", status: "done", planSeconds: 14400, planGrams: 100, filament: "Black", hex: "#000", pieces: 3, startedAt: "2026-12-08T10:00:00.000Z", doneAt: "2026-12-08T14:05:00.000Z", charged: 100 },
  summary: {},
  ...over,
});
const printer: StatsPrinter = {
  id: 1, name: "R2D2", model: "x1c", code: "x1c", printHours: 1339, printHoursAt: null, firmware: null, nozzle: null, care: {}, clockOffsetMin: 480, connected: true,
  watchedSince: "2026-12-05T23:00:00.000Z", storage: "card",
  cleaned: null,
  pace: null,
  archive: { files: 0, filesGone: 0, copied: 0, copiedBytes: 0, pending: 0, pendingBytes: 0, recordings: 0, recordingBytes: 0, rawDays: 0, rawBytes: 0, samples: 0, logEntries: 0, oldestTimelapse: null, lastSync: null },
};
const plate = (over: Partial<{ id: number; seq: number; doneAt: string }> = {}) => ({ id: 10, seq: 1, printerId: 1, doneAt: "2026-12-08T14:05:00.000Z", startedAt: null, seconds: 14400, grams: 100, pieces: 3, project: "X", slug: "x", filament: "Black", hex: "#000", jobId: 1, ...over });

describe("checks against Parsec's records (PARSEC-T-20.5)", () => {
  const kinds = (c: ReturnType<typeof buildChecks>) => c.map((x) => x.kind);
  it("a plate and its job that agree raise nothing", () => {
    expect(buildChecks({ jobs: [job()], plates: [plate()], printers: [printer], counters: [], unmatchedFiles: [] })).toEqual([]);
  });
  it("a plate checked off with no job finishing it, while watched", () => {
    expect(kinds(buildChecks({ jobs: [], plates: [plate()], printers: [printer], counters: [], unmatchedFiles: [] }))).toEqual(["done-without-job"]);
    // Before the printer was watched, there's nothing to compare.
    expect(buildChecks({ jobs: [], plates: [plate({ doneAt: "2026-11-20T00:00:00.000Z" })], printers: [printer], counters: [], unmatchedFiles: [] })).toEqual([]);
  });
  it("the printer finished a plate Parsec hasn't marked done", () => {
    const j = job({ plate: { ...job().plate!, status: "printing", doneAt: null } });
    expect(kinds(buildChecks({ jobs: [j], plates: [], printers: [printer], counters: [], unmatchedFiles: [] }))).toContain("finished-not-done");
  });
  it("times, plans and grams that are well off", () => {
    const j = job({ endedAt: "2026-12-08T20:00:00.000Z", estGrams: 140, plate: { ...job().plate!, doneAt: "2026-12-08T21:30:00.000Z", planSeconds: 3600 * 4.5 / 1.5 } });
    expect(kinds(buildChecks({ jobs: [j], plates: [], printers: [printer], counters: [], unmatchedFiles: [] }))).toEqual(expect.arrayContaining(["time-mismatch", "plan-off", "grams-off", "charge-off"]));
  });
  it("prints outside Parsec, and the printer's hour counter against Parsec's jobs", () => {
    const outside = job({ id: 2, name: "benchy", plate: null });
    const c = buildChecks({
      jobs: [job(), outside],
      plates: [plate()],
      printers: [printer],
      counters: [
        { printerId: 1, at: "2026-12-08T09:00:00.000Z", printHours: 1330 },
        { printerId: 1, at: "2026-12-08T15:00:00.000Z", printHours: 1338 },
      ],
      unmatchedFiles: [{ printerId: 1, path: "/thing.gcode.3mf", at: "2026-12-09T00:00:00.000Z" }],
      now: Date.parse("2026-12-09T00:00:00Z"),
    });
    expect(kinds(c)).toEqual(expect.arrayContaining(["outside-parsec", "hour-counter", "file-not-printed"]));
    // Two 4-hour jobs inside the window: 7.8 h seen against 8 counted is within rounding.
    expect(c.find((x) => x.kind === "hour-counter")?.severity).toBe("info");
  });
});

describe("recording and rebuilding history in the database (PARSEC-P-20)", () => {
  let printerId = 0;
  beforeAll(async () => {
    await sql.unsafe("drop schema if exists public cascade; create schema public;");
    await migrate();
    const [u] = await sql<{ id: string }[]>`insert into users (email) values ('owner@parsec.test') returning id`;
    const [p] = await sql<{ id: number }[]>`insert into printers (owner_id, code, name, model, bed_x, bed_y, bed_z) values (${u.id}, 'x1c-h', 'R2D2', 'x1c', 256, 256, 250) returning id`;
    printerId = p.id;
  });
  afterAll(async () => {
    await sql.end();
  });

  it("records a job, its readings and log, and summarises it when it ends", async () => {
    const st = newRecorderState();
    let seen: Seen = { state: null, job: null, plateId: null };
    const t0 = Date.parse("2026-12-10T10:00:00Z");
    const steps: [number, Record<string, unknown>][] = [
      [0, report({ gcode_state: "IDLE", subtask_name: "" })],
      [60_000, report({ gcode_state: "PREPARE", subtask_name: "benchy", stg_cur: 2 })],
      [360_000, report({ gcode_state: "RUNNING", subtask_name: "benchy", stg_cur: 0, mc_remaining_time: 30 })],
      [900_000, report({ gcode_state: "RUNNING", subtask_name: "benchy", stg_cur: 0, layer_num: 200 })],
      [2_400_000, report({ gcode_state: "FINISH", subtask_name: "benchy", printer: { print_time: 1340 } })],
    ];
    for (const [dt, r] of steps) {
      seen = await applyReport(sql, printerId, seen, r, () => {});
      await record(sql, printerId, st, r, tele(r), seen.jobId ?? null, t0 + dt);
    }
    const [j] = await sql`select * from printer_jobs where printer_id = ${printerId}`;
    expect(j).toMatchObject({ name: "benchy", result: "finished", task_id: "6255", print_type: "local", layers: 240, last_layer: 200, first_remaining_min: 30 });
    expect(j.running_at.getTime()).toBe(t0 + 360_000);
    const kinds = (await sql<{ kind: string }[]>`select kind from printer_log where printer_id = ${printerId} order by id`).map((r) => r.kind);
    expect(kinds).toEqual(expect.arrayContaining(["connected", "state", "job_start", "stage", "print_hours"]));
    const n = (await sql`select count(*)::int as n from printer_samples where printer_id = ${printerId} and job_id = ${j.id}`)[0].n;
    expect(n).toBeGreaterThanOrEqual(3);
    // The real end time is now(); summarise over the readings' own window.
    await sql`update printer_jobs set started_at = ${new Date(t0 + 60_000)}, ended_at = ${new Date(t0 + 2_400_000)} where id = ${j.id}`;
    const s = await summarizeJob(sql, j.id);
    expect(s?.prepareS).toBe(300);
    expect(s?.samples).toBeGreaterThanOrEqual(3);
  });

  it("rebuilds earlier prints from the card's timelapses and print files, and ties the watcher's jobs to their files", async () => {
    // Watched from 2026-12-10 (the job above). A timelapse and a print file from before; a print file for the watched job.
    await sql`insert into printer_files (printer_id, path, kind, bytes, modified_at, named_at, meta) values
      (${printerId}, '/old_old.gcode.3mf', 'print', 100, '2026-09-16T13:40:00Z', null, ${sql.json({ predictionS: 7200, weightG: 50, filaments: [{ type: "PLA", colour: "#FFF", grams: 50, metres: 16 }], cost: 1.25, gcode: {} } as never)}),
      (${printerId}, '/timelapse/video_2026-09-16_21-49-49.mp4', 'timelapse', 100, '2026-09-17T09:15:00Z', '2026-09-16T13:49:49Z', null),
      (${printerId}, '/lonely.gcode.3mf', 'print', 100, '2026-08-01T12:00:00Z', null, ${sql.json({ predictionS: 3600, weightG: 20, filaments: [], cost: null, gcode: {} } as never)}),
      (${printerId}, '/benchy.gcode.3mf', 'print', 100, '2026-12-10T09:59:00Z', null, ${sql.json({ predictionS: 2000, weightG: 12, filaments: [], cost: 0.3, gcode: {} } as never)})`;
    const r = await reconcileJobs(sql, printerId);
    expect(r).toMatchObject({ linkedFiles: 1, fromTimelapses: 1, fromCard: 1 });
    const jobs = await sql`select name, source, started_at, ended_at, est_seconds, est_grams, cost from printer_jobs where printer_id = ${printerId} order by started_at`;
    expect(jobs.map((j) => [j.name, j.source])).toEqual([
      ["lonely", "card"],
      ["old", "timelapse"],
      ["benchy", "watcher"],
    ]);
    expect(jobs[1]).toMatchObject({ est_seconds: 7200, est_grams: 50, cost: 1.25 });
    expect(jobs[1].ended_at.toISOString()).toBe("2026-09-17T09:15:00.000Z");
    expect(jobs[2]).toMatchObject({ est_seconds: 2000, cost: 0.3 });
    // Again: nothing new.
    expect(await reconcileJobs(sql, printerId)).toMatchObject({ linkedFiles: 0, fromTimelapses: 0, fromCard: 0 });
  });

  it("gives a card print its end once its file has been read", async () => {
    await sql`insert into printer_files (printer_id, path, kind, bytes, modified_at, named_at, meta) values
      (${printerId}, '/unread.gcode.3mf', 'print', 100, '2026-07-01T12:00:00Z', null, null)`;
    await reconcileJobs(sql, printerId);
    const [before] = await sql`select id, ended_at, est_seconds from printer_jobs where printer_id = ${printerId} and name = 'unread'`;
    expect(before).toMatchObject({ ended_at: null, est_seconds: null });
    await sql`update printer_files set meta = ${sql.json({ predictionS: 5400, weightG: 30, filaments: [], cost: 0.75, gcode: {} } as never)} where printer_id = ${printerId} and path = '/unread.gcode.3mf'`;
    await reconcileJobs(sql, printerId);
    const [after] = await sql`select ended_at, est_seconds, cost from printer_jobs where id = ${before.id}`;
    expect(after).toMatchObject({ est_seconds: 5400, cost: 0.75 });
    expect(after.ended_at.toISOString()).toBe("2026-07-01T13:30:00.000Z");
  });

  it("never takes a card print with no end for the one the printer is on", async () => {
    await sql`insert into printer_jobs (printer_id, name, source, started_at, result, ended_inferred) values (${printerId}, 'from-card', 'card', '2025-01-01T00:00:00Z', 'unknown', true)`;
    const seen = { state: "RUNNING", job: "new-print", plateId: null } as unknown as Seen;
    const { open } = await recordJob(sql, printerId, { state: "IDLE", job: null, plateId: null } as unknown as Seen, seen, null);
    const [card] = await sql`select ended_at from printer_jobs where printer_id = ${printerId} and name = 'from-card'`;
    expect(card.ended_at).toBeNull();
    const [row] = await sql`select source, name from printer_jobs where id = ${open}`;
    expect(row).toMatchObject({ source: "watcher", name: "new-print" });
  });
});
