import { Writable } from "node:stream";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { upsertOwner } from "../src/auth/login.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { connectionHealth, diag, listDiag, Throttle, uptimeWithin } from "../src/domain/diag.ts";
import { withObsContext } from "../src/obs/context.ts";
import { requestContext, serverError } from "../src/obs/http.ts";
import { createLog } from "../src/obs/log.ts";
import { REDACTED, redactPath, scrub, scrubString } from "../src/obs/redact.ts";
import { createApp } from "../src/server.ts";

/** P-21 / T-21.2: logs without secrets, request ids, diagnostic events, problem reports, connection health. */

const app = createApp(() => null);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const j = async (r: Response | Promise<Response>): Promise<any> => (await r).json();
const OWNER = { email: "admin@parsec.test", password: "integration-admin-password" };
let ip = 0;
async function req(path: string, init: RequestInit & { cookie?: string; json?: unknown; ip?: string } = {}) {
  const headers: Record<string, string> = {
    Origin: "http://localhost:5183",
    ...(init.cookie ? { Cookie: init.cookie } : {}),
    ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
    "cf-connecting-ip": init.ip ?? `10.21.0.${++ip}`,
    ...(init.headers as Record<string, string> | undefined),
  };
  return app.request(path, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
}
const cookieOf = (r: Response) => (r.headers.get("set-cookie") ?? "").split(";")[0];
let admin = "";
let adminId = "";

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
  await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, OWNER.email, OWNER.password);
  admin = cookieOf(await req("/api/auth/login", { method: "POST", json: OWNER }));
  adminId = (await sql<{ id: string }[]>`select id from users where email = ${OWNER.email}`)[0].id;
}, 60_000);

afterAll(async () => {
  await sql.end();
});

describe("scrubbing secrets", () => {
  it("replaces values under secret-sounding keys, at any depth", () => {
    const out = scrub({ email: "a@b.c", password: "hunter2", nested: { accessToken: "x", refresh_token: "y", deeper: [{ code: "123456" }] }, accessCode: "", n: 3 });
    expect(out).toEqual({ email: "a@b.c", password: REDACTED, nested: { accessToken: REDACTED, refresh_token: REDACTED, deeper: [{ code: REDACTED }] }, accessCode: "", n: 3 });
  });

  it("finds secrets inside strings: URL credentials, bearer tokens, JWTs, Parsec tokens", () => {
    expect(scrubString("rtspx://bblp:12345678@192.168.1.198:322/streaming/live/1")).toBe(`rtspx://bblp:${REDACTED}@192.168.1.198:322/streaming/live/1`);
    expect(scrubString("Authorization: Bearer abcdefghijklmnop")).toBe(`Authorization: Bearer ${REDACTED}`);
    expect(scrubString("token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U end")).toBe(`token ${REDACTED} end`);
    expect(scrubString("used pst_AbCdEfGhIjKlMnOp to call")).toBe(`used ${REDACTED} to call`);
  });

  it("keeps errors readable but scrubbed, and survives cycles and huge values", () => {
    const e = new Error("connect failed for mqtts://u_1:secret@us.mqtt.bambulab.com");
    const o: Record<string, unknown> = { e, big: "x".repeat(10_000) };
    o.self = o;
    const out = scrub(o) as { e: { message: string; type: string }; big: string; self: string };
    expect(out.e.type).toBe("Error");
    expect(out.e.message).not.toContain("secret");
    expect(out.big.length).toBeLessThan(4100);
    expect(out.self).toBe("[circular]");
  });

  it("a log line never carries a password, whether in a field, the message or an error", () => {
    const lines: string[] = [];
    const sink = new Writable({ write: (c, _e, cb) => (lines.push(String(c)), cb()) });
    const log = createLog(sink, "debug");
    log.info({ body: { email: "a@b.c", password: "correct horse battery staple" } }, "sign-in");
    log.warn("tried rtspx://bblp:87654321@10.0.0.2:322/x");
    log.error({ err: new Error("bad token Bearer abcdefghijklmnopqrstu") }, "failed");
    const all = lines.join("");
    expect(all).not.toContain("correct horse");
    expect(all).not.toContain("87654321");
    expect(all).not.toContain("abcdefghijklmnopqrstu");
    expect(lines).toHaveLength(3);
    expect(JSON.parse(lines[0])).toMatchObject({ level: "info", service: "parsec", msg: "sign-in", body: { email: "a@b.c", password: REDACTED } });
  });

  it("log lines inside a request carry its id and user", () => {
    const lines: string[] = [];
    const log = createLog(new Writable({ write: (c, _e, cb) => (lines.push(String(c)), cb()) }), "info");
    withObsContext({ requestId: "REQ123", userId: "u-1" }, () => log.info("inside"));
    log.info("outside");
    expect(JSON.parse(lines[0])).toMatchObject({ requestId: "REQ123", userId: "u-1" });
    expect(JSON.parse(lines[1]).requestId).toBeUndefined();
  });
});

