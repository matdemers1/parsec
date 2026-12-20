import postgres from "postgres";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../config.ts";

export const sql = postgres(config.databaseUrl, {
  max: 10,
  onnotice: () => {},
  types: {
    bigint: { to: 20, from: [20], serialize: (x: number) => String(x), parse: (x: string) => Number(x) },
    numeric: { to: 1700, from: [1700], serialize: (x: number) => String(x), parse: (x: string) => Number(x) },
  },
  transform: { undefined: null },
});
export type Sql = typeof sql;

function migrationsDir() {
  // In the bundled build migrations sit next to dist/server.js; in dev, next to this file.
  const here = dirname(fileURLToPath(import.meta.url));
  for (const d of [join(here, "migrations"), join(here, "db", "migrations")]) {
    try {
      readdirSync(d);
      return d;
    } catch {}
  }
  throw new Error("migrations dir not found");
}

/** Any number fixed for Parsec's migration lock; pg_advisory_lock takes a bigint. */
export const MIGRATION_LOCK = 7_243_510_113;

/**
 * Runs the migrations not yet applied. Several containers starting at once (a web and a worker, or two webs in a
 * rolling deploy, PARSEC-T-25.8) take turns on an advisory lock, so each migration runs exactly once.
 */
export async function migrate(db: Sql = sql) {
  const conn = await db.reserve();
  try {
    await conn`select pg_advisory_lock(${MIGRATION_LOCK})`;
    await conn`create table if not exists schema_migrations (name text primary key, at timestamptz not null default now())`;
    // Read after the lock: whoever held it before may have just applied some.
    const done = new Set((await conn<{ name: string }[]>`select name from schema_migrations`).map((r) => r.name));
    const dir = migrationsDir();
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      if (done.has(f)) continue;
      await conn.unsafe("begin");
      try {
        await conn.unsafe(readFileSync(join(dir, f), "utf8"));
        await conn.unsafe(`insert into schema_migrations (name) values ('${f.replace(/'/g, "''")}')`);
        await conn.unsafe("commit");
      } catch (e) {
        await conn.unsafe("rollback").catch(() => {});
        throw e;
      }
      console.log(`[db] applied ${f}`);
    }
  } finally {
    await conn`select pg_advisory_unlock(${MIGRATION_LOCK})`.catch(() => {});
    conn.release();
  }
}
