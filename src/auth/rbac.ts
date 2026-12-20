import type { Context, Next } from "hono";
import type { Sql } from "../db/index.ts";
import { obsContext } from "../obs/context.ts";
import { scrub } from "../obs/redact.ts";
import { ALL_PERMISSIONS, isPermission, PERMISSIONS, type Permission } from "../shared/access.ts";
import { AUDIT_ACTIONS } from "../shared/auditActions.ts";

/**
 * Who may do what (PARSEC-P-18, PARSEC-P-35). What someone may do is their role's permissions plus those of their
 * groups' roles, worked out by `user_permissions()` in the database; the catalogue is src/shared/access.ts. Project
 * roles (owner/edit/view) and a printer's sharing level still decide inside a project or on a printer: permissions are
 * the ceiling on both. Which permission a route needs is in src/auth/routes.ts.
 */
export { PERMISSIONS, type Permission };

/** A role's id. The four built-in ones are the same on every install; admins can add more. */
export type SiteRole = string;
export type UserStatus = "pending" | "active" | "disabled";

/** Everything a signed-in user may do; empty for a visitor or an account that isn't active. */
export async function permissionsFor(sql: Sql, userId: string | undefined): Promise<Set<Permission>> {
  if (!userId) return new Set();
  const [r] = await sql<{ p: string[] }[]>`select user_permissions(${userId}) as p`;
  return new Set(r.p.filter(isPermission));
}

export const userCan = async (sql: Sql, userId: string | undefined, p: Permission) => (await permissionsFor(sql, userId)).has(p);

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export class PermissionDenied extends Error {
  constructor(readonly permission: Permission) {
    super(`your account can't do this (${lower(PERMISSIONS[permission])}); ask an admin`);
  }
}

/** Throw unless the user holds the permission. For domain code that has the sql handle but not the request. */
export async function assertCan(sql: Sql, userId: string, p: Permission) {
  if (!(await userCan(sql, userId, p))) throw new PermissionDenied(p);
}

/**
 * Nobody hands out, or acts on someone with, more than they hold themselves. Without this, a support role that may make
 * password reset links could make one for an admin, and a role editor could write themselves every permission.
 */
export class BeyondYou extends Error {}
export async function assertHolds(sql: Sql, actorId: string, wanted: Iterable<string>, what: string) {
  const mine = await permissionsFor(sql, actorId);
  const over = [...wanted].filter((p) => !mine.has(p as Permission));
  if (over.length) throw new BeyondYou(`${what} can do things you can't (${over.map((p) => lower(PERMISSIONS[p as Permission] ?? p)).join("; ")}); ask an admin who can`);
}

type AuthedEnv = { Variables: { userId?: string; permissions?: Set<Permission> } };

/** Route guard for a whole router: signed in, and holding the permission. Single routes use src/auth/routes.ts. */
export const requirePermission =
  (sql: Sql, p: Permission) =>
  async (c: Context<AuthedEnv>, next: Next) => {
    const userId = c.get("userId");
    if (!userId) return c.json({ error: "sign in first" }, 401);
    if (!(c.get("permissions") ?? (await permissionsFor(sql, userId))).has(p)) return c.json({ error: new PermissionDenied(p).message }, 403);
    await next();
  };

export interface AuditInput {
  actorId: string | null | undefined;
  action: string;
  targetUserId?: string | null;
  projectId?: number | null;
  printerId?: number | null;
  /** The name of the project, printer, role or group, kept in case it's deleted later. */
  object?: string | null;
  detail?: Record<string, unknown>;
  ip?: string | null;
}

type AuditListener = (entry: AuditInput & { id: number }) => void;
const listeners = new Set<AuditListener>();
/** Called after each entry is written; the admin alerts listen here (PARSEC-T-34.5). */
export const onAudit = (fn: AuditListener) => void listeners.add(fn);

/**
 * Write an audit row. Never throws: losing an audit line mustn't undo what it records, but it is logged. Secrets in the
 * detail are scrubbed. Inside a request it adds where from, which API token and which request, and tells the route
 * guard that this request has its entry.
 */
export async function audit(sql: Sql, entry: AuditInput) {
  const ctx = obsContext();
  if (ctx) ctx.audited = true;
  if (!AUDIT_ACTIONS[entry.action]) console.error(`[audit] ${entry.action} has no words in src/shared/auditActions.ts`);
  const printerId = entry.printerId ?? (typeof entry.detail?.printerId === "number" ? entry.detail.printerId : null);
  try {
    // A printer or project that's just been removed is kept by name only.
    const [row] = await sql<{ id: number }[]>`
      insert into audit_log (actor_id, action, target_user_id, project_id, printer_id, object, detail, ip, user_agent, token_id, request_id)
      values (${entry.actorId ?? null}, ${entry.action}, ${entry.targetUserId ?? null},
        (select id from projects where id = ${entry.projectId ?? null}), (select id from printers where id = ${printerId}),
        coalesce(${entry.object ?? null}, (select name from projects where id = ${entry.projectId ?? null}), (select name from printers where id = ${printerId})),
        ${sql.json(scrub(entry.detail ?? {}) as never)}, ${entry.ip ?? ctx?.ip ?? null}, ${ctx?.userAgent ?? null}, ${ctx?.tokenId ?? null}, ${ctx?.requestId ?? null})
      returning id`;
    for (const fn of listeners) fn({ ...entry, printerId, id: row.id });
  } catch (e) {
    console.error("[audit] couldn't write", entry.action, e);
  }
}

export { ALL_PERMISSIONS };
