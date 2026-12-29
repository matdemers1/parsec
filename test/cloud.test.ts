import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { Aedes } from "aedes";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { upsertOwner } from "../src/auth/login.ts";
import { createToken } from "../src/auth/tokens.ts";
import { setBambuTransport, type Task } from "../src/bambu/cloud.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { backfillTasks, libraryKeyFor, syncCloud } from "../src/domain/cloudPrinters.ts";
import { printerLibrary } from "../src/domain/printers.ts";
import { backoffMs, cloudError, startWatcher } from "../src/domain/watcher.ts";
import { setWatcher, SEED_DIR } from "../src/routes/api.ts";
import { createApp } from "../src/server.ts";

/** P-21 / T-21.4: printers watched through Bambu's cloud, against a stand-in Bambu API and cloud broker. */

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const TOKEN = `${b64({ alg: "HS256" })}.${b64({ username: "u_1111", exp: Math.floor(Date.now() / 1000) + 90 * 86400 })}.c2ln`;
const PASSWORD = "bambu-password";
const A1 = "03919D000000001";
const X1C = "00M09A350100123";

// ---------- the Bambu API ----------
let online = true;
let tasks: Record<string, unknown>[] = [];
const api = new Hono();
api.post("/v1/user-service/user/login", async (c) => {
  const b = await c.req.json<{ password?: string }>();
  return b.password === PASSWORD ? c.json({ accessToken: TOKEN, refreshToken: TOKEN, expiresIn: 7776000 }) : c.json({ error: "Incorrect password" }, 400);
});
const authed = (h?: string) => h === `Bearer ${TOKEN}`;
api.get("/v1/design-user-service/my/preference", (c) => (authed(c.req.header("authorization")) ? c.json({ uid: 1111 }) : c.json({}, 401)));
api.get("/v1/iot-service/api/user/bind", (c) =>
  authed(c.req.header("authorization"))
    ? c.json({
        devices: [
          { dev_id: A1, name: "A1 one", online, print_status: "IDLE", dev_model_name: "N2S", dev_product_name: "A1", dev_access_code: "SECRET99", nozzle_diameter: 0.4 },
          { dev_id: X1C, name: "R2D2", online: true, print_status: "IDLE", dev_model_name: "BL-P001", dev_product_name: "X1 Carbon", dev_access_code: "SECRET98", nozzle_diameter: 0.4 },
        ],
      })
    : c.json({}, 401),
);
api.get("/v1/user-service/my/tasks", (c) => (authed(c.req.header("authorization")) ? c.json({ total: tasks.length, hits: tasks }) : c.json({}, 401)));

// ---------- the cloud broker: user u_<uid>, password the token, a certificate Parsec checks ----------
let refuse = false;
let broker: Aedes;
let server: tls.Server;
let ca = "";
const subscribed: string[] = [];
const fromParsec: { topic: string; payload: string }[] = [];
const report = (serial: string, print: Record<string, unknown>) =>
  new Promise<void>((res) => broker.publish({ cmd: "publish", qos: 0, dup: false, retain: false, topic: `device/${serial}/report`, payload: Buffer.from(JSON.stringify({ print })) }, () => res()));

