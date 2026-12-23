import { serverError } from "../obs/http.ts";
import { Hono, type Context } from "hono";
import { stream } from "hono/streaming";
import { z } from "zod";
import { config } from "../config.ts";
import { sql } from "../db/index.ts";
import { assertCan, audit, BeyondYou, PermissionDenied } from "../auth/rbac.ts";
import { PERMISSION_GROUPS } from "../shared/access.ts";
import { turnstileKeys } from "../auth/turnstile.ts";
import {
  approve,
  assertOver,
  AUDIT_CSV_HEADER,
  auditCsvLine,
  auditFilters,
  auditLog,
  auditRows,
  decline,
  deleteAccount,
  handOver,
  holdings,
  listUsers,
  openInvites,
  pendingCount,
  peopleCsv,
  revokeAnyInvite,
  saveSiteSettings,
  setDisabled,
  setDisplayName,
  setRole,
  signOutEverywhere,
  siteSettings,
  unlockAccount,
  type AuditFilter,
} from "../domain/admin.ts";
import { Forbidden, NotFound } from "../domain/projects.ts";
import { PLANS, setPlan } from "../domain/plans.ts";
import { edition } from "../edition.ts";
import { createResetLink } from "../domain/passwordReset.ts";
import { getWatcher } from "./api.ts";
import { unlink as unlinkBambu } from "../domain/bambuAccounts.ts";
import { closeProblemReport, connectionHealth, listDiag, listProblemReports, openProblemCount, problemReport } from "../domain/diag.ts";
import { bad, body, param } from "./access.ts";
import { clientIp, type Env } from "./auth.ts";
import { BRAND } from "../brand.ts";
import { join } from "node:path";
import { roomTaken, storageReport } from "../domain/storage.ts";
import { addGroupMember, createGroup, createRole, deleteGroup, deleteRole, explainPerson, explainPrinter, explainProject, listGroups, listRoles, removeGroupMember, updateGroup, updateRole, Invalid } from "../domain/access.ts";
import { saveSecuritySettings, securitySettings } from "../domain/security.ts";
import { listSessions, revoke as revokeSession, revokeAllBut } from "../auth/sessions.ts";
import { allTokens, revokeAllTokens, revokeToken } from "../auth/tokens.ts";
import { resetTotp } from "../auth/login.ts";
import { dismissHelp, openHelp, settleHelp } from "../domain/signinHelp.ts";
import { isAlertKind, listAlerts, markAlertsSeen, setAlertMutes } from "../domain/adminAlerts.ts";
import { maintenanceState, setMaintenance } from "../domain/maintenance.ts";
import { backupStatus, requestBackup, saveBackupSettings } from "../ops/backups.ts";
import { healthReport } from "../ops/health.ts";
import { exportAccount } from "../domain/exportData.ts";

/**
 * /api/admin (PARSEC-P-18, P-34, P-35, P-36): people, roles and groups, security, the audit log, alerts, health,
 * backups and maintenance. Browser only: API tokens are refused. What each route needs is in src/auth/routes.ts.
 */
