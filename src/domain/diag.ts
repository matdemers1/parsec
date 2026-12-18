import type { Sql } from "../db/index.ts";
import { obsContext } from "../obs/context.ts";
import { logger } from "../obs/log.ts";
import { scrub, scrubString } from "../obs/redact.ts";

/**
 * Diagnostics (PARSEC-T-21.2): what happened, to whom, on which printer and in which request, kept 30 days in
 * `diag_events` and also written to the server log. Admin → Diagnostics reads it, and a problem report attaches the
 * reporter's recent events.
 *
 * Kinds in use:
 * - conn.up, conn.down, conn.error: a printer connection (detail: transport, host, reason, connectedFor ms)
 * - api.5xx: a request Parsec failed (detail: method, path, status, error)
 * - client.error: an error in someone's browser (detail: message, stack, page)
 * - problem.reported: someone pressed Report a problem
 * - send.failed, command.refused: printer actions that didn't happen
 * - bambu.*: the Bambu account link (T-21.3)
 */
export type DiagLevel = "debug" | "info" | "warn" | "error";
export interface DiagInput {
  level?: DiagLevel;
  userId?: string | null;
  printerId?: number | null;
  bambuAccountId?: number | null;
  requestId?: string | null;
  message?: string;
  detail?: Record<string, unknown>;
}

const log = logger("diag");
export const DIAG_KEEP_DAYS = 30;

/** Record an event. Never throws and never waits on the caller: diagnostics must not break what they watch. */
export function diag(sql: Sql, kind: string, input: DiagInput = {}): Promise<void> {
  const ctx = obsContext();
  const level = input.level ?? "info";
  const detail = (scrub(input.detail ?? {}) ?? {}) as Record<string, unknown>;
  const message = scrubString(input.message ?? "", 1000);
  const row = {
    level,
    kind,
    user_id: input.userId === undefined ? (ctx?.userId ?? null) : input.userId,
    printer_id: input.printerId ?? null,
    bambu_account_id: input.bambuAccountId ?? null,
    request_id: input.requestId === undefined ? (ctx?.requestId ?? null) : input.requestId,
    message,
  };
  log[level]({ kind, printerId: row.printer_id ?? undefined, detail }, message || kind);
  return sql`insert into diag_events ${sql({ ...row, detail: sql.json(detail as never) } as never)}`.then(
    () => {},
    (e) => log.warn({ err: e, kind }, "couldn't record a diagnostic event"),
  );
}

/**
 * Lets an event through once per `ms` for a key, counting the ones held back, so a printer that fails to connect every
 * 15 s writes one row per window rather than 240 an hour. Returns the number suppressed since the last one let
 * through, or null to skip this one.
 */
export class Throttle {
  private last = new Map<string, { at: number; held: number }>();
  constructor(private ms: number) {}
  take(key: string, now = Date.now()): number | null {
    const s = this.last.get(key);
    if (s && now - s.at < this.ms) {
      s.held++;
      return null;
    }
    const held = s?.held ?? 0;
    this.last.set(key, { at: now, held: 0 });
    return held;
  }
  reset(key: string) {
    this.last.delete(key);
  }
}

export async function pruneDiag(sql: Sql, days = DIAG_KEEP_DAYS) {
  const r = await sql`delete from diag_events where at < now() - make_interval(days => ${days})`;
  return r.count;
}

/** Prune once now and then every 6 hours. */
export function startDiagPrune(sql: Sql) {
  const run = () => void pruneDiag(sql).then((n) => n && log.info({ deleted: n }, "pruned old diagnostic events"), (e) => log.warn({ err: e }, "prune failed"));
  run();
  return setInterval(run, 6 * 3_600_000).unref();
}

export interface DiagRow {
  id: number;
  at: Date;
  level: DiagLevel;
  kind: string;
  userId: string | null;
  userEmail: string | null;
  printerId: number | null;
  printerName: string | null;
  bambuAccountId: number | null;
  requestId: string | null;
  message: string;
  detail: Record<string, unknown>;
}

export interface DiagFilter {
  userId?: string;
  printerId?: number;
  kind?: string;
  level?: DiagLevel;
  requestId?: string;
  before?: number;
  since?: Date;
  limit?: number;
}

const LEVELS: DiagLevel[] = ["debug", "info", "warn", "error"];

