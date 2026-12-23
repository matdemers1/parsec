import type { Sql } from "../db/index.ts";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { assertHolds, audit, BeyondYou, permissionsFor, type SiteRole, type UserStatus } from "../auth/rbac.ts";
import { revokeAllForUser } from "../auth/sessions.ts";
import { config } from "../config.ts";
import { historyDir } from "./printerArchive.ts";
import { AUDIT_ACTIONS, AUDIT_GROUPS, type AuditGroup } from "../shared/auditActions.ts";
import { notifyUser } from "./alerts.ts";
import { Forbidden, NotFound } from "./projects.ts";
import { maskEmail } from "../bambu/cloud.ts";
import { BRAND } from "../brand.ts";

/** The admin panel's people and settings (PARSEC-P-18). Every change is written to the audit log by the caller's id. */

export interface AdminUser {
  id: string;
  email: string;
  displayName: string;
  role: SiteRole;
  roleName: string;
  status: UserStatus;
  /** Groups they're in (PARSEC-T-35.3). */
  groups: { id: number; name: string }[];
  /** Locked after wrong passwords (PARSEC-T-34.4), until when. */
  lockedUntil: Date | null;
  sessions: number;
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
    select u.id, u.email, u.display_name as "displayName", u.role, ro.name as "roleName", u.status, u.signup_note as "signupNote",
      coalesce((select json_agg(json_build_object('id', g.id, 'name', g.name) order by lower(g.name)) from group_members gm join groups g on g.id = gm.group_id where gm.user_id = u.id), '[]') as groups,
      case when u.locked_until > now() then u.locked_until end as "lockedUntil",
      (select count(*)::int from sessions s where s.user_id = u.id and s.revoked_at is null and s.expires_at > now()) as sessions,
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
    join roles ro on ro.id = u.role
    left join credentials c on c.user_id = u.id
    left join users r on r.id = u.reviewed_by
    where ${opts.status ?? null}::text is null or u.status = ${opts.status ?? null}
    order by (u.status = 'pending') desc, u.created_at`;
  for (const r of rows) if (r.bambu) r.bambu.email = maskEmail(r.bambu.email);
  return rows;
}

/** How many people wait on an admin: for an account, or for a way back into theirs. */
export async function pendingCount(sql: Sql): Promise<number> {
  const [r] = await sql<{ n: number }[]>`select (select count(*) from users where status = 'pending')::int + (select count(*) from signin_help where settled_at is null)::int as n`;
  return r.n;
}

async function target(sql: Sql, userId: string) {
  const [u] = await sql<{ id: string; email: string; role: SiteRole; status: UserStatus; name: string }[]>`
    select id, email, role, status, coalesce(nullif(display_name, ''), email) as name from users where id = ${userId}`;
  if (!u) throw new NotFound("no such account");
  return u;
}

/**
 * Nobody acts on an account that can do more than they can (PARSEC-T-35.2): a support role that may make reset links
 * can't make one for an admin. What a pending or turned-off account's role would give counts too.
 */
export async function assertOver(sql: Sql, actorId: string, userId: string) {
  if (actorId === userId) return;
  const [r] = await sql<{ p: string[] }[]>`
    select coalesce(array_agg(distinct p), '{}') as p from (
      select unnest(ro.permissions) as p from users u join roles ro on ro.id = u.role where u.id = ${userId}
      union select unnest(ro.permissions) from group_members gm join groups g on g.id = gm.group_id join roles ro on ro.id = g.role_id where gm.user_id = ${userId}
    ) x`;
  const mine = await permissionsFor(sql, actorId);
  if (r.p.some((p) => !mine.has(p as never))) throw new BeyondYou("this account can do things yours can't; ask an admin who can do everything it can");
}

async function roleById(sql: Sql, id: string) {
  const [r] = await sql<{ id: string; name: string; permissions: string[] }[]>`select id, name, permissions from roles where id = ${id}`;
  if (!r) throw new NotFound(`there's no role called ${id}`);
  return r;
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
  const r = await roleById(sql, role);
  if (r.permissions.some((p) => p.startsWith("admin."))) throw new Forbidden("let them in with a role without admin permissions; you can change it afterward");
  await assertHolds(sql, who.actorId, r.permissions, `the ${r.name} role`);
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
  const r = await roleById(sql, role);
  await assertHolds(sql, who.actorId, r.permissions, `the ${r.name} role`);
  await assertOver(sql, who.actorId, userId);
  if (u.role === "admin") await keepAnAdmin(sql, userId);
  await sql`update users set role = ${role} where id = ${userId}`;
  await audit(sql, { actorId: who.actorId, ip: who.ip, action: "user.role_changed", targetUserId: userId, detail: { email: u.email, from: u.role, to: role } });
}

