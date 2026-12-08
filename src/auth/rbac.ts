import type { Context, Next } from "hono";
import type { Sql } from "../db/index.ts";

/**
 * Site-wide roles (PARSEC-P-18). A role is a fixed set of named permissions; admins give people roles, never single
 * permissions. Project roles (owner/edit/view) still decide what someone may do inside a project they belong to; the
 * site role sits on top: a Viewer is read-only in every project whatever their project role says.
 */

export const ROLES = ["admin", "maker", "member", "viewer"] as const;
export type SiteRole = (typeof ROLES)[number];
export type UserStatus = "pending" | "active" | "disabled";

export const PERMISSIONS = {
  "admin.users": "Approve sign-up requests, give people roles, disable accounts",
  "admin.settings": "Change who can ask for an account",
  "admin.audit": "Read the audit log",
  "projects.create": "Start projects of their own",
  "projects.edit": "Change projects they're a member of (otherwise view only)",
  "printers.manage": "Add printers, control them, keep a filament shelf and common prints",
  "tokens.create": "Make API tokens and connect Claude",
} as const;
export type Permission = keyof typeof PERMISSIONS;

const ALL = Object.keys(PERMISSIONS) as Permission[];

export const ROLE_PERMISSIONS: Record<SiteRole, readonly Permission[]> = {
  admin: ALL,
  maker: ["projects.create", "projects.edit", "printers.manage", "tokens.create"],
  member: ["projects.edit", "tokens.create"],
  viewer: [],
};

export const ROLE_INFO: Record<SiteRole, { name: string; blurb: string }> = {
  admin: { name: "Admin", blurb: "Everything, including people and settings." },
  maker: { name: "Maker", blurb: "Runs their own printers and projects." },
  member: { name: "Member", blurb: "Works in projects they're invited to." },
  viewer: { name: "Viewer", blurb: "Looks, never changes anything." },
};

export const can = (role: SiteRole | null | undefined, p: Permission) => !!role && ROLE_PERMISSIONS[role].includes(p);
export const permissionsOf = (role: SiteRole): Permission[] => [...ROLE_PERMISSIONS[role]];
export const isRole = (r: unknown): r is SiteRole => typeof r === "string" && (ROLES as readonly string[]).includes(r);

/** The signed-in user's site role, or null for a visitor (or an account that isn't active, which never gets this far). */
export async function siteRole(sql: Sql, userId: string | undefined): Promise<SiteRole | null> {
  if (!userId) return null;
  const [u] = await sql<{ role: SiteRole }[]>`select role from users where id = ${userId} and status = 'active'`;
  return u?.role ?? null;
}

export class PermissionDenied extends Error {
  constructor(readonly permission: Permission) {
    super(`your account can't do this (${PERMISSIONS[permission].charAt(0).toLowerCase()}${PERMISSIONS[permission].slice(1)}); ask an admin`);
  }
}

/** Throw unless the user's role carries the permission. For domain code that has the sql handle but not the request. */
export async function assertCan(sql: Sql, userId: string, p: Permission) {
  if (!can(await siteRole(sql, userId), p)) throw new PermissionDenied(p);
}

type AuthedEnv = { Variables: { userId?: string } };

/** Route guard: signed in, and the role carries the permission. */
export const requirePermission =
  (sql: Sql, p: Permission) =>
  async (c: Context<AuthedEnv>, next: Next) => {
    const userId = c.get("userId");
    if (!userId) return c.json({ error: "sign in first" }, 401);
    if (!can(await siteRole(sql, userId), p)) return c.json({ error: new PermissionDenied(p).message }, 403);
    await next();
  };

/** Write an audit row. Never throws: losing an audit line mustn't undo what it records, but it is logged. */
export async function audit(
  sql: Sql,
  entry: { actorId: string | null | undefined; action: string; targetUserId?: string | null; detail?: Record<string, unknown>; ip?: string | null },
) {
  try {
    await sql`insert into audit_log (actor_id, action, target_user_id, detail, ip)
      values (${entry.actorId ?? null}, ${entry.action}, ${entry.targetUserId ?? null}, ${sql.json((entry.detail ?? {}) as never)}, ${entry.ip ?? null})`;
  } catch (e) {
    console.error("[audit] couldn't write", entry.action, e);
  }
}