export function adminRoutes() {
  const r = new Hono<Env>();
  r.onError((e, c) => {
    if (e instanceof NotFound) return c.json({ error: e.message }, 404);
    if (e instanceof Invalid) return c.json({ error: e.message }, 400);
    if (e instanceof Forbidden || e instanceof BeyondYou || e instanceof PermissionDenied) return c.json({ error: e.message }, 403);
    return serverError(c, e, "admin", `something went wrong on ${BRAND.name}'s side`);
  });
  const who = (c: Context<Env>) => ({ actorId: c.get("userId")!, ip: clientIp(c) });
  const me = (c: Context<Env>) => c.get("userId")!;
  const RoleId = z.string().min(1).max(40);

  // ---------- roles (PARSEC-T-35.2) ----------
  r.get("/roles", async (c) => c.json({ roles: await listRoles(sql), permissions: Object.entries(PERMISSION_GROUPS).map(([group, ps]) => ({ group, permissions: Object.entries(ps).map(([id, label]) => ({ id, label })) })) }));
  const RoleBody = z.object({ name: z.string().trim().min(1).max(40), blurb: z.string().max(200).optional(), permissions: z.array(z.string()).max(100) });
  r.post("/roles", async (c) => {
    const b = RoleBody.safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await createRole(sql, who(c), b.data));
  });
  r.put("/roles/:id", async (c) => {
    const b = RoleBody.partial().safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await updateRole(sql, who(c), param(c, "id"), b.data));
  });
  r.delete("/roles/:id", async (c) => {
    await deleteRole(sql, who(c), param(c, "id"));
    return c.body(null, 204);
  });

  // ---------- groups (PARSEC-T-35.3) ----------
  r.get("/groups", async (c) => c.json({ groups: await listGroups(sql) }));
  const GroupBody = z.object({ name: z.string().trim().min(1).max(60), note: z.string().max(300).optional(), roleId: RoleId.nullable().optional() });
  r.post("/groups", async (c) => {
    const b = GroupBody.safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await createGroup(sql, who(c), b.data));
  });
  r.patch("/groups/:id", async (c) => {
    const b = GroupBody.partial().safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await updateGroup(sql, who(c), Number(param(c, "id")), b.data));
  });
  r.delete("/groups/:id", async (c) => {
    await deleteGroup(sql, who(c), Number(param(c, "id")));
    return c.body(null, 204);
  });
  r.put("/groups/:id/members/:userId", async (c) => {
    await addGroupMember(sql, who(c), Number(param(c, "id")), param(c, "userId"));
    return c.body(null, 204);
  });
  r.delete("/groups/:id/members/:userId", async (c) => {
    await removeGroupMember(sql, who(c), Number(param(c, "id")), param(c, "userId"));
    return c.body(null, 204);
  });

  /**
   * Everyone, every project and every printer, by name only: what the Groups and Who can pages pick from, for people
   * who manage access without managing accounts (PARSEC-T-35.3, T-35.4).
   */
  r.get("/directory", async (c) => {
    const users = await sql`
      select u.id, u.email, u.display_name as "displayName", u.status, ro.name as "roleName",
        coalesce((select json_agg(json_build_object('id', p.id, 'name', p.name, 'model', p.model) order by lower(p.name)) from printers p where p.owner_id = u.id), '[]') as "printerList"
      from users u join roles ro on ro.id = u.role where u.status <> 'pending' order by lower(coalesce(nullif(u.display_name, ''), u.email))`;
    const projects = await sql`
      select p.id, p.slug, p.name, (select coalesce(nullif(o.display_name, ''), o.email) from project_members m join users o on o.id = m.user_id where m.project_id = p.id and m.role = 'owner' limit 1) as owner
      from projects p where not p.runout and not p.setup order by lower(p.name)`;
    return c.json({ users, projects });
  });

  /** Who can do what (PARSEC-T-35.4): `?user=`, `?printer=` or `?project=`. */
  r.get("/access", async (c) => {
    const q = z.object({ user: z.string().uuid().optional(), printer: z.coerce.number().int().positive().optional(), project: z.coerce.number().int().positive().optional() }).safeParse(c.req.query());
    if (!q.success) return bad(c, q.error);
    if (q.data.user) return c.json(await explainPerson(sql, q.data.user));
    if (q.data.printer) return c.json(await explainPrinter(sql, q.data.printer));
    if (q.data.project) return c.json(await explainProject(sql, q.data.project));
    return c.json({ error: "say which: user, printer or project" }, 400);
  });

  // ---------- people ----------
  r.get("/users", async (c) => {
    const status = z.enum(["pending", "active", "disabled"]).optional().safeParse(c.req.query("status") || undefined);
    if (!status.success) return bad(c, status.error);
    return c.json({ users: await listUsers(sql, { status: status.data }), pending: await pendingCount(sql) });
  });

  /** The people table as CSV. Names and emails leave with it, so taking it is logged. */
  r.get("/users/export", async (c) => {
    const users = await listUsers(sql);
    await audit(sql, { ...who(c), action: "people.exported", detail: { people: users.filter((u) => u.status !== "pending").length } });
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="people-${new Date().toISOString().slice(0, 10)}.csv"`);
    return c.body(peopleCsv(users));
  });

  // ---------- can't sign in (PARSEC-T-46.2) ----------
  r.get("/signin-help", async (c) => c.json({ requests: await openHelp(sql) }));
  r.delete("/signin-help/:id", async (c) => {
    await dismissHelp(sql, who(c), Number(param(c, "id")));
    return c.body(null, 204);
  });

  /** Unlink someone's Bambu account (PARSEC-T-21.3): their tokens are deleted; admins never see them. */
  r.delete("/users/:id/bambu", async (c) => {
    await assertOver(sql, me(c), param(c, "id"));
    return (await unlinkBambu(sql, param(c, "id"), me(c), clientIp(c))) ? c.body(null, 204) : c.json({ error: "no Bambu account linked" }, 404);
  });

  r.post("/users/:id/approve", async (c) => {
    const b = z.object({ role: RoleId.optional() }).safeParse((await body(c)) ?? {});
    if (!b.success) return bad(c, b.error);
    await approve(sql, who(c), param(c, "id"), b.data.role ?? (await siteSettings(sql)).defaultRole);
    return c.body(null, 204);
  });

  r.post("/users/:id/decline", async (c) => {
    await decline(sql, who(c), param(c, "id"));
    return c.body(null, 204);
  });

  r.patch("/users/:id", async (c) => {
    const b = z
      .object({
        role: RoleId.optional(),
        disabled: z.boolean().optional(),
        displayName: z.string().max(80).optional(),
        // Hosted plans (PARSEC-T-23.2), set by hand until billing: the plan, and live printers allowed (null: the plan's own).
        plan: z.enum(PLANS).optional(),
        printers: z.number().int().min(0).max(1000).nullable().optional(),
      })
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const id = param(c, "id");
    if ((b.data.plan !== undefined || b.data.printers !== undefined) && edition() !== "hosted") return c.json({ error: `plans are for hosted ${BRAND.name}; self-hosted has everything` }, 400);
    if (b.data.displayName !== undefined) await setDisplayName(sql, who(c), id, b.data.displayName);
    if (b.data.role) {
      await assertCan(sql, me(c), "admin.roles");
      await setRole(sql, who(c), id, b.data.role);
    }
    if (b.data.plan !== undefined || b.data.printers !== undefined) {
      const r2 = await setPlan(sql, who(c), id, { plan: b.data.plan, printers: b.data.printers });
      if (r2.switchedOff.length) void getWatcher()?.sync();
      if (b.data.role === undefined && b.data.disabled === undefined) return c.json(r2);
    }
    if (b.data.disabled !== undefined) {
      await setDisabled(sql, who(c), id, b.data.disabled);
      // Their cloud printers stop (or start) being watched now, not at the next sync (PARSEC-T-21.6).
      void getWatcher()?.sync();
    }
    return c.body(null, 204);
  });

  r.post("/users/:id/sign-out", async (c) => c.json({ sessions: await signOutEverywhere(sql, who(c), param(c, "id")) }));

  /** A link that lets them set a new password (PARSEC-T-18.6). Shown once: only its hash is kept. */
  r.post("/users/:id/reset-link", async (c) => {
    await assertOver(sql, me(c), param(c, "id"));
    const link = await createResetLink(sql, who(c), param(c, "id"));
    return c.json({ url: new URL(`/reset/${link.token}`, config.baseUrl).toString(), expiresAt: link.expiresAt });
  });

  /** Take away someone's two-factor, when they've lost their authenticator (PARSEC-T-34.4). */
  r.delete("/users/:id/totp", async (c) => {
    const id = param(c, "id");
    await assertOver(sql, me(c), id);
    if (id === me(c)) return c.json({ error: "you can't remove your own two-factor here; set up a new authenticator under Account instead" }, 403);
    if (!(await resetTotp(sql, id))) return c.json({ error: "they haven't set up two-factor" }, 404);
    await settleHelp(sql, id, c.get("userId")!, "phone");
    await audit(sql, { ...who(c), action: "user.totp_reset", targetUserId: id });
    return c.body(null, 204);
  });

  r.post("/users/:id/unlock", async (c) => {
    await unlockAccount(sql, who(c), param(c, "id"));
    return c.body(null, 204);
  });

  /** What they own, before handing it over or deleting the account. */
  r.get("/users/:id/holdings", async (c) => c.json(await holdings(sql, param(c, "id"))));

  r.post("/users/:id/hand-over", async (c) => {
    const b = z.object({ to: z.string().uuid() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json({ moved: await handOver(sql, who(c), param(c, "id"), b.data.to) });
  });

  r.delete("/users/:id", async (c) => {
    const b = z.object({ deleteOwned: z.boolean().default(false), confirm: z.string() }).safeParse((await body(c)) ?? {});
    if (!b.success) return c.json({ error: "type their email to confirm" }, 400);
    const [u] = await sql<{ email: string }[]>`select email from users where id = ${param(c, "id")}`;
    if (!u) return c.json({ error: "no such account" }, 404);
    if (b.data.confirm.trim().toLowerCase() !== u.email) return c.json({ error: "that isn't their email" }, 400);
    return c.json(await deleteAccount(sql, who(c), param(c, "id"), { deleteOwned: b.data.deleteOwned }));
  });

  /** Everything of theirs, as a file to keep or move to another install (PARSEC-T-36.5). */
  r.get("/users/:id/export", async (c) => {
    await assertOver(sql, me(c), param(c, "id"));
    return exportAccount(c, sql, param(c, "id"));
  });

  // ---------- invites (PARSEC-T-34.6) ----------
  r.get("/invites", async (c) => c.json({ invites: await openInvites(sql) }));
  r.delete("/invites/:id", async (c) => {
    await revokeAnyInvite(sql, who(c), param(c, "id"));
    return c.body(null, 204);
  });

  // ---------- sign-up ----------
  r.get("/settings", async (c) => c.json({ ...(await siteSettings(sql)), turnstile: turnstileKeys() !== null, baseUrl: config.baseUrl }));

  r.put("/settings", async (c) => {
    const b = z.object({ signupMode: z.enum(["approval", "closed"]).optional(), defaultRole: RoleId.optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await saveSiteSettings(sql, who(c), b.data));
  });

  // ---------- security (PARSEC-T-34.3, T-34.4) ----------
  r.get("/security", async (c) => {
    const s = await securitySettings(sql);
    const [n] = await sql<{ total: number; endless: number }[]>`
      select (select count(*)::int from users where status = 'active') as total,
        (select count(*)::int from api_tokens where revoked_at is null and expires_at is null) as endless`;
    // Who a rule would ask: people who sign in with a password and have no two-step sign-in.
    const without = await sql<{ name: string; admin: boolean }[]>`
      select coalesce(nullif(u.display_name, ''), u.email) as name, exists (select 1 from unnest(user_permissions(u.id)) p where p like 'admin.%') as admin
      from users u join credentials c on c.user_id = u.id
      where u.status = 'active' and c.password_hash is not null and c.totp_confirmed_at is null order by 1`;
    return c.json({ ...s, without2fa: without.length, without, people: n.total, endlessTokens: n.endless });
  });

  r.put("/security", async (c) => {
    const b = z
      .object({
        require2fa: z.enum(["off", "admins", "everyone"]).optional(),
        // Days people have to set it up before it's required.
        graceDays: z.number().int().min(0).max(90).optional(),
        passwordMin: z.number().int().min(12).max(64).optional(),
        idleMinutes: z.number().int().min(15).max(129_600).optional(),
        sessionMaxDays: z.number().int().min(1).max(365).nullable().optional(),
        tokenMaxDays: z.number().int().min(1).max(3650).nullable().optional(),
        lockoutAfter: z.number().int().min(5).max(100).nullable().optional(),
        lockoutMinutes: z.number().int().min(1).max(1440).optional(),
      })
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const { graceDays, ...rest } = b.data;
    const cur = await securitySettings(sql);
    const turningOn = rest.require2fa && rest.require2fa !== "off" && (cur.require2fa === "off" || graceDays !== undefined);
    const next = { ...rest, ...(turningOn ? { require2faFrom: new Date(Date.now() + (graceDays ?? 7) * 86_400_000) } : {}) };
    const { from, to } = await saveSecuritySettings(sql, me(c), next);
    const changed = Object.fromEntries(Object.keys(to).filter((k) => JSON.stringify(from[k as keyof typeof from]) !== JSON.stringify(to[k as keyof typeof to])).map((k) => [k, { from: from[k as keyof typeof from], to: to[k as keyof typeof to] }]));
    if (Object.keys(changed).length) await audit(sql, { ...who(c), action: "security.changed", detail: { changed } });
    return c.json(to);
  });

  /** Live sessions, everyone's or `?user=`'s. */
  r.get("/sessions", async (c) => {
    const user = z.string().uuid().optional().safeParse(c.req.query("user") || undefined);
    if (!user.success) return bad(c, user.error);
    const rows = await listSessions(sql, user.data);
    return c.json({ sessions: rows.map((s) => ({ ...s, current: s.id === c.get("sessionId") })) });
  });

  r.delete("/sessions/:id", async (c) => {
    const [s] = await sql<{ user_id: string }[]>`select user_id from sessions where id = ${param(c, "id")}`;
    if (!s) return c.json({ error: "no such session" }, 404);
    await assertOver(sql, me(c), s.user_id);
    if (!(await revokeSession(sql, param(c, "id")))) return c.json({ error: "that session has already ended" }, 404);
    await audit(sql, { ...who(c), action: "session.revoked", targetUserId: s.user_id, detail: { session: param(c, "id").slice(0, 8) } });
    return c.body(null, 204);
  });

  /** Sign everyone out, but not you. */
  r.post("/sessions/end-all", async (c) => {
    const n = await revokeAllBut(sql, c.get("sessionId") ?? "00000000-0000-0000-0000-000000000000");
    await audit(sql, { ...who(c), action: "session.all_revoked", detail: { sessions: n } });
    return c.json({ sessions: n });
  });

  r.get("/tokens", async (c) => c.json({ tokens: await allTokens(sql) }));

  r.delete("/tokens/:id", async (c) => {
    const [t] = await sql<{ user_id: string }[]>`select user_id from api_tokens where id = ${Number(param(c, "id"))}`;
    if (!t) return c.json({ error: "no such token" }, 404);
    await assertOver(sql, me(c), t.user_id);
    const done = await revokeToken(sql, null, Number(param(c, "id")));
    if (!done) return c.json({ error: "that token is already revoked" }, 404);
    await audit(sql, { ...who(c), action: "token.revoked", targetUserId: done.userId, detail: { name: done.name, tokenId: Number(param(c, "id")) } });
    return c.body(null, 204);
  });

  r.post("/tokens/revoke-all", async (c) => {
    const n = await revokeAllTokens(sql);
    await audit(sql, { ...who(c), action: "token.all_revoked", detail: { tokens: n } });
    return c.json({ tokens: n });
  });

  // ---------- the audit log (PARSEC-T-34.2) ----------
  const AuditQuery = z.object({
    before: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().optional(),
    user: z.string().uuid().optional(),
    actor: z.string().uuid().optional(),
    action: z.string().max(60).optional(),
    group: z.enum(["account", "people", "access", "printers", "projects", "workshop", "system"]).optional(),
    project: z.coerce.number().int().positive().optional(),
    printer: z.coerce.number().int().positive().optional(),
    token: z.coerce.number().int().positive().optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    q: z.string().trim().max(100).optional(),
    entry: z.coerce.number().int().positive().optional(),
  });
  const auditFilter = (c: Context<Env>): AuditFilter | Response => {
    const q = AuditQuery.safeParse(Object.fromEntries(Object.entries(c.req.query()).filter(([, v]) => v !== "")));
    if (!q.success) return bad(c, q.error);
    const d = q.data;
    return { before: d.before, limit: d.limit, userId: d.user, actorId: d.actor, action: d.action, group: d.group, projectId: d.project, printerId: d.printer, tokenId: d.token, from: d.from, to: d.to, q: d.q || undefined, id: d.entry };
  };
  r.get("/audit", async (c) => {
    const f = auditFilter(c);
    if (f instanceof Response) return f;
    return c.json({ ...(await auditLog(sql, f)), keepDays: (await securitySettings(sql)).auditDays });
  });
  r.get("/audit/filters", async (c) => c.json(await auditFilters(sql)));

  /** The entries that match, as CSV or JSON (`?format=`), up to 100,000. The export itself is logged. */
  r.get("/audit/export", async (c) => {
    const f = auditFilter(c);
    if (f instanceof Response) return f;
    const format = c.req.query("format") === "json" ? "json" : "csv";
    const stamp = new Date().toISOString().slice(0, 10);
    await audit(sql, { ...who(c), action: "audit.exported", detail: { format, filter: Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)) } });
    c.header("Content-Type", format === "csv" ? "text/csv; charset=utf-8" : "application/json");
    c.header("Content-Disposition", `attachment; filename="parsec-audit-${stamp}.${format}"`);
    return stream(c, async (s) => {
      let first = true;
      await s.write(format === "csv" ? `${AUDIT_CSV_HEADER.join(",")}\n` : "[\n");
      for await (const e of auditRows(sql, f)) {
        await s.write(format === "csv" ? `${auditCsvLine(e)}\n` : `${first ? "" : ",\n"}${JSON.stringify(e)}`);
        first = false;
      }
      if (format === "json") await s.write("\n]\n");
    });
  });

  r.put("/audit/settings", async (c) => {
    const b = z.object({ keepDays: z.number().int().min(30).max(3650).nullable() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const { from, to } = await saveSecuritySettings(sql, me(c), { auditDays: b.data.keepDays });
    if (from.auditDays !== to.auditDays) await audit(sql, { ...who(c), action: "audit.settings_changed", detail: { from: from.auditDays, to: to.auditDays } });
    return c.json({ keepDays: to.auditDays });
  });

  // ---------- alerts (PARSEC-T-34.5) ----------
  r.get("/alerts", async (c) => c.json(await listAlerts(sql, me(c), Number(c.req.query("limit") ?? 50))));
  r.post("/alerts/seen", async (c) => {
    const b = z.object({ ids: z.union([z.array(z.number().int()).max(500), z.literal("all")]) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await markAlertsSeen(sql, me(c), b.data.ids);
    return c.body(null, 204);
  });
  r.put("/alerts/settings", async (c) => {
    const b = z.object({ muted: z.array(z.string().refine(isAlertKind)).max(20) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await setAlertMutes(sql, me(c), b.data.muted.filter(isAlertKind));
    return c.body(null, 204);
  });

  // ---------- running it (PARSEC-P-36) ----------
  r.get("/health", async (c) => c.json(await healthReport(sql)));

  r.put("/maintenance", async (c) => {
    const b = z.object({ on: z.boolean(), message: z.string().max(300).default("") }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const before = await maintenanceState(sql);
    const m = await setMaintenance(sql, b.data.on, b.data.message);
    if (before.on !== m.on || before.message !== m.message) await audit(sql, { ...who(c), action: m.on ? "maintenance.on" : "maintenance.off", detail: { message: m.message } });
    else (await import("../auth/guard.ts")).noAuditHere();
    return c.json(m);
  });

  r.get("/storage", async (c) => {
    const report = await storageReport(sql, join(config.dataDir, "printer-history"));
    const names = new Map((await sql<{ id: number; name: string }[]>`select id, name from printers`).map((p) => [p.id, p.name]));
    return c.json({ ...report, raw: report.raw.map((r) => ({ ...r, name: names.get(r.printerId) ?? null })), ...(await roomTaken(sql, config)) });
  });

  r.get("/backups", async (c) => c.json(await backupStatus(sql)));
  r.post("/backups", async (c) => c.json(await requestBackup(sql, me(c))));
  r.put("/backups/settings", async (c) => {
    const b = z.object({ everyHours: z.number().int().min(1).max(168).optional(), keepDays: z.number().int().min(1).max(3650).optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await saveBackupSettings(sql, b.data));
  });

  // ---------- Diagnostics (PARSEC-T-21.2) ----------
  const Level = z.enum(["debug", "info", "warn", "error"]);
  r.get("/diag/events", async (c) => {
    const q = z
      .object({
        before: z.coerce.number().int().positive().optional(),
        limit: z.coerce.number().int().optional(),
        user: z.string().uuid().optional(),
        printer: z.coerce.number().int().positive().optional(),
        kind: z.string().max(60).optional(),
        level: Level.optional(),
        request: z.string().max(64).optional(),
      })
      .safeParse(Object.fromEntries(["before", "limit", "user", "printer", "kind", "level", "request"].map((k) => [k, c.req.query(k) || undefined])));
    if (!q.success) return bad(c, q.error);
    const d = q.data;
    return c.json({ events: await listDiag(sql, { before: d.before, limit: d.limit, userId: d.user, printerId: d.printer, kind: d.kind, level: d.level, requestId: d.request }) });
  });
  r.get("/diag/health", async (c) => c.json({ printers: await connectionHealth(sql) }));
  // What printer data costs to keep, per printer per day (PARSEC-T-24.5).
  r.get("/diag/summary", async (c) => {
    const [row] = await sql<{ errors: number; drops: number }[]>`
      select count(*) filter (where level = 'error')::int as errors, count(*) filter (where kind = 'conn.down')::int as drops
      from diag_events where at > now() - interval '24 hours'`;
    return c.json({ openReports: await openProblemCount(sql), errors24h: row.errors, drops24h: row.drops });
  });
  r.get("/diag/reports", async (c) => {
    const s = z.enum(["open", "closed"]).optional().safeParse(c.req.query("status") || undefined);
    if (!s.success) return bad(c, s.error);
    return c.json({ reports: await listProblemReports(sql, s.data) });
  });
  r.get("/diag/reports/:id", async (c) => {
    const rep = await problemReport(sql, Number(param(c, "id")));
    return rep ? c.json(rep) : c.json({ error: "no such report" }, 404);
  });
  r.patch("/diag/reports/:id", async (c) => {
    const b = z.object({ status: z.enum(["open", "closed"]), reply: z.string().max(4000).default("") }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const ok = await closeProblemReport(sql, Number(param(c, "id")), me(c), b.data.reply, b.data.status === "open");
    return ok ? c.json({ ok: true }) : c.json({ error: "no such report" }, 404);
  });

  r.all("*", (c) => c.json({ error: "not found" }, 404));
  return r;
}
