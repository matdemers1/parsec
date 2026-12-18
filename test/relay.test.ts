import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import { serve, type ServerType } from "@hono/node-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { upsertOwner } from "../src/auth/login.ts";
import { createToken } from "../src/auth/tokens.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { setEdition } from "../src/edition.ts";
import { uploadToPrinter } from "../src/domain/printerFiles.ts";
import { relayHub } from "../src/domain/relay.ts";
import { projectFile, SendInput } from "../src/domain/sendPlate.ts";
import { startWatcher } from "../src/domain/watcher.ts";
import { getWatcher, setWatcher } from "../src/routes/api.ts";
import { createApp } from "../src/server.ts";

/**
 * Parsec relays, the server side (PARSEC-T-23.4): a fake relay pairs with a one-time code, connects over the
 * WebSocket, streams reports that start and finish a plate, takes a command, and receives a send that it fetches
 * over HTTPS and "uploads". Access codes never come into it.
 */

const app = createApp(() => null);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const j = async (r: Response | Promise<Response>): Promise<any> => (await r).json();
const EMAIL = "owner@parsec.test";
const PASSWORD = "integration-test-password";
const SERIAL = "00M09A350100777";
const OTHER = "00M09A350100888";
let cookie = "";
let me = "";
let printerId = 0;
let code = "";
let slug = "";
let plateId = 0;
let server: ServerType;
let base = "";
let watch: ReturnType<typeof startWatcher>;

async function req(path: string, init: RequestInit & { json?: unknown; bearer?: string; noCookie?: boolean } = {}) {
  const headers: Record<string, string> = {
    Origin: "http://localhost:5183",
    ...(init.noCookie || init.bearer ? {} : { Cookie: cookie }),
    ...(init.bearer ? { Authorization: `Bearer ${init.bearer}` } : {}),
    ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
  };
  return app.request(path, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
}

const waitFor = async <T>(f: () => Promise<T | undefined | null | false> | T | undefined | null | false, ms = 8000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v as T;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 30));
  }
};

/** A stand-in for the relay app (T-23.5): a WebSocket client that keeps what Parsec sends it. */
class FakeRelay {
  ws: WebSocket;
  got: Record<string, unknown>[] = [];
  closed: { code: number; reason: string } | null = null;
  opened: Promise<void>;
  constructor(token: string | null) {
    this.ws = new WebSocket(`${base.replace(/^http/, "ws")}/api/relay/ws`, token ? { headers: { Authorization: `Bearer ${token}` } } : {});
    this.ws.on("message", (d) => this.got.push(JSON.parse(d.toString())));
    this.ws.on("close", (code, reason) => (this.closed = { code, reason: reason.toString() }));
    this.opened = new Promise((ok, fail) => {
      this.ws.once("open", () => ok());
      this.ws.once("unexpected-response", (_r, res) => fail(new Error(`refused ${res.statusCode}`)));
      this.ws.once("error", fail);
    });
  }
  send(m: Record<string, unknown>) {
    this.ws.send(JSON.stringify(m));
  }
  /** The next message of this type (or one already here that hasn't been taken). */
  async take(t: string, ms = 8000): Promise<Record<string, unknown>> {
    const m = await waitFor(() => this.got.find((x) => x.t === t), ms);
    this.got.splice(this.got.indexOf(m), 1);
    return m;
  }
  close() {
    this.ws.close();
  }
}

const status = async () => (await sql<{ connected: boolean; error: string | null; state: string | null }[]>`select connected, error, state from printer_status where printer_id = ${printerId}`)[0];
const plateStatus = async () => (await sql<{ status: string }[]>`select status from plates where id = ${plateId}`)[0].status;