// ---------- Parsec ----------
const app = createApp(() => null);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const j = async (r: Response | Promise<Response>): Promise<any> => (await r).json();
const OWNER = { email: "admin@parsec.test", password: "integration-admin-password" };
let ip = 0;
async function req(path: string, init: RequestInit & { cookie?: string; json?: unknown; bearer?: string } = {}) {
  const headers: Record<string, string> = {
    Origin: "http://localhost:5183",
    ...(init.cookie ? { Cookie: init.cookie } : {}),
    ...(init.bearer ? { Authorization: `Bearer ${init.bearer}` } : {}),
    ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
    "cf-connecting-ip": `10.41.0.${++ip}`,
  };
  return app.request(path, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
}
let owner = "";
let ownerId = "";
let r2d2 = 0;
let watch: ReturnType<typeof startWatcher> | null = null;
const quiet: [number, number] = [1e9, 1e9];
const waitFor = async <T>(f: () => Promise<T | undefined | null | false>, ms = 8000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v as T;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
};
const conn = async (id: number) => (await sql<{ connection: string }[]>`select connection from printers where id = ${id}`)[0]?.connection;

beforeAll(async () => {
  setBambuTransport({ fetch: async (u, i) => api.request(u, i), hosts: { global: { api: "http://api.bambu.test", web: "http://web.bambu.test", mqtt: "127.0.0.1" } } });
  const dir = mkdtempSync(join(tmpdir(), "parsec-cloud-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1", "-days", "1", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")], { stdio: "ignore" });
  ca = readFileSync(join(dir, "cert.pem"), "utf8");
  broker = await Aedes.createBroker({ authenticate: (_c, user, pass, done) => done(null, !refuse && user === "u_1111" && pass?.toString() === TOKEN) });
  broker.on("subscribe", (subs) => subscribed.push(...subs.map((s) => s.topic)));
  broker.on("publish", (packet, client) => client && fromParsec.push({ topic: packet.topic, payload: packet.payload.toString() }));
  server = tls.createServer({ key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) }, broker.handle);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));

  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
  await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, OWNER.email, OWNER.password);
  const login = await req("/api/auth/login", { method: "POST", json: OWNER });
  owner = (login.headers.get("set-cookie") ?? "").split(";")[0];
  ownerId = (await sql<{ id: string }[]>`select id from users where email = ${OWNER.email}`)[0].id;
  r2d2 = (await j(req("/api/printers", { method: "POST", cookie: owner, json: { model: "x1c", name: "R2D2" } }))).id;
  // R2D2 is on the LAN today, at an address nothing answers on in this test.
  await sql`insert into printer_lan (printer_id, host, serial, access_code, enabled) values (${r2d2}, '192.168.1.198', ${X1C}, 'sealed', true)`;
  await sql`update printers set connection = 'lan' where id = ${r2d2}`;
}, 60_000);

afterAll(async () => {
  await watch?.stop();
  setWatcher(null);
  setBambuTransport(null);
  await new Promise<void>((r) => broker.close(() => r()));
  server.close();
  await sql.end();
});

describe("pieces", () => {
  it("backs off from 15 s, doubling to the cap, with jitter", () => {
    const mid = () => 0.5;
    expect([0, 1, 2, 3, 4, 5, 9].map((a) => backoffMs(a, 300_000, mid))).toEqual([15_000, 30_000, 60_000, 120_000, 240_000, 300_000, 300_000]);
    expect(backoffMs(3, 60_000, mid)).toBe(60_000);
    expect(backoffMs(0, 300_000, () => 0)).toBe(12_000);
    expect(backoffMs(0, 300_000, () => 1)).toBe(18_000);
  });
  it("knows Bambu's printers by product name or model code", () => {
    const lib = printerLibrary(SEED_DIR);
    expect(libraryKeyFor({ productName: "A1", modelCode: "N2S" }, lib)).toBe("a1");
    expect(libraryKeyFor({ productName: "X1 Carbon", modelCode: "BL-P001" }, lib)).toBe("x1c");
    expect(libraryKeyFor({ productName: "A1 mini", modelCode: null }, lib)).toBe("a1-mini");
    expect(libraryKeyFor({ productName: "Something new", modelCode: "C12" }, lib)).toBe("p1s");
    expect(libraryKeyFor({ productName: "Something new", modelCode: "ZZZ" }, lib)).toBeNull();
  });
  it("says what a cloud connection failure means", () => {
    expect(cloudError("Connection refused: Not authorized")).toMatch(/sign in to Bambu again/);
    expect(cloudError("connect ECONNREFUSED 1.2.3.4:8883")).toMatch(/couldn't reach Bambu's cloud/);
  });
});