export async function listDiag(sql: Sql, f: DiagFilter = {}): Promise<DiagRow[]> {
  const limit = Math.min(Math.max(f.limit ?? 100, 1), 500);
  const minLevel = f.level ? LEVELS.slice(LEVELS.indexOf(f.level)) : null;
  // A kind ending in a dot is a prefix: "conn." matches conn.up, conn.down, conn.error.
  const kind = f.kind ? (f.kind.endsWith(".") ? sql`and d.kind like ${`${f.kind}%`}` : sql`and d.kind = ${f.kind}`) : sql``;
  return sql<DiagRow[]>`
    select d.id, d.at, d.level, d.kind, d.user_id as "userId", u.email as "userEmail", d.printer_id as "printerId",
      p.name as "printerName", d.bambu_account_id as "bambuAccountId", d.request_id as "requestId", d.message, d.detail
    from diag_events d
    left join users u on u.id = d.user_id
    left join printers p on p.id = d.printer_id
    where true
      ${f.userId ? sql`and d.user_id = ${f.userId}` : sql``}
      ${f.printerId ? sql`and d.printer_id = ${f.printerId}` : sql``}
      ${kind}
      ${minLevel ? sql`and d.level in ${sql(minLevel)}` : sql``}
      ${f.requestId ? sql`and d.request_id = ${f.requestId}` : sql``}
      ${f.before ? sql`and d.id < ${f.before}` : sql``}
      ${f.since ? sql`and d.at >= ${f.since}` : sql``}
    order by d.id desc
    limit ${limit}`;
}

// ---------- connection health ----------

export interface ConnWindow {
  hours: number;
  /** Share of the window the printer was connected, 0..1; null when it wasn't watched at all in the window. */
  uptime: number | null;
  drops: number;
  errors: number;
}

export interface PrinterHealth {
  printerId: number;
  name: string;
  ownerEmail: string;
  transport: "lan" | "cloud" | "relay" | "none";
  connected: boolean;
  error: string | null;
  lastReportAt: Date | null;
  windows: ConnWindow[];
}

type Mark = { at: Date; up: boolean };

/**
 * Time connected within [from, to], from the change log's `connected` / `disconnected` entries (written for every
 * connection since P-20, so the weeks on LAN before the cloud trial are already there to compare against).
 */
export function uptimeWithin(marks: Mark[], from: Date, to: Date, upNow: boolean): number | null {
  const sorted = [...marks].sort((a, b) => a.at.getTime() - b.at.getTime());
  const before = sorted.filter((m) => m.at < from).at(-1);
  const inside = sorted.filter((m) => m.at >= from && m.at <= to);
  if (!before && !inside.length && !upNow) return null;
  let up = before?.up ?? (inside.length ? !inside[0].up : upNow);
  let t = from.getTime();
  let on = 0;
  for (const m of inside) {
    if (up) on += m.at.getTime() - t;
    up = m.up;
    t = m.at.getTime();
  }
  // After the last mark, it only counts if the watcher says it's still up: a connection that dropped before its first
  // report logs no `disconnected`, so the log alone can say "up" for a printer that isn't.
  if (up && upNow) on += to.getTime() - t;
  const span = to.getTime() - from.getTime();
  return span > 0 ? Math.min(1, Math.max(0, on / span)) : null;
}

export async function connectionHealth(sql: Sql, windowsHours = [24, 168], now = new Date(), onlyId?: number): Promise<PrinterHealth[]> {
  const longest = Math.max(...windowsHours);
  const from = new Date(now.getTime() - longest * 3_600_000);
  const printers = await sql<{ id: number; name: string; email: string; connection: "none" | "lan" | "cloud" | "relay"; connected: boolean | null; error: string | null; report_at: Date | null; updated_at: Date | null }[]>`
    select p.id, p.name, u.email, p.connection, s.connected, s.error, s.report_at, s.updated_at
    from printers p
    join users u on u.id = p.owner_id
    left join printer_status s on s.printer_id = p.id
    ${onlyId === undefined ? sql`` : sql`where p.id = ${onlyId}`}
    order by p.id`;
  if (!printers.length) return [];
  const ids = printers.map((p) => p.id);
  // The last mark before the window too, so a printer up all week counts as up.
  const marks = await sql<{ printer_id: number; at: Date; kind: string }[]>`
    select printer_id, at, kind from printer_log
    where printer_id in ${sql(ids)} and kind in ('connected', 'disconnected') and at >= ${from}
    union all
    select distinct on (printer_id) printer_id, at, kind from printer_log
    where printer_id in ${sql(ids)} and kind in ('connected', 'disconnected') and at < ${from}
    order by 1, 2`;
  const errs = await sql<{ printer_id: number; at: Date }[]>`
    select printer_id, at from diag_events where printer_id in ${sql(ids)} and kind = 'conn.error' and at >= ${from}`;
  return printers.map((p) => {
    const m: Mark[] = marks.filter((x) => x.printer_id === p.id).map((x) => ({ at: x.at, up: x.kind === "connected" }));
    const e = errs.filter((x) => x.printer_id === p.id);
    return {
      printerId: p.id,
      name: p.name,
      ownerEmail: p.email,
      transport: p.connection,
      connected: !!p.connected,
      error: p.error,
      lastReportAt: p.report_at ?? null,
      windows: windowsHours.map((h) => {
        const f = new Date(now.getTime() - h * 3_600_000);
        return {
          hours: h,
          uptime: p.connection !== "none" || m.length ? uptimeWithin(m, f, now, !!p.connected) : null,
          drops: m.filter((x) => !x.up && x.at >= f).length,
          errors: e.filter((x) => x.at >= f).length,
        };
      }),
    };
  });
}

