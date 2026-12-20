import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { upsertOwner } from "../src/auth/login.ts";
import { permissionsFor } from "../src/auth/rbac.ts";
import { BUILTIN_ROLES } from "../src/shared/access.ts";
import { checkHumanPass, issueHumanPass } from "../src/auth/turnstile.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { createApp } from "../src/server.ts";

/** P-18: sign-up requests an admin approves, site roles, the admin panel, Turnstile. */

const app = createApp(() => null);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const j = async (r: Response | Promise<Response>): Promise<any> => (await r).json();
const OWNER = { email: "admin@parsec.test", password: "integration-admin-password" };
let ipCounter = 0;

async function req(path: string, init: RequestInit & { cookie?: string; json?: unknown; bearer?: string; ip?: string } = {}) {
  const headers: Record<string, string> = {
    Origin: "http://localhost:5183",
    ...(init.cookie ? { Cookie: init.cookie } : {}),
    ...(init.bearer ? { Authorization: `Bearer ${init.bearer}` } : {}),
    ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
    ...(init.ip ? { "cf-connecting-ip": init.ip } : {}),
  };
  return app.request(path, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
}
const cookieOf = (r: Response) => (r.headers.get("set-cookie") ?? "").split(";")[0];
async function signIn(email: string, password: string) {
  const r = await req("/api/auth/login", { method: "POST", json: { email, password }, ip: `10.9.0.${++ipCounter}` });
  return { status: r.status, cookie: cookieOf(r), body: await j(r) };
}
/** Ask for an account, from an address of its own so the sign-up throttle stays out of the way. */
const request = (email: string, extra: Record<string, unknown> = {}) =>
  req("/api/auth/signup", { method: "POST", json: { email, password: "a-long-enough-password", human: "t", ...extra }, ip: `10.8.0.${++ipCounter}` });
const idOf = async (email: string) => (await sql<{ id: string }[]>`select id from users where email = ${email}`)[0]?.id;

let admin = "";

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
  await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, OWNER.email, OWNER.password);
  admin = (await signIn(OWNER.email, OWNER.password)).cookie;
}, 60_000);

afterAll(async () => {
  await sql.end();
});

describe("roles", () => {
  it("the built-in roles in the database are the ones in the code, admin with everything", async () => {
    const rows = await sql<{ id: string; permissions: string[]; builtin: boolean }[]>`select id, permissions, builtin from roles where builtin order by id`;
    expect(rows.map((r) => r.id).sort()).toEqual(BUILTIN_ROLES.map((r) => r.id).sort());
    for (const b of BUILTIN_ROLES) expect([...rows.find((r) => r.id === b.id)!.permissions].sort()).toEqual([...b.permissions].sort());
    const ownerId = (await idOf(OWNER.email))!;
    expect((await permissionsFor(sql, ownerId)).has("admin.users")).toBe(true);
    expect((await permissionsFor(sql, undefined)).size).toBe(0);
  });

  it("the first account is the admin, and the session says what it may do", async () => {
    const s = await j(req("/api/auth/session", { cookie: admin }));
    expect(s).toMatchObject({ role: "admin", isAdmin: true, canCreateProjects: true, pendingRequests: 0 });
    expect(s.permissions).toContain("admin.users");
  });

  it("a visitor's session says whether requests are open and which Turnstile key to draw", async () => {
    expect(await j(req("/api/auth/session"))).toMatchObject({ authenticated: false, signupMode: "approval", turnstileSiteKey: "1x00000000000000000000AA" });
  });
});

