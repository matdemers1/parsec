import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import mqtt, { type MqttClient } from "mqtt";
import { decryptSecret } from "../auth/totp.ts";
import type { Sql } from "../db/index.ts";
import { ConflictError, plateAction, type PlateRow, finishRun, startRun } from "./service.ts";
import { familyPrefix, jobName, mergeReport, parseTelemetry } from "./telemetry.ts";
import { alertsFor, type AlertState } from "./alerts.ts";
import { newRecorderState, record, summarizeJob, type RawArchive, type RecorderState } from "./history.ts";
import { syncCardSoon } from "./printerArchive.ts";
import { diag, Throttle } from "./diag.ts";
import { hostsFor, maskEmail, type Region } from "../bambu/cloud.ts";
import { config } from "../config.ts";
import { capabilities, edition } from "../edition.ts";
import { notifyUser } from "./alerts.ts";
import { accessToken, markNeedsSignIn } from "./bambuAccounts.ts";
import { relayHub } from "./relay.ts";
import { askForEverything, backoffMs, connectPrinter, isLanHost, lanError, peerFingerprint } from "../lan/bambu.ts";
import { BRAND } from "../brand.ts";

/**
 * Printer watching over the LAN (PARSEC-T-9.1, PARSEC-T-9.2). A Bambu printer in LAN mode (with Developer Mode on, on
 * current firmware) runs an MQTT broker on port 8883: user `bblp`, password its access code, a self-signed certificate.
 * It reports on `device/<serial>/report`; the `print` object carries `gcode_state` (IDLE, PREPARE, RUNNING, PAUSE,
 * FINISH, FAILED), `subtask_name` (the job's file name), progress and errors, often as partial updates.
 *
 * Read-only: Parsec subscribes to reports and, on connecting, asks for one full report ("pushall") and the firmware
 * list ("get_version"), both status queries. It never sends a print command. A job maps back to its plate by the 3MF's name (parsec-[project-]X1C-0042-black);
 * when it starts, the plate starts; when it finishes, the plate is done; when it fails or is stopped, the owner is
 * asked rather than told. Manual check-off keeps working throughout.
 */

export interface PrintReport {
  gcode_state?: string;
  subtask_name?: string;
  mc_percent?: number;
  mc_remaining_time?: number;
  layer_num?: number;
  total_layer_num?: number;
  print_error?: number;
  task_id?: string;
  subtask_id?: string;
  gcode_file?: string;
  print_type?: string;
}

export interface Seen {
  state: string | null;
  job: string | null;
  /** The plate the current job is, if it's one of ours. */
  plateId: number | null;
  /** The printer_jobs row of the job running now, once recorded (PARSEC-P-20). */
  jobId?: number | null;
  /** The printer dropped off while this job ran, and hasn't said how it stands since. */
  lost?: boolean;
}

export type Act = { kind: "start"; plateId: number } | { kind: "done"; plateId: number } | { kind: "ask-failed"; plateId: number } | { kind: "clear-ask" };

const ACTIVE = new Set(["PREPARE", "SLICING", "RUNNING", "PAUSE"]);

/**
 * What a change in a printer's state means for its plate. Pure, so it's tested on its own.
 * - Running (or preparing, paused) one of our plates that's still queued: start it.
 * - Finished one of our plates that's printing: done, but only when Parsec saw that same job running first. A printer
 *   picking up a new file reports the new job's name while its state still says FINISH (or FAILED) from the last print,
 *   and reading that as the new plate finishing marked plates done the moment they started (2026-12-06). A finish
 *   for a plate Parsec never saw run is left alone: a re-plan may have reused its number.
 * - Failed, or back to idle mid-print (stopped from the printer), after Parsec saw that job running: ask whether the
 *   plate failed.
 */
export function decide(prev: Seen, next: Seen, plate: Pick<PlateRow, "id" | "status"> | null): Act[] {
  const out: Act[] = [];
  const changed = prev.state !== next.state || prev.job !== next.job;
  if (!changed || !plate) return out;
  if (next.state && ACTIVE.has(next.state)) {
    if (plate.status === "queued") out.push({ kind: "start", plateId: plate.id });
    // The same job going again answers the question about it; a different job leaves it for the owner.
    if ((prev.state === "FAILED" || prev.state === "IDLE") && prev.job === next.job) out.push({ kind: "clear-ask" });
    return out;
  }
  // Ends only count for the job Parsec watched run: a new job's name arriving with the last print's end isn't one.
  const sawItRun = !!prev.state && ACTIVE.has(prev.state) && prev.job === next.job;
  if (!sawItRun) return out;
  if (next.state === "FINISH") {
    if (plate.status === "printing") out.push({ kind: "done", plateId: plate.id });
  } else if (next.state === "FAILED" || next.state === "IDLE") {
    if (plate.status === "printing") out.push({ kind: "ask-failed", plateId: plate.id });
  }
  return out;
}

/**
 * Which plate a job name points at: "parsec-[project-]X1C-0042-black" → { slug, seq }. The slug is matched lazily:
 * some firmware reports the name twice ("name_name"), and a greedy match would run on into the second copy.
 */
export function jobRef(job: string, printerCode: string): { slug: string | null; seq: number } | null {
  // The code as it's written in the file name, regex characters escaped: a second printer of a model is "a1-2", and
  // dropping its dash (as this once did) matched no plate on it at all (2026-12-18).
  const esc = printerCode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Undouble first, and try "no slug" before a slug: a Falcon name sent twice ("parsec-X1C-0007-black_parsec-X1C-0007-black")
  // otherwise reads "X1C-0007-black_parsec" as the slug and finds no plate.
  const m = new RegExp(`parsec-(?:(.+?)-)??${esc}-(\\d{4})(?:[-._]|$)`, "i").exec(jobName(job) ?? job);
  return m ? { slug: m[1]?.toLowerCase() ?? null, seq: Number(m[2]) } : null;
}

