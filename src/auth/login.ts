import type { Sql } from "../db/index.ts";
import { hashPassword, needsRehash, verifyPassword } from "./passwords.ts";
import * as sessions from "./sessions.ts";
import * as throttle from "./throttle.ts";
import { decryptSecret, encryptSecret, generateSecret, provisioningUri, verifyCode } from "./totp.ts";

/**
 * The app-native login path, ported from Kurō (GL-001). It must keep working when D3 Auth is unreachable, which
 * is why nothing in this file imports anything OIDC. The order is deliberate: **throttle, then hash**.
 */

export interface AuthDeps {
  sql: Sql;
  secretKey: string;
  pepper: string;
}

export type LoginOutcome =
  | { kind: "session"; token: string; userId: string }
  | { kind: "totp_required"; userId: string }
  | { kind: "rejected" }
  /** The password was right, but an admin hasn't let the account in yet, or has shut it (PARSEC-P-18). */
  | { kind: "pending" }
  | { kind: "disabled" }
  /** Too many wrong passwords in a row, when the security rules lock accounts (PARSEC-T-34.4). Said only to the right password. */
  | { kind: "locked"; until: Date }
  | { kind: "throttled"; retryAfterMs: number };

export interface LoginInput {
  email: string;
  password: string;
  totpCode?: string;
  ip: string;
  userAgent?: string;
}

/** Verified when no account matches, so a missing account and a wrong password take the same time. */
let decoyHash: Promise<string> | null = null;
function decoy(pepper: string): Promise<string> {
  decoyHash ??= hashPassword(`decoy:${String(Math.random())}`, pepper);
  return decoyHash;
}

interface CredRow {
  id: string;
  email: string;
  password_hash: string | null;
  totp_secret: string | null;
  totp_confirmed_at: Date | null;
  totp_last_step: number | null;
  status: "pending" | "active" | "disabled";
  locked_until: Date | null;
}

/** A wrong password for an account that exists: counted, and the account locked when the rules say so. */
async function wrongPassword(sql: Sql, userId: string): Promise<{ lockedUntil: Date } | null> {
  const [u] = await sql<{ n: number; locked: boolean }[]>`
    update users set failed_signins = failed_signins + 1 where id = ${userId} returning failed_signins as n, coalesce(locked_until > now(), false) as locked`;
  const [rule] = await sql<{ after: number | null; minutes: number }[]>`select lockout_after as after, lockout_minutes as minutes from site_settings limit 1`;
  if (!u || u.locked || !rule?.after || u.n < rule.after) return null;
  const [r] = await sql<{ until: Date }[]>`
    update users set locked_until = now() + make_interval(mins => ${rule.minutes}), failed_signins = 0 where id = ${userId} returning locked_until as until`;
  return { lockedUntil: r.until };
}

/** Called when a wrong password locks an account; the sign-in route logs it and tells admins. */
export type OnLocked = (userId: string, email: string, until: Date) => void;

export async function login({ sql, secretKey, pepper }: AuthDeps, input: LoginInput, onLocked?: OnLocked): Promise<LoginOutcome> {
  const email = input.email.trim().toLowerCase();
  const keys = { account: email, ip: input.ip };

  const decision = await throttle.check(sql, keys);
  if (!decision.allowed) return { kind: "throttled", retryAfterMs: decision.retryAfterMs };

  const [user] = await sql<CredRow[]>`
    select u.id, u.email, u.status, u.locked_until, c.password_hash, c.totp_secret, c.totp_confirmed_at, c.totp_last_step
    from users u left join credentials c on c.user_id = u.id where u.email = ${email}`;
  if (!user || user.password_hash === null) {
    await verifyPassword(await decoy(pepper), input.password, pepper);
    await throttle.recordFailure(sql, keys);
    return { kind: "rejected" };
  }
  if (!(await verifyPassword(user.password_hash, input.password, pepper))) {
    await throttle.recordFailure(sql, keys);
    const locked = await wrongPassword(sql, user.id);
    if (locked) onLocked?.(user.id, user.email, locked.lockedUntil);
    return { kind: "rejected" };
  }
  if (user.locked_until && user.locked_until.getTime() > Date.now()) return { kind: "locked", until: user.locked_until };
  // Only after the right password, so a status never says whether an email has an account.
  if (user.status !== "active") {
    await throttle.clear(sql, keys);
    return { kind: user.status };
  }
  if (needsRehash(user.password_hash)) {
    await sql`update credentials set password_hash = ${await hashPassword(input.password, pepper)} where user_id = ${user.id}`;
  }

  if (user.totp_secret !== null && user.totp_confirmed_at !== null) {
    if (!input.totpCode) return { kind: "totp_required", userId: user.id };
    const result = verifyCode(decryptSecret(user.totp_secret, secretKey), input.totpCode, email, user.totp_last_step);
    if (!result.valid) {
      await throttle.recordFailure(sql, keys);
      return { kind: "rejected" };
    }
    // Burn the step so the same code cannot be replayed inside its window.
    await sql`update credentials set totp_last_step = ${result.step ?? 0} where user_id = ${user.id}`;
  }

  await throttle.clear(sql, keys);
  await sql`update users set failed_signins = 0, locked_until = null where id = ${user.id} and (failed_signins > 0 or locked_until is not null)`;
  const session = await sessions.issue(sql, user.id, "password", { ip: input.ip, userAgent: input.userAgent });
  return { kind: "session", token: session.token, userId: user.id };
}

