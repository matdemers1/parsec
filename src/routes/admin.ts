import { serverError } from "../obs/http.ts";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { config } from "../config.ts";
import { sql } from "../db/index.ts";
import { PERMISSIONS, permissionsOf, requirePermission, ROLE_INFO, ROLES } from "../auth/rbac.ts";
import { turnstileKeys } from "../auth/turnstile.ts";
import { approve, auditLog, decline, listUsers, pendingCount, saveSiteSettings, setDisabled, setRole, signOutEverywhere, siteSettings } from "../domain/admin.ts";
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
import { storageReport } from "../domain/storage.ts";

/** /api/admin: people, roles, sign-up settings and the audit log (PARSEC-P-18). Browser only: API tokens are refused. */
export function adminRoutes() {
  const r = new Hono<Env>();
  r.onError((e, c) => {
    if (e instanceof NotFound) return c.json({ error: e.message }, 404);
    if (e instanceof Forbidden) return c.json({ error: e.message }, 403);
    return serverError(c, e, "admin", `something went wrong on ${BRAND.name}'s side`);
  });
  const users = requirePermission(sql, "admin.users");
  const settings = requirePermission(sql, "admin.settings");
  const auditing = requirePermission(sql, "admin.audit");
  const who = (c: Context<Env>) => ({ actorId: c.get("userId")!, ip: clientIp(c) });
  const Role = z.enum(ROLES);

  r.get("/roles", users, (c) =>
    c.json({
      roles: ROLES.map((id) => ({ id, ...ROLE_INFO[id], permissions: permissionsOf(id) })),
      permissions: Object.entries(PERMISSIONS).map(([id, label]) => ({ id, label })),
    }),
  );

  r.get("/users", users, async (c) => {
    const status = z.enum(["pending", "active", "disabled"]).optional().safeParse(c.req.query("status") || undefined);
    if (!status.success) return bad(c, status.error);
    return c.json({ users: await listUsers(sql, { status: status.data }), pending: await pendingCount(sql) });
  });

  /** Unlink someone's Bambu account (PARSEC-T-21.3): their tokens are deleted; admins never see them. */
  r.delete("/users/:id/bambu", users, async (c) => ((await unlinkBambu(sql, param(c, "id"), c.get("userId")!, clientIp(c))) ? c.body(null, 204) : c.json({ error: "no Bambu account linked" }, 404)));

  r.post("/users/:id/approve", users, async (c) => {
    const b = z.object({ role: Role.exclude(["admin"]).optional() }).safeParse((await body(c)) ?? {});
    if (!b.success) return bad(c, b.error);
    await approve(sql, who(c), param(c, "id"), b.data.role ?? (await siteSettings(sql)).defaultRole);
    return c.body(null, 204);
  });

  r.post("/users/:id/decline", users, async (c) => {
    await decline(sql, who(c), param(c, "id"));
    return c.body(null, 204);
  });

  r.patch("/users/:id", users, async (c) => {
    const b = z
      .object({
        role: Role.optional(),
        disabled: z.boolean().optional(),
        // Hosted plans (PARSEC-T-23.2), set by hand until billing: the plan, and live printers allowed (null: the plan's own).
        plan: z.enum(PLANS).optional(),
        printers: z.number().int().min(0).max(1000).nullable().optional(),
      })
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    if ((b.data.plan !== undefined || b.data.printers !== undefined) && edition() !== "hosted") return c.json({ error: `plans are for hosted ${BRAND.name}; self-hosted has everything` }, 400);
    if (b.data.role) await setRole(sql, who(c), param(c, "id"), b.data.role);
    if (b.data.plan !== undefined || b.data.printers !== undefined) {
      const r2 = await setPlan(sql, who(c), param(c, "id"), { plan: b.data.plan, printers: b.data.printers });
      if (r2.switchedOff.length) void getWatcher()?.sync();
      if (b.data.role === undefined && b.data.disabled === undefined) return c.json(r2);
    }
    if (b.data.disabled !== undefined) {
      await setDisabled(sql, who(c), param(c, "id"), b.data.disabled);
      // Their cloud printers stop (or start) being watched now, not at the next sync (PARSEC-T-21.6).
      void getWatcher()?.sync();
    }
    return c.body(null, 204);
  });

  r.post("/users/:id/sign-out", users, async (c) => c.json({ sessions: await signOutEverywhere(sql, who(c), param(c, "id")) }));

  /** A link that lets them set a new password (PARSEC-T-18.6). Shown once: only its hash is kept. */
  r.post("/users/:id/reset-link", users, async (c) => {
    const link = await createResetLink(sql, who(c), param(c, "id"));
    return c.json({ url: new URL(`/reset/${link.token}`, config.baseUrl).toString(), expiresAt: link.expiresAt });
  });

  r.get("/settings", settings, async (c) => c.json({ ...(await siteSettings(sql)), turnstile: turnstileKeys() !== null, baseUrl: config.baseUrl }));

  r.put("/settings", settings, async (c) => {
    const b = z.object({ signupMode: z.enum(["approval", "closed"]).optional(), defaultRole: Role.exclude(["admin"]).optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await saveSiteSettings(sql, who(c), b.data));
  });

  r.get("/audit", auditing, async (c) => {
    const q = z
      .object({ before: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().optional(), user: z.string().uuid().optional() })
      .safeParse({ before: c.req.query("before") || undefined, limit: c.req.query("limit") || undefined, user: c.req.query("user") || undefined });
    if (!q.success) return bad(c, q.error);
    return c.json(await auditLog(sql, { before: q.data.before, limit: q.data.limit, userId: q.data.user }));
  });

  // ---------- Diagnostics (PARSEC-T-21.2) ----------
  const Level = z.enum(["debug", "info", "warn", "error"]);
  r.get("/diag/events", auditing, async (c) => {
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
  r.get("/diag/health", auditing, async (c) => c.json({ printers: await connectionHealth(sql) }));
  // What printer data costs to keep, per printer per day (PARSEC-T-24.5).
  r.get("/diag/storage", auditing, async (c) => c.json(await storageReport(sql, join(config.dataDir, "printer-history"))));
  r.get("/diag/summary", auditing, async (c) => {
    const [row] = await sql<{ errors: number; drops: number }[]>`
      select count(*) filter (where level = 'error')::int as errors, count(*) filter (where kind = 'conn.down')::int as drops
      from diag_events where at > now() - interval '24 hours'`;
    return c.json({ openReports: await openProblemCount(sql), errors24h: row.errors, drops24h: row.drops });
  });
  r.get("/diag/reports", auditing, async (c) => {
    const s = z.enum(["open", "closed"]).optional().safeParse(c.req.query("status") || undefined);
    if (!s.success) return bad(c, s.error);
    return c.json({ reports: await listProblemReports(sql, s.data) });
  });
  r.get("/diag/reports/:id", auditing, async (c) => {
    const rep = await problemReport(sql, Number(param(c, "id")));
    return rep ? c.json(rep) : c.json({ error: "no such report" }, 404);
  });
  r.patch("/diag/reports/:id", auditing, async (c) => {
    const b = z.object({ status: z.enum(["open", "closed"]), reply: z.string().max(4000).default("") }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const ok = await closeProblemReport(sql, Number(param(c, "id")), c.get("userId")!, b.data.reply, b.data.status === "open");
    return ok ? c.json({ ok: true }) : c.json({ error: "no such report" }, 404);
  });

  r.all("*", (c) => c.json({ error: "not found" }, 404));
  return r;
}
