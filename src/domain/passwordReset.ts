import { randomBytes } from "node:crypto";
import { hashPassword } from "../auth/passwords.ts";
import { passwordProblem } from "./security.ts";
import { audit } from "../auth/rbac.ts";
import { revokeAllForUser } from "../auth/sessions.ts";
import type { Sql } from "../db/index.ts";
import { Forbidden, hashToken, NotFound } from "./projects.ts";
import { settleHelp } from "./signinHelp.ts";

/**
 * Password reset links (PARSEC-T-18.6). Parsec sends no email, so "Forgot your password?" asks an admin
 * (signinHelp.ts), who makes a link for the person and passes it on. The link sets a new password once, then every session the
 * person had ends and their sign-in throttle is cleared. Their role, status, two-factor and API tokens are untouched.
 */

export const RESET_DAYS = 3;
export const MIN_PASSWORD = 12;

interface Who {
  actorId: string;
  ip?: string | null;
}

/** A fresh link for `userId`. Any older unused link for them stops working. */
export async function createResetLink(sql: Sql, who: Who, userId: string): Promise<{ token: string; expiresAt: Date }> {
  const [u] = await sql<{ email: string; status: string }[]>`select email, status from users where id = ${userId}`;
  if (!u) throw new NotFound("no such account");
  if (u.status === "disabled") throw new Forbidden("turn their account back on first");
  const token = randomBytes(24).toString("base64url");
  const expiresAt = await sql.begin(async (tx) => {
    await tx`update password_resets set revoked_at = now() where user_id = ${userId} and used_at is null and revoked_at is null`;
    const [row] = await tx<{ expires_at: Date }[]>`
      insert into password_resets (token_hash, user_id, created_by, expires_at)
      values (${hashToken(token)}, ${userId}, ${who.actorId}, now() + make_interval(days => ${RESET_DAYS}))
      returning expires_at`;
    return row.expires_at;
  });
  await settleHelp(sql, userId, who.actorId, "password");
  await audit(sql, { actorId: who.actorId, ip: who.ip, action: "user.reset_link_made", targetUserId: userId, detail: { email: u.email, expiresAt } });
  return { token, expiresAt };
}

export interface ResetView {
  email: string;
  displayName: string;
  madeBy: string;
  expiresAt: Date;
}

/** What a working link is for, or null when it's used, replaced, expired, or the account is off. */
export async function findResetLink(sql: Sql, token: string): Promise<ResetView | null> {
  const [r] = await sql<ResetView[]>`
    select u.email, u.display_name as "displayName", coalesce(nullif(a.display_name, ''), a.email, 'an admin') as "madeBy", r.expires_at as "expiresAt"
    from password_resets r join users u on u.id = r.user_id left join users a on a.id = r.created_by
    where r.token_hash = ${hashToken(token)} and r.used_at is null and r.revoked_at is null and r.expires_at > now() and u.status <> 'disabled'`;
  return r ?? null;
}

/** Set the new password and use the link up. Returns the account's email, for the sign-in page. */
export async function redeemResetLink(sql: Sql, pepper: string, token: string, password: string, ip?: string | null): Promise<{ email: string }> {
  const problem = await passwordProblem(sql, password);
  if (problem) throw new Forbidden(problem);
  // Hash first: it's slow, and the row lock below shouldn't wait on it.
  const passwordHash = await hashPassword(password, pepper);
  const done = await sql.begin(async (tx) => {
    const [r] = await tx<{ id: string; user_id: string; email: string }[]>`
      select r.id, r.user_id, u.email from password_resets r join users u on u.id = r.user_id
      where r.token_hash = ${hashToken(token)} and r.used_at is null and r.revoked_at is null and r.expires_at > now() and u.status <> 'disabled'
      for update of r`;
    if (!r) throw new NotFound("this reset link has been used, replaced or has expired; ask an admin for a new one");
    await tx`
      insert into credentials (user_id, password_hash) values (${r.user_id}, ${passwordHash})
      on conflict (user_id) do update set password_hash = excluded.password_hash, password_updated_at = now()`;
    await tx`update password_resets set used_at = now() where id = ${r.id}`;
    await tx`update users set failed_signins = 0, locked_until = null where id = ${r.user_id}`;
    await revokeAllForUser(tx as unknown as Sql, r.user_id);
    // Earlier wrong guesses shouldn't slow the first sign-in with the new password.
    await tx`delete from auth_throttle where scope = 'account' and key = ${r.email}`;
    return r;
  });
  await audit(sql, { actorId: done.user_id, ip, action: "user.password_reset", targetUserId: done.user_id, detail: { email: done.email } });
  return { email: done.email };
}
