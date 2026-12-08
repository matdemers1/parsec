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
}

/** Resolve a token to a live session, or null. Expired and revoked both mean null. */
export async function resolve(sql: Sql, token: string): Promise<ResolvedSession | null> {
  const [s] = await sql<{ id: string; user_id: string; method: AuthMethod; revoked_at: Date | null; expires_at: Date; last_seen_at: Date }[]>`
    select s.id, s.user_id, s.method, s.revoked_at, s.expires_at, s.last_seen_at from sessions s join users u on u.id = s.user_id
    where s.token_hash = ${hashToken(token)} and u.status = 'active'`;
  if (!s || s.revoked_at !== null || s.expires_at.getTime() <= Date.now()) return null;
  if (Date.now() - s.last_seen_at.getTime() > SLIDING_REFRESH_MS) {
    await sql`update sessions set last_seen_at = now(), expires_at = ${new Date(Date.now() + SESSION_TTL_MS)} where id = ${s.id}`;
  }
  return { sessionId: s.id, userId: s.user_id, method: s.method };
}

export async function revoke(sql: Sql, sessionId: string): Promise<void> {
  await sql`update sessions set revoked_at = now() where id = ${sessionId} and revoked_at is null`;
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
