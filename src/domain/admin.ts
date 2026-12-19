import type { Sql } from "../db/index.ts";
import { audit, type SiteRole, type UserStatus } from "../auth/rbac.ts";
import { revokeAllForUser } from "../auth/sessions.ts";
import { alertSettings, sendBark, sendWeb } from "./alerts.ts";
import { Forbidden, NotFound } from "./projects.ts";
import { maskEmail } from "../bambu/cloud.ts";
import { BRAND } from "../brand.ts";

/** The admin panel's people and settings (PARSEC-P-18). Every change is written to the audit log by the caller's id. */

export interface AdminUser {
  id: string;
  email: string;
  displayName: string;
  role: SiteRole;
  status: UserStatus;
  signupNote: string;
  createdAt: Date;
  lastSeenAt: Date | null;
  reviewedAt: Date | null;
  reviewedBy: string | null;
  disabledAt: Date | null;
  projects: number;
  printers: number;
  tokens: number;
  totp: boolean;
  hasPassword: boolean;
  d3Auth: boolean;
  /** Their Bambu link (PARSEC-T-21.6): state only, never tokens; the Bambu email masked. */
  bambu: { status: "linked" | "needs_signin" | "error"; email: string; region: string; linkedAt: Date; expiresAt: Date | null; lastError: string | null } | null;
  /** The printers they own, how each is watched, and whether it's reporting. */
  printerList: { id: number; name: string; model: string; connection: "none" | "lan" | "cloud" | "relay"; connected: boolean; reportAt: string | null }[];
  openReports: number;
  /** Their plan on hosted Parsec (PARSEC-T-23.2) and its printer allowance (null: the plan's own). */
  plan: "basic" | "farm";
  planPrinters: number | null;
}

export async function listUsers(sql: Sql, opts: { status?: UserStatus } = {}): Promise<AdminUser[]> {
  const rows = await sql<AdminUser[]>`
    select u.id, u.email, u.display_name as "displayName", u.role, u.status, u.signup_note as "signupNote",
      u.created_at as "createdAt", u.reviewed_at as "reviewedAt", u.disabled_at as "disabledAt",
      coalesce(nullif(r.display_name, ''), r.email) as "reviewedBy",
      (select max(s.last_seen_at) from sessions s where s.user_id = u.id) as "lastSeenAt",
      (select count(*)::int from project_members m join projects p on p.id = m.project_id where m.user_id = u.id and not p.runout) as projects,
      (select count(*)::int from printers pr where pr.owner_id = u.id) as printers,
      (select count(*)::int from api_tokens t where t.user_id = u.id and t.revoked_at is null) as tokens,
      c.totp_confirmed_at is not null as totp, c.password_hash is not null as "hasPassword",
      exists (select 1 from identities i where i.user_id = u.id) as "d3Auth",
      (select json_build_object('status', a.status, 'email', a.email, 'region', a.region, 'linkedAt', a.linked_at, 'expiresAt', a.expires_at, 'lastError', a.last_error)
        from bambu_accounts a where a.user_id = u.id) as bambu,
      coalesce((select json_agg(json_build_object('id', pr.id, 'name', pr.name, 'model', pr.model, 'connection', pr.connection,
          'connected', coalesce(s.connected, false), 'reportAt', s.report_at) order by pr.id)
        from printers pr left join printer_status s on s.printer_id = pr.id where pr.owner_id = u.id), '[]') as "printerList",
      (select count(*)::int from problem_reports pr where pr.user_id = u.id and pr.status = 'open') as "openReports",
      u.plan, u.plan_printers as "planPrinters"
    from users u
    left join credentials c on c.user_id = u.id
    left join users r on r.id = u.reviewed_by
    where ${opts.status ?? null}::text is null or u.status = ${opts.status ?? null}
    order by (u.status = 'pending') desc, u.created_at`;
  for (const r of rows) if (r.bambu) r.bambu.email = maskEmail(r.bambu.email);
  return rows;
}

export async function pendingCount(sql: Sql): Promise<number> {
  const [r] = await sql<{ n: number }[]>`select count(*)::int as n from users where status = 'pending'`;
  return r.n;
}

async function target(sql: Sql, userId: string) {
  const [u] = await sql<{ id: string; email: string; role: SiteRole; status: UserStatus }[]>`select id, email, role, status from users where id = ${userId}`;
  if (!u) throw new NotFound("no such account");
  return u;
}

/** There must always be one active admin, or nobody could ever change anything here again. */
async function keepAnAdmin(sql: Sql, userId: string) {
  const [r] = await sql<{ n: number }[]>`select count(*)::int as n from users where role = 'admin' and status = 'active' and id <> ${userId}`;
  if (r.n === 0) throw new Forbidden(`${BRAND.name} needs at least one active admin; make someone else an admin first`);
}

type Who = { actorId: string; ip?: string };

export async function approve(sql: Sql, who: Who, userId: string, role: SiteRole) {
  const u = await target(sql, userId);
  if (u.status !== "pending") throw new Forbidden(`${u.email} isn't waiting for approval`);
  await sql`update users set status = 'active', role = ${role}, reviewed_by = ${who.actorId}, reviewed_at = now() where id = ${userId}`;
  await audit(sql, { actorId: who.actorId, ip: who.ip, action: "signup.approved", targetUserId: userId, detail: { email: u.email, role } });
}

/** Turn a request down: the account goes, as it never had anything. */
export async function decline(sql: Sql, who: Who, userId: string) {
  const u = await target(sql, userId);
  if (u.status !== "pending") throw new Forbidden(`${u.email} isn't waiting for approval; disable the account instead`);
  await audit(sql, { actorId: who.actorId, ip: who.ip, action: "signup.declined", targetUserId: null, detail: { email: u.email } });
  await sql`delete from users where id = ${userId} and status = 'pending'`;
}