/** Which of our plates a job is: on this printer, by the name of the 3MF it was sent from. */
export async function plateForJob(sql: Sql, printerId: number, job: string | null): Promise<PlateRow | null> {
  if (!job) return null;
  const [pr] = await sql<{ code: string }[]>`select code from printers where id = ${printerId}`;
  if (!pr) return null;
  const ref = jobRef(job, pr.code);
  if (!ref) return null;
  // A name without a project slug is the v1 build's (parsec-X1C-0042-…), which only a self-hosted install has (PARSEC-T-24.2).
  if (!ref.slug && edition() !== "self") return null;
  const [plate] = ref.slug
    ? await sql<PlateRow[]>`select p.* from plates p join projects pj on pj.id = p.project_id where pj.slug = ${ref.slug} and p.printer_id = ${printerId} and p.seq = ${ref.seq}`
    : await sql<PlateRow[]>`select p.* from plates p join projects pj on pj.id = p.project_id where pj.kind = 'falcon' and p.printer_id = ${printerId} and p.seq = ${ref.seq} order by pj.id limit 1`;
  return plate ?? null;
}

/**
 * The plate on the printer: the one this run was counted for (service.ts startRun), which for a file printed again isn't
 * the one it's named after. A run that's only starting goes by its name.
 */
async function plateOnPrinter(sql: Sql, printerId: number, r: PrintReport): Promise<PlateRow | null> {
  const name = jobName(r.subtask_name ?? null);
  if (!name) return null;
  const [run] = await sql<(PlateRow & { job: string; over: boolean })[]>`
    select p.*, j.name as job, j.ended_at is not null as over from (select * from printer_jobs where printer_id = ${printerId} and source = 'watcher' order by id desc limit 1) j
    join plates p on p.id = j.plate_id`;
  if (run && run.job === name && !(run.over && ACTIVE.has(r.gcode_state ?? ""))) return run;
  return plateForJob(sql, printerId, name);
}

/** Bambu's id for a task; a print from its cloud says "0" for its first seconds. */
const taskId = (v: string | undefined) => (v && v !== "0" ? v : null);

/**
 * Where a finished job's check-in is (PARSEC: print check-in): the plate's page, when the job is one of our plates and
 * its project asks how prints went. Path only; null otherwise.
 */
export async function checkInPath(sql: Sql, printerId: number, job: string): Promise<string | null> {
  const plate = await plateOnPrinter(sql, printerId, { subtask_name: job });
  if (!plate) return null;
  // A copy nobody asked for has a question of its own on Today, not another check-in.
  const [again] = await sql`select 1 from printer_jobs where printer_id = ${printerId} and plate_id = ${plate.id} and again = 'ask' and id = (select max(id) from printer_jobs where printer_id = ${printerId} and source = 'watcher')`;
  if (again) return "/";
  const [pj] = await sql<{ slug: string; ask: boolean }[]>`select slug, coalesce((settings->>'checkIn')::boolean, true) as ask from projects where id = ${plate.project_id}`;
  return pj?.ask ? `/p/${pj.slug}/plates/${plate.id}` : null;
}

/**
 * The printer's job history (PARSEC-T-17.5): a job opens when the printer starts one and closes when it finishes, fails
 * or goes back to idle mid-print (stopped). Watching again after a restart finds the open row instead of adding one.
 * Returns the open job's id (null once none is), whether it's new, and the id of a job this report closed, for its
 * summary (PARSEC-P-20).
 */
export async function recordJob(sql: Sql, printerId: number, prev: Seen, next: Seen, printError: number | null, r: PrintReport = {}): Promise<{ open: number | null; closed: number | null; isNew?: boolean }> {
  const active = (s: string | null) => !!s && ACTIVE.has(s);
  const name = jobName(next.job);
  const [open] = await sql<{ id: number; name: string }[]>`select id, name from printer_jobs where printer_id = ${printerId} and source = 'watcher' and ended_at is null order by id desc limit 1`;
  if (active(next.state) && name) {
    if (open?.name === name) {
      await sql`update printer_jobs set plate_id = coalesce(plate_id, ${next.plateId}), task_id = coalesce(task_id, ${taskId(r.task_id)}),
          subtask_id = coalesce(subtask_id, ${taskId(r.subtask_id)}), gcode_file = coalesce(gcode_file, ${r.gcode_file ?? null}), print_type = coalesce(print_type, ${r.print_type ?? null})
        where id = ${open.id}`;
      return { open: open.id, closed: null };
    }
    // A different job while one was open: the printer moved on without Parsec seeing the end.
    if (open) await sql`update printer_jobs set ended_at = now(), result = 'unknown', ended_inferred = true where id = ${open.id}`;
    const [row] = await sql<{ id: number }[]>`insert into printer_jobs (printer_id, name, plate_id, task_id, subtask_id, gcode_file, print_type, layers)
      values (${printerId}, ${name}, ${next.plateId}, ${taskId(r.task_id)}, ${taskId(r.subtask_id)}, ${r.gcode_file ?? null}, ${r.print_type ?? null}, ${r.total_layer_num || null}) returning id`;
    return { open: row.id, closed: open ? open.id : null, isNew: true };
  }
  const result = next.state === "FINISH" ? "finished" : next.state === "FAILED" ? "failed" : next.state === "IDLE" ? (active(prev.state) && !prev.lost ? "stopped" : "unknown") : null;
  if (!result || !open) return { open: open && active(next.state) ? open.id : null, closed: null };
  await sql`update printer_jobs set ended_at = now(), result = ${result}, print_error = ${result === "failed" ? printError : null}, ended_inferred = ${result === "unknown"} where id = ${open.id}`;
  return { open: null, closed: open.id };
}

