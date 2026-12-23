import { randomBytes } from "node:crypto";
import type { Sql } from "../db/index.ts";
import { hashToken, missingTwoFactor } from "./sessions.ts";

/**
 * Personal API tokens (PARSEC-T-12.1): for scripts and for Claude through the MCP endpoint. A token is the user, through
 * the same project roles; 'read' tokens only read. Shown once when made, stored as a hash, revocable.
 */

export type Scope = "read" | "write";
export const TOKEN_PREFIX = "pst_";

export interface TokenRow {
  id: number;
  name: string;
  prefix: string;
  scope: Scope;
  createdAt: Date;
  lastUsedAt: Date | null;
  /** What it was last used by, as that program calls itself. Only in your own list. */
  lastAgent?: string | null;
  expiresAt: Date | null;
}

export class TokenError extends Error {}

/** A new token. The security rules' longest lifetime (PARSEC-T-34.4) holds: asked for longer, or for no end, it's that. */
export async function createToken(sql: Sql, userId: string, input: { name: string; scope: Scope; days?: number | null }): Promise<TokenRow & { token: string }> {
  const [{ n, max }] = await sql<{ n: number; max: number | null }[]>`
    select (select count(*)::int from api_tokens where user_id = ${userId} and revoked_at is null) as n, (select token_max_days from site_settings limit 1) as max`;
  if (n >= 20) throw new TokenError("20 tokens at most; revoke one first");
  const token = TOKEN_PREFIX + randomBytes(30).toString("base64url");
  const days = max ? Math.min(input.days ?? max, max) : input.days;
  const expires = days ? new Date(Date.now() + days * 86_400_000) : null;
  const [row] = await sql<TokenRow[]>`
    insert into api_tokens (user_id, name, prefix, token_hash, scope, expires_at)
    values (${userId}, ${input.name}, ${token.slice(0, 10)}, ${hashToken(token)}, ${input.scope}, ${expires})
    returning id, name, prefix, scope, created_at as "createdAt", last_used_at as "lastUsedAt", expires_at as "expiresAt"`;
  return { ...row, token };
}

export async function listTokens(sql: Sql, userId: string): Promise<TokenRow[]> {
  return sql<TokenRow[]>`
    select id, name, prefix, scope, created_at as "createdAt", last_used_at as "lastUsedAt", expires_at as "expiresAt", last_agent as "lastAgent"
    from api_tokens where user_id = ${userId} and revoked_at is null order by created_at desc`;
}

/** Revoke one token: the user's own (`userId`), or anyone's for an admin (no `userId`). Its name, or null. */
export async function revokeToken(sql: Sql, userId: string | null, id: number): Promise<{ name: string; userId: string } | null> {
  const [r] = await sql<{ name: string; user_id: string }[]>`
    update api_tokens set revoked_at = now() where id = ${id} and (${userId}::uuid is null or user_id = ${userId}) and revoked_at is null returning name, user_id`;
  return r ? { name: r.name, userId: r.user_id } : null;
}

/** Every live token, with whose it is (PARSEC-T-34.3). */
export async function allTokens(sql: Sql) {
  return sql<(TokenRow & { userId: string; email: string; owner: string })[]>`
    select t.id, t.name, t.prefix, t.scope, t.created_at as "createdAt", t.last_used_at as "lastUsedAt", t.expires_at as "expiresAt",
      t.user_id as "userId", u.email, coalesce(nullif(u.display_name, ''), u.email) as owner
    from api_tokens t join users u on u.id = t.user_id
    where t.revoked_at is null and (t.expires_at is null or t.expires_at > now()) order by t.last_used_at desc nulls last, t.created_at desc limit 1000`;
}

export async function revokeAllTokens(sql: Sql): Promise<number> {
  return (await sql`update api_tokens set revoked_at = now() where revoked_at is null`).count;
}

export interface ResolvedToken {
  id: number;
  userId: string;
  scope: Scope;
  name: string;
  permissions: string[];
  twoFactorDue: Date | null;
}

/**
 * The user and scope behind a bearer token, or null. Notes the use at most once a minute. A token older than the
 * security rules allow stops, whatever it was made with.
 */
export async function resolveToken(sql: Sql, token: string, agent: string | null = null): Promise<ResolvedToken | null> {
  if (!token.startsWith(TOKEN_PREFIX) || token.length > 100) return null;
  const [t] = await sql<{ id: number; user_id: string; scope: Scope; name: string; last_used_at: Date | null; perms: string[]; missing: boolean; from: Date | null }[]>`
    select t.id, t.user_id, t.scope, t.name, t.last_used_at, x.perms, (${sql.unsafe(missingTwoFactor)} and not exists (select 1 from identities i where i.user_id = u.id)) as missing,
      st.require_2fa_from as "from"
    from api_tokens t join users u on u.id = t.user_id left join credentials c on c.user_id = u.id
    cross join (select * from site_settings limit 1) st cross join lateral (select user_permissions(u.id) as perms) x
    where t.token_hash = ${hashToken(token)} and t.revoked_at is null and (t.expires_at is null or t.expires_at > now()) and u.status = 'active'
      and (st.token_max_days is null or t.created_at > now() - make_interval(days => st.token_max_days))`;
  if (!t) return null;
  if (!t.last_used_at || Date.now() - t.last_used_at.getTime() > 60_000) await sql`update api_tokens set last_used_at = now(), last_agent = ${agent?.slice(0, 120) ?? null} where id = ${t.id}`;
  return { id: t.id, userId: t.user_id, scope: t.scope, name: t.name, permissions: t.perms, twoFactorDue: t.missing ? (t.from ?? new Date(0)) : null };
}
