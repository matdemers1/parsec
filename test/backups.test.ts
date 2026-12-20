import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { backupStatus, backupTick, listBackups, requestBackup, restoreBackup, takeBackup, type BackupEnv } from "../src/ops/backups.ts";

/** PARSEC-T-36.2: a backup is only a backup once it has been put back. */

// restic answers `restic version`; the Postgres tools `--version`.
const onPath = (name: string, dir?: string) => {
  try {
    execFileSync(dir ? join(dir, name) : name, [name === "restic" ? "version" : "--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
// Homebrew keeps the Postgres tools off PATH.
const pgBin = [process.env.PG_BIN, "/opt/homebrew/opt/postgresql@16/bin", "/usr/local/opt/postgresql@16/bin"].find((d) => d && onPath("pg_dump", d));
const havePg = !!pgBin || onPath("pg_dump");
const haveRestic = onPath("restic");

const envFor = (password: string | null): BackupEnv => ({ databaseUrl: config.databaseUrl, dir: mkdtempSync(join(tmpdir(), "parsec-backup-")), password, folders: [], pgBin });

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
}, 60_000);

afterAll(async () => {
  await sql.end();
});

const marker = async (name: string) => (await sql<{ id: number }[]>`insert into projects (slug, name) values (${name}, ${name}) returning id`)[0].id;
const has = async (name: string) => (await sql`select 1 from projects where slug = ${name}`).length > 0;

describe.skipIf(!havePg)("plain backups", () => {
  it("a dump taken, the database wiped, then restored, has what it had", async () => {
    const env = envFor(null);
    await marker("before-backup");
    const b = await takeBackup(env, 30);
    expect(b.file && existsSync(b.file)).toBe(true);
    await marker("after-backup");
    await sql.unsafe("drop schema public cascade; create schema public;");
    expect((await listBackups(env)).length).toBe(1);
    await restoreBackup(env, (await listBackups(env))[0].id);
    expect(await has("before-backup")).toBe(true);
    expect(await has("after-backup")).toBe(false);
    // The audit log is still append-only after a restore.
    await sql`insert into audit_log (action, detail) values ('settings.changed', '{}')`;
    await expect(sql`delete from audit_log`).rejects.toThrow(/can't be changed/);
  }, 60_000);

  it("Back up now is picked up by the backup service on its next minute, and shows on the page", async () => {
    const env = envFor(null);
    const [{ id: admin }] = await sql<{ id: string }[]>`insert into users (email, role, status) values ('backup-admin@parsec.test', 'admin', 'active') returning id`;
    await requestBackup(sql, admin);
    expect(await backupTick(sql, env)).toBe("ran");
    const s = await backupStatus(sql);
    expect(s.runs[0]).toMatchObject({ status: "ok" });
    expect(s.warnings.join(" ")).toMatch(/aren't encrypted/);
  }, 60_000);
});

describe.skipIf(!havePg || !haveRestic)("encrypted snapshots (restic)", () => {
  it("a snapshot taken, the database wiped, then restored, has what it had", async () => {
    const env = envFor("a-test-backup-password");
    await marker("before-snapshot");
    const b = await takeBackup(env, 30);
    expect(b.snapshot).toBeTruthy();
    await sql.unsafe("drop schema public cascade; create schema public;");
    await restoreBackup(env, b.snapshot!);
    expect(await has("before-snapshot")).toBe(true);
  }, 120_000);
});
