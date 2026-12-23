import { createHash, randomBytes } from "node:crypto";
import type { Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { Sql } from "../db/index.ts";

/**
 * Session cookies, ported from Kurō (which ported them from Foreman). The cookie carries a random value; the
 * database stores only its SHA-256, so a leaked row is not a usable cookie. Sessions live in a table rather
 * than a sealed cookie because signing out has to end a session now.
 */

/** `__Host-` forbids a Domain attribute and requires Secure and Path=/: no sibling subdomain of dormice.ai can set it. */
export const COOKIE_NAME = "__Host-parsec_session";
/** Plain-HTTP local development, where `__Host-` is not permitted. */
export const INSECURE_COOKIE_NAME = "parsec_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Refresh the expiry at most this often, so an active session does not write on every request. */
const SLIDING_REFRESH_MS = 60 * 60 * 1000;

export type AuthMethod = "password" | "oidc";

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function cookieName(secure: boolean): string {
  return secure ? COOKIE_NAME : INSECURE_COOKIE_NAME;
}

export async function issue(
  sql: Sql,
  userId: string,
  method: AuthMethod,
  meta: { ip?: string; userAgent?: string; idTokenSub?: string } = {},
): Promise<{ id: string; token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  const [row] = await sql<{ id: string }[]>`
    insert into sessions (user_id, token_hash, method, ip, user_agent, id_token_sub, expires_at)
    values (${userId}, ${hashToken(token)}, ${method}, ${meta.ip ?? null}, ${meta.userAgent?.slice(0, 512) ?? null}, ${meta.idTokenSub ?? null}, ${expiresAt})
    returning id`;
  return { id: row.id, token, expiresAt };
}

export interface ResolvedSession {
  sessionId: string;
  userId: string;
  method: AuthMethod;
  /** What the account may do (PARSEC-P-35). */
  permissions: string[];
  /** Two-factor the security rules ask of this account and it hasn't set up (PARSEC-T-34.4): due when, or null. */
  twoFactorDue: Date | null;
}

/**
 * Whether the security rules ask this account for two-factor and it has none: SQL over `users u`, `credentials c`,
 * `site_settings st` and its permissions `perms`. A D3 Auth session is two-factor's business at D3 Auth, so only
 * password sign-ins count; an account with no password can only sign in through D3 Auth.
 */
export const missingTwoFactor = `(st.require_2fa = 'everyone' or (st.require_2fa = 'admins' and exists (select 1 from unnest(perms) p where p like 'admin.%')))
  and c.password_hash is not null and c.totp_confirmed_at is null`;

/**
 * Resolve a token to a live session, or null. Expired, revoked, idle too long or older than the security rules allow
 * (PARSEC-T-34.3, T-34.4) all mean null.
 */
export async function resolve(sql: Sql, token: string): Promise<ResolvedSession | null> {
  const [s] = await sql<{ id: string; user_id: string; method: AuthMethod; last_seen_at: Date; perms: string[]; missing: boolean; from: Date | null; idle: number; max_days: number | null }[]>`
    select s.id, s.user_id, s.method, s.last_seen_at, x.perms, (s.method = 'password' and ${sql.unsafe(missingTwoFactor)}) as missing, st.require_2fa_from as "from",
      st.idle_minutes as idle, st.session_max_days as max_days
    from sessions s join users u on u.id = s.user_id left join credentials c on c.user_id = u.id
    cross join (select * from site_settings limit 1) st cross join lateral (select user_permissions(u.id) as perms) x
    where s.token_hash = ${hashToken(token)} and u.status = 'active' and s.revoked_at is null and s.expires_at > now()
      and s.last_seen_at > now() - make_interval(mins => st.idle_minutes)
      and (st.session_max_days is null or s.created_at > now() - make_interval(days => st.session_max_days))`;
  if (!s) return null;
  // Note the use often enough that an idle limit of 15 minutes still works, at most once a minute.
  if (Date.now() - s.last_seen_at.getTime() > Math.max(60_000, Math.min(SLIDING_REFRESH_MS, (s.idle * 60_000) / 4))) {
    await sql`update sessions set last_seen_at = now(), expires_at = least(now() + make_interval(mins => ${s.idle}), created_at + make_interval(days => ${s.max_days ?? 36500})) where id = ${s.id}`;
  }
  return { sessionId: s.id, userId: s.user_id, method: s.method, permissions: s.perms, twoFactorDue: s.missing ? (s.from ?? new Date(0)) : null };
}

export interface SessionRow {
  id: string;
  userId: string;
  method: AuthMethod;
  ip: string | null;
  userAgent: string | null;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
}

/** Live sessions: one person's, or everyone's (PARSEC-T-34.3). */
export async function listSessions(sql: Sql, userId?: string): Promise<(SessionRow & { email: string; name: string; totp: boolean })[]> {
  return sql`
    select s.id, s.user_id as "userId", s.method, s.ip, s.user_agent as "userAgent", s.created_at as "createdAt", s.last_seen_at as "lastSeenAt", s.expires_at as "expiresAt",
      u.email, coalesce(nullif(u.display_name, ''), u.email) as name, c.totp_confirmed_at is not null as totp
    from sessions s join users u on u.id = s.user_id left join credentials c on c.user_id = u.id cross join (select * from site_settings limit 1) st
    where s.revoked_at is null and s.expires_at > now() and u.status = 'active'
      and s.last_seen_at > now() - make_interval(mins => st.idle_minutes)
      and (st.session_max_days is null or s.created_at > now() - make_interval(days => st.session_max_days))
      and (${userId ?? null}::uuid is null or s.user_id = ${userId ?? null})
    order by s.last_seen_at desc limit 500`;
}

export async function revoke(sql: Sql, sessionId: string, userId?: string): Promise<boolean> {
  const r = await sql`update sessions set revoked_at = now() where id = ${sessionId} and revoked_at is null and (${userId ?? null}::uuid is null or user_id = ${userId ?? null})`;
  return r.count > 0;
}

/** End every session but one (signing everyone else out, or your own other devices). */
export async function revokeAllBut(sql: Sql, keep: string, userId?: string): Promise<number> {
  const r = await sql`update sessions set revoked_at = now() where revoked_at is null and id <> ${keep} and (${userId ?? null}::uuid is null or user_id = ${userId ?? null})`;
  return r.count;
}

/** Every session for a user — what a password change ends. */
export async function revokeAllForUser(sql: Sql, userId: string): Promise<number> {
  const r = await sql`update sessions set revoked_at = now() where user_id = ${userId} and revoked_at is null`;
  return r.count;
}

export function readSessionCookie(c: Context, secure: boolean): string | null {
  return getCookie(c, cookieName(secure)) ?? null;
}

export function writeSessionCookie(c: Context, token: string, secure: boolean): void {
  setCookie(c, cookieName(secure), token, {
    httpOnly: true,
    secure,
    // Lax, not Strict: the D3 Auth redirect arrives as a cross-site GET. Lax still blocks cross-site POST.
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  });
}

export function clearSessionCookie(c: Context, secure: boolean): void {
  deleteCookie(c, cookieName(secure), { path: "/", secure });
}
