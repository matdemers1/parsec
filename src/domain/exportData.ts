import { createReadStream, createWriteStream, existsSync, writeFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import type { Context } from "hono";
import { Zip, ZipPassThrough } from "fflate";
import { openZip } from "./zipread.ts";
import type { Sql } from "../db/index.ts";
import { config } from "../config.ts";
import { audit } from "../auth/rbac.ts";
import { Forbidden, NotFound, type Project } from "./projects.ts";
import { VERSION } from "../version.ts";
import { BRAND } from "../brand.ts";

/**
 * Export and import (PARSEC-T-36.5). A project exports as a zip: `project.json` (its rows, table by table) and `files/`
 * (its folder under PROJECTS_DIR). Importing one, here or on another install, makes a new project owned by whoever
 * brings it in: every id is new, ids inside the rows are mapped to the new ones, and anything that pointed outside
 * the project (printers, libraries, people) is let go, so plates are planned again on the importer's printers.
 *
 * Which tables: every table with a project_id, except who's in it and its links (members, invites, drop-off links,
 * groups), work in flight (uploads, jobs, slice queue) and what belongs to someone else (printers, libraries, kits).
 */
export const FORMAT = "parsec-project/1";
const SKIP = new Set(["project_members", "invites", "share_links", "uploads", "work_jobs", "slice_jobs", "project_libraries", "kit_prints", "project_printers", "project_groups", "runout_templates", "audit_log", "admin_alerts"]);
/** What a project points at that belongs to someone: never brought along. */
const LET_GO = new Set(["printers", "libraries", "library_files", "kits", "relays", "spools", "bambu_accounts"]);
/** Tables without a project_id that still belong to one, and how to find their rows. */
const VIA: Record<string, string> = { stage_progress: "stage_id in (select id from stages where project_id = $1)" };

interface Fk {
  child: string;
  cols: string[];
  parent: string;
  pcols: string[];
}
interface Col {
  name: string;
  json: boolean;
  nullable: boolean;
  generated: boolean;
  serial: boolean;
}

async function schema(sql: Sql) {
  const fks = await sql<Fk[]>`
    select conrelid::regclass::text as child, confrelid::regclass::text as parent,
      array(select a.attname::text from unnest(conkey) with ordinality k(n, i) join pg_attribute a on a.attrelid = conrelid and a.attnum = k.n order by k.i) as cols,
      array(select a.attname::text from unnest(confkey) with ordinality k(n, i) join pg_attribute a on a.attrelid = confrelid and a.attnum = k.n order by k.i) as pcols
    from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace`;
  const cols = await sql<{ table: string; name: string; json: boolean; nullable: boolean; generated: boolean; serial: boolean }[]>`
    select table_name as table, column_name as name, data_type in ('json', 'jsonb') as json, is_nullable = 'YES' as nullable, is_generated = 'ALWAYS' or identity_generation = 'ALWAYS' as generated,
      coalesce(column_default like 'nextval(%' or identity_generation is not null, false) as serial
    from information_schema.columns c where table_schema = 'public'
      and exists (select 1 from information_schema.tables t where t.table_schema = 'public' and t.table_name = c.table_name and t.table_type = 'BASE TABLE')`;
  const pks = await sql<{ table: string; cols: string[] }[]>`
    select conrelid::regclass::text as table, array(select a.attname::text from unnest(conkey) k(n) join pg_attribute a on a.attrelid = conrelid and a.attnum = k.n) as cols
    from pg_constraint where contype = 'p' and connamespace = 'public'::regnamespace`;
  const withProject = [...new Set(cols.filter((c) => c.name === "project_id").map((c) => c.table))].filter((t) => !SKIP.has(t));
  const tables = [...withProject, ...Object.keys(VIA)];
  // Parents first.
  const order: string[] = [];
  const pending = new Set(tables);
  while (pending.size) {
    const ready = [...pending].filter((t) => !fks.some((f) => f.child === t && f.parent !== t && pending.has(f.parent)));
    if (!ready.length) throw new Error(`the tables ${[...pending].join(", ")} point at each other; export doesn't know which comes first`);
    for (const t of ready.sort()) {
      order.push(t);
      pending.delete(t);
    }
  }
  const colsOf = (t: string): Col[] => cols.filter((c) => c.table === t);
  const pkOf = (t: string) => pks.find((p) => p.table === t)?.cols ?? [];
  return { order, fks, colsOf, pkOf };
}

const projectRow = async (sql: Sql, id: number) => (await sql.unsafe(`select * from projects where id = $1`, [id]))[0] as Record<string, unknown>;

/** The rows of one project, table by table. */
export async function projectRows(sql: Sql, projectId: number) {
  const s = await schema(sql);
  const tables: Record<string, Record<string, unknown>[]> = {};
  for (const t of s.order) tables[t] = (await sql.unsafe(`select * from ${t} where ${VIA[t] ?? "project_id = $1"}`, [projectId])) as unknown as Record<string, unknown>[];
  return { project: await projectRow(sql, projectId), tables };
}

function filesUnder(root: string): { name: string; path: string }[] {
  if (!existsSync(root)) return [];
  const out: { name: string; path: string }[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) out.push({ name: `files/${relative(root, p).split(sep).join("/")}`, path: p });
    }
  };
  walk(root);
  return out;
}