let token = "";
let relayId = 0;
let relay: FakeRelay;

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
  await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, EMAIL, PASSWORD);
  const res = await req("/api/auth/login", { method: "POST", json: { email: EMAIL, password: PASSWORD } });
  cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
  me = (await j(req("/api/auth/session"))).user.id;
  // The owner already has an X1C, so this one is "x1c-2": the name a plate file gets on a second printer of a model.
  ({ id: printerId, code } = await j(req("/api/printers", { method: "POST", json: { model: "x1c" } })));
  const p = await j(req("/api/projects", { method: "POST", json: { name: "Relay build", printerIds: [printerId] } }));
  slug = p.slug;
  [{ id: plateId }] = await sql<{ id: number }[]>`
    insert into plates (project_id, printer_id, filament_code, lego_colours, preset, position, seq, scale, grams, seconds, min_page, pieces, layout)
    values (${p.id}, ${printerId}, '10300', ${[]}, 'standard', 1, 1, 1, 50, 3600, 1, 1, ${sql.json([])}) returning id`;
  server = serve({ fetch: app.fetch, port: 0 });
  server.on("upgrade", (rq, socket, head) => void relayHub.handleUpgrade(sql, rq, socket, head).catch(() => socket.destroy()));
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  // LAN dials go nowhere: only the relay reaches this printer.
  watch = startWatcher(sql, config.secretKey, { pollMs: 200, host: "127.0.0.1", port: 1, log: (s) => process.env.DEBUG_WATCH && console.error(s) });
  setWatcher(watch);
}, 60_000);

afterAll(async () => {
  setEdition("self");
  await watch?.stop();
  setWatcher(null);
  relayHub.stop();
  server?.close();
  await sql.end();
});

