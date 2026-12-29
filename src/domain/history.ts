import { createReadStream, createWriteStream, mkdirSync, readdirSync, statSync, unlinkSync, type WriteStream } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import type { Sql } from "../db/index.ts";
import type { Telemetry } from "../shared/telemetry.ts";
import type { JobSummary } from "../shared/stats.ts";
import { measureEnergy } from "./power.ts";
import { scrubMessage } from "./rawScrub.ts";
export type { JobSummary };

/**
 * Printer history (PARSEC-P-20): everything a watched printer says, kept three ways.
 *
 * 1. Every message as it arrived, one JSON line each, in a file per printer per day under the data dir
 *    (printer-history/<id>/raw/2026-12-11.ndjson; gzipped once the day is over). Nothing is dropped or summarised,
 *    but access codes, camera keys and the signature on file links are taken out first (rawScrub.ts).
 * 2. Readings over time (printer_samples): temperatures, fans, speed, progress, Wi-Fi, AMS humidity and spools, every
 *    10 s while a job runs, every minute otherwise, and whenever the state, stage or active spool changes.
 * 3. Changes worth naming (printer_log): state and stage, errors appearing and clearing, spools in and out, filament
 *    swaps, speed, lights, door, firmware, the printer's lifetime counters, its card, camera and detection settings.
 *
 * Jobs (printer_jobs) get their details as they run and a summary when they end (summarizeJob).
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
};
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);

export const ACTIVE_STATES = new Set(["PREPARE", "SLICING", "RUNNING", "PAUSE"]);
export const SAMPLE_ACTIVE_MS = 10_000;
export const SAMPLE_IDLE_MS = 60_000;

/** What the change log compares between two reports. Built from the parsed telemetry and the raw report. */
export interface Facts {
  state: string | null;
  stage: { code: number; label: string; attention: boolean } | null;
  hms: Map<string, { severity: string; text: string | null }>;
  printError: { code: string; text: string | null } | null;
  /** ams*4+slot, 254 external, 255 none. */
  trayNow: number | null;
  /** "unit.slot" (or "ext") → the spool in it. */
  spools: Map<string, { type: string | null; colour: string | null; brand: string | null; uuid: string | null; weight: number | null }>;
  speed: number | null;
  lights: { chamber: boolean | null; work: string | null };
  door: boolean | null;
  /** Module name → firmware version (printer, AMS units, toolhead…). */
  firmware: Map<string, string>;
  /** The printer's lifetime print time, as it reports it (`printer.print_time`). */
  printHours: number | null;
  /** Maintenance counters (`care`), id → raw value. */
  care: Map<string, string>;
  nozzle: string | null;
  storage: string | null;
  bedType: string | null;
  camera: { timelapse: boolean | null; recording: boolean | null };
  detection: string;
  /** AMS unit → minutes of drying left, for units drying. */
  drying: Map<string, number>;
  /** Job identity, for the log of what started. */
  job: { name: string | null; taskId: string | null; file: string | null; type: string | null };
}