/** Write a zip to `out`: JSON entries and files from disk, stored as they are. */
async function writeZip(out: NodeJS.WritableStream, json: { name: string; data: unknown }[], files: { name: string; path: string }[]) {
  await new Promise<void>((resolveZip, reject) => {
    const zip = new Zip((err, chunk, final) => {
      if (err) return reject(err);
      out.write(chunk);
      if (final) resolveZip();
    });
    void (async () => {
      try {
        for (const j of json) {
          const e = new ZipPassThrough(j.name);
          zip.add(e);
          e.push(new TextEncoder().encode(JSON.stringify(j.data, null, 1)), true);
        }
        for (const f of files) {
          const e = new ZipPassThrough(f.name);
          zip.add(e);
          for await (const chunk of createReadStream(f.path)) e.push(chunk as Uint8Array);
          e.push(new Uint8Array(0), true);
        }
        zip.end();
      } catch (e) {
        reject(e as Error);
      }
    })();
  });
}

async function projectZip(sql: Sql, p: { id: number; kind: string; runout: boolean }, out: NodeJS.WritableStream) {
  if (p.kind === "falcon") throw new Forbidden("the v1 build's project lives in its own folders and can't be exported");
  if (p.runout) throw new Forbidden("common prints aren't a project to export");
  const rows = await projectRows(sql, p.id);
  await writeZip(out, [{ name: "project.json", data: { format: FORMAT, version: VERSION, exportedAt: new Date(), ...rows } }], filesUnder(join(config.projectsDir, String(p.id))));
}

const safeName = (s: string) => s.replace(/[^a-z0-9-]+/gi, "-").slice(0, 60) || "project";