describe("asking for an account (approval)", () => {
  const SAM = "sam@parsec.test";

  it("needs the human check", async () => {
    const r = await req("/api/auth/signup", { method: "POST", json: { email: SAM, password: "a-long-enough-password" }, ip: "10.7.0.1" });
    expect(r.status).toBe(400);
    expect((await j(r)).error).toMatch(/human check/);
    expect(await idOf(SAM)).toBeUndefined();
  });

  it("makes a pending account that can't sign in yet, and tells the admin", async () => {
    const r = await request(SAM, { displayName: "Sam", note: "Printing the trench run with Matt" });
    expect(r.status).toBe(202);
    expect(await j(r)).toEqual({ status: "pending" });
    const [u] = await sql`select role, status, signup_note from users where email = ${SAM}`;
    expect(u).toEqual({ role: "member", status: "pending", signup_note: "Printing the trench run with Matt" });
    const login = await signIn(SAM, "a-long-enough-password");
    expect(login.status).toBe(403);
    expect(login.body.status).toBe("pending");
    expect(login.cookie).toBe("");
    // A wrong password still just says invalid, so a status never confirms an email.
    expect((await signIn(SAM, "not-the-password-at-all")).status).toBe(401);
    expect((await j(req("/api/auth/session", { cookie: admin }))).pendingRequests).toBe(1);
  });

  it("answers the same for an email that already has an account, and makes nothing", async () => {
    const r = await request(OWNER.email);
    expect(r.status).toBe(202);
    expect(await j(r)).toEqual({ status: "pending" });
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from users`;
    expect(n).toBe(2);
  });

  it("only admins see the requests; approving lets them in with the role picked", async () => {
    const users = await j(req("/api/admin/users?status=pending", { cookie: admin }));
    expect(users.users.map((u: { email: string }) => u.email)).toEqual([SAM]);
    const id = users.users[0].id;
    await req(`/api/admin/users/${id}/approve`, { method: "POST", cookie: admin, json: { role: "viewer" } });
    const sam = await signIn(SAM, "a-long-enough-password");
    expect(sam.status).toBe(200);
    expect((await req("/api/admin/users", { cookie: sam.cookie })).status).toBe(403);
    expect((await req(`/api/admin/users/${id}/approve`, { method: "POST", cookie: admin })).status).toBe(403); // not pending any more
    const s = await j(req("/api/auth/session", { cookie: sam.cookie }));
    expect(s).toMatchObject({ role: "viewer", permissions: ["printers.watch", "schedule.view", "stats.view"], isAdmin: false, canCreateProjects: false });
    expect(s.pendingRequests).toBeUndefined();
  });

  it("a declined request is gone, and says so in the audit log", async () => {
    await request("spam@parsec.test");
    const id = await idOf("spam@parsec.test");
    expect((await req(`/api/admin/users/${id}/decline`, { method: "POST", cookie: admin })).status).toBe(204);
    expect(await idOf("spam@parsec.test")).toBeUndefined();
    const log = await j(req("/api/admin/audit", { cookie: admin }));
    expect(log.entries[0]).toMatchObject({ action: "signup.declined", detail: { email: "spam@parsec.test" } });
  });

  it("closed: requests are refused, invites still work", async () => {
    expect(await j(req("/api/admin/settings", { method: "PUT", cookie: admin, json: { signupMode: "closed" } }))).toMatchObject({ signupMode: "closed" });
    expect((await request("late@parsec.test")).status).toBe(403);
    const inv = await j(req("/api/invites", { method: "POST", cookie: admin, json: { note: "Robin" } }));
    const token = new URL(inv.url).pathname.split("/").pop()!;
    const r = await request("robin@parsec.test", { invite: token });
    expect(r.status).toBe(200);
    // An invite to start projects makes them a Maker, active at once.
    expect((await sql`select role, status from users where email = 'robin@parsec.test'`)[0]).toEqual({ role: "maker", status: "active" });
    await req("/api/admin/settings", { method: "PUT", cookie: admin, json: { signupMode: "approval", defaultRole: "member" } });
  });
});

describe("what each role can do", () => {
  let viewer = "";
  let viewerId = "";

  beforeAll(async () => {
    viewer = (await signIn("sam@parsec.test", "a-long-enough-password")).cookie;
    viewerId = (await idOf("sam@parsec.test"))!;
  });

  it("a viewer can't start projects, add printers, keep a shelf or make tokens", async () => {
    expect((await req("/api/projects", { method: "POST", cookie: viewer, json: { name: "Mine" } })).status).toBe(403);
    expect((await req("/api/printers", { method: "POST", cookie: viewer, json: { model: "a1" } })).status).toBe(403);
    expect((await req("/api/shelf/start", { method: "POST", cookie: viewer, json: {} })).status).toBe(403);
    expect((await req("/api/me/tokens", { method: "POST", cookie: viewer, json: { name: "x", scope: "read" } })).status).toBe(403);
    // Their own account is still theirs.
    expect((await req("/api/auth/totp/enrol", { method: "POST", cookie: viewer })).status).toBe(200);
  });

  it("a viewer is read-only in a project even with edit access", async () => {
    const p = await j(req("/api/projects", { method: "POST", cookie: admin, json: { name: "Shared build" } }));
    await sql`insert into project_members (project_id, user_id, role) values (${p.id}, ${viewerId}, 'edit')`;
    const seen = await j(req(`/api/p/${p.slug}/project`, { cookie: viewer }));
    expect(seen.role).toBe("view");
    expect((await j(req("/api/projects", { cookie: viewer }))).find((x: { slug: string }) => x.slug === p.slug).role).toBe("view");
    expect((await req(`/api/p/${p.slug}/plan`, { method: "POST", cookie: viewer })).status).toBe(403);
    // Made a member, the edit access works.
    await req(`/api/admin/users/${viewerId}`, { method: "PATCH", cookie: admin, json: { role: "member" } });
    expect((await j(req(`/api/p/${p.slug}/project`, { cookie: viewer }))).role).toBe("edit");
    expect((await req(`/api/p/${p.slug}/plan`, { method: "POST", cookie: viewer })).status).toBe(200);
  });

  it("made a maker, they can start a project of their own", async () => {
    expect((await req("/api/projects", { method: "POST", cookie: viewer, json: { name: "Sam's bins" } })).status).toBe(403);
    await req(`/api/admin/users/${viewerId}`, { method: "PATCH", cookie: admin, json: { role: "maker" } });
    expect((await req("/api/projects", { method: "POST", cookie: viewer, json: { name: "Sam's bins" } })).status).toBe(200);
  });
});

describe("the admin panel's guard rails", () => {
  it("an admin can't change their own role or disable themselves, and Parsec keeps one admin", async () => {
    const me = (await idOf(OWNER.email))!;
    expect((await req(`/api/admin/users/${me}`, { method: "PATCH", cookie: admin, json: { role: "member" } })).status).toBe(403);
    expect((await req(`/api/admin/users/${me}`, { method: "PATCH", cookie: admin, json: { disabled: true } })).status).toBe(403);
    // A second admin can be demoted by the first; the first can't be left alone without one.
    const robin = (await idOf("robin@parsec.test"))!;
    expect((await req(`/api/admin/users/${robin}`, { method: "PATCH", cookie: admin, json: { role: "admin" } })).status).toBe(204);
    expect((await req(`/api/admin/users/${robin}`, { method: "PATCH", cookie: admin, json: { role: "maker" } })).status).toBe(204);
  });

  it("disabling ends sessions and revokes tokens; enabling lets them sign in again", async () => {
    const sam = await signIn("sam@parsec.test", "a-long-enough-password");
    const tok = await j(req("/api/me/tokens", { method: "POST", cookie: sam.cookie, json: { name: "Claude", scope: "read" } }));
    expect((await req("/api/workspace", { bearer: tok.token })).status).toBe(200);
    const id = (await idOf("sam@parsec.test"))!;
    expect((await req(`/api/admin/users/${id}`, { method: "PATCH", cookie: admin, json: { disabled: true } })).status).toBe(204);
    expect((await req("/api/workspace", { cookie: sam.cookie })).status).toBe(401);
    expect((await req("/api/workspace", { bearer: tok.token })).status).toBe(401);
    const again = await signIn("sam@parsec.test", "a-long-enough-password");
    expect(again.status).toBe(403);
    expect(again.body.status).toBe("disabled");
    await req(`/api/admin/users/${id}`, { method: "PATCH", cookie: admin, json: { disabled: false } });
    expect((await signIn("sam@parsec.test", "a-long-enough-password")).status).toBe(200);
    expect((await req("/api/workspace", { bearer: tok.token })).status).toBe(401); // the token stays revoked
  });

  it("API tokens never reach the admin panel, even an admin's", async () => {
    const tok = await j(req("/api/me/tokens", { method: "POST", cookie: admin, json: { name: "Claude", scope: "write" } }));
    expect((await req("/api/admin/users", { bearer: tok.token })).status).toBe(403);
  });

  it("the audit log records who did what to whom, newest first, in pages", async () => {
    const all = await j(req("/api/admin/audit?limit=200", { cookie: admin }));
    const actions = all.entries.map((e: { action: string }) => e.action);
    for (const a of ["signup.requested", "signup.approved", "signup.declined", "signup.invited", "settings.changed", "user.role_changed", "user.disabled", "user.enabled"]) expect(actions).toContain(a);
    const approved = all.entries.find((e: { action: string }) => e.action === "signup.approved");
    expect(approved).toMatchObject({ actor: OWNER.email, target: "Sam", detail: { role: "viewer" } });
    const page = await j(req("/api/admin/audit?limit=2", { cookie: admin }));
    expect(page.entries).toHaveLength(2);
    expect(page.more).toBe(true);
    const next = await j(req(`/api/admin/audit?limit=2&before=${page.entries[1].id}`, { cookie: admin }));
    expect(next.entries[0].id).toBeLessThan(page.entries[1].id);
  });
});

describe("the drop-off page's human pass", () => {
  it("is tied to one link and runs out", () => {
    const { pass } = issueHumanPass(7, 1_000);
    expect(checkHumanPass(pass, 7, 2_000)).toBe(true);
    expect(checkHumanPass(pass, 8, 2_000)).toBe(false);
    expect(checkHumanPass(pass, 7, 1_000 + 5 * 3600_000)).toBe(false);
    expect(checkHumanPass(pass.replace(/.$/, (c) => (c === "A" ? "B" : "A")), 7, 2_000)).toBe(false);
    expect(checkHumanPass("", 7)).toBe(false);
  });

  it("uploads and sends need it; the link's page and the check itself don't", async () => {
    const p = await j(req("/api/projects", { method: "POST", cookie: admin, json: { name: "Drop box" } }));
    const made = await j(req(`/api/p/${p.slug}/share-links`, { method: "POST", cookie: admin, json: { name: "Neighbour" } }));
    const S = `/api/share/${made.url.split("/s/")[1]}`;
    expect((await j(req(S))).turnstileSiteKey).toBe("1x00000000000000000000AA");
    expect((await req(`${S}/uploads`, { method: "POST", json: { name: "a.stl", size: 100 } })).status).toBe(403);
    expect((await req(`${S}/sends`, { method: "POST", json: { paths: ["x"] } })).status).toBe(403);
    expect((await req(`${S}/human`, { method: "POST", json: { human: "" } })).status).toBe(400);
    const { pass } = await j(req(`${S}/human`, { method: "POST", json: { human: "t" } }));
    const ok = await app.request(`${S}/uploads`, {
      method: "POST",
      headers: { Origin: "http://localhost:5183", "Content-Type": "application/json", "X-Parsec-Human": pass },
      body: JSON.stringify({ name: "a.stl", size: 100 }),
    });
    expect(ok.status).toBe(200);
  });
});
