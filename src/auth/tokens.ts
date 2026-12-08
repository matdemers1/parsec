import { randomBytes } from "node:crypto";
import type { Sql } from "../db/index.ts";
import { hashToken } from "./sessions.ts";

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
  expiresAt: Date | null;
}

export async function createToken(sql: Sql, userId: string, input: { name: string; scope: Scope; days?: number | null }): Promise<TokenRow & { token: string }> {
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from api_tokens where user_id = ${userId} and revoked_at is null`;
  if (n >= 20) throw new Error("20 tokens at most; revoke one first");
  const token = TOKEN_PREFIX + randomBytes(30).toString("base64url");
  const expires = input.days ? new Date(Date.now() + input.days * 86_400_000) : null;
  const [row] = await sql<TokenRow[]>`
    insert into api_tokens (user_id, name, prefix, token_hash, scope, expires_at)
    values (${userId}, ${input.name}, ${token.slice(0, 10)}, ${hashToken(token)}, ${input.scope}, ${expires})
    returning id, name, prefix, scope, created_at as "createdAt", last_used_at as "lastUsedAt", expires_at as "expiresAt"`;
  return { ...row, token };
}

export async function listTokens(sql: Sql, userId: string): Promise<TokenRow[]> {
  return sql<TokenRow[]>`
    select id, name, prefix, scope, created_at as "createdAt", last_used_at as "lastUsedAt", expires_at as "expiresAt"
    from api_tokens where user_id = ${userId} and revoked_at is null order by created_at desc`;
}

export async function revokeToken(sql: Sql, userId: string, id: number): Promise<boolean> {
  const r = await sql`update api_tokens set revoked_at = now() where id = ${id} and user_id = ${userId} and revoked_at is null`;
  return r.count > 0;
}

/** The user and scope behind a bearer token, or null. Notes the use at most once a minute. */
export async function resolveToken(sql: Sql, token: string): Promise<{ id: number; userId: string; scope: Scope } | null> {
  if (!token.startsWith(TOKEN_PREFIX) || token.length > 100) return null;
  const [t] = await sql<{ id: number; user_id: string; scope: Scope; last_used_at: Date | null }[]>`
    select t.id, t.user_id, t.scope, t.last_used_at from api_tokens t join users u on u.id = t.user_id
    where t.token_hash = ${hashToken(token)} and t.revoked_at is null and (t.expires_at is null or t.expires_at > now()) and u.status = 'active'`;
  if (!t) return null;
  if (!t.last_used_at || Date.now() - t.last_used_at.getTime() > 60_000) await sql`update api_tokens set last_used_at = now() where id = ${t.id}`;
  return { id: t.id, userId: t.user_id, scope: t.scope };
}
