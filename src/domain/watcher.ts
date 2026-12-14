import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import type { TLSSocket } from "node:tls";
import mqtt, { type MqttClient } from "mqtt";
import { decryptSecret } from "../auth/totp.ts";
import type { Sql } from "../db/index.ts";
import { ConflictError, plateAction, type PlateRow } from "./service.ts";
import { familyPrefix, jobName, mergeReport, parseTelemetry } from "./telemetry.ts";
import { alertsFor, type AlertState } from "./alerts.ts";
import { newRecorderState, record, summarizeJob, type RawArchive, type RecorderState } from "./history.ts";
import { syncCardSoon } from "./printerArchive.ts";
import { diag, Throttle } from "./diag.ts";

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
  const esc = printerCode.replace(/[^A-Za-z0-9]/g, "");
  const m = new RegExp(`parsec-(?:(.+?)-)?${esc}-(\\d{4})(?:[-._]|$)`, "i").exec(job);
  return m ? { slug: m[1]?.toLowerCase() ?? null, seq: Number(m[2]) } : null;
}

/** Which of our plates a job is: on this printer, by the name of the 3MF it was sent from. */
export async function plateForJob(sql: Sql, printerId: number, job: string | null): Promise<PlateRow | null> {
  if (!job) return null;
  const [pr] = await sql<{ code: string }[]>`select code from printers where id = ${printerId}`;
  if (!pr) return null;
  const ref = jobRef(job, pr.code);
  if (!ref) return null;
  const [plate] = ref.slug
    ? await sql<PlateRow[]>`select p.* from plates p join projects pj on pj.id = p.project_id where pj.slug = ${ref.slug} and p.printer_id = ${printerId} and p.seq = ${ref.seq}`
    : await sql<PlateRow[]>`select p.* from plates p join projects pj on pj.id = p.project_id where pj.kind = 'falcon' and p.printer_id = ${printerId} and p.seq = ${ref.seq} order by pj.id limit 1`;
  return plate ?? null;
}

/**
 * The printer's job history (PARSEC-T-17.5): a job opens when the printer starts one and closes when it finishes, fails
 * or goes back to idle mid-print (stopped). Watching again after a restart finds the open row instead of adding one.
 * Returns the open job's id (null once none is), and the id of a job this report closed, for its summary (PARSEC-P-20).
 */
export async function recordJob(sql: Sql, printerId: number, prev: Seen, next: Seen, printError: number | null, r: PrintReport = {}): Promise<{ open: number | null; closed: number | null }> {
  const active = (s: string | null) => !!s && ACTIVE.has(s);
  const name = jobName(next.job);
  const [open] = await sql<{ id: number; name: string }[]>`select id, name from printer_jobs where printer_id = ${printerId} and source = 'watcher' and ended_at is null order by id desc limit 1`;
  if (active(next.state) && name) {
    if (open?.name === name) {
      await sql`update printer_jobs set plate_id = coalesce(plate_id, ${next.plateId}), task_id = coalesce(task_id, ${r.task_id ?? null}),
          subtask_id = coalesce(subtask_id, ${r.subtask_id ?? null}), gcode_file = coalesce(gcode_file, ${r.gcode_file ?? null}), print_type = coalesce(print_type, ${r.print_type ?? null})
        where id = ${open.id}`;
      return { open: open.id, closed: null };
    }
    // A different job while one was open: the printer moved on without Parsec seeing the end.
    if (open) await sql`update printer_jobs set ended_at = now(), result = 'unknown', ended_inferred = true where id = ${open.id}`;
    const [row] = await sql<{ id: number }[]>`insert into printer_jobs (printer_id, name, plate_id, task_id, subtask_id, gcode_file, print_type, layers)
      values (${printerId}, ${name}, ${next.plateId}, ${r.task_id ?? null}, ${r.subtask_id ?? null}, ${r.gcode_file ?? null}, ${r.print_type ?? null}, ${r.total_layer_num || null}) returning id`;
    return { open: row.id, closed: open ? open.id : null };
  }
  const result = next.state === "FINISH" ? "finished" : next.state === "FAILED" ? "failed" : next.state === "IDLE" && active(prev.state) ? "stopped" : null;
  if (!result || !open) return { open: open && active(next.state) ? open.id : null, closed: null };
  await sql`update printer_jobs set ended_at = now(), result = ${result}, print_error = ${result === "failed" ? printError : null} where id = ${open.id}`;
  return { open: null, closed: open.id };
}

