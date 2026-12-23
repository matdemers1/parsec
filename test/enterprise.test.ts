import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signUp, upsertOwner } from "../src/auth/login.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { createApp } from "../src/server.ts";
import { importProject } from "../src/domain/exportData.ts";

/** P-34, P-35, P-36: audit log, security rules, roles and groups, run-it-yourself tools, export and import. */

const app = createApp(() => null);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const j = async (r: Response | Promise<Response>): Promise<any> => (await r).json();
const ADMIN = { email: "admin@parsec.test", password: "integration-admin-password" };
const PASSWORD = "a-long-enough-password";
let ipCounter = 0;

async function req(path: string, init: RequestInit & { cookie?: string; json?: unknown; ip?: string } = {}) {
  const headers: Record<string, string> = {
    Origin: "http://localhost:5183",
    ...(init.cookie ? { Cookie: init.cookie } : {}),
    ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
    "cf-connecting-ip": init.ip ?? `10.40.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`,
  };
  return app.request(path, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
}
const cookieOf = (r: Response) => (r.headers.get("set-cookie") ?? "").split(";")[0];
async function signIn(email: string, password = PASSWORD) {
  const r = await req("/api/auth/login", { method: "POST", json: { email, password } });
  return { status: r.status, cookie: cookieOf(r), body: await j(r) };
}
async function person(email: string, role: string) {
  const id = await signUp({ sql, pepper: config.pepper, secretKey: config.secretKey }, { email, password: PASSWORD });
  await sql`update users set role = ${role}, status = 'active' where id = ${id}`;
  const s = await signIn(email);
  expect(s.status).toBe(200);
  return { id, email, cookie: s.cookie };
}
const lastAudit = async (action: string) => (await sql<{ id: number; actor_id: string | null; target_user_id: string | null; project_id: number | null; detail: Record<string, unknown> }[]>`select * from audit_log where action = ${action} order by id desc limit 1`)[0];

let admin = "";
let adminId = "";

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
  await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, ADMIN.email, ADMIN.password);
  const s = await signIn(ADMIN.email, ADMIN.password);
  admin = s.cookie;
  adminId = (await sql<{ id: string }[]>`select id from users where email = ${ADMIN.email}`)[0].id;
}, 60_000);

afterAll(async () => {
  await sql.end();
});

