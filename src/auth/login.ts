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
}

export async function login({ sql, secretKey, pepper }: AuthDeps, input: LoginInput): Promise<LoginOutcome> {
  const email = input.email.trim().toLowerCase();
  const keys = { account: email, ip: input.ip };

  const decision = await throttle.check(sql, keys);
  if (!decision.allowed) return { kind: "throttled", retryAfterMs: decision.retryAfterMs };

  const [user] = await sql<CredRow[]>`
    select u.id, u.email, c.password_hash, c.totp_secret, c.totp_confirmed_at, c.totp_last_step
    from users u left join credentials c on c.user_id = u.id where u.email = ${email}`;
  if (!user || user.password_hash === null) {
    await verifyPassword(await decoy(pepper), input.password, pepper);
    await throttle.recordFailure(sql, keys);
    return { kind: "rejected" };
  }
  if (!(await verifyPassword(user.password_hash, input.password, pepper))) {
    await throttle.recordFailure(sql, keys);
    return { kind: "rejected" };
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
  const session = await sessions.issue(sql, user.id, "password", { ip: input.ip, userAgent: input.userAgent });
  return { kind: "session", token: session.token, userId: user.id };
}

/** Begin TOTP enrolment: a secret, stored encrypted but not in force until a code proves it. */
export async function beginTotpEnrolment({ sql, secretKey }: AuthDeps, userId: string): Promise<{ secret: string; uri: string }> {
  const [user] = await sql<{ email: string }[]>`select email from users where id = ${userId}`;
  const secret = generateSecret();
  await sql`update credentials set totp_secret = ${encryptSecret(secret, secretKey)}, totp_confirmed_at = null where user_id = ${userId}`;
  return { secret, uri: provisioningUri(secret, user.email) };
}

/** Confirm enrolment. Until this succeeds, TOTP is not in force and cannot lock the owner out. */
export async function confirmTotpEnrolment({ sql, secretKey }: AuthDeps, userId: string, code: string): Promise<boolean> {
  const [row] = await sql<{ email: string; totp_secret: string | null }[]>`
    select u.email, c.totp_secret from users u join credentials c on c.user_id = u.id where u.id = ${userId}`;
  if (!row?.totp_secret) return false;
  const result = verifyCode(decryptSecret(row.totp_secret, secretKey), code, row.email, null);
  if (!result.valid) return false;
  await sql`update credentials set totp_confirmed_at = now(), totp_last_step = ${result.step ?? 0} where user_id = ${userId}`;
  return true;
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
    const [admin] = await tx`select 1 from users where is_admin`;
    if (admin) return;
    await tx`update users set is_admin = true, can_create_projects = true where id = ${userId}`;
    await tx`insert into project_members (project_id, user_id, role)
      select p.id, ${userId}, 'owner' from projects p where not exists (select 1 from project_members m where m.project_id = p.id and m.role = 'owner')
      on conflict (project_id, user_id) do update set role = 'owner'`;
    await tx`update printers set owner_id = ${userId} where owner_id is null`;
  });
}

export class SignUpError extends Error {}

/** A new account from an invite (the route checks the invite first). Refuses an email that already has one. */
export async function signUp({ sql, pepper }: AuthDeps, input: { email: string; password: string; displayName?: string }): Promise<string> {
  const e = input.email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new SignUpError("that doesn't look like an email address");
  const passwordHash = await hashPassword(input.password, pepper);
  const [user] = await sql<{ id: string }[]>`
    insert into users (email, display_name) values (${e}, ${input.displayName?.trim() ?? ""}) on conflict (email) do nothing returning id`;
  if (!user) throw new SignUpError("there's already an account with that email; sign in, then open the invite link again");
  await sql`insert into credentials (user_id, password_hash) values (${user.id}, ${passwordHash})`;
  return user.id;
}