export function facts(report: Obj, t: Telemetry): Facts {
  const hms = new Map(t.hms.map((h) => [h.code, { severity: h.severity, text: h.text }]));
  const spools = new Map<string, Facts["spools"] extends Map<string, infer V> ? V : never>();
  const amsRoot = isObj(report.ams) ? report.ams : {};
  const rawUnits = (Array.isArray(amsRoot.ams) ? amsRoot.ams : []) as Obj[];
  const drying = new Map<string, number>();
  for (const u of t.ams.units) {
    const raw = rawUnits.find((r) => num(r.id) === u.id);
    const dry = num(raw?.dry_time);
    if (dry && dry > 0) drying.set(String(u.id), dry);
    for (const tr of u.trays) {
      if (tr.empty) continue;
      const rawTray = ((Array.isArray(raw?.tray) ? raw.tray : []) as Obj[]).find((x) => num(x.id) === tr.slot);
      const uuid = str(rawTray?.tray_uuid);
      spools.set(`${u.id}.${tr.slot}`, { type: tr.type, colour: tr.colour, brand: tr.brand, uuid: uuid && !/^0+$/.test(uuid) ? uuid : null, weight: tr.weight });
    }
  }
  if (t.ams.external && !t.ams.external.empty) spools.set("ext", { type: t.ams.external.type, colour: t.ams.external.colour, brand: t.ams.external.brand, uuid: null, weight: t.ams.external.weight });
  const firmware = new Map<string, string>();
  for (const m of (Array.isArray(report._modules) ? report._modules : []) as Obj[]) {
    const name = str(m.name);
    const ver = str(m.sw_ver);
    if (name && ver) firmware.set(name, ver);
  }
  const care = new Map<string, string>();
  for (const c of (Array.isArray(report.care) ? report.care : []) as Obj[]) if (str(c.id)) care.set(String(c.id), String(c.info ?? ""));
  const printer = isObj(report.printer) ? report.printer : {};
  const pe = t.printError;
  return {
    state: t.state,
    stage: t.stage,
    hms,
    printError: pe ? { code: pe.code, text: pe.text } : null,
    trayNow: num(amsRoot.tray_now),
    spools,
    speed: t.speed?.level ?? null,
    lights: { chamber: t.lights.chamber, work: t.lights.work },
    door: t.doorOpen,
    firmware,
    printHours: num(printer.print_time),
    care,
    nozzle: t.nozzle.label,
    storage: t.storage,
    bedType: str(report.bed_type),
    camera: { timelapse: t.camera.timelapse, recording: t.camera.recording },
    detection: JSON.stringify(t.detection),
    drying,
    job: { name: t.job.name, taskId: str(report.task_id), file: str(report.gcode_file), type: str(report.print_type) },
  };
}

export interface LogEntry {
  kind: string;
  detail: Record<string, unknown>;
}

const mapDiff = <V>(a: Map<string, V>, b: Map<string, V>, same: (x: V, y: V) => boolean) => {
  const added: [string, V][] = [];
  const removed: [string, V][] = [];
  const changed: [string, V, V][] = [];
  for (const [k, v] of b) {
    const o = a.get(k);
    if (o === undefined) added.push([k, v]);
    else if (!same(o, v)) changed.push([k, o, v]);
  }
  for (const [k, v] of a) if (!b.has(k)) removed.push([k, v]);
  return { added, removed, changed };
};

/**
 * What changed between two reports, as log entries. `prev` null is the first report after connecting: one
 * `connected` entry carries the baseline (counters, firmware, nozzle, spools), so every connection is a reading.
 */