describe("printers on a Bambu account", () => {
  it("lists the account's printers with what they are in Parsec, without access codes", async () => {
    expect((await req("/api/bambu/signin", { method: "POST", cookie: owner, json: { email: "me@example.com", password: PASSWORD } })).status).toBe(200);
    const r = await req("/api/bambu/devices", { cookie: owner });
    const text = await r.text();
    expect(text).not.toContain("SECRET9");
    const { devices } = JSON.parse(text);
    expect(devices.find((d: { serial: string }) => d.serial === A1)).toMatchObject({ libraryKey: "a1", attached: null, sameSerial: null });
    expect(devices.find((d: { serial: string }) => d.serial === X1C)).toMatchObject({ libraryKey: "x1c", attached: null, sameSerial: { id: r2d2, name: "R2D2" } });
  });

  it("attaches a printer only to the Parsec printer with the same serial, and switches it to the cloud", async () => {
    const wrong = await req(`/api/bambu/devices/${A1}/attach`, { method: "POST", cookie: owner, json: { printerId: r2d2 } });
    expect(wrong.status).toBe(403);
    expect((await j(wrong)).error).toMatch(/LAN settings are for printer 00M09A350100123/);
    expect((await req(`/api/bambu/devices/NOTMINE/attach`, { method: "POST", cookie: owner, json: { printerId: r2d2 } })).status).toBe(404);
    expect((await req(`/api/bambu/devices/${X1C}/attach`, { method: "POST", cookie: owner, json: { printerId: r2d2 } })).status).toBe(200);
    expect(await conn(r2d2)).toBe("cloud");
    // The LAN settings are kept, switched off, so switching back is instant.
    expect((await sql`select enabled from printer_lan where printer_id = ${r2d2}`)[0].enabled).toBe(false);
    const audit = await sql<{ action: string }[]>`select action from audit_log where action like 'printer.%' order by id`;
    expect(audit.map((a) => a.action)).toContain("printer.cloud_attached");
  });

  it("adds a printer from the account as a new Parsec printer", async () => {
    const r = await j(req(`/api/bambu/devices/${A1}/add`, { method: "POST", cookie: owner, json: {} }));
    expect(r.printer).toMatchObject({ name: "A1 one", model: "a1" });
    expect(await conn(r.printer.id)).toBe("cloud");
    expect((await req(`/api/bambu/devices/${A1}/add`, { method: "POST", cookie: owner, json: {} })).status).toBe(403);
    const { devices } = await j(req("/api/bambu/devices", { cookie: owner }));
    expect(devices.map((d: { attached: { using: boolean } }) => d.attached?.using)).toEqual([true, true]);
  });
});

