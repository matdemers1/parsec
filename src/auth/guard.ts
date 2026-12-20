import type { Context, Next } from "hono";
import { sql } from "../db/index.ts";
import { obsContext } from "../obs/context.ts";
import { logger } from "../obs/log.ts";
import { audit, PermissionDenied } from "./rbac.ts";
import { ROUTES, routeKey, type RouteRule } from "./routes.ts";
import { isPermission, type Permission } from "../shared/access.ts";
import { maintenanceState } from "../domain/maintenance.ts";
import type { Env } from "../routes/auth.ts";
import { BRAND } from "../brand.ts";

const log = logger("guard");

/** The route this request reached, as ROUTES names it; null when nothing but middleware matched (a 404). */
export function matchedRoute(c: Context): string | null {
  const hit = c.req.matchedRoutes.find((r) => r.method !== "ALL");
  return hit ? routeKey(c.req.method, hit.path) : null;
}

/** What a 2FA-less account may still do once two-factor is due (PARSEC-T-34.4): set it up, or leave. */
const SETUP_ROUTES = new Set(["GET /api/auth/session", "POST /api/auth/totp/enrol", "POST /api/auth/totp/confirm", "POST /api/auth/logout", "POST /api/diag/client"]);
/** What still works in maintenance mode for everyone (PARSEC-T-36.4). */
const DURING_MAINTENANCE = new Set(["POST /api/auth/login", "POST /api/auth/logout", "POST /api/diag/client", "POST /api/diag/report", "POST /mcp"]);

/**
 * Every request goes through here after sign-in is known (PARSEC-T-34.1, T-35.1): the route must be in ROUTES, the
 * caller must hold what it needs, and once it has worked, what it did is written to the audit log unless the route
 * wrote its own entry.
 */
export async function guard(c: Context<Env>, next: Next) {
  const key = matchedRoute(c);
  if (!key) return next();
  const rule: RouteRule | undefined = ROUTES[key];
  const ctx = obsContext();
  if (!rule) {
    log.error({ route: key }, `${key} isn't in src/auth/routes.ts`);
    return c.json({ error: "this route isn't open yet" }, 403);
  }
  const userId = c.get("userId");
  const perms = c.get("permissions");
  const due = c.get("twoFactorDue");
  if (userId && due && due.getTime() <= Date.now() && !SETUP_ROUTES.has(key) && key.includes("/api/"))
    return c.json({ error: "set up two-factor sign-in first: an admin has made it a rule", code: "2fa_required" }, 403);
  if (rule.need !== "anyone") {
    if (!userId) return c.json({ error: "sign in first" }, 401);
    if (isPermission(rule.need) && !perms?.has(rule.need)) return c.json({ error: new PermissionDenied(rule.need).message }, 403);
  }
  const changes = !["GET", "HEAD", "OPTIONS"].includes(c.req.method);
  if (changes && !DURING_MAINTENANCE.has(key)) {
    const m = await maintenanceState(sql);
    if (m.on && !perms?.has("admin.system")) return c.json({ error: m.message || `${BRAND.name} is down for maintenance; you can look around, but changes wait until it's back`, maintenance: true }, 503);
  }
  if (ctx) ctx.audited = false;
  await next();
  if (!rule.log || ctx?.audited || c.res.status >= 400) return;
  await audit(sql, {
    actorId: userId,
    action: rule.log,
    projectId: (c.get("project") as { id?: number } | undefined)?.id ?? null,
    printerId: /\/printers\/:id\b/.test(key) || /^\w+ \/api\/stats\/printers\/:id\b/.test(key) ? Number(c.req.param("id")) || null : null,
    detail: { route: key, ...(await what(c)) },
  });
}

/** What the request asked for, small: the route's own ids, and the plain values it sent. Secrets are scrubbed later. */
async function what(c: Context): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const params = Object.fromEntries(Object.entries(c.req.param() as Record<string, string>).filter(([k]) => k !== "slug"));
  if (Object.keys(params).length) out.params = params;
  if ((c.req.header("content-type") ?? "").includes("application/json")) {
    const body = await c.req.json().catch(() => null);
    if (body && typeof body === "object" && !Array.isArray(body)) out.sent = small(body as Record<string, unknown>);
  }
  return out;
}

function small(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o).slice(0, 30)) {
    if (v === null || typeof v === "number" || typeof v === "boolean") out[k] = v;
    else if (typeof v === "string") out[k] = v.length > 200 ? `${v.slice(0, 200)}…` : v;
    else if (Array.isArray(v)) out[k] = v.length <= 10 && v.every((x) => typeof x !== "object" || x === null) ? v : `${v.length} items`;
    else if (typeof v === "object") out[k] = small(v as Record<string, unknown>);
  }
  return out;
}

/** For a route that decided, with a reason, that this request leaves nothing to log (a sign-in waiting for its code). */
export function noAuditHere() {
  const ctx = obsContext();
  if (ctx) ctx.audited = true;
}

export type { Permission };