/** Apply a merged report: record it, and act on the plate when the state or job changed. */
export async function applyReport(sql: Sql, printerId: number, prev: Seen, r: PrintReport, log = console.log, full?: Record<string, unknown>): Promise<Seen> {
  let plate = await plateOnPrinter(sql, printerId, r);
  const next: Seen = { state: r.gcode_state ?? null, job: r.subtask_name ?? null, plateId: plate?.id ?? null, jobId: prev.jobId ?? null, ...(prev.lost && ACTIVE.has(r.gcode_state ?? "") ? { lost: true } : {}) };
  // The job row: on a change, and on the first report after connecting (to pick up a job that was already running).
  if (prev.state !== next.state || prev.job !== next.job || prev.jobId === undefined) {
    const ids = await recordJob(sql, printerId, prev, next, r.print_error ?? null, r).catch((e) => {
      log(`[watch] printer ${printerId}: job history: ${(e as Error).message}`);
      return null;
    });
    if (ids) {
      next.jobId = ids.open;
      if (ids.isNew && ids.open && plate) {
        // A run began: the plate it counts for starts, and may be another than the file's own.
        const file = plate;
        const run = await startRun(sql, printerId, file.id, ids.open).catch((e) => {
          log(`[watch] printer ${printerId}: plate ${file.seq}: ${(e as Error).message}`);
          return null;
        });
        if (run) {
          plate = run;
          next.plateId = run.id;
          log(`[watch] printer ${printerId}: plate ${run.seq} ${run.status === "printing" ? "started" : "printing again"}${run.id === file.id ? "" : ` from plate ${file.seq}'s file`} (${next.state})`);
        }
      }
      if (ids.closed) {
        const closed = ids.closed;
        await finishRun(sql, closed);
        // The summary reads the job's samples; the card copy brings its print file and timelapse (PARSEC-P-20).
        setTimeout(() => void summarizeJob(sql, closed).catch((e) => log(`[watch] printer ${printerId}: job summary: ${(e as Error).message}`)), 2_000);
        syncCardSoon(printerId);
      }
    }
  }
  for (const act of decide(prev, next, plate)) {
    try {
      if (act.kind === "start" || act.kind === "done") {
        await plateAction(sql, plate!.project_id, act.plateId, act.kind, null);
        log(`[watch] printer ${printerId}: plate ${plate!.seq} ${act.kind === "start" ? "started" : "done"} (${next.state})`);
      } else if (act.kind === "ask-failed") {
        await sql`update printer_status set prompt = 'failed', prompt_plate_id = ${act.plateId} where printer_id = ${printerId}`;
        log(`[watch] printer ${printerId}: plate ${plate!.seq} stopped (${next.state}); asking`);
      } else await sql`update printer_status set prompt = null, prompt_plate_id = null where printer_id = ${printerId}`;
    } catch (e) {
      // Already moved by hand, or another plate is printing there: leave it to the owner.
      if (!(e instanceof ConflictError)) throw e;
      log(`[watch] printer ${printerId}: ${act.kind} skipped: ${e.message}`);
    }
  }
  await sql`
    insert into printer_status (printer_id, connected, error, state, job, percent, remaining_min, layer, layers, print_error, plate_id, updated_at)
    values (${printerId}, true, null, ${next.state}, ${next.job}, ${r.mc_percent ?? null}, ${r.mc_remaining_time ?? null}, ${r.layer_num ?? null}, ${r.total_layer_num ?? null},
      ${r.print_error ?? null}, ${next.plateId}, now())
    on conflict (printer_id) do update set connected = true, error = null, state = excluded.state, job = excluded.job, percent = excluded.percent,
      remaining_min = excluded.remaining_min, layer = excluded.layer, layers = excluded.layers, print_error = excluded.print_error,
      plate_id = excluded.plate_id, updated_at = now()`;
  // The whole report, for the Printers page after a restart (PARSEC-T-17.2); the caller decides how often.
  if (full) await sql`update printer_status set report = ${sql.json(full as never)}, report_at = now() where printer_id = ${printerId}`;
  return next;
}

export { isLanHost };

interface LanRow {
  printer_id: number;
  /** From printers: for alerts' wording and the error texts. */
  printer_name: string;
  model: string;
  host: string;
  serial: string;
  access_code: string;
  enabled: boolean;
  cert_sha256: string | null;
  updated_at: Date;
}

/**
 * One printer's stream of reports, whichever way they arrive (PARSEC-T-21.4): over the LAN from the printer's own
 * broker, through Bambu's cloud broker, or from a Parsec relay on the owner's network (PARSEC-T-23.4). Everything
 * after the message arrives is the same for all three.
 */
interface Feed {
  printerId: number;
  printerName: string;
  model: string;
  serial: string;
  transport: "lan" | "cloud" | "relay";
  /** Where it comes from, for log lines: the printer's address, the Bambu account, or the relay's name. */
  via: string;
  bambuAccountId: number | null;
  seen: Seen;
  /** The merged report: the last pushall with every partial update since folded in. */
  report: Record<string, unknown>;
  queue: Promise<unknown>;
  /** When the report was last saved, and the state it was saved with. */
  savedAt: number;
  savedState: unknown;
  /** What the last report meant for alerts (PARSEC-T-17.6); null until the first one, which is the baseline. */
  alert: AlertState | null;
  /** What the history recorder last kept (PARSEC-P-20). */
  rec: RecorderState;
  /** When this connection last came up, for how long it lasted (PARSEC-T-21.2). */
  upAt: number | null;
  /** When it last said anything (ms), and whether it was asked since, for one that goes quiet mid-print. */
  heardAt: number;
  asked: boolean;
}

interface LanConn {
  client: MqttClient;
  feed: Feed;
  version: string;
  ended: boolean;
}

/** A printer watched through a relay: the relay's own connection lives in relayHub. */
interface RelayFeed {
  feed: Feed;
  relayId: number;
  relayName: string;
  serial: string;
  version: string;
}

interface RelayRow {
  printer_id: number;
  relay_id: number;
  relay_name: string;
  serial: string;
  printer_name: string;
  model: string;
}

/** One connection per Bambu account, carrying every printer on it that Parsec watches. */
interface CloudConn {
  client: MqttClient;
  accountId: number;
  version: string;
  ended: boolean;
  /** By serial. */
  feeds: Map<string, Feed>;
  /** Per printer: name|model|serial, to notice a rename or a different printer attached. */
  feedVersions: Map<string, string>;
  /** By serial: when the printer last came or went, by Bambu's clock (ms). */
  presenceAt: Map<string, number>;
  upAt: number | null;
}

/**
 * Live reports for the Printers page (PARSEC-T-17.2): the watcher emits "report" with a printer id whenever one
 * arrives, and "status" when a connection opens or drops. `latestReports` holds the newest merged report per printer.
 */
export const printerEvents = new EventEmitter();
printerEvents.setMaxListeners(200);
export const latestReports = new Map<number, { report: Record<string, unknown>; at: Date }>();
const SAVE_EVERY_MS = 15_000;

export const CLOUD_OFFLINE = "Bambu says the printer is offline";
/** A printer that's printing reports every few seconds: this long without a word, it's asked, then taken to be gone. */
const QUIET_ASK_MS = 2 * 60_000;
const QUIET_GONE_MS = 5 * 60_000;

/** What Bambu's broker says about the printer itself, and when that was (ms): true came online, false went. */
export function presence(msg: Record<string, unknown>): { online: boolean; at: number | null } | null {
  const e = msg.event as { event?: unknown; connected_at?: unknown; disconnected_at?: unknown } | undefined;
  if (e?.event !== "client.connected" && e?.event !== "client.disconnected") return null;
  const online = e.event === "client.connected";
  return { online, at: Number(online ? e.connected_at : e.disconnected_at) || null };
}

export { lanError };

/** The same for Bambu's cloud broker. */
export function cloudError(message: string): string {
  if (refusedLogin(message)) return `Bambu's cloud refused ${BRAND.name}'s sign-in: sign in to Bambu again in Settings → Connections`;
  if (/connack timeout|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ECONNREFUSED|ENOTFOUND|EAI_AGAIN/.test(message)) return `couldn't reach Bambu's cloud (${message}); ${BRAND.name} keeps trying`;
  return `Bambu's cloud: ${message}`;
}

const refusedLogin = (message: string) => message.includes("Not authorized") || message.includes("Bad username");

export { backoffMs };

export interface CloudTarget {
  /** Tests: dial this broker instead of Bambu's. */
  host?: string;
  port?: number;
  /** Tests: the stand-in broker's certificate. Bambu's own is checked against the system's CAs. */
  ca?: string | Buffer;
}

export function startWatcher(
  sql: Sql,
  secretKey: string,
  opts: {
    pollMs?: number;
    port?: number;
    log?: (s: string) => void;
    /** Tests: dial this instead of the saved host. */ host?: string;
    /** Every message, without its secrets (PARSEC-P-20). */ raw?: RawArchive;
    /** Tests: where Bambu's cloud broker is. */ cloud?: CloudTarget;
    /** Tests: how long to wait before reconnecting. */ backoff?: (attempt: number, capMs: number) => number;
    /** Tests: how long a printing printer may say nothing before it's asked, and before it's taken to be gone. */ quietMs?: [number, number];
  } = {},
) {
  const log = opts.log ?? console.log;
  const backoff = opts.backoff ?? backoffMs;
  const lans = new Map<number, LanConn>();
  const clouds = new Map<number, CloudConn>();
  const relays = new Map<number, RelayFeed>();
  const relayKey = (relayId: number, serial: string) => `${relayId}|${serial}`;
  const byRelay = new Map<string, RelayFeed>();
  let relayIds = new Set<number>();
  let stranded = new Set<number>();
  let stopped = false;
  // A printer that can't be reached fails every 15 s: one conn.error per printer and reason every 10 minutes.
  const errThrottle = new Throttle(10 * 60_000);

  const setStatus = (printerId: number, connected: boolean, error: string | null) =>
    sql`insert into printer_status (printer_id, connected, error) values (${printerId}, ${connected}, ${error})
      on conflict (printer_id) do update set connected = excluded.connected, error = excluded.error, updated_at = now()`
      .then(() => printerEvents.emit("status", printerId))
      .catch(() => {});

  /** Reconnect after a close, waiting longer each time it fails, until the connection is ended on purpose. */
  function keepTrying(client: MqttClient, isEnded: () => boolean, capMs: number) {
    let attempt = 0;
    let timer: NodeJS.Timeout | null = null;
    client.on("connect", () => {
      attempt = 0;
    });
    client.on("close", () => {
      if (stopped || isEnded()) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (!stopped && !isEnded()) client.reconnect();
      }, backoff(attempt++, capMs));
      timer.unref?.();
    });
    return () => {
      if (timer) clearTimeout(timer);
    };
  }

  function newFeed(f: Pick<Feed, "printerId" | "printerName" | "model" | "serial" | "transport" | "via" | "bambuAccountId">): Feed {
    return { ...f, seen: { state: null, job: null, plateId: null }, report: {}, queue: Promise.resolve(), savedAt: 0, savedState: undefined, alert: null, rec: newRecorderState(), upAt: null, heardAt: 0, asked: false };
  }

  const where = (f: Feed) => (f.transport === "lan" ? `over LAN to ${f.via}` : f.transport === "relay" ? `through the relay ${f.via}` : `through Bambu's cloud (${f.via})`);

  function feedUp(f: Feed) {
    void setStatus(f.printerId, true, null);
    log(`[watch] printer ${f.printerId}: connected ${where(f)}`);
    f.upAt = Date.now();
    errThrottle.reset(`${f.printerId}`);
    void diag(sql, "conn.up", { printerId: f.printerId, bambuAccountId: f.bambuAccountId, userId: null, requestId: null, message: `connected ${where(f)}`, detail: { transport: f.transport, via: f.via } });
    // A fresh baseline for the change log: the first report after connecting is logged as `connected`.
    f.rec = newRecorderState();
    f.seen = { ...f.seen, jobId: undefined };
  }

  function feedError(f: Feed, reason: string, error: Error) {
    void setStatus(f.printerId, false, reason);
    const held = errThrottle.take(`${f.printerId}`);
    if (held !== null)
      void diag(sql, "conn.error", { level: "warn", printerId: f.printerId, bambuAccountId: f.bambuAccountId, userId: null, requestId: null, message: reason, detail: { transport: f.transport, via: f.via, error: error.message, code: (error as { code?: unknown }).code, repeatsSinceLast: held } });
  }

  function feedDown(f: Feed, why: string) {
    void sql`update printer_status set connected = false, updated_at = now() where printer_id = ${f.printerId}`
      .then(() => printerEvents.emit("status", f.printerId))
      .catch(() => {});
    // Only a connection that was up counts as a disconnect in the log (reconnect attempts close too).
    if (f.upAt !== null) {
      void diag(sql, "conn.down", { level: "warn", printerId: f.printerId, bambuAccountId: f.bambuAccountId, userId: null, requestId: null, message: why, detail: { transport: f.transport, via: f.via, connectedForMs: Date.now() - f.upAt, hadReport: !!f.rec.facts } });
      f.upAt = null;
    }
    if (f.rec.facts) {
      f.rec = newRecorderState();
      void sql`insert into printer_log (printer_id, kind, detail) values (${f.printerId}, 'disconnected', ${sql.json({ transport: f.transport })})`.catch(() => {});
    }
  }

  /** The connection is fine and the printer isn't there: switched off, or off the network. */
  function printerGone(f: Feed, reason: string) {
    f.seen = { ...f.seen, lost: true };
    // After the reports already waiting: each one says connected.
    f.queue = f.queue.then(async () => {
      if (f.upAt !== null) feedDown(f, reason);
      f.seen = { ...f.seen, lost: true };
      await setStatus(f.printerId, false, reason);
    });
  }

  /** Printers that were printing and have gone quiet, which on a cloud connection nothing else would notice. */
  function checkQuiet() {
    const [ask, gone] = opts.quietMs ?? [QUIET_ASK_MS, QUIET_GONE_MS];
    for (const c of clouds.values()) {
      if (!c.client.connected) continue;
      for (const f of c.feeds.values()) {
        if (f.upAt === null || !ACTIVE.has(String(f.report.gcode_state))) continue;
        const quiet = Date.now() - f.heardAt;
        if (quiet > gone) printerGone(f, `the printer stopped reporting: it may be off, or off the network`);
        else if (quiet > ask && !f.asked) {
          f.asked = true;
          askForEverything(c.client, f.serial);
        }
      }
    }
  }

  /** A message from the printer: merge it, publish it, and apply it in order. */
  function feedMessage(f: Feed, msg: { print?: unknown; info?: { command?: string; module?: unknown } }) {
    f.heardAt = Date.now();
    f.asked = false;
    // Everything, before anything is picked out of it (PARSEC-P-20). The archive takes secrets out of its own copy.
    try {
      opts.raw?.write(f.printerId, msg);
    } catch (e) {
      log(`[watch] printer ${f.printerId}: raw archive: ${(e as Error).message}`);
    }
    let said = false;
    if (msg.info?.command === "get_version" && Array.isArray(msg.info.module)) {
      // Firmware versions and AMS units, kept beside the report as `_modules` (names, products, versions only).
      const modules = (msg.info.module as Record<string, unknown>[]).map((m) => ({ name: m.name, product_name: m.product_name, sw_ver: m.sw_ver }));
      f.report = { ...f.report, _modules: modules };
    } else if (msg.print && typeof msg.print === "object" && !Array.isArray(msg.print)) {
      // Commands the printer echoes back aren't status.
      const { command: _command, sequence_id: _seq, msg: _m, ...rest } = msg.print as Record<string, unknown>;
      said = rest.gcode_state !== undefined;
      f.report = mergeReport(f.report, rest);
    } else return;
    const snapshot = f.report;
    latestReports.set(f.printerId, { report: snapshot, at: new Date() });
    printerEvents.emit("report", f.printerId);
    // Alerts (PARSEC-T-17.6): only once the full report is in, so a partial first message isn't the baseline.
    const telemetry = snapshot.gcode_state !== undefined ? parseTelemetry(snapshot, familyPrefix(f.model, f.serial)) : null;
    if (telemetry) {
      const { alerts, next } = alertsFor(f.alert, telemetry, f.printerName);
      f.alert = next;
      if (alerts.length) printerEvents.emit("alerts", f.printerId, alerts);
    }
    const save = Date.now() - f.savedAt > SAVE_EVERY_MS || snapshot.gcode_state !== f.savedState;
    if (save) {
      f.savedAt = Date.now();
      f.savedState = snapshot.gcode_state;
    }
    f.queue = f.queue
      .then(async () => {
        f.seen = await applyReport(sql, f.printerId, f.seen, snapshot as PrintReport, log, save ? snapshot : undefined);
        // Back, and it says itself how the job stands: from here on what it reports was seen.
        if (f.seen.lost && said) f.seen = { ...f.seen, lost: false };
        // History (PARSEC-P-20): readings and changes, once the full report is in.
        if (telemetry) await record(sql, f.printerId, f.rec, snapshot, telemetry, f.seen.jobId ?? null).catch((e) => log(`[watch] printer ${f.printerId}: history: ${(e as Error).message}`));
      })
      .catch((e) => log(`[watch] printer ${f.printerId}: ${(e as Error).message}`));
  }

  const parse = (payload: Buffer) => {
    try {
      return JSON.parse(payload.toString("utf8")) as { print?: unknown; info?: { command?: string; module?: unknown } };
    } catch {
      return null;
    }
  };

  /** Status queries, not commands: one full report, and which firmware and AMS units the printer has. */
  // ---------- over the LAN (PARSEC-T-9.2) ----------

  const lanVersion = (r: LanRow) => `${r.host}|${r.serial}|${r.access_code}|${r.updated_at.getTime()}`;

  function connectLan(row: LanRow): LanConn {
    let code: string;
    try {
      code = decryptSecret(row.access_code, secretKey);
    } catch {
      void setStatus(row.printer_id, false, "can't read the stored access code; enter it again");
      throw new Error("bad access code");
    }
    const client = connectPrinter({ host: opts.host ?? row.host, port: opts.port, code });
    const feed = newFeed({ printerId: row.printer_id, printerName: row.printer_name, model: row.model, serial: row.serial, transport: "lan", via: row.host, bambuAccountId: null });
    const c: LanConn = { client, feed, version: lanVersion(row), ended: false };
    keepTrying(client, () => c.ended, 60_000);
    client.on("connect", async () => {
      const fp = peerFingerprint(client);
      const [cur] = await sql<{ cert_sha256: string | null }[]>`select cert_sha256 from printer_lan where printer_id = ${row.printer_id}`;
      if (cur?.cert_sha256 && fp && cur.cert_sha256 !== fp) {
        log(`[watch] printer ${row.printer_id}: certificate changed; not trusting it`);
        void setStatus(row.printer_id, false, "the printer's certificate changed since it was first seen; re-save its LAN settings if that's expected");
        void diag(sql, "conn.error", { level: "error", printerId: row.printer_id, userId: null, requestId: null, message: "certificate changed; not trusting it", detail: { transport: "lan", host: row.host, pinned: cur.cert_sha256, seen: fp } });
        c.ended = true;
        client.end(true);
        return;
      }
      if (!cur?.cert_sha256 && fp) await sql`update printer_lan set cert_sha256 = ${fp} where printer_id = ${row.printer_id}`;
      feedUp(feed);
      client.subscribe(`device/${row.serial}/report`, { qos: 0 });
      askForEverything(client, row.serial);
    });
    client.on("message", (_topic, payload) => {
      const msg = parse(payload);
      if (msg) feedMessage(feed, msg);
    });
    client.on("error", (e) => feedError(feed, lanError(e.message, row.host), e));
    // A refused login closes too: keep the error that said why.
    client.on("close", () => feedDown(feed, `LAN connection to ${row.host} closed`));
    return c;
  }

  // ---------- through Bambu's cloud (PARSEC-T-21.4) ----------

  /**
   * One MQTT connection per Bambu account: user u_<uid>, password the account's token, Bambu's certificate checked
   * normally. It subscribes to each watched printer's reports and asks each for a full report once. Read-only: on the
   * cloud, Bambu's firmware refuses commands from anything but its own apps, so Parsec sends none.
   */
  function connectCloud(a: CloudAccount): CloudConn | null {
    const token = accessToken({ access_token: a.access_token, status: a.status }, secretKey);
    const uid = a.bambu_uid;
    if (!token || !uid) {
      for (const p of a.printers) void setStatus(p.printer_id, false, !token ? "sign in to Bambu again in Settings → Connections" : `${BRAND.name} doesn't know this Bambu account's id yet; it checks again within 6 hours`);
      return null;
    }
    const target = opts.cloud ?? {};
    const host = target.host ?? hostsFor(a.region).mqtt;
    const client = mqtt.connect({
      protocol: "mqtts",
      host,
      port: target.port ?? 8883,
      username: `u_${uid}`,
      password: token,
      clientId: `parsec-${randomBytes(6).toString("hex")}`,
      ...(target.ca ? { ca: target.ca } : {}),
      rejectUnauthorized: true,
      reconnectPeriod: 0,
      connectTimeout: 20_000,
      protocolVersion: 4,
    });
    const c: CloudConn = { client, accountId: a.id, version: `${a.id}|${a.updated_at.getTime()}`, ended: false, feeds: new Map(), feedVersions: new Map(), presenceAt: new Map(), upAt: null };
    const label = maskEmail(a.email);
    keepTrying(client, () => c.ended, 5 * 60_000);
    syncCloudFeeds(c, a, label);
    client.on("connect", () => {
      c.upAt = Date.now();
      log(`[watch] Bambu account ${a.id}: connected to ${host}`);
      void diag(sql, "cloud.up", { bambuAccountId: a.id, userId: a.user_id, requestId: null, message: `connected to Bambu's cloud (${host})`, detail: { printers: [...c.feeds.values()].map((f) => f.printerId) } });
      for (const f of c.feeds.values()) {
        client.subscribe(`device/${f.serial}/report`, { qos: 0 });
        askForEverything(client, f.serial);
        // Not there until it says something: the broker only tells when a printer comes or goes, not how it stands.
        void setStatus(f.printerId, false, null);
      }
    });
    client.on("message", (topic, payload) => {
      const serial = /^device\/([^/]+)\/report$/.exec(topic)?.[1];
      const f = serial ? c.feeds.get(serial) : undefined;
      if (!f) return;
      const msg = parse(payload);
      if (!msg) return;
      const p = presence(msg);
      if (p) {
        try {
          opts.raw?.write(f.printerId, msg);
        } catch (e) {
          log(`[watch] printer ${f.printerId}: raw archive: ${(e as Error).message}`);
        }
        // They can arrive out of order when a printer reconnects: the end of its last connection isn't news then.
        const at = p.at ?? Date.now();
        if (at < (c.presenceAt.get(f.serial) ?? 0)) return;
        c.presenceAt.set(f.serial, at);
        if (p.online) askForEverything(client, f.serial);
        else printerGone(f, CLOUD_OFFLINE);
        return;
      }
      if (f.upAt === null) feedUp(f);
      feedMessage(f, msg);
    });
    client.on("error", (e) => {
      const reason = cloudError(e.message);
      for (const f of c.feeds.values()) feedError(f, reason, e);
      if (refusedLogin(e.message)) {
        // Retrying a refused token only looks like an attack to Bambu: stop, and ask the person to sign in again.
        c.ended = true;
        client.end(true);
        void markNeedsSignIn(sql, a.id, `Bambu's cloud refused ${BRAND.name}'s sign-in`)
          .then(() => notifyUser(sql, { secretKey, baseUrl: config.baseUrl }, a.user_id, { title: "Sign in to Bambu again", body: `Bambu's cloud stopped accepting ${BRAND.name}'s sign-in, so your cloud printers aren't being watched.`, key: `bambu-signin:${a.id}` }, "/account#bambu"))
          .catch((err) => log(`[watch] Bambu account ${a.id}: ${(err as Error).message}`));
      }
    });
    client.on("close", () => {
      for (const f of c.feeds.values()) feedDown(f, `Bambu cloud connection (${label}) closed`);
      if (c.upAt !== null) {
        void diag(sql, "cloud.down", { level: "warn", bambuAccountId: a.id, userId: a.user_id, requestId: null, message: "Bambu cloud connection closed", detail: { connectedForMs: Date.now() - c.upAt } });
        c.upAt = null;
      }
    });
    return c;
  }

  /** Bring a cloud connection's printers in line with what's wanted: new ones subscribed, removed ones dropped. */
  function syncCloudFeeds(c: CloudConn, a: CloudAccount, label: string) {
    const want = new Map(a.printers.map((p) => [p.serial, p]));
    for (const [serial, f] of c.feeds) {
      const p = want.get(serial);
      if (!p || c.feedVersions.get(serial) !== `${p.printer_id}|${p.printer_name}|${p.model}`) {
        if (c.client.connected) c.client.unsubscribe(`device/${serial}/report`);
        feedDown(f, "no longer watched through the cloud");
        c.feeds.delete(serial);
        c.feedVersions.delete(serial);
        if (!p) void setStatus(f.printerId, false, null);
      }
    }
    for (const [serial, p] of want) {
      if (c.feeds.has(serial)) continue;
      c.feeds.set(serial, newFeed({ printerId: p.printer_id, printerName: p.printer_name, model: p.model, serial, transport: "cloud", via: label, bambuAccountId: a.id }));
      c.feedVersions.set(serial, `${p.printer_id}|${p.printer_name}|${p.model}`);
      if (c.client.connected) {
        c.client.subscribe(`device/${serial}/report`, { qos: 0 });
        askForEverything(c.client, serial);
      }
    }
  }

  // ---------- through a Parsec relay (PARSEC-T-23.4) ----------

  const relayVersion = (r: RelayRow) => `${r.relay_id}|${r.serial}|${r.printer_name}|${r.model}|${r.relay_name}`;
  const relayOffline = (name: string) => `the relay "${name}" isn't connected: check it's running and online`;
  const relayCantReach = (error: string | null) => `the relay can't reach the printer${error ? `: ${error}` : ""}`;

  /** Where a relay printer stands right now, from what its relay last said. */
  function relayStatus(rf: RelayFeed) {
    if (!relayHub.connected(rf.relayId)) {
      void setStatus(rf.feed.printerId, false, relayOffline(rf.relayName));
      return;
    }
    const st = relayHub.printerState(rf.relayId, rf.serial);
    if (st?.connected) {
      if (rf.feed.upAt === null) feedUp(rf.feed);
    } else void setStatus(rf.feed.printerId, false, st ? relayCantReach(st.error) : null);
  }

  function syncRelays(rows: RelayRow[]) {
    const want = new Map(rows.map((r) => [r.printer_id, r]));
    for (const [id, rf] of relays) {
      const r = want.get(id);
      if (!r || relayVersion(r) !== rf.version) {
        feedDown(rf.feed, "no longer watched through this relay");
        relays.delete(id);
        byRelay.delete(relayKey(rf.relayId, rf.serial));
        if (!r) void setStatus(id, false, null);
      }
    }
    for (const [id, r] of want) {
      if (relays.has(id)) continue;
      const rf: RelayFeed = {
        feed: newFeed({ printerId: id, printerName: r.printer_name, model: r.model, serial: r.serial, transport: "relay", via: r.relay_name, bambuAccountId: null }),
        relayId: r.relay_id,
        relayName: r.relay_name,
        serial: r.serial,
        version: relayVersion(r),
      };
      relays.set(id, rf);
      byRelay.set(relayKey(r.relay_id, r.serial), rf);
      relayStatus(rf);
    }
    // Tell each relay what to watch, including relays that now watch nothing.
    const lists = new Map<number, string[]>();
    for (const rf of relays.values()) lists.set(rf.relayId, [...(lists.get(rf.relayId) ?? []), rf.serial]);
    for (const id of relayIds) if (!lists.has(id)) relayHub.setWatch(id, []);
    for (const [id, serials] of lists) relayHub.setWatch(id, serials);
    relayIds = new Set(lists.keys());
  }

  const onRelay = (relayId: number, connected: boolean) => {
    for (const rf of relays.values()) {
      if (rf.relayId !== relayId) continue;
      if (connected) relayStatus(rf);
      else {
        feedDown(rf.feed, `the relay ${rf.relayName} disconnected`);
        void setStatus(rf.feed.printerId, false, relayOffline(rf.relayName));
      }
    }
  };
  const onRelayState = (relayId: number, serial: string, connected: boolean, error: string | null) => {
    const rf = byRelay.get(relayKey(relayId, serial));
    if (!rf) return;
    if (connected) {
      if (rf.feed.upAt === null) feedUp(rf.feed);
      return;
    }
    const reason = relayCantReach(error);
    feedError(rf.feed, reason, new Error(error ?? "not connected"));
    feedDown(rf.feed, reason);
  };
  const onRelayReport = (relayId: number, serial: string, msg: { print?: unknown; info?: { command?: string; module?: unknown } }) => {
    const rf = byRelay.get(relayKey(relayId, serial));
    if (!rf) return;
    if (rf.feed.upAt === null) feedUp(rf.feed);
    feedMessage(rf.feed, msg);
  };
  relayHub.on("relay", onRelay);
  relayHub.on("state", onRelayState);
  relayHub.on("report", onRelayReport);

  async function sync() {
    if (stopped) return;
    checkQuiet();
    // Hosted Parsec (PARSEC-T-23.1) opens no LAN or cloud connections, whatever the printers say.
    const caps = capabilities();
    const rows = caps.lan ? await sql<LanRow[]>`select l.*, p.name as printer_name, p.model from printer_lan l join printers p on p.id = l.printer_id where p.connection = 'lan'` : [];
    const want = new Map(rows.filter((r) => r.enabled).map((r) => [r.printer_id, r]));
    for (const [id, c] of lans) {
      const r = want.get(id);
      if (!r || lanVersion(r) !== c.version) {
        c.ended = true;
        c.client.end(true);
        lans.delete(id);
        if (!r) void setStatus(id, false, null);
      }
    }
    for (const [id, r] of want)
      if (!lans.has(id)) {
        try {
          lans.set(id, connectLan(r));
        } catch {
          /* status already says why */
        }
      }

    const accounts = caps.bambuCloud ? await cloudAccounts(sql) : new Map<number, CloudAccount>();
    // Cloud printers whose Bambu sign-in stopped working: they say so until it's fixed.
    const stuck = new Set(!caps.bambuCloud ? [] : (await sql<{ id: number }[]>`
      select p.id from printers p join printer_cloud c on c.printer_id = p.id join bambu_accounts a on a.id = c.bambu_account_id
      where p.connection = 'cloud' and a.status <> 'linked'`).map((r) => r.id));
    for (const [id, c] of clouds) {
      const a = accounts.get(id);
      if (!a || `${a.id}|${a.updated_at.getTime()}` !== c.version || !a.printers.length) {
        c.ended = true;
        c.client.end(true);
        clouds.delete(id);
        for (const f of c.feeds.values()) if (!a?.printers.some((p) => p.printer_id === f.printerId) && !stuck.has(f.printerId)) void setStatus(f.printerId, false, null);
      } else syncCloudFeeds(c, a, maskEmail(a.email));
    }
    for (const id of stuck) if (!stranded.has(id)) void setStatus(id, false, cloudError("Not authorized"));
    stranded = stuck;
    for (const [id, a] of accounts) if (!clouds.has(id) && a.printers.length) {
      const c = connectCloud(a);
      if (c) clouds.set(id, c);
    }

    // Relay printers (PARSEC-T-23.4): on both editions; a turned-off account's printers aren't watched.
    syncRelays(
      caps.relay
        ? await sql<RelayRow[]>`
            select pr.printer_id, pr.relay_id, y.name as relay_name, pr.serial, p.name as printer_name, p.model
            from printer_relay pr join printers p on p.id = pr.printer_id join relays y on y.id = pr.relay_id join users u on u.id = p.owner_id
            where p.connection = 'relay' and y.revoked_at is null and u.status = 'active' order by pr.printer_id`
        : [],
    );
  }

  const tick = () => sync().catch((e) => log(`[watch] ${(e as Error).message}`));
  void tick();
  const timer = setInterval(tick, opts.pollMs ?? 30_000);
  let seq = 1000;
  return {
    sync: tick,
    /**
     * Send commands to a printer (PARSEC-T-17.4): the caller has already checked who may and whether the printer's
     * state allows it. Each payload gets a sequence id and goes out with delivery confirmed (QoS 1). Over the LAN, or
     * through the printer's relay (PARSEC-T-23.4), which publishes them the same way and says when it has.
     */
    async command(printerId: number, payloads: Record<string, unknown>[]) {
      const rf = relays.get(printerId);
      if (rf) {
        const msgs = payloads.map((p) => {
          const [[top, body]] = Object.entries(p) as [string, Record<string, unknown>][];
          return { [top]: { sequence_id: String(++seq), ...body } };
        });
        await relayHub.command(rf.relayId, rf.serial, msgs);
        return;
      }
      const c = lans.get(printerId);
      if (!c || !c.client.connected) throw new Error("the printer isn't connected over the LAN right now");
      for (const p of payloads) {
        const [[top, body]] = Object.entries(p) as [string, Record<string, unknown>][];
        const msg = JSON.stringify({ [top]: { sequence_id: String(++seq), ...body } });
        await new Promise<void>((done, fail) => c.client.publish(`device/${c.feed.serial}/request`, msg, { qos: 1 }, (e) => (e ? fail(e) : done())));
      }
    },
    async stop() {
      stopped = true;
      clearInterval(timer);
      relayHub.off("relay", onRelay);
      relayHub.off("state", onRelayState);
      relayHub.off("report", onRelayReport);
      relays.clear();
      byRelay.clear();
      for (const c of lans.values()) {
        c.ended = true;
        c.client.end(true);
      }
      for (const c of clouds.values()) {
        c.ended = true;
        c.client.end(true);
      }
      lans.clear();
      clouds.clear();
    },
  };
}

