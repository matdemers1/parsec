import { Hono, type Context } from "hono";
import { z } from "zod";
import { config } from "../config.ts";
import { sql } from "../db/index.ts";
import { PERMISSIONS, permissionsOf, requirePermission, ROLE_INFO, ROLES } from "../auth/rbac.ts";
import { turnstileKeys } from "../auth/turnstile.ts";
import { approve, auditLog, decline, listUsers, pendingCount, saveSiteSettings, setDisabled, setRole, signOutEverywhere, siteSettings } from "../domain/admin.ts";
import { Forbidden, NotFound } from "../domain/projects.ts";
import { bad, body, param } from "./access.ts";
import { clientIp, type Env } from "./auth.ts";

/** /api/admin: people, roles, sign-up settings and the audit log (PARSEC-P-18). Browser only: API tokens are refused. */
export function adminRoutes() {
  const r = new Hono<Env>();
  r.onError((e, c) => {
    if (e instanceof NotFound) return c.json({ error: e.message }, 404);
    if (e instanceof Forbidden) return c.json({ error: e.message }, 403);
    console.error("[admin]", e);
    return c.json({ error: "something went wrong on Parsec's side" }, 500);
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
    const b = z.object({ role: Role.optional(), disabled: z.boolean().optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    if (b.data.role) await setRole(sql, who(c), param(c, "id"), b.data.role);
    if (b.data.disabled !== undefined) await setDisabled(sql, who(c), param(c, "id"), b.data.disabled);
    return c.body(null, 204);
  });

  r.post("/users/:id/sign-out", users, async (c) => c.json({ sessions: await signOutEverywhere(sql, who(c), param(c, "id")) }));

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

  r.all("*", (c) => c.json({ error: "not found" }, 404));
  return r;
}
