import type { Sql } from "../db/index.ts";

/**
 * The security rules an admin sets (PARSEC-T-34.4). Each is enforced on the server: two-factor in sessions.resolve and
 * the route guard, password length wherever a password is set, session length in sessions.resolve, token lifetime in
 * tokens.ts, lockout in login.ts. The defaults are how Parsec worked before they existed.
 */
export interface SecuritySettings {
  /** Who must sign in with two-factor: nobody, people with any admin permission, or everyone with a password. */
  require2fa: "off" | "admins" | "everyone";
  /** Until then it's asked for, not required. */
  require2faFrom: Date | null;
  passwordMin: number;
  /** Signed out after this long without using it. */
  idleMinutes: number;
  /** Signed out this long after signing in; null: never, while it's used. */
  sessionMaxDays: number | null;
  /** API tokens stop this long after they're made; null: when their owner says. */
  tokenMaxDays: number | null;
  /** Wrong passwords in a row that lock an account's sign-in; null: they only slow it down. */
  lockoutAfter: number | null;
  lockoutMinutes: number;
  /** How long the audit log keeps entries; null: for good. */
  auditDays: number | null;
}

export const SECURITY_DEFAULTS: SecuritySettings = {
  require2fa: "off",
  require2faFrom: null,
  passwordMin: 12,
  idleMinutes: 30 * 24 * 60,
  sessionMaxDays: null,
  tokenMaxDays: null,
  lockoutAfter: null,
  lockoutMinutes: 15,
  auditDays: null,
};

export async function securitySettings(sql: Sql): Promise<SecuritySettings> {
  const [s] = await sql<SecuritySettings[]>`
    select require_2fa as "require2fa", require_2fa_from as "require2faFrom", password_min as "passwordMin", idle_minutes as "idleMinutes",
      session_max_days as "sessionMaxDays", token_max_days as "tokenMaxDays", lockout_after as "lockoutAfter", lockout_minutes as "lockoutMinutes",
      audit_days as "auditDays"
    from site_settings limit 1`;
  return s ?? SECURITY_DEFAULTS;
}

/** Saves what's given; returns before and after, for the audit log. */
export async function saveSecuritySettings(sql: Sql, actorId: string, next: Partial<SecuritySettings>): Promise<{ from: SecuritySettings; to: SecuritySettings }> {
  const from = await securitySettings(sql);
  const to = { ...from, ...next };
  await sql`
    update site_settings set require_2fa = ${to.require2fa}, require_2fa_from = ${to.require2fa === "off" ? null : to.require2faFrom},
      password_min = ${to.passwordMin}, idle_minutes = ${to.idleMinutes}, session_max_days = ${to.sessionMaxDays}, token_max_days = ${to.tokenMaxDays},
      lockout_after = ${to.lockoutAfter}, lockout_minutes = ${to.lockoutMinutes}, audit_days = ${to.auditDays}, updated_by = ${actorId}, updated_at = now()`;
  return { from, to: await securitySettings(sql) };
}

/** What's wrong with a new password under the rules, or null. */
export async function passwordProblem(sql: Sql, password: string, _email?: string): Promise<string | null> {
  const { passwordMin } = await securitySettings(sql);
  if (password.length < passwordMin) return `the password needs at least ${passwordMin} characters`;
  if (password.length > 1024) return "the password is too long";
  return null;
}

/** Only the server's own upkeep may take entries out of the audit log; this is it (PARSEC-T-34.2). */
export async function pruneAuditLog(sql: Sql): Promise<number> {
  const { auditDays } = await securitySettings(sql);
  if (!auditDays) return 0;
  return sql.begin(async (tx) => {
    await tx`select set_config('parsec.audit_upkeep', 'on', true)`;
    await tx`update admin_alerts set audit_id = null where audit_id in (select id from audit_log where at < now() - make_interval(days => ${auditDays}))`;
    const r = await tx`delete from audit_log where at < now() - make_interval(days => ${auditDays})`;
    return r.count;
  });
}