describe("throttle", () => {
  it("lets one through per window and counts the rest", () => {
    const t = new Throttle(1000);
    expect(t.take("a", 0)).toBe(0);
    expect(t.take("a", 100)).toBeNull();
    expect(t.take("a", 200)).toBeNull();
    expect(t.take("b", 200)).toBe(0);
    expect(t.take("a", 1500)).toBe(2);
    t.reset("a");
    expect(t.take("a", 1600)).toBe(0);
  });
});

describe("uptime from the change log", () => {
  const h = (n: number) => new Date(Date.UTC(2026, 11, 1) + n * 3_600_000);
  it("counts the time between connected and disconnected", () => {
    const marks = [
      { at: h(1), up: true },
      { at: h(5), up: false },
      { at: h(6), up: true },
    ];
    // 0-1 down (first mark is an up), 1-5 up, 5-6 down, 6-10 up: 8 of 10 hours.
    expect(uptimeWithin(marks, h(0), h(10), true)).toBeCloseTo(0.8);
    // Watcher says it's down now: the tail after the last mark doesn't count.
    expect(uptimeWithin(marks, h(0), h(10), false)).toBeCloseTo(0.4);
  });
  it("a mark before the window sets the starting state", () => {
    expect(uptimeWithin([{ at: h(-3), up: true }], h(0), h(4), true)).toBe(1);
    expect(uptimeWithin([{ at: h(-3), up: false }], h(0), h(4), false)).toBe(0);
  });
  it("is null for a printer never watched", () => {
    expect(uptimeWithin([], h(0), h(4), false)).toBeNull();
  });
});

describe("request ids", () => {
  it("every API response carries one, and a client's own id is kept", async () => {
    const r = await req("/api/auth/session");
    expect(r.headers.get("x-request-id")).toMatch(/^[2-9A-Z]{8}$/);
    const r2 = await req("/api/auth/session", { headers: { "X-Request-Id": "my-trace-1234" } });
    expect(r2.headers.get("x-request-id")).toBe("my-trace-1234");
  });

  it("an unexpected failure answers with the id and leaves an api.5xx event under it", async () => {
    const h = new Hono();
    h.use("*", requestContext);
    h.onError((e, c) => serverError(c, e, "test", "something went wrong on Parsec's side"));
    h.get("/boom", () => {
      throw new Error("kaboom with password=hunter2 in it");
    });
    const r = await h.request("/boom");
    expect(r.status).toBe(500);
    const b = (await r.json()) as { error: string; requestId: string };
    expect(b.error).toBe("something went wrong on Parsec's side");
    expect(b.requestId).toBe(r.headers.get("x-request-id"));
    await new Promise((res) => setTimeout(res, 50));
    const [ev] = await listDiag(sql, { requestId: b.requestId });
    expect(ev).toMatchObject({ kind: "api.5xx", level: "error", message: "kaboom with password=hunter2 in it" });
    expect(ev.detail).toMatchObject({ component: "test", path: "/boom" });
  });

  it("paths that carry a link's secret are logged without it (PARSEC-T-24.1)", async () => {
    expect(redactPath("/api/share/Abc123secretToken/uploads/4")).toBe(`/api/share/${REDACTED}/uploads/4`);
    expect(redactPath("/api/auth/reset/Zz9resetsecret")).toBe(`/api/auth/reset/${REDACTED}`);
    expect(redactPath("/api/invites/inv-secret-1/accept")).toBe(`/api/invites/${REDACTED}/accept`);
    expect(redactPath("/api/relay/files/k3y")).toBe(`/api/relay/files/${REDACTED}`);
    expect(redactPath("/api/p/freighter/plates/3")).toBe("/api/p/freighter/plates/3");
    expect(redactPath("/api/x/pst_abcdefgh12345")).toBe(`/api/x/${REDACTED}`);
    const h = new Hono();
    h.use("*", requestContext);
    h.onError((e, c) => serverError(c, e, "test"));
    h.get("/api/share/:token", () => {
      throw new Error("share boom");
    });
    const r = await h.request("/api/share/Q7secretLinkToken");
    const b = (await r.json()) as { requestId: string };
    await new Promise((res) => setTimeout(res, 50));
    const [ev] = await listDiag(sql, { requestId: b.requestId });
    expect(ev.detail).toMatchObject({ path: `/api/share/${REDACTED}` });
    expect(JSON.stringify(ev)).not.toContain("Q7secretLinkToken");
  });
});