// ---------- problem reports ----------

export interface ProblemInput {
  note: string;
  page: string;
  userAgent: string;
  build: string;
  client: Record<string, unknown>;
}

export async function createProblemReport(sql: Sql, userId: string, p: ProblemInput) {
  const [row] = await sql<{ id: number }[]>`
    insert into problem_reports (user_id, note, page, user_agent, build, client)
    values (${userId}, ${scrubString(p.note, 4000)}, ${scrubString(p.page, 500)}, ${p.userAgent.slice(0, 400)}, ${p.build.slice(0, 80)},
      ${sql.json(scrub(p.client) as never)})
    returning id`;
  await diag(sql, "problem.reported", { level: "warn", userId, message: p.note.slice(0, 200), detail: { reportId: row.id, page: p.page } });
  return row.id;
}

export interface ProblemRow {
  id: number;
  at: Date;
  userId: string | null;
  userEmail: string | null;
  note: string;
  page: string;
  userAgent: string;
  build: string;
  client: Record<string, unknown>;
  status: "open" | "closed";
  closedAt: Date | null;
  reply: string;
}

export function listProblemReports(sql: Sql, status?: "open" | "closed") {
  return sql<ProblemRow[]>`
    select r.id, r.at, r.user_id as "userId", u.email as "userEmail", r.note, r.page, r.user_agent as "userAgent", r.build,
      r.client, r.status, r.closed_at as "closedAt", r.reply
    from problem_reports r left join users u on u.id = r.user_id
    ${status ? sql`where r.status = ${status}` : sql``}
    order by r.id desc limit 200`;
}

/** One report with the reporter's events from the hour before it, and every event of the requests it names. */
export async function problemReport(sql: Sql, id: number) {
  const [r] = await sql<ProblemRow[]>`
    select r.id, r.at, r.user_id as "userId", u.email as "userEmail", r.note, r.page, r.user_agent as "userAgent", r.build,
      r.client, r.status, r.closed_at as "closedAt", r.reply
    from problem_reports r left join users u on u.id = r.user_id where r.id = ${id}`;
  if (!r) return null;
  const since = new Date(r.at.getTime() - 3_600_000);
  const mine = r.userId ? await listDiag(sql, { userId: r.userId, since, limit: 100 }) : [];
  const ids = [...new Set(((r.client.requests as { requestId?: string }[] | undefined) ?? []).map((x) => x.requestId).filter((x): x is string => !!x))].slice(0, 20);
  const theirs = ids.length
    ? await sql<DiagRow[]>`
        select d.id, d.at, d.level, d.kind, d.user_id as "userId", null as "userEmail", d.printer_id as "printerId", null as "printerName",
          d.bambu_account_id as "bambuAccountId", d.request_id as "requestId", d.message, d.detail
        from diag_events d where d.request_id in ${sql(ids)}`
    : [];
  const seen = new Set<number>();
  const events = [...mine, ...theirs].filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true))).sort((a, b) => b.id - a.id);
  return { ...r, events };
}

export async function closeProblemReport(sql: Sql, id: number, by: string, reply: string, open = false) {
  const r = await sql`
    update problem_reports set status = ${open ? "open" : "closed"}, closed_at = ${open ? null : sql`now()`}, closed_by = ${open ? null : by},
      reply = ${reply.slice(0, 4000)}
    where id = ${id}`;
  return r.count > 0;
}

export async function openProblemCount(sql: Sql) {
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from problem_reports where status = 'open'`;
  return n;
}
