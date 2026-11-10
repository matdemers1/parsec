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

export async function migrate() {
  await sql`create table if not exists schema_migrations (name text primary key, at timestamptz not null default now())`;
  const done = new Set((await sql<{ name: string }[]>`select name from schema_migrations`).map((r) => r.name));
  const dir = migrationsDir();
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(f)) continue;
    await sql.begin(async (tx) => {
      await tx.unsafe(readFileSync(join(dir, f), "utf8"));
      await tx.unsafe(`insert into schema_migrations (name) values ('${f.replace(/'/g, "''")}')`);
    });
    console.log(`[db] applied ${f}`);
  }
}
