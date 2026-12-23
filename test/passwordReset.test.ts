import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { upsertOwner } from "../src/auth/login.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { openHelp } from "../src/domain/signinHelp.ts";
import { createApp } from "../src/server.ts";

/** T-18.6: an admin makes a password reset link; the person sets a new password with it, once. */

const app = createApp(() => null);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const j = async (r: Response | Promise<Response>): Promise<any> => (await r).json();
const deps = { sql, secretKey: config.secretKey, pepper: config.pepper };
const ADMIN = { email: "admin@parsec.test", password: "integration-admin-password" };
const DAD = { email: "dad@parsec.test", password: "the-old-forgotten-password" };
let ipCounter = 0;

async function req(path: string, init: RequestInit & { cookie?: string; json?: unknown; ip?: string } = {}) {
  const headers: Record<string, string> = {
    Origin: "http://localhost:5183",
    ...(init.cookie ? { Cookie: init.cookie } : {}),
    ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
    "cf-connecting-ip": init.ip ?? `10.20.0.${++ipCounter}`,
  };
  return app.request(path, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
}
const cookieOf = (r: Response) => (r.headers.get("set-cookie") ?? "").split(";")[0];
const signIn = (email: string, password: string, ip?: string) => req("/api/auth/login", { method: "POST", json: { email, password }, ip });
const tokenOf = (url: string) => new URL(url).pathname.split("/").pop()!;

let admin = "";
let dadId = "";
const makeLink = async (userId = dadId, cookie = admin) => req(`/api/admin/users/${userId}/reset-link`, { method: "POST", cookie });

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
  await upsertOwner(deps, ADMIN.email, ADMIN.password);
  admin = cookieOf(await signIn(ADMIN.email, ADMIN.password));
  dadId = await upsertOwner(deps, DAD.email, DAD.password, "Dad");
  await sql`update users set role = 'maker' where id = ${dadId}`;
}, 60_000);

afterAll(async () => {
  await sql.end();
});

describe("password reset links", () => {
  it("only an admin can make one", async () => {
    const dad = cookieOf(await signIn(DAD.email, DAD.password));
    expect((await makeLink(dadId, dad)).status).toBe(403);
    expect((await makeLink(dadId, "")).status).toBe(401);
  });

  it("an admin's link says who it's for, and only its hash is stored", async () => {
    const r = await makeLink();
    expect(r.status).toBe(200);
    const { url, expiresAt } = await j(r);
    expect(url).toMatch(/^http:\/\/localhost:5183\/reset\/[\w-]{32}$/);
    expect(new Date(expiresAt).getTime() - Date.now()).toBeGreaterThan(2.9 * 86_400_000);
    const token = tokenOf(url);
    expect(await j(req(`/api/auth/reset/${token}`))).toMatchObject({ email: DAD.email, displayName: "Dad", madeBy: ADMIN.email });
    const rows = await sql`select token_hash from password_resets where user_id = ${dadId}`;
    expect(rows.map((x) => x.token_hash)).not.toContain(token);
    const [a] = await sql`select action from audit_log where target_user_id = ${dadId} order by id desc limit 1`;
    expect(a.action).toBe("user.reset_link_made");
  });

  it("sets the new password once, ends their sessions and clears the throttle; the old password stops working", async () => {
    const dadSession = cookieOf(await signIn(DAD.email, DAD.password));
    // A run of wrong guesses, like the evening that prompted this.
    for (let i = 0; i < 6; i++) await signIn(DAD.email, "a-wrong-guess-of-a-password", "10.30.0.1");
    expect((await signIn(DAD.email, DAD.password, "10.30.0.2")).status).toBe(429);

    const token = tokenOf((await j(makeLink())).url);
    expect((await req(`/api/auth/reset/${token}`, { method: "POST", json: { password: "short" } })).status).toBe(400);
    const r = await req(`/api/auth/reset/${token}`, { method: "POST", json: { password: "a-brand-new-password" } });
    expect(r.status).toBe(200);
    expect(await j(r)).toEqual({ email: DAD.email });

    expect((await req("/api/auth/session", { cookie: dadSession }).then(j)).authenticated).toBe(false);
    expect((await signIn(DAD.email, DAD.password, "10.30.0.3")).status).toBe(401);
    const ok = await signIn(DAD.email, "a-brand-new-password", "10.30.0.4");
    expect(ok.status).toBe(200);
    // Role and status are untouched.
    expect(await j(req("/api/auth/session", { cookie: cookieOf(ok) }))).toMatchObject({ authenticated: true, role: "maker" });

    // Used up.
    expect((await req(`/api/auth/reset/${token}`)).status).toBe(404);
    expect((await req(`/api/auth/reset/${token}`, { method: "POST", json: { password: "yet-another-password" } })).status).toBe(404);
    const [a] = await sql`select action, actor_id from audit_log where target_user_id = ${dadId} and action <> 'auth.signed_in' order by id desc limit 1`;
    expect(a).toMatchObject({ action: "user.password_reset", actor_id: dadId });
  });

  it("a newer link replaces the older one", async () => {
    const first = tokenOf((await j(makeLink())).url);
    const second = tokenOf((await j(makeLink())).url);
    expect((await req(`/api/auth/reset/${first}`)).status).toBe(404);
    expect((await req(`/api/auth/reset/${second}`)).status).toBe(200);
  });

  it("an expired link, a made-up one, or one for an account that's off doesn't work", async () => {
    const token = tokenOf((await j(makeLink())).url);
    await sql`update password_resets set expires_at = now() - interval '1 minute' where user_id = ${dadId} and used_at is null and revoked_at is null`;
    expect((await req(`/api/auth/reset/${token}`)).status).toBe(404);
    expect((await req("/api/auth/reset/not-a-real-token-at-all-000000000")).status).toBe(404);

    const live = tokenOf((await j(makeLink())).url);
    await req(`/api/admin/users/${dadId}`, { method: "PATCH", json: { disabled: true }, cookie: admin });
    expect((await req(`/api/auth/reset/${live}`)).status).toBe(404);
    expect((await req(`/api/auth/reset/${live}`, { method: "POST", json: { password: "while-it-is-turned-off" } })).status).toBe(404);
    const r = await makeLink();
    expect(r.status).toBe(403);
    expect((await j(r)).error).toMatch(/turn their account back on/);
  });

  it("works for someone who never had a password (D3 Auth only)", async () => {
    const [u] = await sql<{ id: string }[]>`insert into users (email, display_name, status) values ('sso@parsec.test', '', 'active') returning id`;
    const token = tokenOf((await j(makeLink(u.id))).url);
    expect((await req(`/api/auth/reset/${token}`, { method: "POST", json: { password: "first-ever-password" } })).status).toBe(200);
    expect((await signIn("sso@parsec.test", "first-ever-password")).status).toBe(200);
  });

});