export function diffFacts(prev: Facts | null, next: Facts): LogEntry[] {
  if (!prev)
    return [
      {
        kind: "connected",
        detail: {
          state: next.state,
          printHours: next.printHours,
          care: Object.fromEntries(next.care),
          firmware: Object.fromEntries(next.firmware),
          nozzle: next.nozzle,
          storage: next.storage,
          spools: Object.fromEntries(next.spools),
          hms: [...next.hms.keys()],
        },
      },
    ];
  const out: LogEntry[] = [];
  const add = (kind: string, detail: Record<string, unknown>) => out.push({ kind, detail });
  if (prev.state !== next.state) add("state", { from: prev.state, to: next.state, job: next.job.name });
  if (prev.state !== next.state && next.state && ACTIVE_STATES.has(next.state) && !(prev.state && ACTIVE_STATES.has(prev.state)))
    add("job_start", { name: next.job.name, taskId: next.job.taskId, file: next.job.file, type: next.job.type });
  if ((prev.stage?.code ?? null) !== (next.stage?.code ?? null)) add("stage", { from: prev.stage?.code ?? null, to: next.stage?.code ?? null, label: next.stage?.label ?? null, attention: next.stage?.attention ?? false });
  const hms = mapDiff(prev.hms, next.hms, () => true);
  for (const [code, h] of hms.added) add("hms_on", { code, ...h });
  for (const [code, h] of hms.removed) add("hms_off", { code, ...h });
  if ((prev.printError?.code ?? null) !== (next.printError?.code ?? null)) add("print_error", { code: next.printError?.code ?? null, text: next.printError?.text ?? null, cleared: !next.printError });
  if (prev.trayNow !== next.trayNow) add("tray", { from: prev.trayNow, to: next.trayNow, spool: next.trayNow === null ? null : (next.spools.get(trayKey(next.trayNow)) ?? null) });
  const sp = mapDiff(prev.spools, next.spools, (a, b) => a.uuid === b.uuid && a.type === b.type && a.colour === b.colour);
  for (const [slot, s] of sp.added) add("spool_in", { slot, ...s });
  for (const [slot, s] of sp.removed) add("spool_out", { slot, ...s });
  for (const [slot, a, b] of sp.changed) add("spool_swap", { slot, from: a, to: b });
  if (prev.speed !== next.speed && next.speed !== null) add("speed", { from: prev.speed, to: next.speed });
  if (prev.lights.chamber !== next.lights.chamber && next.lights.chamber !== null) add("light", { node: "chamber", on: next.lights.chamber });
  if (prev.lights.work !== next.lights.work && next.lights.work !== null) add("light", { node: "work", mode: next.lights.work });
  if (prev.door !== next.door && next.door !== null) add("door", { open: next.door });
  for (const [mod, a, b] of mapDiff(prev.firmware, next.firmware, (a, b) => a === b).changed) add("firmware", { module: mod, from: a, to: b });
  for (const [mod, v] of mapDiff(prev.firmware, next.firmware, (a, b) => a === b).added) if (prev.firmware.size) add("firmware", { module: mod, from: null, to: v });
  if (next.printHours !== null && prev.printHours !== next.printHours) add("print_hours", { from: prev.printHours, to: next.printHours });
  for (const [id, a, b] of mapDiff(prev.care, next.care, (a, b) => a === b).changed) add("care", { id, from: a, to: b });
  if (prev.nozzle !== next.nozzle && next.nozzle !== null) add("nozzle", { from: prev.nozzle, to: next.nozzle });
  if (prev.storage !== next.storage && next.storage !== null) add("storage", { from: prev.storage, to: next.storage });
  if (prev.bedType !== next.bedType && next.bedType !== null) add("bed_type", { from: prev.bedType, to: next.bedType });
  if (prev.camera.timelapse !== next.camera.timelapse && next.camera.timelapse !== null) add("camera", { timelapse: next.camera.timelapse });
  if (prev.camera.recording !== next.camera.recording && next.camera.recording !== null) add("camera", { recording: next.camera.recording });
  if (prev.detection !== next.detection) add("detection", JSON.parse(next.detection));
  for (const [unit, mins] of next.drying) if (!prev.drying.has(unit)) add("ams_drying", { unit, minutes: mins });
  for (const [unit] of prev.drying) if (!next.drying.has(unit)) add("ams_drying_done", { unit });
  return out;
}

const trayKey = (n: number) => (n === 254 ? "ext" : n >= 128 ? `${n}.0` : `${Math.floor(n / 4)}.${n % 4}`);

export interface SampleRow {
  state: string | null;
  stage: number | null;
  percent: number | null;
  remaining_min: number | null;
  layer: number | null;
  layers: number | null;
  nozzle: number | null;
  nozzle_target: number | null;
  bed: number | null;
  bed_target: number | null;
  chamber: number | null;
  chamber_target: number | null;
  fan_part: number | null;
  fan_aux: number | null;
  fan_chamber: number | null;
  fan_heatbreak: number | null;
  speed_level: number | null;
  speed_pct: number | null;
  wifi_dbm: number | null;
  tray_now: number | null;
  door_open: boolean | null;
  ams: { id: number; level: number | null; humidity: number | null; temp: number | null; trays: (number | null)[] }[];
}

