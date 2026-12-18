import { execFileSync } from "node:child_process";
import dgram from "node:dgram";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import type { AddressInfo } from "node:net";
import http, { type Server as HttpServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { serve, type ServerType } from "@hono/node-server";
import { Aedes } from "aedes";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { upsertOwner } from "../src/auth/login.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { setEdition } from "../src/edition.ts";
import { uploadToPrinter } from "../src/domain/printerFiles.ts";
import { relayHub } from "../src/domain/relay.ts";
import { projectFile, SendInput } from "../src/domain/sendPlate.ts";
import { startWatcher } from "../src/domain/watcher.ts";
import { serialProbe } from "../src/lan/bambu.ts";
import { Discovery, parseNotify } from "../src/relay/discover.ts";
import { localHost, startPage } from "../src/relay/page.ts";
import { Relay, scrub, serverOrigin } from "../src/relay/relay.ts";
import { Store } from "../src/relay/store.ts";
import { getWatcher, setWatcher } from "../src/routes/api.ts";
import { createApp } from "../src/server.ts";

/**
 * The relay app (PARSEC-T-23.5) end to end, with everything real except the printer: a hosted Parsec on Farm, the
 * relay with its setup page and discovery, and a stand-in printer (an MQTT broker and an FTPS server behind a
 * certificate naming its serial). The relay pairs, finds the printer, adds it with its access code, and Parsec
 * watches it through the relay: reports start and finish a plate, a command reaches the printer, and a send lands on
 * its storage and starts. The access code never reaches Parsec.
 */

const app = createApp(() => null);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const j = async (r: Response | Promise<Response>): Promise<any> => (await r).json();
const EMAIL = "owner@parsec.test";
const PASSWORD = "integration-test-password";
// Made up, like every serial and code in tests.
const SERIAL = "00M09A350100555";
const CODE = "a1b2c3d4";
let cookie = "";
let me = "";
let printerId = 0;
let printerCode = "";
let slug = "";
let plateId = 0;
let server: ServerType;
let base = "";
let watch: ReturnType<typeof startWatcher>;

// The stand-in printer.
let broker: Awaited<ReturnType<typeof Aedes.createBroker>>;
let mqttServer: tls.Server;
let ftpServer: tls.Server;
const requests: Record<string, unknown>[] = [];
const subscribed: string[] = [];
const stored: { name: string; bytes: Buffer }[] = [];
const printerSockets: tls.TLSSocket[] = [];

// The relay.
let dataDir = "";
let store: Store;
let relay: Relay;
let discovery: Discovery;
let page: HttpServer;
let pageUrl = "";

async function req(path: string, init: RequestInit & { json?: unknown } = {}) {
  const headers: Record<string, string> = { Origin: "http://localhost:5183", Cookie: cookie, ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}) };
  return app.request(path, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
}

/** The setup page, as the CLI calls it. */
async function relayCall(path: string, data?: Record<string, string>, headers: Record<string, string> = {}) {
  return fetch(`${pageUrl}${path}`, { method: data ? "POST" : "GET", headers: { accept: "application/json", ...(data ? { "content-type": "application/json" } : {}), ...headers }, body: data ? JSON.stringify(data) : undefined });
}

const waitFor = async <T>(f: () => Promise<T | undefined | null | false> | T | undefined | null | false, ms = 10_000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v as T;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 30));
  }
};

const report = (print: Record<string, unknown>) =>
  new Promise<void>((res) => broker.publish({ cmd: "publish", qos: 0, dup: false, retain: false, topic: `device/${SERIAL}/report`, payload: Buffer.from(JSON.stringify({ print })) }, () => res()));
const plateStatus = async () => (await sql<{ status: string }[]>`select status from plates where id = ${plateId}`)[0].status;