/** Apply a merged report: record it, and act on the plate when the state or job changed. */
export async function applyReport(sql: Sql, printerId: number, prev: Seen, r: PrintReport, log = console.log, full?: Record<string, unknown>): Promise<Seen> {
  const plate = await plateForJob(sql, printerId, r.subtask_name ?? null);
  const next: Seen = { state: r.gcode_state ?? null, job: r.subtask_name ?? null, plateId: plate?.id ?? null, jobId: prev.jobId ?? null };
  // The job row: on a change, and on the first report after connecting (to pick up a job that was already running).
  if (prev.state !== next.state || prev.job !== next.job || prev.jobId === undefined) {
    const ids = await recordJob(sql, printerId, prev, next, r.print_error ?? null, r).catch((e) => {
      log(`[watch] printer ${printerId}: job history: ${(e as Error).message}`);
      return null;
    });
    if (ids) {
      next.jobId = ids.open;
      if (ids.closed) {
        const closed = ids.closed;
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

/** Printer hosts must be on the local network: private IPv4, or a .local/.lan/.home name. Nebula never dials out. */
export function isLanHost(host: string): boolean {
  const ip = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ip) {
    const [a, b] = [Number(ip[1]), Number(ip[2])];
    if (ip.slice(1).some((x) => Number(x) > 255)) return false;
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  return /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?)*\.(local|lan|home|internal)$/i.test(host);
}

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

interface Conn {
  client: MqttClient;
  serial: string;
  version: string;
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
}

/**
 * Live reports for the Printers page (PARSEC-T-17.2): the watcher emits "report" with a printer id whenever one
 * arrives, and "status" when a connection opens or drops. `latestReports` holds the newest merged report per printer.
 */
export const printerEvents = new EventEmitter();
printerEvents.setMaxListeners(200);
export const latestReports = new Map<number, { report: Record<string, unknown>; at: Date }>();
const SAVE_EVERY_MS = 15_000;

/**
 * Keep one MQTT connection per enabled printer, picking up changes every `pollMs`. Reports are merged (printers send
 * partial updates) and applied one at a time per printer.
 */
/** What a failed connection means, in words the owner can act on. */
export function lanError(message: string, host: string): string {
  if (message.includes("Not authorized") || message.includes("Bad username")) return "the printer refused the access code";
  if (/connack timeout|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ECONNREFUSED/.test(message))
    return `no answer from ${host} on port 8883: check the printer is on with LAN mode and Developer Mode on, and that Parsec's server can reach your printers' network (${message})`;
  return message;
}

export function startWatcher(sql: Sql, secretKey: string, opts: { pollMs?: number; port?: number; log?: (s: string) => void; /** Tests: dial this instead of the saved host. */ host?: string; /** Every message, as it arrived (PARSEC-P-20). */ raw?: RawArchive } = {}) {
  const log = opts.log ?? console.log;
  const conns = new Map<number, Conn>();
  let stopped = false;
  // A printer that can't be reached fails every 15 s: one conn.error per printer and reason every 10 minutes.
  const errThrottle = new Throttle(10 * 60_000);

  const setStatus = (printerId: number, connected: boolean, error: string | null) =>
    sql`insert into printer_status (printer_id, connected, error) values (${printerId}, ${connected}, ${error})
      on conflict (printer_id) do update set connected = excluded.connected, error = excluded.error, updated_at = now()`
      .then(() => printerEvents.emit("status", printerId))
      .catch(() => {});

  function connect(row: LanRow): Conn {
    let code: string;
    try {
      code = decryptSecret(row.access_code, secretKey);
    } catch {
      void setStatus(row.printer_id, false, "can't read the stored access code; enter it again");
      throw new Error("bad access code");
    }
    const client = mqtt.connect({
      protocol: "mqtts",
      host: opts.host ?? row.host,
      port: opts.port ?? 8883,
      username: "bblp",
      password: code,
      clientId: `parsec-${randomBytes(4).toString("hex")}`,
      // The printer's certificate is self-signed: checked by pinning its fingerprint below instead.
      rejectUnauthorized: false,
      reconnectPeriod: 15_000,
      connectTimeout: 10_000,
      protocolVersion: 4,
    });
    const c: Conn = { client, serial: row.serial, version: `${row.host}|${row.serial}|${row.access_code}|${row.updated_at.getTime()}`, seen: { state: null, job: null, plateId: null }, report: {}, queue: Promise.resolve(), savedAt: 0, savedState: undefined, alert: null, rec: newRecorderState(), upAt: null };
    client.on("connect", async () => {
      const cert = (client.stream as TLSSocket).getPeerCertificate?.();
      const fp = cert?.fingerprint256 ?? null;
      const [cur] = await sql<{ cert_sha256: string | null }[]>`select cert_sha256 from printer_lan where printer_id = ${row.printer_id}`;
      if (cur?.cert_sha256 && fp && cur.cert_sha256 !== fp) {
        log(`[watch] printer ${row.printer_id}: certificate changed; not trusting it`);
        void setStatus(row.printer_id, false, "the printer's certificate changed since it was first seen; re-save its LAN settings if that's expected");
        void diag(sql, "conn.error", { level: "error", printerId: row.printer_id, userId: null, requestId: null, message: "certificate changed; not trusting it", detail: { transport: "lan", host: row.host, pinned: cur.cert_sha256, seen: fp } });
        client.end(true);
        return;
      }
      if (!cur?.cert_sha256 && fp) await sql`update printer_lan set cert_sha256 = ${fp} where printer_id = ${row.printer_id}`;
      void setStatus(row.printer_id, true, null);
      log(`[watch] printer ${row.printer_id}: connected to ${row.host}`);
      c.upAt = Date.now();
      errThrottle.reset(`${row.printer_id}`);
      void diag(sql, "conn.up", { printerId: row.printer_id, userId: null, requestId: null, message: `connected over LAN to ${row.host}`, detail: { transport: "lan", host: row.host } });
      // A fresh baseline for the change log: the first report after connecting is logged as `connected`.
      c.rec = newRecorderState();
      c.seen = { ...c.seen, jobId: undefined };
      client.subscribe(`device/${row.serial}/report`, { qos: 0 });
      // A status query, not a command: the printer replies with one full report.
      client.publish(`device/${row.serial}/request`, JSON.stringify({ pushing: { sequence_id: "0", command: "pushall" } }));
      // Also a query: which firmware it runs and which AMS units it has.
      client.publish(`device/${row.serial}/request`, JSON.stringify({ info: { sequence_id: "0", command: "get_version" } }));
    });
    client.on("message", (_topic, payload) => {
      let msg: { print?: unknown; info?: { command?: string; module?: unknown } };
      try {
        msg = JSON.parse(payload.toString("utf8"));
      } catch {
        return;
      }
      // Everything, as it arrived, before anything is picked out of it (PARSEC-P-20).
      try {
        opts.raw?.write(row.printer_id, msg);
      } catch (e) {
        log(`[watch] printer ${row.printer_id}: raw archive: ${(e as Error).message}`);
      }
      if (msg.info?.command === "get_version" && Array.isArray(msg.info.module)) {
        // Firmware versions and AMS units, kept beside the report as `_modules` (names, products, versions only).
        const modules = (msg.info.module as Record<string, unknown>[]).map((m) => ({ name: m.name, product_name: m.product_name, sw_ver: m.sw_ver }));
        c.report = { ...c.report, _modules: modules };
      } else if (msg.print && typeof msg.print === "object" && !Array.isArray(msg.print)) {
        // Commands the printer echoes back aren't status.
        const { command: _command, sequence_id: _seq, msg: _m, ...rest } = msg.print as Record<string, unknown>;
        c.report = mergeReport(c.report, rest);
      } else return;
      const snapshot = c.report;
      latestReports.set(row.printer_id, { report: snapshot, at: new Date() });
      printerEvents.emit("report", row.printer_id);
      // Alerts (PARSEC-T-17.6): only once the full report is in, so a partial first message isn't the baseline.
      const telemetry = snapshot.gcode_state !== undefined ? parseTelemetry(snapshot, familyPrefix(row.model, row.serial)) : null;
      if (telemetry) {
        const { alerts, next } = alertsFor(c.alert, telemetry, row.printer_name);
        c.alert = next;
        if (alerts.length) printerEvents.emit("alerts", row.printer_id, alerts);
      }
      const save = Date.now() - c.savedAt > SAVE_EVERY_MS || snapshot.gcode_state !== c.savedState;
      if (save) {
        c.savedAt = Date.now();
        c.savedState = snapshot.gcode_state;
      }
      c.queue = c.queue.then(async () => {
        c.seen = await applyReport(sql, row.printer_id, c.seen, snapshot as PrintReport, log, save ? snapshot : undefined);
        // History (PARSEC-P-20): readings and changes, once the full report is in.
        if (telemetry) await record(sql, row.printer_id, c.rec, snapshot, telemetry, c.seen.jobId ?? null).catch((e) => log(`[watch] printer ${row.printer_id}: history: ${(e as Error).message}`));
      }).catch((e) => log(`[watch] printer ${row.printer_id}: ${(e as Error).message}`));
    });
    client.on("error", (e) => {
      const reason = lanError(e.message, row.host);
      void setStatus(row.printer_id, false, reason);
      const held = errThrottle.take(`${row.printer_id}`);
      if (held !== null)
        void diag(sql, "conn.error", { level: "warn", printerId: row.printer_id, userId: null, requestId: null, message: reason, detail: { transport: "lan", host: row.host, error: e.message, code: (e as { code?: unknown }).code, repeatsSinceLast: held } });
    });
    // A refused login closes too: keep the error that said why.
    client.on("close", () => {
      void sql`update printer_status set connected = false, updated_at = now() where printer_id = ${row.printer_id}`
        .then(() => printerEvents.emit("status", row.printer_id))
        .catch(() => {});
      // Only a connection that was up counts as a disconnect in the log (reconnect attempts close too).
      if (c.upAt !== null) {
        void diag(sql, "conn.down", { level: "warn", printerId: row.printer_id, userId: null, requestId: null, message: `LAN connection to ${row.host} closed`, detail: { transport: "lan", host: row.host, connectedForMs: Date.now() - c.upAt, hadReport: !!c.rec.facts } });
        c.upAt = null;
      }
      if (c.rec.facts) {
        c.rec = newRecorderState();
        void sql`insert into printer_log (printer_id, kind, detail) values (${row.printer_id}, 'disconnected', '{}')`.catch(() => {});
      }
    });
    return c;
  }

  async function sync() {
    if (stopped) return;
    const rows = await sql<LanRow[]>`select l.*, p.name as printer_name, p.model from printer_lan l join printers p on p.id = l.printer_id`;
    const want = new Map(rows.filter((r) => r.enabled).map((r) => [r.printer_id, r]));
    for (const [id, c] of conns) {
      const r = want.get(id);
      if (!r || `${r.host}|${r.serial}|${r.access_code}|${r.updated_at.getTime()}` !== c.version) {
        c.client.end(true);
        conns.delete(id);
        if (!r) void setStatus(id, false, null);
      }
    }
    for (const [id, r] of want) if (!conns.has(id)) {
      try {
        conns.set(id, connect(r));
      } catch {
        /* status already says why */
      }
    }
  }

  const tick = () => sync().catch((e) => log(`[watch] ${(e as Error).message}`));
  void tick();
  const timer = setInterval(tick, opts.pollMs ?? 30_000);
  let seq = 1000;
  return {
    sync: tick,
    /**
     * Send commands to a printer (PARSEC-T-17.4): the caller has already checked who may and whether the printer's
     * state allows it. Each payload gets a sequence id and goes out with delivery confirmed (QoS 1).
     */
    async command(printerId: number, payloads: Record<string, unknown>[]) {
      const c = conns.get(printerId);
      if (!c || !c.client.connected) throw new Error("the printer isn't connected right now");
      for (const p of payloads) {
        const [[top, body]] = Object.entries(p) as [string, Record<string, unknown>][];
        const msg = JSON.stringify({ [top]: { sequence_id: String(++seq), ...body } });
        await new Promise<void>((done, fail) => c.client.publish(`device/${c.serial}/request`, msg, { qos: 1 }, (e) => (e ? fail(e) : done())));
      }
    },
    async stop() {
      stopped = true;
      clearInterval(timer);
      for (const c of conns.values()) c.client.end(true);
      conns.clear();
    },
  };
}