/**
 * Begin TOTP enrolment: a new secret waits, sealed, until a code proves it. An authenticator already set up stays in
 * force meanwhile, so someone holding only a session can't switch two-factor off by starting again (PARSEC-T-34.4).
 */
export async function beginTotpEnrolment({ sql, secretKey }: AuthDeps, userId: string): Promise<{ secret: string; uri: string }> {
  const [user] = await sql<{ email: string }[]>`select email from users where id = ${userId}`;
  const secret = generateSecret();
  await sql`update credentials set totp_pending = ${encryptSecret(secret, secretKey)} where user_id = ${userId}`;
  return { secret, uri: provisioningUri(secret, user.email) };
}

/** Confirm enrolment: the waiting secret replaces the old one. Until this succeeds, nothing changes. */
export async function confirmTotpEnrolment({ sql, secretKey }: AuthDeps, userId: string, code: string): Promise<boolean> {
  const [row] = await sql<{ email: string; pending: string | null }[]>`
    select u.email, c.totp_pending as pending from users u join credentials c on c.user_id = u.id where u.id = ${userId}`;
  if (!row?.pending) return false;
  const result = verifyCode(decryptSecret(row.pending, secretKey), code, row.email, null);
  if (!result.valid) return false;
  await sql`update credentials set totp_secret = totp_pending, totp_pending = null, totp_confirmed_at = now(), totp_last_step = ${result.step ?? 0} where user_id = ${userId}`;
  return true;
}

/** Take someone's two-factor away (an admin, or the CLI), when they've lost their authenticator. */
export async function resetTotp(sql: Sql, userId: string): Promise<boolean> {
  const r = await sql`update credentials set totp_secret = null, totp_pending = null, totp_confirmed_at = null, totp_last_step = null where user_id = ${userId} and (totp_secret is not null or totp_pending is not null)`;
  return r.count > 0;
}

/**
 * Create an account or reset its password (the CLI's `owner`, and a password change). Every existing session ends: a
 * change is also a revocation. The first account on a fresh install becomes the admin and owns what has no owner yet.
 */
export async function upsertOwner({ sql, pepper }: AuthDeps, email: string, password: string, displayName = ""): Promise<string> {
  const e = email.trim().toLowerCase();
  const passwordHash = await hashPassword(password, pepper);
  const [user] = await sql<{ id: string }[]>`
    insert into users (email, display_name) values (${e}, ${displayName})
    on conflict (email) do update set display_name = case when excluded.display_name = '' then users.display_name else excluded.display_name end
    returning id`;
  await sql`
    insert into credentials (user_id, password_hash) values (${user.id}, ${passwordHash})
    on conflict (user_id) do update set password_hash = excluded.password_hash, password_updated_at = now()`;
  await adoptIfFirst(sql, user.id);
  await sessions.revokeAllForUser(sql, user.id);
  return user.id;
}

/** On a fresh install the first account is the admin: it owns the v1 build and the printers created with it. */
export async function adoptIfFirst(sql: Sql, userId: string) {
  await sql.begin(async (tx) => {
    const [admin] = await tx`select 1 from users where role = 'admin' and status = 'active'`;
    if (admin) return;
    await tx`update users set role = 'admin', status = 'active' where id = ${userId}`;
    await tx`insert into project_members (project_id, user_id, role)
      select p.id, ${userId}, 'owner' from projects p where not exists (select 1 from project_members m where m.project_id = p.id and m.role = 'owner')
      on conflict (project_id, user_id) do update set role = 'owner'`;
    await tx`update printers set owner_id = ${userId} where owner_id is null`;
  });
}

export class SignUpError extends Error {}

export const validEmail = (e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);

/**
 * A new account. From an invite (the route checks the invite first) it's active at once; a request without one waits
 * as 'pending' until an admin approves it. Refuses an email that already has an account.
 */
export async function signUp(
  { sql, pepper }: AuthDeps,
  input: { email: string; password: string; displayName?: string; pending?: boolean; note?: string },
): Promise<string> {
  const e = input.email.trim().toLowerCase();
  if (!validEmail(e)) throw new SignUpError("that doesn't look like an email address");
  const passwordHash = await hashPassword(input.password, pepper);
  const [user] = await sql<{ id: string }[]>`
    insert into users (email, display_name, status, signup_note)
    values (${e}, ${input.displayName?.trim() ?? ""}, ${input.pending ? "pending" : "active"}, ${input.note?.trim() ?? ""})
    on conflict (email) do nothing returning id`;
  if (!user) throw new SignUpError("there's already an account with that email; sign in, then open the invite link again");
  await sql`insert into credentials (user_id, password_hash) values (${user.id}, ${passwordHash})`;
  return user.id;
}
