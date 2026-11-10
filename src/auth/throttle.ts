import type { Sql } from "../db/index.ts";

/**
 * Throttle **before** the hash, per account and per IP (ported from Kurō/Foreman).
 *
 * Argon2id is deliberately expensive, which makes an unthrottled login endpoint a CPU amplifier. The delay
 * therefore has to be decided before any hashing happens. It delays with doubling and **never locks out**:
 * Parsec has one owner, and a lockout is a self-inflicted outage.
 */

export const BASE_DELAY_MS = 500;
export const MAX_DELAY_MS = 30_000;
/** Failures before any delay applies at all — a typo should not be punished. */
export const FREE_ATTEMPTS = 3;
/** A quiet period long enough that yesterday's fumbles do not slow today's login. */
export const DECAY_MS = 15 * 60 * 1000;

export type Scope = "account" | "ip";
export interface Keys {
  account: string;
  ip: string;
}

export function delayFor(failures: number): number {
  if (failures <= FREE_ATTEMPTS) return 0;
  return Math.min(BASE_DELAY_MS * 2 ** (failures - FREE_ATTEMPTS - 1), MAX_DELAY_MS);
}

/** Check both scopes. The stricter one wins, and nothing is hashed until this says yes. */
export async function check(sql: Sql, keys: Keys, now = new Date()): Promise<{ allowed: boolean; retryAfterMs: number }> {
  const rows = await sql<{ next_allowed_at: Date }[]>`
    select next_allowed_at from auth_throttle
    where (scope = 'account' and key = ${keys.account}) or (scope = 'ip' and key = ${keys.ip})`;
  let worst = 0;
  for (const r of rows) worst = Math.max(worst, r.next_allowed_at.getTime() - now.getTime());
  return worst > 0 ? { allowed: false, retryAfterMs: worst } : { allowed: true, retryAfterMs: 0 };
}

/** Record a failure in both scopes and lengthen the next delay. */
export async function recordFailure(sql: Sql, keys: Keys, now = new Date()): Promise<void> {
  for (const [scope, key] of [["account", keys.account], ["ip", keys.ip]] as const) {
    const [existing] = await sql<{ failures: number; last_failure_at: Date }[]>`
      select failures, last_failure_at from auth_throttle where scope = ${scope} and key = ${key}`;
    // Failures decay: a long quiet gap starts the count again rather than compounding forever.
    const stale = existing !== undefined && now.getTime() - existing.last_failure_at.getTime() > DECAY_MS;
    const failures = existing === undefined || stale ? 1 : existing.failures + 1;
    const nextAllowedAt = new Date(now.getTime() + delayFor(failures));
    await sql`
      insert into auth_throttle (scope, key, failures, next_allowed_at, last_failure_at)
      values (${scope}, ${key}, ${failures}, ${nextAllowedAt}, ${now})
      on conflict (scope, key) do update set failures = excluded.failures, next_allowed_at = excluded.next_allowed_at, last_failure_at = excluded.last_failure_at`;
  }
}

/** Clear both scopes after a success. */
export async function clear(sql: Sql, keys: Keys): Promise<void> {
  await sql`delete from auth_throttle where (scope = 'account' and key = ${keys.account}) or (scope = 'ip' and key = ${keys.ip})`;
}