/** A printer's FTPS, enough for basic-ftp: implicit TLS, the access code, passive data connections, STOR. */
function fakeFtps(creds: { key: Buffer; cert: Buffer }) {
  return tls.createServer(creds, (s) => {
    s.on("error", () => {});
    let data: Promise<tls.TLSSocket> | null = null;
    let authed = false;
    s.write("220 (vsFTPd 3.0.5)\r\n");
    let buf = "";
    s.on("data", async (b) => {
      buf += b.toString();
      for (let i = buf.indexOf("\r\n"); i >= 0; i = buf.indexOf("\r\n")) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const [cmd, ...rest] = line.split(" ");
        if (cmd === "USER") s.write("331 Please specify the password.\r\n");
        else if (cmd === "PASS") {
          authed = rest.join(" ") === CODE;
          s.write(authed ? "230 Login successful.\r\n" : "530 Login incorrect.\r\n");
        } else if (cmd === "FEAT") s.write("211-Features:\r\n EPSV\r\n211 End\r\n");
        else if (cmd === "EPSV") {
          const srv = tls.createServer(creds);
          data = new Promise((res) => srv.once("secureConnection", (d) => (d.on("error", () => {}), srv.close(), res(d))));
          await new Promise<void>((res) => srv.listen(0, "127.0.0.1", res));
          s.write(`229 Entering Extended Passive Mode (|||${(srv.address() as AddressInfo).port}|)\r\n`);
        } else if (cmd === "STOR") {
          if (!authed) {
            s.write("530 Please login.\r\n");
            continue;
          }
          s.write("150 Ok to send data.\r\n");
          const d = await data!;
          const parts: Buffer[] = [];
          d.on("data", (c: Buffer) => parts.push(c));
          d.on("end", () => {
            stored.push({ name: rest.join(" "), bytes: Buffer.concat(parts) });
            s.write("226 Transfer complete.\r\n");
          });
        } else if (cmd === "QUIT") s.end("221 Goodbye.\r\n");
        else s.write("200 ok\r\n");
      }
    });
  });
}

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
  await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, EMAIL, PASSWORD);
  const res = await req("/api/auth/login", { method: "POST", json: { email: EMAIL, password: PASSWORD } });
  cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
  me = (await j(req("/api/auth/session"))).user.id;
  ({ id: printerId, code: printerCode } = await j(req("/api/printers", { method: "POST", json: { model: "a1" } })));
  const p = await j(req("/api/projects", { method: "POST", json: { name: "Relay app", printerIds: [printerId] } }));
  slug = p.slug;
  [{ id: plateId }] = await sql<{ id: number }[]>`
    insert into plates (project_id, printer_id, filament_code, lego_colours, preset, position, seq, scale, grams, seconds, min_page, pieces, layout)
    values (${p.id}, ${printerId}, '10300', ${[]}, 'standard', 1, 1, 1, 50, 3600, 1, 1, ${sql.json([])}) returning id`;
  // Hosted Parsec on Farm: the edition the relay is for.
  setEdition("hosted");
  await sql`update users set plan = 'farm' where id = ${me}`;

  server = serve({ fetch: app.fetch, port: 0 });
  server.on("upgrade", (rq, socket, head) => void relayHub.handleUpgrade(sql, rq, socket, head).catch(() => socket.destroy()));
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  watch = startWatcher(sql, config.secretKey, { pollMs: 200, log: (s) => process.env.DEBUG_WATCH && console.error(s) });
  setWatcher(watch);

  // The printer: one certificate naming its serial, for MQTT (where the relay reads the serial) and FTPS.
  const dir = mkdtempSync(join(tmpdir(), "parsec-relay-printer-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", `/CN=${SERIAL}`, "-days", "1", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")], { stdio: "ignore" });
  const creds = { key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) };
  broker = await Aedes.createBroker({ authenticate: (_c, user, pass, done) => done(null, user === "bblp" && pass?.toString() === CODE) });
  broker.on("publish", (packet, client) => {
    if (client && packet.topic === `device/${SERIAL}/request`) requests.push(JSON.parse(packet.payload.toString()));
  });
  broker.on("subscribe", (subs) => subscribed.push(...subs.map((s) => s.topic)));
  mqttServer = tls.createServer(creds, (sock) => {
    printerSockets.push(sock);
    broker.handle(sock);
  });
  await new Promise<void>((r) => mqttServer.listen(0, "127.0.0.1", r));
  ftpServer = fakeFtps(creds);
  await new Promise<void>((r) => ftpServer.listen(0, "127.0.0.1", r));
  const mqttPort = (mqttServer.address() as AddressInfo).port;
  Object.assign(serialProbe, { host: null, port: mqttPort });

  // The relay, with its own data folder.
  dataDir = mkdtempSync(join(tmpdir(), "parsec-relay-data-"));
  store = new Store(dataDir);
  relay = new Relay(store, { ports: { mqtt: mqttPort, ftp: (ftpServer.address() as AddressInfo).port }, log: (s) => process.env.DEBUG_WATCH && console.error(s) });
  discovery = new Discovery(0);
  await discovery.start();
  relay.start();
  page = await startPage(relay, discovery, { port: 0, host: "127.0.0.1" });
  pageUrl = `http://127.0.0.1:${(page.address() as AddressInfo).port}`;
}, 60_000);

afterAll(async () => {
  relay?.stop();
  discovery?.stop();
  page?.close();
  setEdition("self");
  Object.assign(serialProbe, { host: null, port: 8883, timeoutMs: 6000 });
  await watch?.stop();
  setWatcher(null);
  relayHub.stop();
  server?.close();
  mqttServer?.close();
  ftpServer?.close();
  await new Promise<void>((r) => (broker ? broker.close(() => r()) : r()));
});

