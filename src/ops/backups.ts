import { spawn } from "node:child_process";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import type { Sql } from "../db/index.ts";
import { logger } from "../obs/log.ts";

/**
 * Backups on the install's own disk (PARSEC-T-36.1, T-36.2). The `backup` service runs `cli backup loop`, which takes
 * one when it's due or when an admin asks, and records each in `backup_runs` so Admin can show them.
 *
 * With BACKUP_PASSWORD set, a backup is a restic snapshot, encrypted, of the database (pg_dump's custom format) and the
 * file folders (DATA_DIR, PROJECTS_DIR). Without it, it's what Parsec always did: a gzipped SQL dump of the database
 * alone, unencrypted; Admin says so.
 */
const log = logger("backup");

export interface BackupEnv {
  databaseUrl: string;
  dir: string;
  password: string | null;
  /** Folders a snapshot carries, besides the database. */
  folders: string[];
  /** Where pg_dump, pg_restore and psql are, when not on PATH. */
  pgBin?: string;
}

export function backupEnv(): BackupEnv {
  return {
    databaseUrl: process.env.DATABASE_URL ?? "",
    dir: process.env.BACKUP_DIR ?? "/backups",
    password: process.env.BACKUP_PASSWORD || null,
    folders: [process.env.DATA_DIR, process.env.PROJECTS_DIR].filter((d): d is string => !!d && existsSync(d)),
    pgBin: process.env.PG_BIN || undefined,
  };
}

const bin = (env: BackupEnv, name: string) => (env.pgBin ? join(env.pgBin, name) : name);