export function sampleRow(report: Obj, t: Telemetry): SampleRow {
  const amsRoot = isObj(report.ams) ? report.ams : {};
  const active = !!t.state && ACTIVE_STATES.has(t.state);
  return {
    state: t.state,
    stage: t.stage?.code ?? null,
    percent: active ? t.job.percent : null,
    remaining_min: active ? t.job.remainingMin : null,
    layer: active ? t.job.layer : null,
    layers: active ? t.job.layers : null,
    nozzle: t.temps.nozzle?.current ?? null,
    nozzle_target: t.temps.nozzle?.target ?? null,
    bed: t.temps.bed?.current ?? null,
    bed_target: t.temps.bed?.target ?? null,
    chamber: t.temps.chamber?.current ?? null,
    chamber_target: t.temps.chamber?.target ?? null,
    fan_part: t.fans.part,
    fan_aux: t.fans.aux,
    fan_chamber: t.fans.chamber,
    fan_heatbreak: t.fans.heatbreak,
    speed_level: t.speed?.level ?? null,
    speed_pct: t.speed?.percent ?? null,
    wifi_dbm: t.wifiDbm,
    tray_now: num(amsRoot.tray_now),
    door_open: t.doorOpen,
    ams: t.ams.units.map((u) => ({ id: u.id, level: u.humidityLevel, humidity: u.humidity, temp: u.temp, trays: u.trays.map((tr) => (tr.empty ? null : tr.remain)) })),
  };
}

/** When to keep a reading: on a change of state, stage or spool, or once the interval for the state has passed. */
export function shouldSample(prev: { at: number; row: SampleRow } | null, row: SampleRow, now: number): boolean {
  if (!prev) return true;
  if (prev.row.state !== row.state || prev.row.stage !== row.stage || prev.row.tray_now !== row.tray_now) return true;
  const active = !!row.state && ACTIVE_STATES.has(row.state);
  return now - prev.at >= (active ? SAMPLE_ACTIVE_MS : SAMPLE_IDLE_MS);
}

/** The raw message files: one per printer per day, gzipped once the day is over. */
export class RawArchive {
  private streams = new Map<number, { day: string; ws: WriteStream }>();
  constructor(private dir: string) {}

  folder(printerId: number) {
    return join(this.dir, String(printerId), "raw");
  }

  write(printerId: number, msg: unknown, at = new Date()) {
    const day = at.toISOString().slice(0, 10);
    let s = this.streams.get(printerId);
    if (s && s.day !== day) {
      s.ws.end();
      this.streams.delete(printerId);
      s = undefined;
      void this.compress(printerId);
    }
    if (!s) {
      const folder = this.folder(printerId);
      mkdirSync(folder, { recursive: true });
      s = { day, ws: createWriteStream(join(folder, `${day}.ndjson`), { flags: "a" }) };
      s.ws.on("error", () => this.streams.delete(printerId));
      this.streams.set(printerId, s);
    }
    s.ws.write(`${JSON.stringify({ t: at.toISOString(), m: scrubMessage(msg) })}\n`);
  }