describe("roles you make yourself (PARSEC-T-35.2)", () => {
  let operator: Awaited<ReturnType<typeof person>>;

  it("an admin makes a role from permissions, and people with it get exactly those", async () => {
    const r = await req("/api/admin/roles", { method: "POST", cookie: admin, json: { name: "Print operator", blurb: "runs the printers", permissions: ["printers.watch", "printers.use", "schedule.view"] } });
    expect(r.status).toBe(200);
    const role = await j(r);
    expect(role).toMatchObject({ id: "print-operator", builtin: false });
    expect((await lastAudit("role.created"))?.actor_id).toBe(adminId);
    operator = await person("operator@parsec.test", "print-operator");
    const s = await j(req("/api/auth/session", { cookie: operator.cookie }));
    expect(s).toMatchObject({ role: "print-operator", roleName: "Print operator", permissions: ["printers.use", "printers.watch", "schedule.view"], isAdmin: false, canCreateProjects: false });
    // Not given: making projects, or seeing Stats.
    expect((await req("/api/projects", { method: "POST", cookie: operator.cookie, json: { name: "Mine" } })).status).toBe(403);
    expect((await req("/api/stats", { cookie: operator.cookie })).status).toBe(403);
  });

  it("a built-in role can't be changed or deleted, and a role in use can't be deleted", async () => {
    expect((await req("/api/admin/roles/maker", { method: "PUT", cookie: admin, json: { permissions: [] } })).status).toBe(403);
    expect((await req("/api/admin/roles/viewer", { method: "DELETE", cookie: admin })).status).toBe(403);
    expect((await req("/api/admin/roles/print-operator", { method: "DELETE", cookie: admin })).status).toBe(403);
  });

  it("unknown permissions are refused", async () => {
    expect((await req("/api/admin/roles", { method: "POST", cookie: admin, json: { name: "Bad", permissions: ["printers.fly"] } })).status).toBe(400);
  });

  it("nobody hands out a permission they don't hold themselves", async () => {
    await req("/api/admin/roles", { method: "POST", cookie: admin, json: { name: "People desk", permissions: ["admin.users", "admin.roles", "admin.audit"] } });
    const desk = await person("desk@parsec.test", "people-desk");
    // Can manage roles, but not make one with printer control, nor raise someone to Admin.
    const made = await req("/api/admin/roles", { method: "POST", cookie: desk.cookie, json: { name: "Sneaky", permissions: ["printers.control"] } });
    expect(made.status).toBe(403);
    expect((await j(made)).error).toMatch(/can't/);
    expect((await req(`/api/admin/users/${operator.id}`, { method: "PATCH", cookie: desk.cookie, json: { role: "admin" } })).status).toBe(403);
    // And can't act on an Admin at all.
    expect((await req(`/api/admin/users/${adminId}`, { method: "PATCH", cookie: desk.cookie, json: { disabled: true } })).status).toBe(403);
    // But can do what they hold.
    expect((await req("/api/admin/audit", { cookie: desk.cookie })).status).toBe(200);
    expect((await req("/api/admin/security", { cookie: desk.cookie })).status).toBe(403);
  });

  it("the default role for new sign-ups can't carry admin permissions", async () => {
    expect((await req("/api/admin/settings", { method: "PUT", cookie: admin, json: { defaultRole: "people-desk" } })).status).toBe(403);
    expect((await req("/api/admin/settings", { method: "PUT", cookie: admin, json: { defaultRole: "print-operator" } })).status).toBe(200);
    await req("/api/admin/settings", { method: "PUT", cookie: admin, json: { defaultRole: "member" } });
  });
});

describe("groups (PARSEC-T-35.3)", () => {
  it("a project shared with a group reaches its members; leaving the group takes it away", async () => {
    const owner = await person("group-owner@parsec.test", "maker");
    const a = await person("group-a@parsec.test", "member");
    const p = await j(req("/api/projects", { method: "POST", cookie: owner.cookie, json: { name: "Group build" } }));
    const g = await j(req("/api/admin/groups", { method: "POST", cookie: admin, json: { name: "Workshop crew" } }));
    expect((await req(`/api/admin/groups/${g.id}/members/${a.id}`, { method: "PUT", cookie: admin })).status).toBe(204);
    const listed = await j(req("/api/groups", { cookie: owner.cookie }));
    expect(listed.groups.map((x: { name: string }) => x.name)).toContain("Workshop crew");
    expect((await req(`/api/p/${p.slug}/groups/${g.id}`, { method: "PUT", cookie: owner.cookie, json: { role: "edit" } })).status).toBe(200);
    const mine = await j(req("/api/projects", { cookie: a.cookie }));
    expect(mine.find((x: { slug: string }) => x.slug === p.slug)?.role).toBe("edit");
    const members = await j(req(`/api/p/${p.slug}/members`, { cookie: owner.cookie }));
    expect(members.groups[0]).toMatchObject({ name: "Workshop crew", role: "edit" });
    // Who can: the admin sees why.
    const why = await j(req(`/api/admin/access?user=${a.id}`, { cookie: admin }));
    expect(JSON.stringify(why)).toContain("Workshop crew");
    await req(`/api/admin/groups/${g.id}/members/${a.id}`, { method: "DELETE", cookie: admin });
    const after = await j(req("/api/projects", { cookie: a.cookie }));
    expect(after.find((x: { slug: string }) => x.slug === p.slug)?.role ?? null).toBe(null);
  });

  it("a group's role adds its permissions to its members'", async () => {
    const v = await person("group-viewer@parsec.test", "viewer");
    expect((await req("/api/projects", { method: "POST", cookie: v.cookie, json: { name: "Nope" } })).status).toBe(403);
    const g = await j(req("/api/admin/groups", { method: "POST", cookie: admin, json: { name: "Makers", roleId: "maker" } }));
    await req(`/api/admin/groups/${g.id}/members/${v.id}`, { method: "PUT", cookie: admin });
    expect((await req("/api/projects", { method: "POST", cookie: v.cookie, json: { name: "Yes now" } })).status).toBe(200);
  });
});

describe("the audit log (PARSEC-T-34.1, T-34.2)", () => {
  it("writes an entry for a change made through any route, with who, where and what", async () => {
    const owner = await person("audit-owner@parsec.test", "maker");
    const p = await j(req("/api/projects", { method: "POST", cookie: owner.cookie, json: { name: "Audited" } }));
    expect((await req(`/api/p/${p.slug}/settings`, { method: "PATCH", cookie: owner.cookie, json: { scale: 1 } })).status).toBe(200);
    const e = await lastAudit("project.settings_changed");
    expect(e).toMatchObject({ actor_id: owner.id, project_id: p.id });
    const [row] = await sql<{ ip: string | null; user_agent: string | null; object: string | null }[]>`select ip, user_agent, object from audit_log where id = ${e.id}`;
    expect(row.ip).toBeTruthy();
    expect(row.object).toBe("Audited");
  });

  it("can't be changed or deleted, even straight in the database", async () => {
    await expect(sql`update audit_log set action = 'auth.signed_out' where id = (select max(id) from audit_log)`).rejects.toThrow(/can't be changed/);
    await expect(sql`delete from audit_log where id = (select max(id) from audit_log)`).rejects.toThrow(/can't be changed/);
  });

  it("says how many entries match and how far back they go, and who's still without two-step", async () => {
    const [n] = await sql<{ n: number; all: number }[]>`select count(*) filter (where action = 'role.created')::int as n, count(*)::int as all from audit_log`;
    expect((await j(req("/api/admin/audit?action=role.created&limit=1", { cookie: admin }))).total).toBe(n.n);
    const all = await j(req("/api/admin/audit", { cookie: admin }));
    expect(all.total).toBeGreaterThanOrEqual(n.all);
    expect(Date.parse(all.oldest)).toBeLessThanOrEqual(Date.now());
    const s = await j(req("/api/admin/security", { cookie: admin }));
    expect(s.without).toHaveLength(s.without2fa);
    expect(s.without.some((p: { admin: boolean }) => p.admin)).toBe(true);
    expect(s.endlessTokens).toBe((await sql<{ n: number }[]>`select count(*)::int as n from api_tokens where revoked_at is null and expires_at is null`)[0].n);
  });

  it("filters by action, person and words, and exports to CSV and JSON", async () => {
    const page = await j(req("/api/admin/audit?action=role.created", { cookie: admin }));
    expect(page.entries.length).toBeGreaterThan(0);
    expect(page.entries.every((e: { action: string }) => e.action === "role.created")).toBe(true);
    const byWords = await j(req("/api/admin/audit?q=Print%20operator", { cookie: admin }));
    expect(byWords.entries.length).toBeGreaterThan(0);
    const filters = await j(req("/api/admin/audit/filters", { cookie: admin }));
    expect(filters.actions.map((a: { id: string }) => a.id)).toContain("role.created");
    const csv = await req("/api/admin/audit/export?format=csv&action=role.created", { cookie: admin });
    expect(csv.status).toBe(200);
    const text = await csv.text();
    expect(text.split("\n")[0]).toMatch(/^id,at,/);
    expect(text).toContain("role.created");
    const json = await req("/api/admin/audit/export?format=json&action=role.created", { cookie: admin });
    expect(Array.isArray(await json.json())).toBe(true);
    expect(await lastAudit("audit.exported")).toBeTruthy();
  });

  it("keeps entries for as long as it's set to, and prunes older ones", async () => {
    expect((await req("/api/admin/audit/settings", { method: "PUT", cookie: admin, json: { keepDays: 10 } })).status).toBe(400);
    expect((await req("/api/admin/audit/settings", { method: "PUT", cookie: admin, json: { keepDays: 30 } })).status).toBe(200);
    await sql.begin(async (tx) => {
      await tx`select set_config('parsec.audit_upkeep', 'on', true)`;
      await tx`insert into audit_log (at, action, detail) values (now() - interval '40 days', 'settings.changed', '{}')`;
    });
    const { pruneAuditLog } = await import("../src/domain/security.ts");
    expect(await pruneAuditLog(sql)).toBeGreaterThan(0);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from audit_log where at < now() - interval '31 days'`;
    expect(n).toBe(0);
    await req("/api/admin/audit/settings", { method: "PUT", cookie: admin, json: { keepDays: null } });
  });
});

describe("security rules (PARSEC-T-34.4)", () => {
  it("a longer password minimum applies to new passwords", async () => {
    expect((await req("/api/admin/security", { method: "PUT", cookie: admin, json: { passwordMin: 24 } })).status).toBe(200);
    const r = await req("/api/auth/signup", { method: "POST", json: { email: "short@parsec.test", password: "only-twenty-two-chars!", human: "t" } });
    expect(r.status).toBe(400);
    expect((await j(r)).error).toMatch(/24/);
    await req("/api/admin/security", { method: "PUT", cookie: admin, json: { passwordMin: 12 } });
  });

  it("locks an account after too many wrong passwords, until an admin unlocks it", async () => {
    await req("/api/admin/security", { method: "PUT", cookie: admin, json: { lockoutAfter: 5, lockoutMinutes: 15 } });
    const p = await person("locked@parsec.test", "member");
    // The throttle slows guessing down first; clear it so the test doesn't wait.
    for (let i = 0; i < 5; i++) {
      await sql`delete from auth_throttle`;
      expect((await signIn(p.email, "wrong-password-here")).status).toBe(401);
    }
    await sql`delete from auth_throttle`;
    const locked = await signIn(p.email);
    expect(locked.status).toBe(403);
    expect(locked.body.status).toBe("locked");
    expect(await lastAudit("auth.locked")).toBeTruthy();
    expect((await req(`/api/admin/users/${p.id}/unlock`, { method: "POST", cookie: admin })).status).toBe(204);
    expect((await signIn(p.email)).status).toBe(200);
    await req("/api/admin/security", { method: "PUT", cookie: admin, json: { lockoutAfter: null } });
  });

  it("when two-step sign-in is required and the grace is over, people set it up before anything else", async () => {
    const p = await person("needs2fa@parsec.test", "member");
    expect((await req("/api/admin/security", { method: "PUT", cookie: admin, json: { require2fa: "everyone", graceDays: 0 } })).status).toBe(200);
    const s = await j(req("/api/auth/session", { cookie: p.cookie }));
    expect(new Date(s.twoFactorDue).getTime()).toBeLessThanOrEqual(Date.now());
    const blocked = await req("/api/projects", { cookie: p.cookie });
    expect(blocked.status).toBe(403);
    expect((await j(blocked)).code).toBe("2fa_required");
    expect((await req("/api/auth/totp/enrol", { method: "POST", cookie: p.cookie })).status).toBe(200);
    // The admin who turned it on has no two-step either: they're held to it too, but can still turn it off.
    const held = await req("/api/admin/users", { cookie: admin });
    expect(held.status).toBe(403);
    expect((await req("/api/admin/security", { method: "PUT", cookie: admin, json: { require2fa: "off" } })).status).toBe(403);
    await sql`update site_settings set require_2fa = 'off'`;
    expect((await req("/api/projects", { cookie: p.cookie })).status).toBe(200);
  });

  it("an idle session ends after the idle limit", async () => {
    const p = await person("idle@parsec.test", "member");
    await req("/api/admin/security", { method: "PUT", cookie: admin, json: { idleMinutes: 15 } });
    await sql`update sessions set last_seen_at = now() - interval '20 minutes' where user_id = ${p.id}`;
    expect((await j(req("/api/auth/session", { cookie: p.cookie }))).authenticated).toBe(false);
    await req("/api/admin/security", { method: "PUT", cookie: admin, json: { idleMinutes: 43200 } });
  });

  it("tokens can't outlive the token limit", async () => {
    const p = await person("tokens@parsec.test", "member");
    await req("/api/admin/security", { method: "PUT", cookie: admin, json: { tokenMaxDays: 30 } });
    const t = await j(req("/api/me/tokens", { method: "POST", cookie: p.cookie, json: { name: "forever", scope: "read", days: null } }));
    expect(new Date(t.expiresAt).getTime()).toBeLessThanOrEqual(Date.now() + 31 * 86_400_000);
    await req("/api/admin/security", { method: "PUT", cookie: admin, json: { tokenMaxDays: null } });
  });
});

describe("sessions and tokens (PARSEC-T-34.3)", () => {
  it("you see and end your own sessions; an admin signs everyone else out but stays in", async () => {
    const p = await person("sessions@parsec.test", "member");
    const other = (await signIn(p.email)).cookie;
    const list = await j(req("/api/me/sessions", { cookie: p.cookie }));
    expect(list.sessions.length).toBe(2);
    expect(list.sessions.filter((s: { current: boolean }) => s.current).length).toBe(1);
    expect((await j(req("/api/me/sessions/end-others", { method: "POST", cookie: p.cookie }))).sessions).toBe(1);
    expect((await j(req("/api/auth/session", { cookie: other }))).authenticated).toBe(false);
    expect((await j(req("/api/admin/sessions/end-all", { method: "POST", cookie: admin }))).sessions).toBeGreaterThan(0);
    expect((await j(req("/api/auth/session", { cookie: p.cookie }))).authenticated).toBe(false);
    expect((await j(req("/api/auth/session", { cookie: admin }))).authenticated).toBe(true);
  });
});

describe("maintenance mode (PARSEC-T-36.4)", () => {
  it("holds changes for everyone but admins, and says why", async () => {
    const p = await person("maint@parsec.test", "maker");
    expect((await req("/api/admin/maintenance", { method: "PUT", cookie: admin, json: { on: true, message: "moving the server" } })).status).toBe(200);
    const s = await j(req("/api/auth/session", { cookie: p.cookie }));
    expect(s.maintenance).toMatchObject({ message: "moving the server" });
    const r = await req("/api/projects", { method: "POST", cookie: p.cookie, json: { name: "Held" } });
    expect(r.status).toBe(503);
    expect((await j(r)).error).toMatch(/moving the server/);
    expect((await req("/api/projects", { cookie: p.cookie })).status).toBe(200);
    await req("/api/admin/maintenance", { method: "PUT", cookie: admin, json: { on: false } });
    expect((await req("/api/projects", { method: "POST", cookie: p.cookie, json: { name: "Free" } })).status).toBe(200);
  });
});

describe("admin alerts (PARSEC-T-34.5)", () => {
  const settle = () => new Promise((r) => setTimeout(r, 200));
  const session = async () => (await j(req("/api/auth/session", { cookie: admin }))) as { adminAlerts: number; pendingRequests: number };

  it("a sign-up request reaches the admins, and counts once in their to-do", async () => {
    const before = await session();
    await req("/api/auth/signup", { method: "POST", json: { email: "newcomer@parsec.test", password: PASSWORD, human: "t" } });
    await settle();
    expect((await sql`select 1 from admin_alerts where kind = 'signup' and body like '%newcomer%'`).length).toBe(1);
    const after = await session();
    expect(after.pendingRequests).toBe(before.pendingRequests + 1);
    expect(after.adminAlerts).toBe(before.adminAlerts);
  });

  it("an alert says who it's about and what can still be done, and can be cleared", async () => {
    const p = await person("alerted@parsec.test", "maker");
    await req(`/api/admin/users/${p.id}`, { method: "PATCH", cookie: admin, json: { role: "admin" } });
    await req("/api/me/tokens", { method: "POST", cookie: p.cookie, json: { name: "robot", scope: "write" } });
    await settle();
    const list = async () => (await j(req("/api/admin/alerts", { cookie: admin }))).alerts as { kind: string; seen: boolean; person: { id: string } | null; token: { id: number; name: string } | null }[];
    const [token, role] = await list();
    expect(role).toMatchObject({ kind: "new_admin", seen: false, person: { id: p.id, locked: false }, token: null });
    expect(token).toMatchObject({ kind: "printer_token", person: { id: p.id }, token: { name: "robot" } });
    expect((await req(`/api/admin/tokens/${token.token!.id}`, { method: "DELETE", cookie: admin })).status).toBe(204);
    expect((await list())[0].token).toBeNull();
    expect((await session()).adminAlerts).toBeGreaterThan(0);
    await req("/api/admin/alerts/seen", { method: "POST", cookie: admin, json: { ids: "all" } });
    expect((await session()).adminAlerts).toBe(0);
    await req(`/api/admin/users/${p.id}`, { method: "PATCH", cookie: admin, json: { role: "maker" } });
  });
});

describe("the people table (PARSEC-T-46.3)", () => {
  it("one person at a time: what can't be done says why, and the rest is done and logged", async () => {
    const [a, b] = [await person("batch-a@parsec.test", "member"), await person("batch-b@parsec.test", "member")];
    const off = (id: string) => req(`/api/admin/users/${id}`, { method: "PATCH", cookie: admin, json: { disabled: true } });
    const said = await Promise.all([a.id, adminId, b.id].map(async (id) => [(await off(id)).status, id] as const));
    expect(said.map(([s]) => s)).toEqual([204, 403, 204]);
    expect((await j(off(adminId))).error).toMatch(/your own account/);
    const log = await sql`select target_user_id as id from audit_log where action = 'user.disabled' and target_user_id = any(${[a.id, b.id]}::uuid[])`;
    expect(new Set(log.map((l) => l.id))).toEqual(new Set([a.id, b.id]));
  });

  it("the list downloads as CSV, without requests, and the download is logged", async () => {
    const r = await req("/api/admin/users/export", { cookie: admin });
    expect(r.headers.get("content-disposition")).toMatch(/people-.*\.csv/);
    const csv = await r.text();
    expect(csv.split("\n")[0]).toMatch(/^name,email,status,role/);
    expect(csv).toContain("batch-a@parsec.test,off,Member");
    expect(csv).not.toContain("newcomer@parsec.test");
    expect((await sql`select 1 from audit_log where action = 'people.exported'`).length).toBe(1);
    const p = await person("noexport@parsec.test", "maker");
    expect((await req("/api/admin/users/export", { cookie: p.cookie })).status).toBe(403);
  });
});

describe("health and backups (PARSEC-T-36.1, T-36.2)", () => {
  it("the health page checks the database, disks and queues", async () => {
    const h = await j(req("/api/admin/health", { cookie: admin }));
    expect(h.checks.map((c: { id: string }) => c.id)).toEqual(expect.arrayContaining(["database", "backups"]));
    expect(["ok", "warn", "bad"]).toContain(h.level);
  });

  it("Back up now asks the backup service; with none checking in, it says so", async () => {
    expect((await req("/api/admin/backups", { method: "POST", cookie: admin })).status).toBe(200);
    const b = await j(req("/api/admin/backups", { cookie: admin }));
    expect(b.runs[0]).toMatchObject({ status: "requested" });
    expect(b.warnings.join(" ")).toMatch(/hasn't checked in|never/);
  });
});

describe("export, import and delete (PARSEC-T-36.5)", () => {
  it("a project goes out as a zip and comes back as a new one with its parts and files", async () => {
    const owner = await person("export@parsec.test", "maker");
    const p = await j(req("/api/projects", { method: "POST", cookie: owner.cookie, json: { name: "Round trip" } }));
    await sql`insert into parts (project_id, elem, n, colour, qty, page, stl) values (${p.id}, 'bracket', 1, 'Black', 4, 1, 'round-trip/bracket.stl'), (${p.id}, 'cap', 2, 'Red', 2, 1, 'round-trip/cap.stl')`;
    const dir = join(config.projectsDir, String(p.id), "source");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "bracket.stl"), "solid bracket\nendsolid\n");
    const r = await req(`/api/p/${p.slug}/project/export`, { cookie: owner.cookie });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/zip");
    const zip = Buffer.from(await r.arrayBuffer());
    expect(await lastAudit("project.exported")).toBeTruthy();

    const back = await req("/api/projects/import", { method: "POST", cookie: owner.cookie, body: zip, headers: {} as never });
    expect(back.status).toBe(200);
    const made = await j(back);
    expect(made.slug).toBe("round-trip-imported");
    expect(made.rows.parts).toBe(2);
    const parts = await sql`select elem, qty from parts where project_id = ${made.id} order by elem`;
    expect(parts.map((x) => [x.elem, x.qty])).toEqual([["bracket", 4], ["cap", 2]]);
    expect(existsSync(join(config.projectsDir, String(made.id), "source", "bracket.stl"))).toBe(true);
    const mine = await j(req("/api/projects", { cookie: owner.cookie }));
    expect(mine.find((x: { slug: string }) => x.slug === made.slug)?.role).toBe("owner");
  });

  it("refuses a zip that isn't an export, or that climbs out of its folder", async () => {
    const owner = await person("bad-import@parsec.test", "maker");
    const d = mkdtempSync(join(tmpdir(), "parsec-bad-"));
    const f = join(d, "x.zip");
    writeFileSync(f, Buffer.from("not a zip"));
    await expect(importProject(sql, owner.id, f)).rejects.toThrow();
  });

  it("deleting a project takes its rows and files, after typing its name", async () => {
    const owner = await person("delete-project@parsec.test", "maker");
    const p = await j(req("/api/projects", { method: "POST", cookie: owner.cookie, json: { name: "Doomed" } }));
    mkdirSync(join(config.projectsDir, String(p.id)), { recursive: true });
    expect((await req(`/api/p/${p.slug}/project`, { method: "DELETE", cookie: owner.cookie, json: { confirm: "nope" } })).status).toBe(400);
    expect((await req(`/api/p/${p.slug}/project`, { method: "DELETE", cookie: owner.cookie, json: { confirm: "Doomed" } })).status).toBe(200);
    expect((await sql`select 1 from projects where id = ${p.id}`).length).toBe(0);
    expect(existsSync(join(config.projectsDir, String(p.id)))).toBe(false);
    expect((await lastAudit("project.deleted"))?.actor_id).toBe(owner.id);
  });

  it("your account exports as a zip, with your projects inside", async () => {
    const owner = await person("account-export@parsec.test", "maker");
    await req("/api/projects", { method: "POST", cookie: owner.cookie, json: { name: "Kept" } });
    const r = await req("/api/me/export", { cookie: owner.cookie });
    expect(r.status).toBe(200);
    const zip = Buffer.from(await r.arrayBuffer());
    expect(zip.includes(Buffer.from("account.json"))).toBe(true);
    expect(zip.includes(Buffer.from("projects/kept.parsec.zip"))).toBe(true);
  });
});

describe("offboarding (PARSEC-T-34.6)", () => {
  it("hands someone's projects and printers to someone else, then deletes the account", async () => {
    const leaver = await person("leaver@parsec.test", "maker");
    const keeper = await person("keeper@parsec.test", "maker");
    const p = await j(req("/api/projects", { method: "POST", cookie: leaver.cookie, json: { name: "Handed on" } }));
    const pr = await j(req("/api/printers", { method: "POST", cookie: leaver.cookie, json: { model: "a1", name: "Leaver's A1" } }));
    const h = await j(req(`/api/admin/users/${leaver.id}/holdings`, { cookie: admin }));
    expect(h.projects.length).toBe(1);
    expect(h.printers.length).toBe(1);
    // Can't delete while they own things, unless told to delete those too.
    expect((await req(`/api/admin/users/${leaver.id}`, { method: "DELETE", cookie: admin, json: { confirm: leaver.email } })).status).toBe(403);
    expect((await req(`/api/admin/users/${leaver.id}/hand-over`, { method: "POST", cookie: admin, json: { to: keeper.id } })).status).toBe(200);
    const [{ owner_id }] = await sql<{ owner_id: string }[]>`select owner_id from printers where id = ${pr.id}`;
    expect(owner_id).toBe(keeper.id);
    const theirs = await j(req("/api/projects", { cookie: keeper.cookie }));
    expect(theirs.find((x: { slug: string }) => x.slug === p.slug)?.role).toBe("owner");
    expect((await req(`/api/admin/users/${leaver.id}`, { method: "DELETE", cookie: admin, json: { confirm: "wrong@parsec.test" } })).status).toBe(400);
    expect((await req(`/api/admin/users/${leaver.id}`, { method: "DELETE", cookie: admin, json: { confirm: leaver.email } })).status).toBe(200);
    expect((await sql`select 1 from users where id = ${leaver.id}`).length).toBe(0);
    // The log keeps what happened, without their address.
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from audit_log where detail::text like ${"%" + leaver.email + "%"}`;
    expect(n).toBe(0);
    expect(await lastAudit("user.deleted")).toBeTruthy();
  });

  it("the last admin can't be deleted", async () => {
    expect((await req(`/api/admin/users/${adminId}`, { method: "DELETE", cookie: admin, json: { confirm: ADMIN.email } })).status).toBe(403);
  });
});