/** Run a program; its output, or an error with what it said. */
function run(cmd: string, args: string[], opts: { env?: Record<string, string>; stdin?: NodeJS.ReadableStream; stdout?: NodeJS.WritableStream } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { env: { ...process.env, ...opts.env }, stdio: [opts.stdin ? "pipe" : "ignore", opts.stdout ? "pipe" : "pipe", "pipe"] });
    let out = "";
    let err = "";
    if (opts.stdin) opts.stdin.pipe(p.stdin!);
    if (opts.stdout) p.stdout!.pipe(opts.stdout, { end: false });
    else p.stdout!.on("data", (b) => (out += b));
    p.stderr!.on("data", (b) => (err += b));
    p.on("error", (e) => reject(new Error(`${cmd}: ${e.message}`)));
    p.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} exited ${code}: ${err.trim().slice(-500)}`))));
  });
}

const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
const restic = (env: BackupEnv, args: string[]) => run("restic", ["-r", join(env.dir, "restic"), ...args], { env: { RESTIC_PASSWORD: env.password ?? "" } });

export interface BackupResult {
  snapshot: string | null;
  file: string | null;
  bytes: number;
  addedBytes: number | null;
}

/** Take one backup now. */
export async function takeBackup(env: BackupEnv, keepDays: number): Promise<BackupResult> {
  mkdirSync(env.dir, { recursive: true });
  if (!env.password) {
    const file = join(env.dir, `parsec-${stamp()}.sql.gz`);
    const tmp = `${file}.tmp`;
    const dump = spawn(bin(env, "pg_dump"), ["--no-owner", "--dbname", env.databaseUrl], { stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    dump.stderr.on("data", (b) => (err += b));
    const done = new Promise<void>((resolve, reject) => {
      dump.on("error", reject);
      dump.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`pg_dump exited ${code}: ${err.trim().slice(-500)}`))));
    });
    try {
      await Promise.all([pipeline(dump.stdout, createGzip(), createWriteStream(tmp)), done]);
    } catch (e) {
      rmSync(tmp, { force: true });
      throw e;
    }
    renameSync(tmp, file);
    // Old dumps go once they're past the keep period.
    const cutoff = Date.now() - keepDays * 86_400_000;
    for (const f of readdirSync(env.dir)) if (/^parsec-.*\.sql\.gz$/.test(f) && statSync(join(env.dir, f)).mtimeMs < cutoff) rmSync(join(env.dir, f));
    return { snapshot: null, file, bytes: statSync(file).size, addedBytes: null };
  }
  const staging = join(env.dir, "staging");
  mkdirSync(staging, { recursive: true });
  const dumpFile = join(staging, "parsec.dump");
  await run(bin(env, "pg_dump"), ["--format=custom", "--no-owner", "--file", dumpFile, "--dbname", env.databaseUrl]);
  if (!existsSync(join(env.dir, "restic", "config"))) await restic(env, ["init"]);
  const out = await restic(env, ["backup", "--json", "--tag", "parsec", "--host", "parsec", dumpFile, ...env.folders]);
  const summary = out
    .split("\n")
    .map((l) => {
      try {
        return JSON.parse(l) as { message_type?: string; snapshot_id?: string; total_bytes_processed?: number; data_added?: number };
      } catch {
        return null;
      }
    })
    .find((m) => m?.message_type === "summary");
  rmSync(dumpFile, { force: true });
  await restic(env, ["forget", "--tag", "parsec", "--keep-within", `${keepDays}d`, "--keep-last", "3", "--prune"]);
  return { snapshot: summary?.snapshot_id?.slice(0, 8) ?? null, file: null, bytes: summary?.total_bytes_processed ?? 0, addedBytes: summary?.data_added ?? null };
}

/** The backups there are, newest first. */
export async function listBackups(env: BackupEnv): Promise<{ id: string; at: Date; kind: "dump" | "snapshot"; bytes: number | null }[]> {
  const out: { id: string; at: Date; kind: "dump" | "snapshot"; bytes: number | null }[] = [];
  if (existsSync(env.dir))
    for (const f of readdirSync(env.dir)) if (/^parsec-.*\.sql\.gz$/.test(f)) out.push({ id: f, at: statSync(join(env.dir, f)).mtime, kind: "dump", bytes: statSync(join(env.dir, f)).size });
  if (env.password && existsSync(join(env.dir, "restic", "config"))) {
    const snaps = JSON.parse(await restic(env, ["snapshots", "--json", "--tag", "parsec"])) as { short_id: string; time: string }[];
    for (const s of snaps) out.push({ id: s.short_id, at: new Date(s.time), kind: "snapshot", bytes: null });
  }
  return out.sort((a, b) => b.at.getTime() - a.at.getTime());
}

/**
 * Put a backup back (PARSEC-T-36.2): the database is wiped and loaded from it, and for a snapshot the file folders are
 * restored in place. Stop the app first (docs/RESTORE.md); afterwards it runs its migrations and the file check.
 */
export async function restoreBackup(env: BackupEnv, id: string): Promise<{ kind: "dump" | "snapshot" }> {
  const wipe = ["-v", "ON_ERROR_STOP=1", "--quiet", "--dbname", env.databaseUrl, "-c", "drop schema if exists public cascade; create schema public;"];
  if (/\.sql\.gz$/.test(id)) {
    const file = id.includes("/") ? id : join(env.dir, id);
    if (!existsSync(file)) throw new Error(`there's no backup ${id} in ${env.dir}`);
    await run(bin(env, "psql"), wipe);
    await run(bin(env, "psql"), ["-v", "ON_ERROR_STOP=1", "--quiet", "--dbname", env.databaseUrl], { stdin: createReadStream(file).pipe(createGunzip()) });
    return { kind: "dump" };
  }
  if (!env.password) throw new Error("set BACKUP_PASSWORD to restore an encrypted snapshot");
  // Files go back where they were; the dump to the staging folder it was taken from.
  await restic(env, ["restore", id, "--target", "/"]);
  const dumpFile = join(env.dir, "staging", "parsec.dump");
  if (!existsSync(dumpFile)) throw new Error("that snapshot has no database dump in it");
  await run(bin(env, "psql"), wipe);
  await run(bin(env, "pg_restore"), ["--no-owner", "--exit-on-error", "--dbname", env.databaseUrl, dumpFile]);
  rmSync(dumpFile, { force: true });
  return { kind: "snapshot" };
}

// ---------- the schedule and what Admin shows ----------

export async function backupSettings(sql: Sql) {
  const [s] = await sql<{ everyHours: number; keepDays: number }[]>`select backup_every_hours as "everyHours", backup_keep_days as "keepDays" from site_settings limit 1`;
  return s ?? { everyHours: 24, keepDays: 30 };
}

export async function saveBackupSettings(sql: Sql, next: { everyHours?: number; keepDays?: number }) {
  const cur = await backupSettings(sql);
  await sql`update site_settings set backup_every_hours = ${next.everyHours ?? cur.everyHours}, backup_keep_days = ${next.keepDays ?? cur.keepDays}`;
  return backupStatus(sql);
}

export async function requestBackup(sql: Sql, userId: string) {
  const [busy] = await sql`select 1 from backup_runs where status in ('requested', 'running') and created_at > now() - interval '1 day'`;
  if (!busy) await sql`insert into backup_runs (status, requested_by) values ('requested', ${userId})`;
  return backupStatus(sql);
}