describe("the relay app (PARSEC-T-23.5)", () => {
  it("hears printers announce themselves, and reads a Parsec address", async () => {
    const notify = ["NOTIFY * HTTP/1.1", "HOST: 239.255.255.250:1900", "Location: 127.0.0.1", "NT: urn:bambulab-com:device:3dprinter:1", `USN: ${SERIAL}`, "DevModel.bambu.com: N2S", "DevName.bambu.com: Bench A1", "DevConnect.bambu.com: lan", "", ""].join("\r\n");
    const sock = dgram.createSocket("udp4");
    await new Promise<void>((r) => sock.send(notify, discovery.boundPort!, "127.0.0.1", () => r()));
    sock.close();
    const found = await waitFor(() => discovery.get(SERIAL));
    expect(found).toMatchObject({ serial: SERIAL, host: "127.0.0.1", model: "a1", name: "Bench A1", connect: "lan" });
    expect(parseNotify("M-SEARCH * HTTP/1.1\r\n", "1.2.3.4")).toBeNull();
    expect(parseNotify("NOTIFY * HTTP/1.1\r\nNT: upnp:rootdevice\r\nUSN: X\r\n", "1.2.3.4")).toBeNull();
    expect(serverOrigin("parsecprint.com")).toBe("https://parsecprint.com");
    expect(serverOrigin("https://parsecprint.com/settings/relays")).toBe("https://parsecprint.com");
    expect(() => serverOrigin("ftp://x")).toThrow(/https/);
  });

  it("the setup page only answers its own network and its own forms", async () => {
    expect(localHost("192.168.1.20:8796")).toBe(true);
    expect(localHost("raspberrypi.local:8796")).toBe(true);
    expect(localHost("raspberrypi:8796")).toBe(true);
    expect(localHost("evil.example.com")).toBe(false);
    // A page reached through someone else's name (DNS rebinding). fetch won't set Host, so a plain request.
    const rebound = await new Promise<number>((ok) =>
      http.get(`${pageUrl}/api/status`, { headers: { host: "evil.example.com" } }, (r) => (r.resume(), ok(r.statusCode ?? 0))),
    );
    expect(rebound).toBe(421);
    const foreign = await relayCall("/api/unpair", {}, { origin: "https://evil.example.com" });
    expect(foreign.status).toBe(403);
    const status = await j(relayCall("/api/status"));
    expect(status).toMatchObject({ paired: false, printers: [] });
    expect(status.found.map((f: { serial: string }) => f.serial)).toEqual([SERIAL]);
  });

  it("pairs with a code from Parsec and connects", async () => {
    const bad = await relayCall("/api/pair", { server: base, code: "AAAA-BBBB" });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toMatch(/pairing code isn't valid/);
    const { code } = await j(req("/api/relays/pairing", { method: "POST" }));
    const ok = await relayCall("/api/pair", { server: base, code, name: "Workshop Pi" });
    expect(ok.status).toBe(200);
    expect(store.state).toMatchObject({ server: base, name: "Workshop Pi" });
    expect(store.state.token).toMatch(/^prl_/);
    const relays = await waitFor(async () => {
      const r = await j(req("/api/relays"));
      return r[0]?.connected && r;
    });
    expect(relays[0]).toMatchObject({ name: "Workshop Pi", printers: [] });
    expect(relays[0].version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("adds the printer it found with its access code; Parsec sees serial, model and name, never the code", async () => {
    const wrong = await relayCall("/api/printers", { serial: SERIAL, code: "zzzzzzzz" });
    expect(wrong.status).toBe(400);
    expect(((await wrong.json()) as { error: string }).error).toBe("the printer refused the access code");
    expect(store.state.printers).toEqual([]);
    const ok = await relayCall("/api/printers", { serial: SERIAL, code: CODE });
    expect(ok.status).toBe(200);
    expect(store.state.printers[0]).toMatchObject({ serial: SERIAL, host: "127.0.0.1", code: CODE, model: "a1", name: "Bench A1" });
    expect(store.state.printers[0].fingerprint).toMatch(/^[0-9A-F:]{95}$/);
    // The relay's file is its own user's only.
    expect(statSync(store.file).mode & 0o077).toBe(0);
    const [r] = await waitFor(async () => {
      const list = await j(req("/api/relays"));
      return list[0]?.printers.length && list;
    });
    expect(r.printers).toEqual([expect.objectContaining({ serial: SERIAL, model: "a1", name: "Bench A1", printerId: null, connected: null })]);
    // The page shows the printer, never its code.
    const html = await (await fetch(pageUrl)).text();
    expect(html).toContain("Bench A1");
    expect(html).not.toContain(CODE);
    expect(html).not.toContain(store.state.token!);
  });

  it("Parsec watches it through the relay: the relay connects, and reports start and finish the plate", async () => {
    const relayId = (await j(req("/api/relays")))[0].id;
    const saved = await req(`/api/printers/${printerId}/relay`, { method: "PUT", json: { relayId, serial: SERIAL } });
    expect(saved.status).toBe(200);
    await waitFor(() => subscribed.includes(`device/${SERIAL}/report`));
    // On connecting it asks for everything, like the watcher does.
    await waitFor(() => requests.some((m) => (m.pushing as { command?: string } | undefined)?.command === "pushall"));
    await waitFor(async () => (await sql<{ connected: boolean }[]>`select connected from printer_status where printer_id = ${printerId}`)[0]?.connected);
    const job = `parsec-${slug}-${printerCode.toUpperCase()}-0001-black`;
    await report({ command: "push_status", gcode_state: "RUNNING", subtask_name: job, mc_percent: 3 });
    await waitFor(async () => (await plateStatus()) === "printing");
    await report({ gcode_state: "FINISH", mc_percent: 100 });
    await waitFor(async () => (await plateStatus()) === "done");
    const status = await j(relayCall("/api/status"));
    expect(status.printers[0]).toMatchObject({ serial: SERIAL, watched: true, connected: true });
  });

  it("a command from Parsec reaches the printer", async () => {
    requests.length = 0;
    // The plate just finished, so pausing is refused: the light it is.
    const r = await req(`/api/printers/${printerId}/command`, { method: "POST", json: { kind: "light", on: true } });
    expect(r.status).toBe(200);
    const m = await waitFor(() => requests.find((x) => (x.system as { command?: string } | undefined)?.command === "ledctrl"));
    expect((m as { system: { sequence_id: string; led_mode: string } }).system).toMatchObject({ led_mode: "on", sequence_id: expect.stringMatching(/^\d+$/) });
  });

  it("a send: the relay fetches the plate from Parsec, puts it on the printer's storage, and Parsec starts it", async () => {
    const bytes = new Uint8Array(Buffer.from("PK a sliced plate, pretend ".repeat(5000)));
    const name = `parsec-${slug}-${printerCode.toUpperCase()}-0001-black.3mf`;
    await uploadToPrinter(sql, config.secretKey, printerId, name, bytes);
    expect(stored.map((s) => s.name)).toEqual([`/${name}`]);
    expect(Buffer.compare(stored[0].bytes, Buffer.from(bytes))).toBe(0);
    requests.length = 0;
    await getWatcher()!.command!(printerId, [projectFile("00M", name, SendInput.parse({ bedClear: true, tray: { unit: 0, slot: 0 } }))]);
    const start = await waitFor(() => requests.find((x) => (x.print as { command?: string } | undefined)?.command === "project_file"));
    expect((start as { print: unknown }).print).toMatchObject({ url: `file:///sdcard/${name}` });
  });

  it("a printer that drops off shows in Parsec with the relay's reason, without its address", async () => {
    for (const c of printerSockets) c.destroy();
    const st = await waitFor(async () => {
      const [r] = await sql<{ connected: boolean; error: string | null }[]>`select connected, error from printer_status where printer_id = ${printerId}`;
      return r && !r.connected && r.error ? r : null;
    });
    expect(st.error).toMatch(/^the relay can't reach the printer: /);
    expect(st.error).not.toContain("127.0.0.1");
    expect(scrub("connect ECONNREFUSED 192.168.1.40:990 at 192.168.1.40", "192.168.1.40")).toBe("connect ECONNREFUSED the printer at the printer");
    expect(scrub("no answer from x1c.local:8883 (ETIMEDOUT 10.0.0.9:8883)", "x1c.local")).toBe("no answer from the printer (ETIMEDOUT the printer)");
  });

  it("nothing Parsec keeps holds the access code or the printer's address", async () => {
    const [{ dump }] = await sql<{ dump: string }[]>`
      select concat_ws(' ', (select json_agg(r)::text from relays r), (select json_agg(p)::text from printer_relay p), (select json_agg(s)::text from printer_status s),
        (select json_agg(d)::text from diag_events d), (select count(*)::text from printer_lan)) as dump`;
    expect(dump).not.toContain(CODE);
    expect(dump).not.toContain("127.0.0.1");
    expect(dump.endsWith(" 0")).toBe(true);
  });

  it("removed in Parsec, the relay stops and says to pair again", async () => {
    const relayId = (await j(req("/api/relays")))[0].id;
    expect((await req(`/api/relays/${relayId}`, { method: "DELETE" })).status).toBe(200);
    await waitFor(() => !store.state.token);
    const status = await j(relayCall("/api/status"));
    expect(status).toMatchObject({ paired: false, parsec: { connected: false } });
    expect(status.parsec.error).toMatch(/pair it again/);
    // Its printers stay on the relay, ready for the next pairing.
    expect(status.printers.map((p: { serial: string }) => p.serial)).toEqual([SERIAL]);
  });
});
