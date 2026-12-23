import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import postgres from "postgres";

/**
 * The server the browser tests run against: a database named parsec_browser, dropped and made again, filled with the demo
 * data. It watches no printers, slices nothing and calls nobody: Cloudflare's human check answers yes here.
 * With FROZEN (a time), the clock stands still there and in the database, so two runs draw the same pages (pictures.ts).
 */
const frozen = Date.parse(process.env.FROZEN ?? "");
if (frozen) {
  const Real = Date;
  globalThis.Date = class extends Real {
    constructor(...a: unknown[]) {
      super(...((a.length ? a : [frozen]) as [number]));
    }
    static now = () => frozen;
  } as DateConstructor;
}
const name = process.env.BROWSER_DB ?? "parsec_browser";
if (!/^parsec_browser\w*$/.test(name)) throw new Error("the browser tests only wipe databases named parsec_browser…");
const admin = process.env.TEST_DATABASE_URL ?? "postgresql://parsec:parsec@127.0.0.1:5435/parsec_test";
const url = new URL(admin);
url.pathname = `/${name}`;
const db = postgres(admin, { max: 1 });
await db.unsafe(`drop database if exists ${name} with (force)`);
await db.unsafe(`create database ${name}`);
if (frozen) {
  await db.unsafe(`alter database ${name} set search_path = public, pg_catalog`);
  const inside = postgres(url.toString(), { max: 1 });
  await inside.unsafe(`create function public.now() returns timestamptz language sql stable as $$ select '${new Date(frozen).toISOString()}'::timestamptz $$`);
  await inside.end();
}
await db.end();

const dir = `./tmp/browser/${name}`;
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
const port = process.env.PORT ?? "8899";
Object.assign(process.env, { DATABASE_URL: url.toString(), BASE_URL: `http://localhost:${port}`, PORT: port, PARSEC_WATCH: "off", DATA_DIR: `${dir}/data`, PROJECTS_DIR: `${dir}/projects`, LIBRARY_DIR: `${dir}/library`, FILES_DIR: `${dir}/files`, SLICER_URL: "", BAMBU_CLI: "" });

const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const to = new URL(input instanceof Request ? input.url : String(input));
  if (to.hostname === "challenges.cloudflare.com") return Response.json({ success: true, action: "dropoff" });
  if (to.hostname !== "localhost" && to.hostname !== "127.0.0.1") throw new Error(`the browser tests call nobody: ${to.hostname}`);
  return real(input, init);
};

const { migrate, sql } = await import("../../src/db/index.ts");
const { config } = await import("../../src/config.ts");
const { seedDemo } = await import("../../src/demo/seed.ts");
const { SEED_DIR } = await import("../../src/routes/api.ts");
await migrate();
const demo = await seedDemo(sql, { big: false, seedDir: SEED_DIR, secretKey: config.secretKey, pepper: config.pepper, baseUrl: config.baseUrl, log: () => undefined });
// Random in the demo, the same every time here.
if (frozen) {
  const spread = (col: string, step: string) => sql.unsafe(`update sessions s set ${col} = now() - o.n * interval '${step}' from (select s2.id, row_number() over (order by u.email, s2.user_agent, s2.ip) as n from sessions s2 join users u on u.id = s2.user_id) o where o.id = s.id`);
  await spread("last_seen_at", "95 minutes");
  await spread("created_at", "17 hours");
}
writeFileSync(process.env.BROWSER_ACCOUNT ?? "./tmp/browser/account.json", JSON.stringify({ email: demo.accounts[0].email, password: demo.password }), { mode: 0o600 });
await import("../../src/main.ts");

/**
 * A stand-in printer: the tests say what it reports (POST /<printer id> on the next port up), and Parsec takes it the way
 * it takes a real report. No printer or broker is involved; the watcher's own connections are tested in api.test.ts.
 */
const { createServer } = await import("node:http");
const { applyReport, latestReports, printerEvents } = await import("../../src/domain/watcher.ts");
const seen = new Map<number, Awaited<ReturnType<typeof applyReport>>>();
createServer(async (rq, rs) => {
  const id = Number(rq.url?.slice(1));
  let body = "";
  for await (const chunk of rq) body += chunk;
  const [was] = await sql<{ state: string | null; job: string | null; report: Record<string, unknown> | null }[]>`select state, job, report from printer_status where printer_id = ${id}`;
  const report = { ...latestReports.get(id)?.report, ...was?.report, ...(JSON.parse(body) as Record<string, unknown>) };
  seen.set(id, await applyReport(sql, id, seen.get(id) ?? { state: was?.state ?? null, job: was?.job ?? null, plateId: null, jobId: null }, report, () => undefined, report));
  latestReports.set(id, { report, at: new Date() });
  printerEvents.emit("report", id);
  rs.end("ok");
}).listen(Number(port) + 1, "127.0.0.1");