describe("asking for help signing in", () => {
  const MUM = { email: "mum@parsec.test", password: "another-old-password" };
  let mumId = "";
  beforeAll(async () => {
    mumId = await upsertOwner(deps, MUM.email, MUM.password, "Mum");
  });
  const ask = (json: unknown, ip?: string) => req("/api/auth/help", { method: "POST", json, ip });
  const open = async () => {
    await new Promise((r) => setTimeout(r, 60)); // the looking up happens after the answer
    return (await openHelp(sql)).map((h) => `${h.email} ${h.kind}`);
  };

  it("answers the same whether or not there's an account, and only keeps a real one", async () => {
    const [known, unknown] = [await ask({ email: "Mum@Parsec.test ", human: "t" }), await ask({ email: "nobody@parsec.test", human: "t" })];
    expect([known.status, unknown.status]).toEqual([202, 202]);
    expect(await known.text()).toBe(await unknown.text());
    expect(await open()).toEqual([`${MUM.email} password`]);
  });

  it("asking again keeps one request, and one entry in the log", async () => {
    await ask({ email: MUM.email, human: "t" });
    expect(await open()).toHaveLength(1);
    const log = await sql`select detail from audit_log where action = 'signin.help_asked'`;
    expect(log.map((l) => l.detail)).toEqual([{ kind: "password" }]);
  });

  it("a lost phone only counts for someone who uses one", async () => {
    await ask({ email: MUM.email, kind: "phone", human: "t" });
    expect(await open()).toEqual([`${MUM.email} password`]);
    await sql`update credentials set totp_confirmed_at = now(), totp_secret = 'x' where user_id = ${mumId}`;
    await ask({ email: MUM.email, kind: "phone", human: "t" });
    expect(await open()).toEqual([`${MUM.email} password`, `${MUM.email} phone`]);
  });

  it("is settled by what the admin does about it", async () => {
    expect((await makeLink(mumId)).status).toBe(200);
    expect(await open()).toEqual([`${MUM.email} phone`]);
    expect((await req(`/api/admin/users/${mumId}/totp`, { method: "DELETE", cookie: admin })).status).toBeLessThan(300);
    expect(await open()).toEqual([]);
  });

  it("shows in the admins' to-do, where it can be closed with nothing done", async () => {
    await ask({ email: MUM.email, human: "t" });
    expect(await open()).toHaveLength(1);
    const { requests } = await j(req("/api/admin/signin-help", { cookie: admin }));
    expect(requests).toMatchObject([{ email: MUM.email, name: "Mum", kind: "password" }]);
    expect((await req(`/api/admin/signin-help/${requests[0].id}`, { method: "DELETE", cookie: admin })).status).toBe(204);
    expect((await req(`/api/admin/signin-help/${requests[0].id}`, { method: "DELETE", cookie: admin })).status).toBe(404);
    expect(await open()).toEqual([]);
    expect((await sql`select 1 from audit_log where action = 'signin.help_closed'`).length).toBe(1);
  });

  it("is settled when they get in by themselves", async () => {
    await ask({ email: ADMIN.email, human: "t" });
    expect(await open()).toHaveLength(1);
    expect((await j(req("/api/auth/session", { cookie: admin }))).pendingRequests).toBe(1);
    expect((await signIn(ADMIN.email, ADMIN.password)).status).toBe(200);
    expect(await open()).toEqual([]);
  });

  it("slows down someone who keeps asking", async () => {
    const codes = [];
    for (let i = 0; i < 6; i++) codes.push((await ask({ email: `n${i}@parsec.test`, human: "t" }, "10.99.0.1")).status);
    expect(codes[0]).toBe(202);
    expect(codes).toContain(429);
  });
});