describe("browser errors and problem reports", () => {
  it("takes a browser error, signed in or not, and caps how many", async () => {
    const r = await req("/api/diag/client", { method: "POST", json: { message: "TypeError: x is undefined", page: "/printers", kind: "error", build: "abc" }, cookie: admin });
    expect(r.status).toBe(204);
    const [ev] = await listDiag(sql, { kind: "client.error", limit: 1 });
    expect(ev).toMatchObject({ message: "TypeError: x is undefined", userId: adminId });
    expect(ev.detail).toMatchObject({ page: "/printers", build: "abc" });
    for (let i = 0; i < 25; i++) await req("/api/diag/client", { method: "POST", json: { message: `spam ${i}`, page: "/" }, ip: "10.99.0.1" });
    const spam = await sql<{ n: number }[]>`select count(*)::int as n from diag_events where message like 'spam %'`;
    expect(spam[0].n).toBe(20);
  });

  it("a report needs a sign-in, keeps what the browser saw, and shows the events behind it", async () => {
    expect((await req("/api/diag/report", { method: "POST", json: { note: "it broke", page: "/" } })).status).toBe(401);
    await diag(sql, "conn.error", { level: "warn", userId: adminId, message: "no answer", requestId: "RQFAILED1" });
    const r = await req("/api/diag/report", {
      method: "POST",
      cookie: admin,
      json: { note: "Send failed twice", page: "/printers/x1c", build: "b1", requests: [{ at: new Date().toISOString(), method: "POST", path: "/api/plates/1/send", status: 500, requestId: "RQFAILED1", error: "boom" }], errors: [] },
    });
    expect(r.status).toBe(200);
    const { id } = await j(r);
    expect((await req("/api/diag/report", { method: "POST", cookie: admin, json: { note: "again", page: "/" } })).status).toBe(429);

    const list = await j(req("/api/admin/diag/reports?status=open", { cookie: admin }));
    expect(list.reports[0]).toMatchObject({ id, note: "Send failed twice", status: "open", userEmail: OWNER.email });
    const one = await j(req(`/api/admin/diag/reports/${id}`, { cookie: admin }));
    expect(one.events.map((e: { kind: string }) => e.kind)).toEqual(expect.arrayContaining(["problem.reported", "conn.error"]));
    expect((await j(req("/api/admin/diag/summary", { cookie: admin }))).openReports).toBe(1);

    expect((await req(`/api/admin/diag/reports/${id}`, { method: "PATCH", cookie: admin, json: { status: "closed", reply: "fixed in 1a2b" } })).status).toBe(200);
    expect((await j(req("/api/admin/diag/summary", { cookie: admin }))).openReports).toBe(0);
  });

  it("only admins read diagnostics", async () => {
    expect((await req("/api/admin/diag/events")).status).toBe(401);
    const ev = await j(req("/api/admin/diag/events?kind=client.&level=warn", { cookie: admin }));
    expect(ev.events.length).toBeGreaterThan(0);
    expect(ev.events.every((e: { kind: string }) => e.kind.startsWith("client."))).toBe(true);
  });
});

describe("connection health", () => {
  it("reads uptime and drops per printer from the change log and conn.error events", async () => {
    const [p] = await sql<{ id: number }[]>`
      insert into printers (owner_id, code, name, model, bed_x, bed_y, bed_z, exclude, nozzle)
      values (${adminId}, 'r2d2', 'R2D2', 'X1 Carbon', 256, 256, 256, '[]', 0.4) returning id`;
    const now = Date.now();
    const at = (hAgo: number) => new Date(now - hAgo * 3_600_000);
    await sql`insert into printer_log (printer_id, at, kind, detail) values
      (${p.id}, ${at(30)}, 'connected', '{}'), (${p.id}, ${at(12)}, 'disconnected', '{}'), (${p.id}, ${at(6)}, 'connected', '{}')`;
    await sql`insert into printer_status (printer_id, connected) values (${p.id}, true)`;
    await diag(sql, "conn.error", { printerId: p.id, message: "connack timeout" });
    const h = (await connectionHealth(sql, [24])).find((x) => x.printerId === p.id)!;
    expect(h).toMatchObject({ printerId: p.id, name: "R2D2", connected: true });
    // Up 24h→12h ago, down 12h→6h, up since: 18 of 24 hours.
    expect(h.windows[0].uptime).toBeCloseTo(0.75, 2);
    expect(h.windows[0]).toMatchObject({ hours: 24, drops: 1, errors: 1 });
    expect((await j(req("/api/admin/diag/health", { cookie: admin }))).printers.map((x: { name: string }) => x.name)).toContain("R2D2");
  });
});
