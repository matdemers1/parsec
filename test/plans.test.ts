import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { migrate, sql } from "../src/db/index.ts";
import { upsertOwner } from "../src/auth/login.ts";
import { config } from "../src/config.ts";
import { setEdition } from "../src/edition.ts";
import { accountPlan, PlanRequired, requireLivePrinter, requireLiveRoom, setPlan } from "../src/domain/plans.ts";
import { createApp } from "../src/server.ts";

/**
 * Plans on hosted Parsec (PARSEC-T-23.2): Basic plans and slices; Farm adds live printers up to an allowance. A
 * printer goes by its owner's plan. Self-hosted Parsec has no plans and gates nothing.
 */

const app = createApp(() => null);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const j = async (r: Response | Promise<Response>): Promise<any> => (await r).json();
const EMAIL = "owner@parsec.test";
const PASSWORD = "integration-test-password";
let cookie = "";
let me = "";
const printers: number[] = [];

async function req(path: string, init: RequestInit & { json?: unknown } = {}) {
  const headers: Record<string, string> = { Origin: "http://localhost:5183", Cookie: cookie, ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}) };
  return app.request(path, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
}

/** What a printer live through a relay will look like to plans: its connection isn't "none". */
const goLive = (ids: number[]) => sql`update printers set connection = 'lan' where id = any(${ids}::int[])`;
const live = async () => (await sql<{ id: number }[]>`select id from printers where owner_id = ${me} and connection <> 'none' order by id`).map((r) => r.id);

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
  await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, EMAIL, PASSWORD);
  const res = await req("/api/auth/login", { method: "POST", json: { email: EMAIL, password: PASSWORD } });
  cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
  me = (await j(req("/api/auth/session"))).user.id;
  for (const model of ["x1c", "h2s", "h2d"]) printers.push((await j(req("/api/printers", { method: "POST", json: { model } }))).id);
}, 60_000);

afterEach(async () => {
  setEdition("self");
  await sql`update users set plan = 'basic', plan_printers = null`;
  await sql`update printers set connection = 'none'`;
});

afterAll(async () => {
  await sql.end();
});

describe("self-hosted has no plans", () => {
  it("leaves the plan out of the session and gates nothing", async () => {
    expect((await j(req("/api/auth/session"))).plan).toBeNull();
    expect(await accountPlan(sql, me)).toBeNull();
    await expect(requireLivePrinter(sql, printers[0])).resolves.toBeUndefined();
    await expect(requireLiveRoom(sql, me, printers[0])).resolves.toBeUndefined();
  });

  it("won't take a plan from the admin panel", async () => {
    expect((await req(`/api/admin/users/${me}`, { method: "PATCH", json: { plan: "farm" } })).status).toBe(400);
  });

  it("controls a printer without asking about plans (the command fails later, for want of live status)", async () => {
    const r = await req(`/api/printers/${printers[0]}/command`, { method: "POST", json: { kind: "light", on: true } });
    expect(r.status).toBe(409);
  });
});

describe("hosted plans", () => {
  it("new accounts are on Basic, and the session says so", async () => {
    setEdition("hosted");
    expect((await j(req("/api/auth/session"))).plan).toEqual({ plan: "basic", name: "Basic", printers: 0, live: 0 });
  });

  it("Basic: every printer control is a 402 naming Farm", async () => {
    setEdition("hosted");
    const r = await req(`/api/printers/${printers[0]}/command`, { method: "POST", json: { kind: "light", on: true } });
    expect(r.status).toBe(402);
    const b = await j(r);
    expect(b.needs).toBe("farm");
    expect(b.error).toMatch(/Farm plan/);
    await expect(requireLivePrinter(sql, printers[0])).rejects.toBeInstanceOf(PlanRequired);
    await expect(requireLiveRoom(sql, me, printers[0])).rejects.toBeInstanceOf(PlanRequired);
  });

  it("Farm passes the plan check (and the command fails later, for want of a connection)", async () => {
    setEdition("hosted");
    const set = await req(`/api/admin/users/${me}`, { method: "PATCH", json: { plan: "farm" } });
    expect(set.status).toBe(200);
    expect(await j(set)).toEqual({ plan: "farm", printers: 10, switchedOff: [] });
    expect((await j(req("/api/auth/session"))).plan).toEqual({ plan: "farm", name: "Farm", printers: 10, live: 0 });
    await expect(requireLivePrinter(sql, printers[0])).resolves.toBeUndefined();
    expect((await req(`/api/printers/${printers[0]}/command`, { method: "POST", json: { kind: "light", on: true } })).status).toBe(409);
  });

  it("a printer goes by its owner's plan", async () => {
    setEdition("hosted");
    const [other] = await sql<{ id: string }[]>`insert into users (email, plan) values ('farm@parsec.test', 'farm') returning id`;
    const [p] = await sql<{ id: number }[]>`insert into printers (owner_id, code, name, model, bed_x, bed_y, bed_z) select ${other.id}, 'x1c-2', 'Their X1C', model, bed_x, bed_y, bed_z from printers where id = ${printers[0]} returning id`;
    await expect(requireLivePrinter(sql, p.id)).resolves.toBeUndefined();
    await expect(requireLivePrinter(sql, printers[0])).rejects.toBeInstanceOf(PlanRequired);
  });

  it("Farm's allowance: room for one more until it's full; a printer already live doesn't count against itself", async () => {
    setEdition("hosted");
    await setPlan(sql, { actorId: me }, me, { plan: "farm", printers: 2 });
    await goLive([printers[0]]);
    await expect(requireLiveRoom(sql, me, printers[1])).resolves.toBeUndefined();
    await goLive([printers[1]]);
    await expect(requireLiveRoom(sql, me, printers[2])).rejects.toThrow(/room for 2 live printers, and 2 are live/);
    await expect(requireLiveRoom(sql, me, printers[1])).resolves.toBeUndefined();
    expect((await accountPlan(sql, me))?.live).toBe(2);
  });

  it("a smaller allowance switches the newest live printers off, and Basic switches them all off", async () => {
    setEdition("hosted");
    await setPlan(sql, { actorId: me }, me, { plan: "farm" });
    await goLive(printers);
    const r = await j(req(`/api/admin/users/${me}`, { method: "PATCH", json: { printers: 1 } }));
    expect(r.printers).toBe(1);
    expect(r.switchedOff).toEqual(["H2S", "H2D"]);
    expect(await live()).toEqual([printers[0]]);
    const down = await setPlan(sql, { actorId: me }, me, { plan: "basic" });
    expect(down.switchedOff).toHaveLength(1);
    expect(await live()).toEqual([]);
    const [a] = await sql<{ detail: { from: string; to: string } }[]>`select detail from audit_log where action = 'user.plan_changed' order by id desc limit 1`;
    expect(a.detail).toMatchObject({ from: "farm", to: "basic" });
  });

  it("refuses a plan that doesn't exist", async () => {
    setEdition("hosted");
    expect((await req(`/api/admin/users/${me}`, { method: "PATCH", json: { plan: "gold" } })).status).toBe(400);
  });
});