/** What Admin shows: the schedule, the last runs, and whether anything's wrong. */
export async function backupStatus(sql: Sql) {
  const settings = await backupSettings(sql);
  const runs = await sql<{ id: number; status: string; createdAt: Date; startedAt: Date | null; finishedAt: Date | null; snapshot: string | null; file: string | null; bytes: number | null; addedBytes: number | null; error: string | null; by: string | null }[]>`
    select b.id, b.status, b.created_at as "createdAt", b.started_at as "startedAt", b.finished_at as "finishedAt", b.snapshot, b.file, b.bytes::float8 as bytes,
      b.added_bytes::float8 as "addedBytes", b.error, coalesce(nullif(u.display_name, ''), u.email) as by
    from backup_runs b left join users u on u.id = b.requested_by order by b.id desc limit 20`;
  const [beat] = await sql<{ at: Date; detail: { encrypted?: boolean; folders?: string[]; dir?: string } }[]>`select at, detail from service_beats where service = 'backup'`;
  const lastOk = runs.find((r) => r.status === "ok") ?? null;
  const lastFailed = runs.find((r) => r.status === "failed") ?? null;
  const serviceRunning = !!beat && Date.now() - beat.at.getTime() < 10 * 60_000;
  const overdue = !lastOk || Date.now() - (lastOk.finishedAt ?? lastOk.createdAt).getTime() > settings.everyHours * 1.5 * 3_600_000;
  const warnings: string[] = [];
  if (!beat) warnings.push("The backup service has never checked in. On the server, start it: docker compose up -d backup.");
  else if (!serviceRunning) warnings.push(`The backup service last checked in ${Math.round((Date.now() - beat.at.getTime()) / 60_000)} minutes ago; it should every minute. Check it on the server: docker compose ps backup.`);
  if (lastFailed && (!lastOk || lastFailed.id > lastOk.id)) warnings.push(`The last backup failed: ${lastFailed.error ?? "no reason given"}.`);
  else if (overdue && beat) warnings.push(lastOk ? "The last good backup is older than the schedule allows." : "There's no good backup yet.");
  if (beat && !beat.detail.encrypted) warnings.push("Backups aren't encrypted and only hold the database, not uploaded files. Set BACKUP_PASSWORD in the server's .env to change that.");
  return { ...settings, encrypted: beat?.detail.encrypted ?? null, folders: beat?.detail.folders ?? [], serviceSeenAt: beat?.at ?? null, serviceRunning, lastOk, overdue, warnings, runs };
}

/** One look: run a backup if one's asked for or due. Never throws. */
export async function backupTick(sql: Sql, env: BackupEnv): Promise<"ran" | "failed" | "idle"> {
  await sql`
    insert into service_beats (service, at, detail) values ('backup', now(), ${sql.json({ encrypted: !!env.password, folders: env.password ? env.folders : [], dir: env.dir })})
    on conflict (service) do update set at = now(), detail = excluded.detail`;
  const { everyHours, keepDays } = await backupSettings(sql);
  const [run0] = await sql<{ id: number }[]>`
    update backup_runs set status = 'running', started_at = now() where id = (select id from backup_runs where status = 'requested' order by id limit 1 for update skip locked) returning id`;
  let id = run0?.id;
  if (!id) {
    const [last] = await sql<{ at: Date }[]>`select coalesce(started_at, created_at) as at from backup_runs where status in ('ok', 'failed', 'running') order by id desc limit 1`;
    if (last && Date.now() - last.at.getTime() < everyHours * 3_600_000) return "idle";
    [{ id }] = await sql<{ id: number }[]>`insert into backup_runs (status, started_at) values ('running', now()) returning id`;
  }
  try {
    const r = await takeBackup(env, keepDays);
    await sql`update backup_runs set status = 'ok', finished_at = now(), snapshot = ${r.snapshot}, file = ${r.file ? r.file.split("/").pop()! : null}, bytes = ${r.bytes}, added_bytes = ${r.addedBytes} where id = ${id}`;
    log.info({ snapshot: r.snapshot, file: r.file, bytes: r.bytes }, "backup ok");
    return "ran";
  } catch (e) {
    const message = (e as Error).message.slice(0, 1000);
    await sql`update backup_runs set status = 'failed', finished_at = now(), error = ${message} where id = ${id}`;
    log.error({ err: e }, "backup failed");
    return "failed";
  }
}

/** The backup service: a look every minute. A run that the service died in is marked failed when it comes back. */
export async function backupLoop(sql: Sql, env: BackupEnv) {
  await sql`update backup_runs set status = 'failed', finished_at = now(), error = 'the backup service stopped while it ran' where status = 'running'`.catch(() => {});
  for (;;) {
    await backupTick(sql, env).catch((e) => log.warn({ err: e }, "backup check failed; trying again in a minute"));
    await new Promise((r) => setTimeout(r, 60_000));
  }
}