/** GET a project's zip. */
export async function exportProject(c: Context, sql: Sql, project: Project) {
  const dir = mkdtempSync(join(tmpdir(), "parsec-export-"));
  const file = join(dir, "project.zip");
  try {
    const out = createWriteStream(file);
    await projectZip(sql, project, out);
    await new Promise((r) => out.end(r));
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  const body = Readable.toWeb(createReadStream(file).on("close", () => rmSync(dir, { recursive: true, force: true }))) as ReadableStream;
  return new Response(body, {
    headers: { "Content-Type": "application/zip", "Content-Length": String(statSync(file).size), "Content-Disposition": `attachment; filename="${safeName(project.slug)}.parsec.zip"` },
  });
}

/**
 * Everything an account has (PARSEC-T-36.5): `account.json` (the account, its printers without their secrets, its
 * shelf and its own colours) and one project zip for each project it owns, each importable on its own.
 */
export async function exportAccount(c: Context, sql: Sql, userId: string) {
  const [u] = await sql<{ email: string }[]>`select email from users where id = ${userId}`;
  if (!u) throw new NotFound("no such account");
  const dir = mkdtempSync(join(tmpdir(), "parsec-export-"));
  try {
    const account = {
      format: "parsec-account/1",
      version: VERSION,
      exportedAt: new Date(),
      user: (await sql`select id, email, display_name, role, status, created_at, plan from users where id = ${userId}`)[0],
      groups: await sql`select g.name from group_members m join groups g on g.id = m.group_id where m.user_id = ${userId}`,
      printers: await sql`select id, code, name, model, nozzle, connection, created_at from printers where owner_id = ${userId}`,
      spools: await sql`select * from spools where owner_id = ${userId}`,
      spoolOrders: await sql`select * from spool_orders where owner_id = ${userId}`,
      filaments: await sql`select * from filaments where owner_id = ${userId}`,
      barcodes: await sql`select * from barcodes where owner_id = ${userId}`,
      libraries: await sql`select id, slug, name, profile, source, created_at from libraries where owner_id = ${userId}`,
      kits: await sql`select * from kits where owner_id = ${userId}`,
      apiTokens: await sql`select name, prefix, scope, created_at, last_used_at, expires_at, revoked_at from api_tokens where user_id = ${userId}`,
      memberships: await sql`select p.slug, p.name, m.role from project_members m join projects p on p.id = m.project_id where m.user_id = ${userId}`,
    };
    const owned = await sql<{ id: number; slug: string; kind: string; runout: boolean }[]>`
      select p.id, p.slug, p.kind, p.runout from projects p join project_members m on m.project_id = p.id and m.user_id = ${userId} and m.role = 'owner'
      where p.kind <> 'falcon' and not p.runout and not p.setup order by p.id`;
    const inner: { name: string; path: string }[] = [];
    for (const p of owned) {
      const f = join(dir, `${p.id}.zip`);
      const out = createWriteStream(f);
      await projectZip(sql, p, out);
      await new Promise((r) => out.end(r));
      inner.push({ name: `projects/${safeName(p.slug)}.parsec.zip`, path: f });
    }
    const file = join(dir, "account.zip");
    const out = createWriteStream(file);
    await writeZip(out, [{ name: "account.json", data: account }], inner);
    await new Promise((r) => out.end(r));
    const body = Readable.toWeb(createReadStream(file).on("close", () => rmSync(dir, { recursive: true, force: true }))) as ReadableStream;
    return new Response(body, {
      headers: { "Content-Type": "application/zip", "Content-Length": String(statSync(file).size), "Content-Disposition": `attachment; filename="parsec-account-${new Date().toISOString().slice(0, 10)}.zip"` },
    });
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

// ---------- import ----------

const revive = (v: unknown): unknown => (v && typeof v === "object" && (v as { type?: string }).type === "Buffer" && Array.isArray((v as { data?: unknown }).data) ? Buffer.from((v as { data: number[] }).data) : v);

/**
 * Unzip `file` into `dir` through the limited zip reader (sizes and ratios capped, as for any upload), refusing paths
 * that climb out of it. Returns project.json's content.
 */
async function unzipTo(file: string, dir: string): Promise<unknown> {
  const zip = openZip(file);
  try {
    const manifest = await zip.text("project.json");
    if (manifest === null) throw new Forbidden(`that isn't a ${BRAND.name} project export: there's no project.json in it`);
    for (const name of zip.names) {
      if (!name.startsWith("files/") || name.endsWith("/")) continue;
      const target = resolve(dir, name.slice("files/".length));
      if (!target.startsWith(resolve(dir) + sep)) throw new Forbidden(`the export has a file outside its folder: ${name}`);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, (await zip.bytes!(name))!);
    }
    return JSON.parse(manifest);
  } finally {
    zip.close();
  }
}

/**
 * Bring an exported project in as a new project owned by `userId`. `file` is the zip. Returns the new project's id and
 * slug, and how many rows of each table came in.
 */
export async function importProject(sql: Sql, userId: string, file: string): Promise<{ id: number; slug: string; rows: Record<string, number> }> {
  const staging = mkdtempSync(join(tmpdir(), "parsec-import-"));
  try {
    const data = (await unzipTo(file, staging)) as { format?: string; project?: Record<string, unknown>; tables?: Record<string, Record<string, unknown>[]> };
    if (data.format !== FORMAT || !data.project || !data.tables) throw new Forbidden(`that isn't a ${BRAND.name} project export, or it's from a version this one can't read`);
    const s = await schema(sql);
    const counts: Record<string, number> = {};
    const result = await sql.begin(async (tx) => {
      // ids[table][old id] = new id, for every table with a serial key.
      const ids: Record<string, Map<string, unknown>> = { projects: new Map() };
      const exists = async (table: string, col: string, v: unknown) => (await tx.unsafe(`select 1 from ${table} where ${col} = $1 limit 1`, [v as never])).length > 0;
      const inSet = (t: string) => t === "projects" || s.order.includes(t);

      /** One row, its references mapped; null when it can't come in. */
      const mapRow = async (table: string, row: Record<string, unknown>) => {
        const out: Record<string, unknown> = {};
        const cols = s.colsOf(table);
        const pk = s.pkOf(table);
        for (const c of cols) {
          if (c.generated || !(c.name in row)) continue;
          if (c.serial && pk.length === 1 && pk[0] === c.name) continue;
          out[c.name] = revive(row[c.name]);
        }
        for (const f of s.fks.filter((x) => x.child === table)) {
          // A key of several columns (parts by project and elem) carries the project id, which is mapped on its own.
          if (f.cols.length > 1) continue;
          const col = f.cols[0];
          const v = out[col];
          if (v === null || v === undefined) continue;
          const nullable = cols.find((c) => c.name === col)?.nullable ?? true;
          let to: unknown;
          if (f.parent === "projects") to = ids.projects.get(String(v));
          else if (inSet(f.parent)) to = ids[f.parent]?.get(String(v));
          // Who did it: nobody here, unless the column needs someone, then the importer.
          else if (f.parent === "users") to = nullable ? null : userId;
          // Someone else's printers, libraries and kits never come along, even on the same install.
          else if (LET_GO.has(f.parent)) to = undefined;
          else to = (await exists(f.parent, f.pcols[0], v)) ? v : undefined;
          if (to === undefined) {
            if (!nullable) return null;
            to = null;
          }
          out[col] = to;
        }
        return out;
      };

      // The project itself: a new slug, owned by the importer, never public until they say.
      const p = { ...data.project! };
      const base = String(p.slug ?? "imported").replace(/-imported(-\d+)?$/, "");
      let slug = `${base}-imported`;
      for (let n = 2; await exists("projects", "slug", slug); n++) slug = `${base}-imported-${n}`;
      const prow = await mapRow("projects", p);
      if (!prow) throw new Forbidden("the project row can't come in");
      Object.assign(prow, { slug, public: false, setup: false, runout: false, archived_at: null });
      const pjson = new Set(s.colsOf("projects").filter((c) => c.json).map((c) => c.name));
      const pkeys = Object.keys(prow);
      const [{ id }] = (await tx.unsafe(`insert into projects (${pkeys.map((k) => `"${k}"`).join(", ")}) values (${pkeys.map((_, i) => `$${i + 1}`).join(", ")}) returning id`, pkeys.map((k) => (pjson.has(k) && prow[k] !== null ? JSON.stringify(prow[k]) : prow[k])) as never[])) as unknown as { id: number }[];
      ids.projects.set(String(p.id), id);
      await tx`insert into project_members (project_id, user_id, role) values (${id}, ${userId}, 'owner')`;

      for (const table of s.order) {
        const rows = data.tables![table] ?? [];
        const pk = s.pkOf(table);
        const serial = pk.length === 1 && s.colsOf(table).find((c) => c.name === pk[0])?.serial;
        ids[table] ??= new Map();
        counts[table] = 0;
        for (const row of rows) {
          const r = await mapRow(table, row);
          if (!r) continue;
          // Composite keys that include the project id (parts by project and elem): the project id is all that changes.
          if ("project_id" in r) r.project_id = id;
          // A plate no longer has its printer: it's planned again below.
          const keys = Object.keys(r);
          const returning = serial ? ` returning "${pk[0]}" as id` : "";
          const json = new Set(s.colsOf(table).filter((c) => c.json).map((c) => c.name));
          const res = (await tx.unsafe(`insert into ${table} (${keys.map((k) => `"${k}"`).join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")})${returning}`, keys.map((k) => (json.has(k) && r[k] !== null ? JSON.stringify(r[k]) : r[k])) as never[])) as unknown as { id: unknown }[];
          if (serial) ids[table].set(String(row[pk[0]]), res[0].id);
          counts[table]++;
        }
      }
      return { id, slug };
    });
    // Its files, in the new project's folder.
    const dest = join(config.projectsDir, String(result.id));
    if (existsSync(staging) && readdirSync(staging).length) {
      mkdirSync(dest, { recursive: true });
      const { cpSync } = await import("node:fs");
      cpSync(staging, dest, { recursive: true });
    }
    await audit(sql, { actorId: userId, action: "project.imported", projectId: result.id, object: String(data.project.name ?? result.slug), detail: { rows: counts, from: data.project.slug } });
    return { ...result, rows: counts };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/** Delete a project for good: its rows, and its folder (PARSEC-T-36.5). */
export async function deleteProject(sql: Sql, project: Project) {
  if (project.kind === "falcon") throw new Forbidden("the v1 build's project can't be deleted from here");
  if (project.runout) throw new Forbidden("common prints go with their owner's account");
  await sql.begin(async (tx) => {
    await tx`update plates set printer_id = null where project_id = ${project.id}`;
    await tx`delete from projects where id = ${project.id}`;
  });
  rmSync(join(config.projectsDir, String(project.id)), { recursive: true, force: true });
}