describe("watching through the cloud", () => {
  let a1 = 0;
  beforeAll(async () => {
    a1 = (await sql<{ id: number }[]>`select id from printers where name = 'A1 one'`)[0].id;
    const addr = server.address() as { port: number };
    // LAN dials go to a port nothing listens on: R2D2's real address is never tried.
    watch = startWatcher(sql, config.secretKey, { pollMs: 200, host: "127.0.0.1", port: 1, cloud: { host: "127.0.0.1", port: addr.port, ca }, backoff: () => 200, quietMs: quiet, log: (s) => process.env.DEBUG_WATCH && console.error(s) });
    setWatcher(watch);
  });

  it("one connection for the account, subscribed to each printer, asking each for a full report", async () => {
    await waitFor(async () => subscribed.includes(`device/${A1}/report`) && subscribed.includes(`device/${X1C}/report`));
    await waitFor(async () => fromParsec.some((m) => m.topic === `device/${A1}/request` && m.payload.includes("pushall")));
    // Only status queries go to the printers.
    for (const m of fromParsec) expect(m.payload).toMatch(/"command":"(pushall|get_version)"/);
  });

  it("reports flow through the same pipeline as the LAN: status, live page, job history", async () => {
    await report(A1, { gcode_state: "RUNNING", subtask_name: "benchy", mc_percent: 12, mc_remaining_time: 40, task_id: "777" });
    const st = await waitFor(async () => (await sql<{ connected: boolean; state: string }[]>`select connected, state from printer_status where printer_id = ${a1}`)[0]?.state === "RUNNING" && true);
    expect(st).toBe(true);
    const live = await waitFor(async () => (await j(req("/api/printers/live", { cookie: owner }))).find((p: { id: number; connected: boolean }) => p.id === a1 && p.connected));
    expect(live).toMatchObject({ watched: true, connection: "cloud", telemetry: { state: "RUNNING" } });
    const job = await waitFor(async () => (await sql<{ name: string; task_id: string }[]>`select name, task_id from printer_jobs where printer_id = ${a1}`)[0]);
    expect(job).toEqual({ name: "benchy", task_id: "777" });
    const up = await sql<{ kind: string; detail: { transport: string } }[]>`select kind, detail from diag_events where printer_id = ${a1} and kind = 'conn.up'`;
    expect(up[0].detail.transport).toBe("cloud");
  });

  it("controls and sends say why they can't go through the cloud", async () => {
    const r = await req(`/api/printers/${a1}/command`, { method: "POST", cookie: owner, json: { kind: "pause" } });
    expect(r.status).toBe(409);
    expect((await j(r)).error).toMatch(/Bambu only lets its own apps control the printer/);
  });

  it("switches between LAN and cloud and back, keeping both settings", async () => {
    expect((await j(req(`/api/printers/${r2d2}/connection`, { method: "PUT", cookie: owner, json: { kind: "lan" } }))).connection).toBe("lan");
    expect((await sql`select enabled from printer_lan where printer_id = ${r2d2}`)[0].enabled).toBe(true);
    const back = await j(req(`/api/printers/${r2d2}/connection`, { method: "PUT", cookie: owner, json: { kind: "cloud" } }));
    expect(back).toMatchObject({ connection: "cloud", cloud: { serial: X1C, account: "me@example.com" } });
    expect((await req(`/api/printers/${a1}/connection`, { method: "PUT", cookie: owner, json: { kind: "lan" } })).status).toBe(403);
    const t = await createToken(sql, ownerId, { name: "t", scope: "write" });
    expect((await req(`/api/printers/${r2d2}/connection`, { method: "PUT", bearer: t.token, json: { kind: "lan" } })).status).toBe(403);
  });

  it("the owner sees each printer's connection, and its history this week", async () => {
    const mine = await j(req("/api/printers", { cookie: owner }));
    expect(mine.find((p: { id: number }) => p.id === a1).connection).toBe("cloud");
    const h = await j(req(`/api/printers/${a1}/connection/history`, { cookie: owner }));
    expect(h.events.some((e: { kind: string; transport: string }) => e.kind === "conn.up" && e.transport === "cloud")).toBe(true);
    expect(h.windows.map((w: { hours: number }) => w.hours)).toEqual([24, 168]);
    expect((await req(`/api/printers/${a1}/connection/history`)).status).toBe(401);
  });

  it("Bambu's print history back-fills jobs and joins the ones the watcher saw", async () => {
    const [seen] = await sql<{ started_at: Date }[]>`select started_at from printer_jobs where printer_id = ${a1}`;
    const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
    tasks = [
      // The job the watcher is watching (same task id).
      { id: 777, deviceId: A1, title: "benchy", status: 4, startTime: seen.started_at.toISOString(), costTime: 2400, weight: 12.5, cover: "https://cdn/x.png" },
      // Finished before Parsec watched.
      { id: 501, deviceId: A1, title: "parsec-trench-run-A1-0001-grey", status: 2, startTime: ago(300), endTime: ago(240), costTime: 3600, weight: 30 },
      { id: 502, deviceId: A1, title: "oops", status: 3, startTime: ago(200), endTime: ago(190) },
      // R2D2's, and one with no end yet (left to the watcher).
      { id: 601, deviceId: X1C, title: "cube", status: 2, startTime: ago(100), endTime: ago(50) },
      { id: 602, deviceId: X1C, title: "now", status: 4, startTime: ago(1) },
    ];
    online = false;
    await syncCloud(sql, config.secretKey);
    const jobs = await sql<{ printer_id: number; name: string; source: string; result: string | null; task_id: string; est_grams: number | null; cloud: { cover: string | null } }[]>`
      select printer_id, name, source, result, task_id, est_grams, cloud from printer_jobs order by task_id`;
    expect(jobs.map((x) => [x.task_id, x.source, x.result])).toEqual([
      ["501", "cloud", "finished"],
      ["502", "cloud", "failed"],
      ["601", "cloud", "finished"],
      ["777", "watcher", null],
    ]);
    expect(jobs.find((x) => x.task_id === "777")).toMatchObject({ est_grams: 12.5, cloud: { cover: "https://cdn/x.png" } });
    // Again: nothing doubles.
    await syncCloud(sql, config.secretKey);
    expect((await sql`select 1 from printer_jobs`).length).toBe(4);
    // Bambu's device list says the A1 went offline.
    expect((await sql`select online from printer_cloud where printer_id = ${a1}`)[0].online).toBe(false);
    online = true;
  });

  it("Admin → People shows each person's printers, connections, Bambu link and open reports, never tokens", async () => {
    await sql`insert into problem_reports (user_id, note) values (${ownerId}, 'the A1 went quiet')`;
    const { users } = await j(req("/api/admin/users", { cookie: owner }));
    const me = users.find((u: { id: string }) => u.id === ownerId);
    expect(me.bambu.status).toBe("linked");
    expect(me.bambu.email).toContain("•");
    expect(JSON.stringify(me)).not.toContain(TOKEN.slice(0, 20));
    expect(me.printerList.find((p: { id: number }) => p.id === a1)).toMatchObject({ connection: "cloud", connected: true });
    expect(me.openReports).toBe(1);
  });

  it("a printer that's switched off is offline within moments, and back when it reports", async () => {
    const event = (e: object) => new Promise<void>((done, fail) => broker.publish({ cmd: "publish", topic: `device/${A1}/report`, payload: Buffer.from(JSON.stringify({ event: e })), qos: 0, retain: false, dup: false }, (e) => (e ? fail(e) : done())));
    const status = async () => (await sql<{ connected: boolean; error: string | null }[]>`select connected, error from printer_status where printer_id = ${a1}`)[0];
    await report(A1, { gcode_state: "RUNNING", subtask_name: "benchy", mc_percent: 62 });
    await waitFor(async () => (await status()).connected);
    const t = Date.now();
    await event({ event: "client.disconnected", disconnected_at: String(t) });
    await waitFor(async () => !(await status()).connected);
    expect((await status()).error).toBe("Bambu says the printer is offline");
    await event({ event: "client.connected", connected_at: String(t + 1000) });
    await report(A1, { gcode_state: "RUNNING", subtask_name: "benchy", mc_percent: 63 });
    await waitFor(async () => (await status()).connected);
    // The end of the last connection, arriving late, isn't news.
    await event({ event: "client.disconnected", disconnected_at: String(t + 500) });
    await new Promise((r) => setTimeout(r, 400));
    expect((await status()).connected).toBe(true);
    // No word from it mid-print: asked first, then taken to be gone.
    const asked = fromParsec.length;
    quiet[0] = 300;
    await waitFor(async () => fromParsec.slice(asked).some((m) => m.topic === `device/${A1}/request` && m.payload.includes("pushall")));
    quiet[1] = 600;
    await waitFor(async () => !(await status()).connected);
    expect((await status()).error).toMatch(/stopped reporting/);
    quiet[0] = quiet[1] = 1e9;
    await report(A1, { gcode_state: "RUNNING", subtask_name: "benchy", mc_percent: 64 });
    await waitFor(async () => (await status()).connected);
    // Bambu's list says it's off, and it hasn't said anything for a while.
    online = false;
    await syncCloud(sql, config.secretKey);
    expect((await status()).connected).toBe(true);
    await sql`update printer_status set updated_at = now() - interval '10 minutes' where printer_id = ${a1}`;
    await syncCloud(sql, config.secretKey);
    expect((await status()).connected).toBe(false);
    online = true;
    await report(A1, { gcode_state: "RUNNING", subtask_name: "benchy", mc_percent: 65 });
    await waitFor(async () => (await status()).connected);
  });

  it("a turned-off account's cloud printers stop being watched, and come back when it's on", async () => {
    await waitFor(async () => broker.connectedClients > 0);
    await sql`update users set status = 'disabled' where id = ${ownerId}`;
    await watch!.sync();
    await waitFor(async () => broker.connectedClients === 0);
    await waitFor(async () => (await sql<{ connected: boolean }[]>`select connected from printer_status where printer_id = ${a1}`)[0]?.connected === false);
    await sql`update users set status = 'active' where id = ${ownerId}`;
    await watch!.sync();
    await waitFor(async () => broker.connectedClients > 0);
  });

  it("a token the broker refuses stops the connection and asks for a new sign-in", async () => {
    refuse = true;
    // Kick the connection (as a new sign-in would), with Bambu now refusing.
    await sql`update bambu_accounts set updated_at = now()`;
    await watch!.sync();
    await waitFor(async () => (await sql<{ status: string }[]>`select status from bambu_accounts`)[0].status === "needs_signin");
    const st = await waitFor(async () => (await sql<{ error: string | null }[]>`select error from printer_status where printer_id = ${r2d2}`)[0]?.error);
    expect(st).toMatch(/sign in to Bambu again/);
    refuse = false;
  });

  it("detaching, then unlinking, takes printers off the cloud", async () => {
    expect((await req(`/api/bambu/printers/${a1}`, { method: "DELETE", cookie: owner })).status).toBe(200);
    expect(await conn(a1)).toBe("none");
    expect((await req("/api/bambu", { method: "DELETE", cookie: owner })).status).toBe(200);
    expect(await conn(r2d2)).toBe("none");
    expect((await sql`select 1 from printer_cloud`).length).toBe(0);
  });
});

describe("back-fill on its own", () => {
  it("skips tasks without a start time", async () => {
    const t = { id: 1, serial: "x", title: "t", designTitle: null, plateIndex: null, status: 2, startedAt: null, endedAt: null, estSeconds: null, grams: null, cover: null, raw: {} } satisfies Task;
    expect(await backfillTasks(sql, 1, [t])).toEqual({ added: 0, matched: 0 });
  });
});