interface CloudAccount {
  id: number;
  user_id: string;
  region: Region;
  email: string;
  bambu_uid: string | null;
  access_token: string;
  status: "linked" | "needs_signin" | "error";
  updated_at: Date;
  printers: { printer_id: number; serial: string; printer_name: string; model: string }[];
}

/** Linked Bambu accounts with at least one printer watched through the cloud. */
async function cloudAccounts(sql: Sql): Promise<Map<number, CloudAccount>> {
  const rows = await sql<(Omit<CloudAccount, "printers"> & { printer_id: number; serial: string; printer_name: string; model: string })[]>`
    select a.id, a.user_id, a.region, a.email, a.bambu_uid, a.access_token, a.status, a.updated_at, c.printer_id, c.serial, p.name as printer_name, p.model
    from printer_cloud c join bambu_accounts a on a.id = c.bambu_account_id join printers p on p.id = c.printer_id
      join users u on u.id = a.user_id
    -- A turned-off account's printers aren't watched (PARSEC-T-21.6); they come back when it's turned on.
    where p.connection = 'cloud' and a.status = 'linked' and u.status = 'active' order by a.id, c.printer_id`;
  const out = new Map<number, CloudAccount>();
  for (const r of rows) {
    const { printer_id, serial, printer_name, model, ...a } = r;
    const acc = out.get(a.id) ?? { ...a, printers: [] };
    acc.printers.push({ printer_id, serial, printer_name, model });
    out.set(a.id, acc);
  }
  return out;
}