  /** Gzip every finished day's file for a printer (not today's). */
  async compress(printerId: number) {
    const folder = this.folder(printerId);
    let names: string[];
    try {
      names = readdirSync(folder);
    } catch {
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    for (const n of names) {
      if (!/^\d{4}-\d{2}-\d{2}\.ndjson$/.test(n) || n.startsWith(today)) continue;
      const from = join(folder, n);
      try {
        await pipeline(createReadStream(from), createGzip({ level: 9 }), createWriteStream(`${from}.gz`));
        unlinkSync(from);
      } catch {
        /* next time */
      }
    }
  }

  /** Every day on file for a printer, with its size. */
  days(printerId: number): { day: string; bytes: number; gz: boolean }[] {
    try {
      return readdirSync(this.folder(printerId))
        .map((n) => /^(\d{4}-\d{2}-\d{2})\.ndjson(\.gz)?$/.exec(n))
        .filter((m): m is RegExpExecArray => !!m)
        .map((m) => ({ day: m[1], gz: !!m[2], bytes: statSync(join(this.folder(printerId), m[0])).size }))
        .sort((a, b) => a.day.localeCompare(b.day));
    } catch {
      return [];
    }
  }

  close() {
    for (const s of this.streams.values()) s.ws.end();
    this.streams.clear();
  }
}

/**
 * Per-printer recorder state, kept by the watcher beside its connection. `record` is called for every merged report,
 * in order; it decides what to keep.
 */
export interface RecorderState {
  facts: Facts | null;
  sample: { at: number; row: SampleRow } | null;
}
export const newRecorderState = (): RecorderState => ({ facts: null, sample: null });

export async function record(sql: Sql, printerId: number, st: RecorderState, report: Obj, t: Telemetry, jobId: number | null, now = Date.now()) {
  const f = facts(report, t);
  const entries = diffFacts(st.facts, f);
  st.facts = f;
  const at = new Date(now);
  for (const e of entries) await sql`insert into printer_log (printer_id, at, job_id, kind, detail) values (${printerId}, ${at}, ${jobId}, ${e.kind}, ${sql.json(e.detail as never)})`;
  const row = sampleRow(report, t);
  if (shouldSample(st.sample, row, now)) {
    st.sample = { at: now, row };
    await sql`insert into printer_samples ${sql({ printer_id: printerId, at, job_id: jobId, ...row, ams: sql.json(row.ams as never) } as never)} on conflict do nothing`;
    // The open job's progress, as of this reading.
    if (jobId && row.state && ACTIVE_STATES.has(row.state)) {
      const running = row.state === "RUNNING";
      await sql`update printer_jobs set
          last_layer = greatest(coalesce(last_layer, 0), ${row.layer ?? 0}), last_percent = greatest(coalesce(last_percent, 0), ${row.percent ?? 0}),
          layers = coalesce(${row.layers || null}, layers),
          running_at = case when running_at is null and ${running} then ${at}::timestamptz else running_at end,
          first_remaining_min = case when first_remaining_min is null and ${running} and ${row.remaining_min ?? 0} > 0 then ${row.remaining_min} else first_remaining_min end
        where id = ${jobId} and ended_at is null`;
    }
  }
}

/** A job's summary, worked out from its readings and log when it ends (and again on demand). */
export async function summarizeJob(sql: Sql, jobId: number) {
  const [job] = await sql<{ id: number; printer_id: number; started_at: Date; ended_at: Date | null; running_at: Date | null; model: string }[]>`
    select j.id, j.printer_id, j.started_at, j.ended_at, j.running_at, p.model from printer_jobs j join printers p on p.id = j.printer_id where j.id = ${jobId}`;
  if (!job) return null;
  const end = job.ended_at ?? new Date();
  const samples = await sql<(SampleRow & { at: Date })[]>`
    select * from printer_samples where printer_id = ${job.printer_id} and at >= ${job.started_at} and at <= ${end} order by at`;
  const log = await sql<{ at: Date; kind: string; detail: Record<string, unknown> }[]>`
    select at, kind, detail from printer_log where printer_id = ${job.printer_id} and at >= ${job.started_at} and at <= ${end} order by at`;
  const summary = summarize(samples, log, job.started_at, end);
  summary.energy = measureEnergy(samples, job.started_at, end, job.model);
  await sql`update printer_jobs set summary = ${sql.json(summary as never)} where id = ${jobId}`;
  return summary;
}


export function summarize(samples: (SampleRow & { at: Date })[], log: { at: Date; kind: string; detail: Record<string, unknown> }[], start: Date, end: Date): JobSummary {
  const stages: Record<string, number> = {};
  const speeds: Record<string, number> = {};
  let pauseS = 0;
  let pauses = 0;
  let attentionS = 0;
  let doorOpenS = 0;
  let firstRunning: number | null = null;
  const ATTENTION = new Set([5, 6, 16, 17, 20, 21, 23, 26, 27, 28, 30, 32, 33, 34, 35]);
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const t0 = s.at.getTime();
    const t1 = i + 1 < samples.length ? samples[i + 1].at.getTime() : end.getTime();
    // A gap longer than 5 minutes is the watcher being away, not the printer in this state.
    const dt = Math.max(0, Math.min(t1 - t0, 5 * 60_000)) / 1000;
    if (s.stage !== null) stages[s.stage] = (stages[s.stage] ?? 0) + dt;
    if (s.speed_level !== null) speeds[s.speed_level] = (speeds[s.speed_level] ?? 0) + dt;
    if (s.state === "PAUSE") {
      pauseS += dt;
      if (i === 0 || samples[i - 1].state !== "PAUSE") pauses++;
    }
    if (s.stage !== null && ATTENTION.has(s.stage)) attentionS += dt;
    if (s.door_open) doorOpenS += dt;
    if (firstRunning === null && s.state === "RUNNING" && (s.stage === 0 || s.stage === null)) firstRunning = t0;
  }
  const vals = (k: keyof SampleRow) => samples.map((s) => s[k]).filter((v): v is number => typeof v === "number");
  const max = (k: keyof SampleRow) => (vals(k).length ? Math.max(...vals(k)) : null);
  const avg = (k: keyof SampleRow) => (vals(k).length ? Math.round((vals(k).reduce((a, b) => a + b, 0) / vals(k).length) * 10) / 10 : null);
  const first = samples[0];
  const last = samples[samples.length - 1];
  const ams = (first?.ams ?? []).map((u) => {
    const e = last?.ams?.find((x) => x.id === u.id);
    return { id: u.id, levelStart: u.level, levelEnd: e?.level ?? null, humidityStart: u.humidity, humidityEnd: e?.humidity ?? null };
  });
  const trays: JobSummary["trays"] = {};
  for (const u of first?.ams ?? []) {
    const e = last?.ams?.find((x) => x.id === u.id);
    u.trays.forEach((r, slot) => {
      if (r === null && (e?.trays[slot] ?? null) === null) return;
      trays[`${u.id}.${slot}`] = { start: r, end: e?.trays[slot] ?? null };
    });
  }
  const hms = new Map<string, { code: string; severity: string; text: string | null }>();
  for (const l of log) if (l.kind === "hms_on") hms.set(String(l.detail.code), { code: String(l.detail.code), severity: String(l.detail.severity ?? ""), text: (l.detail.text as string) ?? null });
  return {
    samples: samples.length,
    prepareS: firstRunning !== null ? Math.round((firstRunning - start.getTime()) / 1000) : null,
    pauseS: Math.round(pauseS),
    pauses,
    attentionS: Math.round(attentionS),
    stages: Object.fromEntries(Object.entries(stages).map(([k, v]) => [k, Math.round(v)])),
    speeds: Object.fromEntries(Object.entries(speeds).map(([k, v]) => [k, Math.round(v)])),
    filamentSwaps: log.filter((l) => l.kind === "tray" && l.detail.from !== null && l.detail.to !== null && l.detail.from !== 255 && l.detail.to !== 255).length,
    hms: [...hms.values()],
    printErrors: [...new Set(log.filter((l) => l.kind === "print_error" && l.detail.code).map((l) => String(l.detail.code)))],
    temps: { nozzleMax: max("nozzle"), bedMax: max("bed"), chamberMax: max("chamber"), chamberAvg: avg("chamber") },
    wifi: { min: vals("wifi_dbm").length ? Math.min(...vals("wifi_dbm")) : null, avg: avg("wifi_dbm") },
    ams,
    trays,
    doorOpenS: Math.round(doorOpenS),
  };
}