/** Disabling ends every session and revokes every API token: a re-enabled account signs in again and makes new tokens. */
export async function setDisabled(sql: Sql, who: Who, userId: string, disabled: boolean) {
  const u = await target(sql, userId);
  if (u.status === "pending") throw new Forbidden("approve or decline the request instead");
  if (disabled === (u.status === "disabled")) return;
  await assertOver(sql, who.actorId, userId);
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
  await assertOver(sql, who.actorId, userId);
  const n = await revokeAllForUser(sql, userId);
  await audit(sql, { actorId: who.actorId, ip: who.ip, action: "user.signed_out", targetUserId: userId, detail: { email: u.email, sessions: n } });
  return n;
}

// ---------- settings ----------

export interface SiteSettings {
  signupMode: "approval" | "closed";
  defaultRole: SiteRole;
}

export async function siteSettings(sql: Sql): Promise<SiteSettings> {
  const [s] = await sql<SiteSettings[]>`select signup_mode as "signupMode", default_role as "defaultRole" from site_settings`;
  return s ?? { signupMode: "approval", defaultRole: "member" };
}

export async function saveSiteSettings(sql: Sql, who: Who, next: Partial<SiteSettings>) {
  const cur = await siteSettings(sql);
  if (next.defaultRole) {
    const r = await roleById(sql, next.defaultRole);
    if (r.permissions.some((p) => p.startsWith("admin."))) throw new Forbidden("new accounts can't start with admin permissions; pick a role without them");
  }
  const s = { ...cur, ...next };
  await sql`
    insert into site_settings (id, signup_mode, default_role, updated_by, updated_at) values (true, ${s.signupMode}, ${s.defaultRole}, ${who.actorId}, now())
    on conflict (id) do update set signup_mode = excluded.signup_mode, default_role = excluded.default_role, updated_by = excluded.updated_by, updated_at = now()`;
  const changed = Object.fromEntries(Object.entries(next).filter(([k, v]) => cur[k as keyof SiteSettings] !== v));
  if (Object.keys(changed).length) await audit(sql, { actorId: who.actorId, ip: who.ip, action: "settings.changed", detail: { from: cur, to: s } });
  return s;
}

// ---------- audit log (PARSEC-T-34.2) ----------

export interface AuditFilter {
  before?: number;
  limit?: number;
  /** By or about this person. */
  userId?: string;
  /** Done by this person. */
  actorId?: string;
  action?: string;
  group?: AuditGroup;
  projectId?: number;
  printerId?: number;
  tokenId?: number;
  from?: Date;
  to?: Date;
  /** Words to find in what it says, who did it or what to. */
  q?: string;
  id?: number;
}

export interface AuditEntry {
  id: number;
  at: Date;
  action: string;
  detail: Record<string, unknown>;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  actor: string | null;
  actorId: string | null;
  actorEmail: string | null;
  target: string | null;
  targetId: string | null;
  object: string | null;
  projectId: number | null;
  project: string | null;
  projectSlug: string | null;
  printerId: number | null;
  printer: string | null;
  tokenId: number | null;
  token: string | null;
}

