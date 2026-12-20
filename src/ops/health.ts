import { statfsSync } from "node:fs";
import type { Sql } from "../db/index.ts";
import { config } from "../config.ts";
import { connectionHealth } from "../domain/diag.ts";
import { maintenanceState } from "../domain/maintenance.ts";
import { pruneAuditLog } from "../domain/security.ts";
import { backupStatus } from "./backups.ts";
import { VERSION } from "../version.ts";
import { logger } from "../obs/log.ts";

/**
 * The health page (PARSEC-T-36.3): each part of the install, whether it's fine, and what to do when it isn't. Read
 * live; the database's size is sampled daily so the page can say how fast it grows.
 */
export type Level = "ok" | "warn" | "bad";
export interface Check {
  id: string;
  title: string;
  level: Level;
  summary: string;
  /** What to do about it, when it isn't fine. */
  todo?: string;
  figures?: { label: string; value: string }[];
}

const GB = 1024 ** 3;
const size = (b: number) => (b >= GB ? `${(b / GB).toFixed(1)} GB` : `${Math.round(b / 1024 ** 2)} MB`);
const ago = (ms: number) => (ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : ms < 172_800_000 ? `${Math.round(ms / 3_600_000)} h` : `${Math.round(ms / 86_400_000)} days`);

function disk(path: string) {
  try {
    const s = statfsSync(path);
    return { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
  } catch {
    return null;
  }
}

export async function healthReport(sql: Sql) {
  const checks: Check[] = [];

  // ---------- database ----------
  const [db] = await sql<{ bytes: number; conns: number; max: number }[]>`
    select pg_database_size(current_database())::float8 as bytes, (select count(*)::int from pg_stat_activity where datname = current_database()) as conns,
      current_setting('max_connections')::int as max`;
  const samples = await sql<{ day: string; bytes: number }[]>`select to_char(day, 'YYYY-MM-DD') as day, db_bytes::float8 as bytes from health_samples where day > current_date - 60 order by day`;
  const weekAgo = samples.find((s) => new Date(s.day).getTime() >= Date.now() - 8 * 86_400_000);
  const perDay = weekAgo && weekAgo.bytes < db.bytes ? (db.bytes - weekAgo.bytes) / Math.max(1, (Date.now() - new Date(weekAgo.day).getTime()) / 86_400_000) : null;
  const busy = db.conns / db.max;
  checks.push({
    id: "database",
    title: "Database",
    level: busy > 0.9 ? "bad" : busy > 0.7 ? "warn" : "ok",
    summary: `${size(db.bytes)}${perDay ? `, growing about ${size(perDay)} a day` : ""}; ${db.conns} of ${db.max} connections in use`,
    todo: busy > 0.7 ? "Something is holding database connections open. Restart the app (docker compose restart app); if it comes back, report it." : undefined,
    figures: [
      { label: "Size", value: size(db.bytes) },
      { label: "Connections", value: `${db.conns} / ${db.max}` },
    ],
  });

  // ---------- disk ----------
  const disks = new Map<string, { label: string; free: number; total: number }>();
  for (const [label, path] of [["Printer data and renders", config.dataDir], ["Project files", config.projectsDir]] as const) {
    const d = disk(path);
    if (d && !disks.has(`${d.total}:${d.free}`)) disks.set(`${d.total}:${d.free}`, { label, ...d });
  }
  for (const d of disks.values()) {
    const share = d.free / d.total;
    checks.push({
      id: `disk:${d.label}`,
      title: `Disk: ${d.label.toLowerCase()}`,
      level: share < 0.05 ? "bad" : share < 0.15 ? "warn" : "ok",
      summary: `${size(d.free)} free of ${size(d.total)} (${Math.round(share * 100)}%)`,
      todo: share < 0.15 ? "Make room: Admin → Diagnostics → Storage shows what printer data costs to keep; old timelapses and finished projects' files are the usual space." : undefined,
    });
  }

  // ---------- background work ----------
  const [q] = await sql<{ queued: number; running: number; failed: number; oldest: number | null }[]>`
    select count(*) filter (where status = 'queued')::int as queued, count(*) filter (where status = 'running')::int as running,
      count(*) filter (where status = 'failed' and updated_at > now() - interval '1 day')::int as failed,
      extract(epoch from now() - min(created_at) filter (where status = 'queued'))::float8 * 1000 as oldest
    from work_jobs`;
  const stuck = (q.oldest ?? 0) > 30 * 60_000;
  checks.push({
    id: "work",
    title: "Imports and planning",
    level: stuck ? "bad" : q.failed ? "warn" : "ok",
    summary: q.queued || q.running ? `${q.running} running, ${q.queued} waiting${q.oldest ? ` (oldest ${ago(q.oldest)})` : ""}` : "nothing waiting",
    todo: stuck ? "Jobs have waited over half an hour. Check that the app (or its worker) is running: docker compose ps; its log says why." : q.failed ? `${q.failed} failed in the last day; the project they're in says why.` : undefined,
  });

  const [s] = await sql<{ queued: number; failed: number; done: number }[]>`
    select count(*) filter (where status in ('queued', 'running'))::int as queued, count(*) filter (where status = 'failed' and created_at > now() - interval '1 day')::int as failed,
      count(*) filter (where status = 'done' and created_at > now() - interval '1 day')::int as done
    from slice_jobs`;
  const slicer = !!process.env.SLICER_URL || !!process.env.BAMBU_CLI;
  checks.push({
    id: "slicing",
    title: "Slicing",
    level: !slicer ? "warn" : s.failed > Math.max(3, s.done) ? "bad" : s.failed ? "warn" : "ok",
    summary: !slicer ? "no slicer set up: grams and hours are estimated from each part's volume" : `${s.done} sliced in the last day, ${s.queued} waiting, ${s.failed} failed`,
    todo: !slicer ? "Set SLICER_URL to the slicer service (docs/DEPLOY.md)." : s.failed ? "Retry them from the project's Slicing page; if they fail again, the slicer's log (docker compose logs slicer) says why." : undefined,
  });

  // ---------- printers ----------
  const printers = (await connectionHealth(sql, [24])).filter((p) => p.transport !== "none");
  const down = printers.filter((p) => !p.connected);
  checks.push({
    id: "printers",
    title: "Printers",
    level: printers.length && down.length === printers.length ? "bad" : down.length ? "warn" : "ok",
    summary: printers.length ? `${printers.length - down.length} of ${printers.length} connected${down.length ? `; not connected: ${down.map((p) => p.name).join(", ")}` : ""}` : "no printers are connected to watch",
    todo: down.length ? "Check the printer is on and on the network; Admin → Diagnostics shows its connection history and the last error." : undefined,
  });

  // ---------- errors ----------
  const [e] = await sql<{ n: number }[]>`select count(*)::int as n from diag_events where level = 'error' and at > now() - interval '24 hours'`;
  checks.push({
    id: "errors",
    title: "Errors",
    level: e.n > 50 ? "bad" : e.n > 0 ? "warn" : "ok",
    summary: e.n ? `${e.n} in the last 24 hours` : "none in the last 24 hours",
    todo: e.n ? "Admin → Diagnostics lists them with the request each came from." : undefined,
  });

  // ---------- backups ----------
  const b = await backupStatus(sql);
  checks.push({
    id: "backups",
    title: "Backups",
    level: !b.serviceSeenAt || (b.lastOk === null && b.runs.length > 0) || (b.overdue && b.serviceRunning) || !b.serviceRunning ? "bad" : b.warnings.length ? "warn" : "ok",
    summary: b.lastOk ? `last good one ${ago(Date.now() - (b.lastOk.finishedAt ?? b.lastOk.createdAt).getTime())} ago${b.encrypted ? ", encrypted" : ", not encrypted"}` : "no good backup yet",
    todo: b.warnings[0],
  });

  // ---------- maintenance ----------
  const m = await maintenanceState(sql);
  if (m.on) checks.push({ id: "maintenance", title: "Maintenance mode", level: "warn", summary: `on since ${m.since?.toISOString().slice(0, 16).replace("T", " ")}: people can look but not change anything`, todo: "Turn it off under Admin → Maintenance once the work is done." });

  const worst: Level = checks.some((c) => c.level === "bad") ? "bad" : checks.some((c) => c.level === "warn") ? "warn" : "ok";
  return { level: worst, version: VERSION, upSince: new Date(Date.now() - process.uptime() * 1000), checks, dbSizes: samples };
}

/** Today's size, for the growth figure. */
export async function sampleHealth(sql: Sql) {
  const d = disk(config.dataDir);
  await sql`
    insert into health_samples (day, db_bytes, disk_free, disk_total) values (current_date, pg_database_size(current_database()), ${d?.free ?? null}, ${d?.total ?? null})
    on conflict (day) do update set db_bytes = excluded.db_bytes, disk_free = excluded.disk_free, disk_total = excluded.disk_total`;
}

/** Hourly upkeep: the audit log's retention (PARSEC-T-34.2) and the health sample. */
export function startHousekeeping(sql: Sql) {
  const log = logger("housekeeping");
  const run = async () => {
    try {
      const n = await pruneAuditLog(sql);
      if (n) log.info({ deleted: n }, "audit entries past the keep period removed");
      await sampleHealth(sql);
    } catch (err) {
      log.warn({ err }, "housekeeping failed");
    }
  };
  setTimeout(() => void run(), 60_000).unref();
  return setInterval(() => void run(), 3_600_000).unref();
}
