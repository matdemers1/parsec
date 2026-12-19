import { createServer, type Server, type Socket } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { migrate, sql } from "../src/db/index.ts";
import { upsertOwner } from "../src/auth/login.ts";
import { encryptSecret } from "../src/auth/totp.ts";
import { config } from "../src/config.ts";
import { capabilities, edition, parseEdition, setEdition } from "../src/edition.ts";
import { withPrinterFtp } from "../src/domain/printerFiles.ts";
import { startWatcher } from "../src/domain/watcher.ts";
import { createApp } from "../src/server.ts";

/**
 * Editions (PARSEC-T-23.1): self-hosted keeps everything; hosted (parsecprint.com) never reaches a printer directly
 * and never signs in to Bambu, and the server refuses it, not just the web app.
 */

const app = createApp(() => null);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const j = async (r: Response | Promise<Response>): Promise<any> => (await r).json();
const EMAIL = "owner@parsec.test";
const PASSWORD = "integration-test-password";
let cookie = "";
let printerId = 0;

async function req(path: string, init: RequestInit & { json?: unknown; signedIn?: boolean } = {}) {
  const headers: Record<string, string> = {
    Origin: "http://localhost:5183",
    ...(init.signedIn === false ? {} : { Cookie: cookie }),
    ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
  };
  return app.request(path, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
}

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
  await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, EMAIL, PASSWORD);
  const res = await req("/api/auth/login", { method: "POST", json: { email: EMAIL, password: PASSWORD }, signedIn: false });
  cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
  printerId = (await j(req("/api/printers", { method: "POST", json: { model: "x1c" } }))).id;
}, 60_000);

afterEach(() => setEdition("self"));

afterAll(async () => {
  await sql.end();
});

describe("PARSEC_EDITION", () => {
  it("is self unless it says hosted, and refuses anything else", () => {
    expect(parseEdition(undefined)).toBe("self");
    expect(parseEdition("")).toBe("self");
    expect(parseEdition(" Hosted ")).toBe("hosted");
    expect(() => parseEdition("saas")).toThrow(/self.*hosted/);
  });

  it("self-hosted can do everything with printers; hosted nothing direct", () => {
    expect(capabilities("self")).toEqual({ lan: true, bambuCloud: true, relay: true, camera: true });
    expect(capabilities("hosted")).toEqual({ lan: false, bambuCloud: false, relay: true, camera: false });
  });
});

describe("self-hosted (the default)", () => {
  it("says so on /healthz and in the session", async () => {
    expect(edition()).toBe("self");
    expect((await j(req("/healthz"))).edition).toBe("self");
    const s = await j(req("/api/auth/session"));
    expect(s.edition).toBe("self");
    expect(s.capabilities.lan).toBe(true);
    expect(s.capabilities.bambuCloud).toBe(true);
  });

  it("keeps the Bambu account routes", async () => {
    expect((await req("/api/bambu")).status).toBe(200);
  });
});

describe("hosted", () => {
  it("says so on /healthz and in the session, signed in or not", async () => {
    setEdition("hosted");
    expect((await j(req("/healthz"))).edition).toBe("hosted");
    for (const signedIn of [true, false]) {
      const s = await j(req("/api/auth/session", { signedIn }));
      expect(s.edition).toBe("hosted");
      expect(s.capabilities).toEqual({ lan: false, bambuCloud: false, relay: true, camera: false });
    }
  });

  it("its page policy lists no Bambu or GeeTest hosts; self-hosted keeps them for Bambu's robot check (PARSEC-T-24.1)", async () => {
    setEdition("hosted");
    const hosted = (await req("/healthz")).headers.get("content-security-policy") ?? "";
    expect(hosted).toContain("default-src 'self'");
    expect(hosted).toContain("challenges.cloudflare.com");
    expect(hosted).not.toMatch(/geetest|geevisit|gsensebot|bambu/i);
    setEdition("self");
    expect((await req("/healthz")).headers.get("content-security-policy")).toContain("https://*.geetest.com");
  });

  it("turns off every Bambu account route", async () => {
    setEdition("hosted");
    for (const [method, path] of [
      ["GET", "/api/bambu"],
      ["POST", "/api/bambu/signin"],
      ["POST", "/api/bambu/signin/token"],
      ["GET", "/api/bambu/devices"],
    ] as const) {
      const r = await req(path, { method, ...(method === "POST" ? { json: {} } : {}) });
      expect(r.status, path).toBe(404);
      expect((await j(r)).error, path).toMatch(/relay/);
    }
  });

  it("refuses LAN settings and switching a printer to the LAN or the cloud", async () => {
    setEdition("hosted");
    const lan = await req(`/api/printers/${printerId}/lan`, { method: "PUT", json: { host: "x1c.local", serial: "00M00A000000000", accessCode: "12345678", enabled: true } });
    expect(lan.status).toBe(403);
    expect((await j(lan)).error).toMatch(/relay/);
    expect((await sql`select 1 from printer_lan where printer_id = ${printerId}`).length).toBe(0);
    for (const kind of ["lan", "cloud"]) expect((await req(`/api/printers/${printerId}/connection`, { method: "PUT", json: { kind } })).status, kind).toBe(403);
    // Not watched stays allowed: it's how a printer left on LAN by a self-hosted setup is switched off.
    expect((await req(`/api/printers/${printerId}/connection`, { method: "PUT", json: { kind: "none" } })).status).toBe(200);
  });

  it("still adds printers by model to plan with", async () => {
    setEdition("hosted");
    const r = await req("/api/printers", { method: "POST", json: { model: "h2d" } });
    expect(r.status).toBe(200);
    expect((await j(r)).model).toBe("h2d");
  });
});

describe("hosted never dials a printer, even one a self-hosted setup left on LAN", () => {
  let server: Server;
  let port = 0;
  let dials = 0;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    server = createServer((s) => {
      dials++;
      sockets.push(s);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as { port: number }).port;
    // What a self-hosted install switched to hosted would have: a printer set up and watched over the LAN.
    await sql`insert into printer_lan (printer_id, host, serial, access_code, enabled) values (${printerId}, 'x1c.local', '00M00A000000000', ${encryptSecret("12345678", config.secretKey)}, true)`;
    await sql`update printers set connection = 'lan' where id = ${printerId}`;
  });

  afterAll(async () => {
    for (const s of sockets) s.destroy();
    await new Promise<void>((r) => server.close(() => r()));
  });

  const settle = () => new Promise((r) => setTimeout(r, 400));

  it("the watcher opens no connection on hosted, and does on self-hosted", async () => {
    setEdition("hosted");
    const hosted = startWatcher(sql, config.secretKey, { host: "127.0.0.1", port, pollMs: 50, log: () => {} });
    await settle();
    await hosted.stop();
    expect(dials).toBe(0);

    setEdition("self");
    const self = startWatcher(sql, config.secretKey, { host: "127.0.0.1", port, pollMs: 50, log: () => {} });
    await settle();
    await self.stop();
    expect(dials).toBeGreaterThan(0);
  });

  it("refuses the printer's storage (FTPS) on hosted", async () => {
    setEdition("hosted");
    await expect(withPrinterFtp(sql, config.secretKey, printerId, async () => "listed")).rejects.toThrow(/relay/);
  });
});