function auditWhere(sql: Sql, f: AuditFilter) {
  const actions = f.group ? Object.entries(AUDIT_ACTIONS).filter(([, v]) => v.group === f.group).map(([k]) => k) : null;
  const like = f.q ? `%${f.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
  return sql`
    (${f.before ?? null}::bigint is null or a.id < ${f.before ?? null})
    and (${f.id ?? null}::bigint is null or a.id = ${f.id ?? null})
    and (${f.userId ?? null}::uuid is null or a.target_user_id = ${f.userId ?? null} or a.actor_id = ${f.userId ?? null})
    and (${f.actorId ?? null}::uuid is null or a.actor_id = ${f.actorId ?? null})
    and (${f.action ?? null}::text is null or a.action = ${f.action ?? null})
    and (${actions}::text[] is null or a.action = any(${actions}::text[]))
    and (${f.projectId ?? null}::int is null or a.project_id = ${f.projectId ?? null})
    and (${f.printerId ?? null}::int is null or a.printer_id = ${f.printerId ?? null})
    and (${f.tokenId ?? null}::int is null or a.token_id = ${f.tokenId ?? null})
    and (${f.from ?? null}::timestamptz is null or a.at >= ${f.from ?? null})
    and (${f.to ?? null}::timestamptz is null or a.at < ${f.to ?? null})
    and (${like}::text is null or a.action ilike ${like} or a.detail::text ilike ${like} or a.object ilike ${like} or x.email ilike ${like}
      or x.display_name ilike ${like} or t.email ilike ${like} or t.display_name ilike ${like} or a.ip ilike ${like})`;
}

const AUDIT_COLUMNS = (sql: Sql) => sql`
  a.id, a.at, a.action, a.detail, a.ip, a.user_agent as "userAgent", a.request_id as "requestId", a.actor_id as "actorId", a.target_user_id as "targetId",
  coalesce(nullif(x.display_name, ''), x.email) as actor, x.email as "actorEmail", coalesce(nullif(t.display_name, ''), t.email) as target,
  a.object, a.project_id as "projectId", pj.name as project, pj.slug as "projectSlug", a.printer_id as "printerId", pr.name as printer,
  a.token_id as "tokenId", tk.name as token`;
const AUDIT_FROM = (sql: Sql) => sql`
  audit_log a left join users x on x.id = a.actor_id left join users t on t.id = a.target_user_id
  left join projects pj on pj.id = a.project_id left join printers pr on pr.id = a.printer_id left join api_tokens tk on tk.id = a.token_id`;

export async function auditLog(sql: Sql, f: AuditFilter = {}) {
  const limit = Math.min(Math.max(f.limit ?? 50, 1), 200);
  const rows = await sql<AuditEntry[]>`select ${AUDIT_COLUMNS(sql)} from ${AUDIT_FROM(sql)} where ${auditWhere(sql, f)} order by a.id desc limit ${limit + 1}`;
  // How many there are in all, with the first page only: turning a page needn't count them again.
  if (f.before) return { entries: rows.slice(0, limit), more: rows.length > limit };
  const [{ total }] = await sql<{ total: number }[]>`select count(*)::int as total from ${AUDIT_FROM(sql)} where ${auditWhere(sql, f)}`;
  const [{ oldest }] = await sql<{ oldest: Date | null }[]>`select min(at) as oldest from audit_log`;
  return { entries: rows.slice(0, limit), more: rows.length > limit, total, oldest };
}

/** Everything that matches, oldest first, in pages, for an export. */
export async function* auditRows(sql: Sql, f: AuditFilter = {}, max = 100_000): AsyncGenerator<AuditEntry> {
  let n = 0;
  let before: number | undefined = f.before;
  for (;;) {
    const page = await sql<AuditEntry[]>`select ${AUDIT_COLUMNS(sql)} from ${AUDIT_FROM(sql)} where ${auditWhere(sql, { ...f, before })} order by a.id desc limit 1000`;
    for (const r of page) {
      yield r;
      if (++n >= max) return;
    }
    if (page.length < 1000) return;
    before = page[page.length - 1].id;
  }
}

/** What the filters offer: the people, projects and printers that appear in the log, and every kind of entry. */
export async function auditFilters(sql: Sql) {
  const people = await sql<{ id: string; name: string }[]>`
    select u.id, coalesce(nullif(u.display_name, ''), u.email) as name from users u
    where exists (select 1 from audit_log a where a.actor_id = u.id or a.target_user_id = u.id) order by lower(coalesce(nullif(u.display_name, ''), u.email))`;
  const projects = await sql<{ id: number; name: string }[]>`select p.id, p.name from projects p where exists (select 1 from audit_log a where a.project_id = p.id) order by lower(p.name)`;
  const printers = await sql<{ id: number; name: string }[]>`select p.id, p.name from printers p where exists (select 1 from audit_log a where a.printer_id = p.id) order by lower(p.name)`;
  return {
    people,
    projects,
    printers,
    groups: Object.entries(AUDIT_GROUPS).map(([id, label]) => ({ id, label })),
    actions: Object.entries(AUDIT_ACTIONS).map(([id, a]) => ({ id, group: a.group, text: a.text })),
  };
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\n\r]/.test(s) || /^[=+\-@\t]/.test(s) ? `"${(/^[=+\-@\t]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s;
};
export const AUDIT_CSV_HEADER = ["id", "at", "action", "who", "who_email", "about", "object", "project", "printer", "token", "ip", "user_agent", "request_id", "detail"];
export const auditCsvLine = (e: AuditEntry) =>
  [e.id, e.at, e.action, e.actor, e.actorEmail, e.target, e.object, e.project, e.printer, e.token, e.ip, e.userAgent, e.requestId, e.detail].map(csvCell).join(",");