export async function setRole(sql: Sql, who: Who, userId: string, role: SiteRole) {
  const u = await target(sql, userId);
  if (u.status === "pending") throw new Forbidden("approve the request first; you can pick the role there");
  if (u.role === role) return;
  if (userId === who.actorId) throw new Forbidden("you can't change your own role; ask another admin");
  if (u.role === "admin") await keepAnAdmin(sql, userId);
  await sql`update users set role = ${role} where id = ${userId}`;
  await audit(sql, { actorId: who.actorId, ip: who.ip, action: "user.role_changed", targetUserId: userId, detail: { email: u.email, from: u.role, to: role } });
}

/** Disabling ends every session and revokes every API token: a re-enabled account signs in again and makes new tokens. */
export async function setDisabled(sql: Sql, who: Who, userId: string, disabled: boolean) {
  const u = await target(sql, userId);
  if (u.status === "pending") throw new Forbidden("approve or decline the request instead");
  if (disabled === (u.status === "disabled")) return;
  if (disabled) {
    if (userId === who.actorId) throw new Forbidden("you can't disable your own account");
    if (u.role === "admin") await keepAnAdmin(sql, userId);
    await sql.begin(async (tx) => {
      await tx`update users set status = 'disabled', disabled_at = now() where id = ${userId}`;
      await tx`update api_tokens set revoked_at = now() where user_id = ${userId} and revoked_at is null`;
      await revokeAllForUser(tx as unknown as Sql, userId);
    });
  } else {
    await sql`update users set status = 'active', disabled_at = null where id = ${userId}`;
  }
  await audit(sql, { actorId: who.actorId, ip: who.ip, action: disabled ? "user.disabled" : "user.enabled", targetUserId: userId, detail: { email: u.email } });
}

export async function signOutEverywhere(sql: Sql, who: Who, userId: string) {
  const u = await target(sql, userId);
  const n = await revokeAllForUser(sql, userId);
  await audit(sql, { actorId: who.actorId, ip: who.ip, action: "user.signed_out", targetUserId: userId, detail: { email: u.email, sessions: n } });
  return n;
}

// ---------- settings ----------

export interface SiteSettings {
  signupMode: "approval" | "closed";
  defaultRole: Exclude<SiteRole, "admin">;
}

export async function siteSettings(sql: Sql): Promise<SiteSettings> {
  const [s] = await sql<SiteSettings[]>`select signup_mode as "signupMode", default_role as "defaultRole" from site_settings`;
  return s ?? { signupMode: "approval", defaultRole: "member" };
}

export async function saveSiteSettings(sql: Sql, who: Who, next: Partial<SiteSettings>) {
  const cur = await siteSettings(sql);
  const s = { ...cur, ...next };
  await sql`
    insert into site_settings (id, signup_mode, default_role, updated_by, updated_at) values (true, ${s.signupMode}, ${s.defaultRole}, ${who.actorId}, now())
    on conflict (id) do update set signup_mode = excluded.signup_mode, default_role = excluded.default_role, updated_by = excluded.updated_by, updated_at = now()`;
  const changed = Object.fromEntries(Object.entries(next).filter(([k, v]) => cur[k as keyof SiteSettings] !== v));
  if (Object.keys(changed).length) await audit(sql, { actorId: who.actorId, ip: who.ip, action: "settings.changed", detail: { from: cur, to: s } });
  return s;
}

// ---------- audit log ----------

export async function auditLog(sql: Sql, opts: { before?: number; limit?: number; userId?: string } = {}) {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const rows = await sql<
    { id: number; at: Date; action: string; detail: Record<string, unknown>; ip: string | null; actor: string | null; actorId: string | null; target: string | null; targetId: string | null }[]
  >`
    select a.id, a.at, a.action, a.detail, a.ip, a.actor_id as "actorId", a.target_user_id as "targetId",
      coalesce(nullif(x.display_name, ''), x.email) as actor, coalesce(nullif(t.display_name, ''), t.email) as target
    from audit_log a left join users x on x.id = a.actor_id left join users t on t.id = a.target_user_id
    where (${opts.before ?? null}::bigint is null or a.id < ${opts.before ?? null})
      and (${opts.userId ?? null}::uuid is null or a.target_user_id = ${opts.userId ?? null} or a.actor_id = ${opts.userId ?? null})
    order by a.id desc limit ${limit + 1}`;
  return { entries: rows.slice(0, limit), more: rows.length > limit };
}

// ---------- telling admins ----------

/** A push to every admin on the channels they set up for printer alerts (Bark, browser). Never throws. */
export async function notifyAdmins(sql: Sql, secretKey: string, baseUrl: string, a: { title: string; body: string; key: string }, path: string) {
  const admins = await sql<{ id: string }[]>`select id from users where role = 'admin' and status = 'active'`;
  for (const { id } of admins) await notifyUser(sql, secretKey, baseUrl, id, a, path);
}

/** Tell one person, by Bark and browser notification, whichever they've turned on. Never throws. */
export async function notifyUser(sql: Sql, secretKey: string, baseUrl: string, userId: string, a: { title: string; body: string; key: string }, path: string) {
  const link = new URL(path, baseUrl).toString();
  try {
    const s = await alertSettings(sql, secretKey, userId);
    if (s.barkUrl) await sendBark(s.barkUrl, { ...a, kind: "finished" }, link).catch((e) => console.warn("[notify] Bark:", (e as Error).message));
    await sendWeb(sql, secretKey, baseUrl, userId, a, link).catch((e) => console.warn("[notify] browser:", (e as Error).message));
  } catch (e) {
    console.warn("[notify]", (e as Error).message);
  }
}