describe("pairing", () => {
  it("a one-time code from Settings becomes the relay's own secret, once", async () => {
    const made = await j(req("/api/relays/pairing", { method: "POST" }));
    expect(made.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    // Kept only as a hash.
    const rows = await sql<{ code_hash: string }[]>`select code_hash from relay_pairings`;
    expect(JSON.stringify(rows)).not.toContain(made.code.replace("-", ""));

    expect((await req("/api/relay/pair", { method: "POST", noCookie: true, json: { code: "AAAA-AAAA" } })).status).toBe(401);
    const paired = await j(req("/api/relay/pair", { method: "POST", noCookie: true, json: { code: made.code.toLowerCase(), name: "Garage Pi", version: "0.1.0" } }));
    expect(paired).toMatchObject({ name: "Garage Pi", protocol: 1 });
    expect(paired.token).toMatch(/^prl_/);
    expect(paired.ws).toMatch(/^ws.*\/api\/relay\/ws$/);
    token = paired.token;
    relayId = paired.relayId;
    // Used.
    expect((await req("/api/relay/pair", { method: "POST", noCookie: true, json: { code: made.code } })).status).toBe(401);
    // The secret is stored as a hash too.
    expect(JSON.stringify(await sql`select * from relays`)).not.toContain(token);
  });

  it("a relay's secret is never a user, and API tokens can't manage relays", async () => {
    expect((await req("/api/printers", { bearer: token })).status).toBe(401);
    expect((await req("/api/me/tokens", { bearer: token })).status).toBe(401);
    const t = await createToken(sql, me, { name: "t", scope: "write" });
    expect((await req("/api/relays/pairing", { method: "POST", bearer: t.token })).status).toBe(403);
    expect((await req(`/api/printers/${printerId}/relay`, { method: "PUT", bearer: t.token, json: { relayId, serial: SERIAL } })).status).toBe(403);
  });
});

describe("the relay's connection", () => {
  it("refuses a socket without a valid secret", async () => {
    await expect(new FakeRelay(null).opened).rejects.toThrow(/401/);
    await expect(new FakeRelay("prl_not-a-real-one").opened).rejects.toThrow(/401/);
  });

  it("welcomes the relay and lists the printers it reaches", async () => {
    relay = new FakeRelay(token);
    await relay.opened;
    // Said straight away, before Parsec has welcomed it: still heard (a real relay does this).
    relay.send({ t: "hello", protocol: 1, version: "0.1.0", printers: [{ serial: SERIAL, model: "X1C", name: "Garage X1C" }, { serial: OTHER, model: "A1" }] });
    expect(await relay.take("welcome")).toMatchObject({ protocol: 1, relayId, watch: [] });
    const list = await waitFor(async () => {
      const r = (await j(req("/api/relays")))[0];
      return r?.printers.length === 2 && r;
    });
    expect(list).toMatchObject({ id: relayId, name: "Garage Pi", version: "0.1.0", connected: true });
    expect(list.printers[0]).toMatchObject({ serial: SERIAL, model: "X1C", name: "Garage X1C", printerId: null });
  });

  it("attaching a printer switches it to the relay and tells the relay to watch it", async () => {
    const r = await j(req(`/api/printers/${printerId}/relay`, { method: "PUT", json: { relayId, serial: SERIAL } }));
    expect(r).toMatchObject({ connection: "relay", relay: { relayId, relayName: "Garage Pi", serial: SERIAL, relayConnected: true } });
    expect(await relay.take("watch")).toEqual({ t: "watch", serials: [SERIAL] });
    // A serial that's already another Parsec printer can't be attached twice.
    const second = (await j(req("/api/printers", { method: "POST", json: { model: "x1c" } }))).id;
    expect((await req(`/api/printers/${second}/relay`, { method: "PUT", json: { relayId, serial: SERIAL } })).status).toBe(403);
    await req(`/api/printers/${second}`, { method: "DELETE" });
  });
});

describe("reports", () => {
  const job = () => `parsec-${slug}-${code.toUpperCase()}-0001-black`;

  it("start and finish the plate, through the same pipeline as the LAN", async () => {
    relay.send({ t: "state", serial: SERIAL, connected: true });
    await waitFor(async () => (await status())?.connected);
    relay.send({ t: "report", serial: SERIAL, msg: { print: { command: "push_status", gcode_state: "RUNNING", subtask_name: job(), mc_percent: 5, mc_remaining_time: 50, sdcard: true } } });
    await waitFor(async () => (await plateStatus()) === "printing");
    expect(await status()).toMatchObject({ connected: true, state: "RUNNING", error: null });
    const live = (await j(req("/api/printers/live"))).find((p: { id: number }) => p.id === printerId);
    expect(live).toMatchObject({ connection: "relay", connected: true, telemetry: { state: "RUNNING" } });
    relay.send({ t: "report", serial: SERIAL, msg: { print: { gcode_state: "FINISH", mc_percent: 100 } } });
    await waitFor(async () => (await plateStatus()) === "done");
    const jobs = await sql<{ name: string; result: string }[]>`select name, result from printer_jobs where printer_id = ${printerId}`;
    expect(jobs).toEqual([{ name: job(), result: "finished" }]);
    const up = await sql<{ detail: { transport: string } }[]>`select detail from diag_events where printer_id = ${printerId} and kind = 'conn.up'`;
    expect(up[0].detail.transport).toBe("relay");
  });

  it("drops reports for printers Parsec didn't ask it to watch", async () => {
    relay.send({ t: "report", serial: OTHER, msg: { print: { gcode_state: "RUNNING", subtask_name: job() } } });
    relay.send({ t: "report", serial: "NOTVALID!", msg: {} });
    await new Promise((r) => setTimeout(r, 200));
    expect(await status()).toMatchObject({ state: "FINISH" });
    expect((await sql`select 1 from printer_status`).length).toBe(1);
  });
});

describe("commands and sends", () => {
  it("a command goes to the relay with sequence ids, and its answer comes back", async () => {
    const sent = req(`/api/printers/${printerId}/command`, { method: "POST", json: { kind: "light", on: true } });
    const cmd = await relay.take("command");
    expect(cmd).toMatchObject({ serial: SERIAL });
    const [payload] = cmd.payloads as { system: Record<string, unknown> }[];
    expect(payload.system).toMatchObject({ command: "ledctrl", led_node: "chamber_light", led_mode: "on" });
    expect(payload.system.sequence_id).toMatch(/^\d+$/);
    relay.send({ t: "result", id: cmd.id, ok: true });
    expect(await j(sent)).toMatchObject({ ok: true, label: "Chamber light on" });

    const refused = req(`/api/printers/${printerId}/command`, { method: "POST", json: { kind: "light", on: false } });
    const c2 = await relay.take("command");
    relay.send({ t: "result", id: c2.id, ok: false, error: "the printer refused the access code" });
    const r2 = await refused;
    expect(r2.status).toBe(502);
    expect((await j(r2)).error).toMatch(/refused the access code/);
  });

  it("a send: the relay fetches the plate file from Parsec with its secret, uploads it, then starts it", async () => {
    const bytes = new Uint8Array(Buffer.from("a sliced plate, pretend"));
    const name = `parsec-${slug}-${code.toUpperCase()}-0001-black.3mf`;
    const uploading = uploadToPrinter(sql, config.secretKey, printerId, name, bytes);
    const up = await relay.take("upload");
    expect(up).toMatchObject({ serial: SERIAL, name, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
    const path = new URL(up.url as string).pathname;
    expect(path).toMatch(/^\/api\/relay\/files\/[\w-]+$/);
    // Only with the relay's secret.
    expect((await req(path, { noCookie: true })).status).toBe(401);
    expect((await req(path)).status).toBe(401);
    const got = await req(path, { bearer: token });
    expect(got.status).toBe(200);
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(bytes);
    relay.send({ t: "progress", id: up.id, stage: "uploading", done: bytes.length, total: bytes.length });
    relay.send({ t: "result", id: up.id, ok: true });
    await uploading;
    // Done: the file is no longer handed out.
    expect((await req(path, { bearer: token })).status).toBe(404);

    // The start command, as runSend sends it after the upload.
    const starting = getWatcher()!.command!(printerId, [projectFile("00M", name, SendInput.parse({ bedClear: true, tray: { unit: 0, slot: 0 } }))]);
    const start = await relay.take("command");
    expect((start.payloads as { print: Record<string, unknown> }[])[0].print).toMatchObject({ command: "project_file", url: `file:///sdcard/${name}`, subtask_name: name.replace(/\.3mf$/, "") });
    relay.send({ t: "result", id: start.id, ok: true });
    await starting;
  });

  it("an upload the relay can't finish fails the send with its reason", async () => {
    const uploading = uploadToPrinter(sql, config.secretKey, printerId, "x.3mf", new Uint8Array([1, 2, 3]));
    const up = await relay.take("upload");
    relay.send({ t: "result", id: up.id, ok: false, error: "the printer couldn't save the file: its storage card is full" });
    await expect(uploading).rejects.toThrow(/storage card is full/);
  });
});

describe("going offline and coming back", () => {
  it("the printer says the relay isn't connected, and commands say so too", async () => {
    relay.close();
    await waitFor(async () => !(await status()).connected && (await status()).error);
    expect((await status()).error).toMatch(/relay "Garage Pi" isn't connected/);
    expect((await j(req("/api/relays")))[0].connected).toBe(false);
    const r = await req(`/api/printers/${printerId}/command`, { method: "POST", json: { kind: "light", on: true } });
    expect(r.status).toBe(502);
    expect((await j(r)).error).toMatch(/relay isn't connected/);
  });

  it("a relay that loses the printer says why", async () => {
    relay = new FakeRelay(token);
    await relay.opened;
    expect(await relay.take("welcome")).toMatchObject({ watch: [SERIAL] });
    relay.send({ t: "state", serial: SERIAL, connected: true });
    await waitFor(async () => (await status()).connected);
    relay.send({ t: "state", serial: SERIAL, connected: false, error: "no answer from the printer on port 8883" });
    await waitFor(async () => !(await status()).connected);
    expect((await status()).error).toMatch(/relay can't reach the printer: no answer/);
  });

  it("a second connection with the same secret replaces the first", async () => {
    const again = new FakeRelay(token);
    await again.opened;
    await again.take("welcome");
    await waitFor(() => relay.closed);
    expect(relay.closed?.code).toBe(4002);
    relay = again;
  });
});

describe("hosted Parsec", () => {
  it("relays work there; a printer through one needs Farm", async () => {
    setEdition("hosted");
    try {
      await req(`/api/printers/${printerId}/connection`, { method: "PUT", json: { kind: "none" } });
      const basic = await req(`/api/printers/${printerId}/relay`, { method: "PUT", json: { relayId, serial: SERIAL } });
      expect(basic.status).toBe(402);
      await sql`update users set plan = 'farm' where id = ${me}`;
      expect((await j(req(`/api/printers/${printerId}/relay`, { method: "PUT", json: { relayId, serial: SERIAL } }))).connection).toBe("relay");
      expect((await j(req("/api/auth/session"))).capabilities.relay).toBe(true);
    } finally {
      setEdition("self");
      await sql`update users set plan = 'basic' where id = ${me}`;
    }
  });
});

describe("removing a relay", () => {
  it("closes it, stops its secret working, and its printers go back to showing the plan", async () => {
    expect((await j(req(`/api/relays/${relayId}`, { method: "DELETE" }))).printers).toEqual([printerId]);
    await waitFor(() => relay.closed);
    expect(relay.closed?.code).toBe(4001);
    expect((await sql<{ connection: string }[]>`select connection from printers where id = ${printerId}`)[0].connection).toBe("none");
    await expect(new FakeRelay(token).opened).rejects.toThrow(/401/);
    expect(await j(req("/api/relays"))).toEqual([]);
    const audit = (await sql<{ action: string }[]>`select action from audit_log where action like 'relay.%' or action like 'printer.relay%'`).map((a) => a.action);
    expect(audit).toEqual(expect.arrayContaining(["relay.pairing", "printer.relay_saved", "relay.removed"]));
  });
});