// ---------- people (PARSEC-T-34.6) ----------

export async function setDisplayName(sql: Sql, who: Who, userId: string, name: string) {
  const u = await target(sql, userId);
  await assertOver(sql, who.actorId, userId);
  const [r] = await sql<{ display_name: string }[]>`select display_name from users where id = ${userId}`;
  if (r.display_name === name.trim()) return;
  await sql`update users set display_name = ${name.trim()} where id = ${userId}`;
  await audit(sql, { ...who, action: "user.renamed", targetUserId: userId, detail: { email: u.email, from: r.display_name, to: name.trim() } });
}

export async function unlockAccount(sql: Sql, who: Who, userId: string) {
  const u = await target(sql, userId);
  await sql`update users set locked_until = null, failed_signins = 0 where id = ${userId}`;
  await audit(sql, { ...who, action: "auth.unlocked", targetUserId: userId, detail: { email: u.email } });
}

/** The people table as a file: who has an account, what they may do and when they were last here. Never requests. */
export function peopleCsv(users: AdminUser[]): string {
  const head = ["name", "email", "status", "role", "groups", "two_step", "d3_auth", "projects", "printers", "signed_in", "tokens", "joined", "last_seen"];
  const rows = users
    .filter((u) => u.status !== "pending")
    .map((u) => [u.displayName, u.email, u.status === "disabled" ? "off" : "on", u.roleName, u.groups.map((g) => g.name).join("; "), u.totp ? "on" : "off", u.d3Auth ? "yes" : "no", u.projects, u.printers, u.sessions, u.tokens, u.createdAt, u.lastSeenAt]);
  return [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
}

/** Every open invite link, for any project or to the site (PARSEC-T-34.6). */
export async function openInvites(sql: Sql) {
  return sql<{ id: string; projectId: number | null; project: string | null; projectRole: string | null; siteRole: string | null; siteRoleName: string | null; note: string; by: string; createdAt: Date; expiresAt: Date }[]>`
    select i.id, i.project_id as "projectId", p.name as project, i.role as "projectRole", coalesce(i.site_role, case when i.can_create_projects then 'maker' end) as "siteRole",
      r.name as "siteRoleName", i.note, coalesce(nullif(u.display_name, ''), u.email) as by, i.created_at as "createdAt", i.expires_at as "expiresAt"
    from invites i join users u on u.id = i.created_by left join projects p on p.id = i.project_id
    left join roles r on r.id = coalesce(i.site_role, case when i.can_create_projects then 'maker' end)
    where i.used_at is null and i.expires_at > now() order by i.created_at desc`;
}

export async function revokeAnyInvite(sql: Sql, who: Who, id: string) {
  const [r] = await sql<{ project_id: number | null }[]>`update invites set expires_at = now() where id = ${id} and used_at is null and expires_at > now() returning project_id`;
  if (!r) throw new NotFound("no such invite, or it's been used");
  await audit(sql, { ...who, action: "invite.revoked", projectId: r.project_id, detail: { invite: id } });
}

/** What someone owns that would go with their account, for offboarding (PARSEC-T-34.6, T-36.5). */
export async function holdings(sql: Sql, userId: string) {
  await target(sql, userId);
  const projects = await sql<{ id: number; slug: string; name: string; others: number }[]>`
    select p.id, p.slug, p.name, (select count(*)::int from project_members o where o.project_id = p.id and o.user_id <> ${userId}) as others
    from projects p join project_members m on m.project_id = p.id and m.user_id = ${userId} and m.role = 'owner'
    where not p.runout and not exists (select 1 from project_members o where o.project_id = p.id and o.role = 'owner' and o.user_id <> ${userId}) order by p.name`;
  const [n] = await sql<{ printers: number; libraries: number; kits: number; spools: number; filaments: number; relays: number; tokens: number; sessions: number; common: number }[]>`
    select (select count(*)::int from printers where owner_id = ${userId}) as printers,
      (select count(*)::int from libraries where owner_id = ${userId}) as libraries,
      (select count(*)::int from kits where owner_id = ${userId}) as kits,
      (select count(*)::int from spools where owner_id = ${userId}) as spools,
      (select count(*)::int from filaments where owner_id = ${userId}) as filaments,
      (select count(*)::int from relays where owner_id = ${userId} and revoked_at is null) as relays,
      (select count(*)::int from api_tokens where user_id = ${userId} and revoked_at is null) as tokens,
      (select count(*)::int from sessions where user_id = ${userId} and revoked_at is null and expires_at > now()) as sessions,
      (select count(*)::int from runout_items where owner_id = ${userId}) as common`;
  const printers = await sql<{ id: number; name: string }[]>`select id, name from printers where owner_id = ${userId} order by name`;
  return { projects, printers, counts: n };
}

/**
 * Give everything someone owns to someone else (PARSEC-T-34.6): their projects (they stay a member, at edit),
 * printers, libraries, kits, filament shelf and colours, relays and drop-off links. Common prints stay theirs.
 */
export async function handOver(sql: Sql, who: Who, fromId: string, toId: string) {
  if (fromId === toId) throw new Forbidden("pick someone else to hand them to");
  const from = await target(sql, fromId);
  const to = await target(sql, toId);
  if (to.status !== "active") throw new Forbidden(`${to.email} isn't an active account`);
  await assertOver(sql, who.actorId, fromId);
  const moved = await sql.begin(async (tx) => {
    const projects = await tx<{ project_id: number }[]>`
      select m.project_id from project_members m join projects p on p.id = m.project_id where m.user_id = ${fromId} and m.role = 'owner' and not p.runout`;
    for (const { project_id } of projects) {
      await tx`insert into project_members (project_id, user_id, role) values (${project_id}, ${toId}, 'owner') on conflict (project_id, user_id) do update set role = 'owner'`;
      await tx`update project_members set role = 'edit' where project_id = ${project_id} and user_id = ${fromId}`;
    }
    // A printer code is unique per owner: one that clashes gets a number.
    const printers = await tx<{ id: number; code: string }[]>`select id, code from printers where owner_id = ${fromId}`;
    for (const p of printers) {
      let code = p.code;
      for (let n = 2; (await tx`select 1 from printers where owner_id = ${toId} and code = ${code}`).length; n++) code = `${p.code}-${n}`;
      await tx`update printers set owner_id = ${toId}, code = ${code} where id = ${p.id}`;
      await tx`delete from printer_shares where printer_id = ${p.id} and user_id = ${toId}`;
    }
    await tx`delete from barcodes b where b.owner_id = ${fromId} and exists (select 1 from barcodes o where o.owner_id = ${toId} and o.text = b.text)`;
    const counts: Record<string, number> = { projects: projects.length, printers: printers.length };
    for (const t of ["libraries", "kits", "spools", "spool_orders", "spool_charges", "barcodes", "filaments", "relays"] as const) counts[t] = (await tx.unsafe(`update ${t} set owner_id = $1 where owner_id = $2`, [toId, fromId])).count;
    counts.dropOffLinks = (await tx`update share_links set created_by = ${toId} where created_by = ${fromId}`).count;
    return counts;
  });
  await audit(sql, { ...who, action: "user.handed_over", targetUserId: fromId, detail: { email: from.email, to: to.name, toId, moved } });
  return moved;
}

/**
 * Delete an account for good (PARSEC-T-36.5): its rows go (most with it, the rest set to nobody) and so do the files of
 * what it owned. It must have handed its projects and printers over first, unless `deleteOwned` says they go too. Its
 * email is taken out of the audit log, whose entries stay.
 */
export async function deleteAccount(sql: Sql, who: Who, userId: string, opts: { deleteOwned?: boolean } = {}) {
  const u = await target(sql, userId);
  if (userId === who.actorId) throw new Forbidden("you can't delete your own account here");
  await assertOver(sql, who.actorId, userId);
  if (u.role === "admin" && u.status === "active") await keepAnAdmin(sql, userId);
  const h = await holdings(sql, userId);
  if (!opts.deleteOwned && (h.projects.length || h.printers.length)) throw new Forbidden(`hand over their ${h.projects.length} project${h.projects.length === 1 ? "" : "s"} and ${h.printers.length} printer${h.printers.length === 1 ? "" : "s"} first, or delete those too`);
  const owned = (await sql<{ id: number }[]>`
    select p.id from projects p join project_members m on m.project_id = p.id and m.user_id = ${userId} and m.role = 'owner'
    where not exists (select 1 from project_members o where o.project_id = p.id and o.role = 'owner' and o.user_id <> ${userId})`).map((r) => r.id);
  const printers = (await sql<{ id: number }[]>`select id from printers where owner_id = ${userId}`).map((r) => r.id);
  await sql.begin(async (tx) => {
    // Plates on their printers in other people's projects lose the printer, and are planned again.
    if (printers.length) await tx`update plates set printer_id = null where printer_id = any(${printers}::int[]) and not (project_id = any(${owned}::int[]))`;
    if (owned.length) await tx`delete from projects where id = any(${owned}::int[])`;
    await tx`delete from users where id = ${userId}`;
    await tx`select set_config('parsec.audit_upkeep', 'on', true)`;
    await tx`update audit_log set detail = replace(detail::text, ${JSON.stringify(u.email).slice(1, -1)}, '(deleted account)')::jsonb where detail::text like ${`%${u.email}%`}`;
    if (u.name !== u.email) await tx`update audit_log set object = '(deleted account)' where object = ${u.name}`;
  });
  for (const id of owned) rmSync(join(config.projectsDir, String(id)), { recursive: true, force: true });
  for (const id of printers) {
    const dir = historyDir(config.dataDir, id);
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
  await audit(sql, { ...who, action: "user.deleted", detail: { email: "(deleted account)", projects: owned.length, printers: printers.length } });
  return { projects: owned.length, printers: printers.length };
}

// ---------- telling admins ----------

/** A push to every admin on the channels they set up for printer alerts (Bark, browser). Never throws. */
export async function notifyAdmins(sql: Sql, secretKey: string, baseUrl: string, a: { title: string; body: string; key: string }, path: string) {
  const admins = await sql<{ id: string }[]>`select id from users where status = 'active' and user_can(id, 'admin.users')`;
  for (const { id } of admins) await notifyUser(sql, { secretKey, baseUrl }, id, a, path);
}
