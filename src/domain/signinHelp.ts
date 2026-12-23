import { audit } from "../auth/rbac.ts";
import type { Sql } from "../db/index.ts";
import { NotFound } from "./projects.ts";

/**
 * Asking an admin for a way back in (PARSEC-T-46.2): a new password, or their authenticator removed when the phone is
 * lost. Parsec sends no email, so this is what "Forgot your password?" does. Admins find it in their To do.
 */
export type HelpKind = "password" | "phone";

/**
 * Note the request when the address has a working account with a password. Returns nothing about whether it did, and the
 * route answers before this runs, so neither the answer nor its speed says who has an account.
 */
export async function askForHelp(sql: Sql, email: string, kind: HelpKind, ip?: string | null): Promise<void> {
  const [u] = await sql<{ id: string }[]>`
    select u.id from users u join credentials c on c.user_id = u.id
    where u.email = ${email.trim().toLowerCase()} and u.status = 'active' and c.password_hash is not null
      and (${kind} = 'password' or c.totp_confirmed_at is not null)`;
  if (!u) return;
  const [made] = await sql<{ id: number }[]>`
    insert into signin_help (user_id, kind) values (${u.id}, ${kind})
    on conflict (user_id, kind) where settled_at is null do nothing returning id`;
  // Asking again while one waits says nothing new, so it isn't logged or sent again.
  if (made) await audit(sql, { actorId: null, ip, action: "signin.help_asked", targetUserId: u.id, detail: { kind } });
}

export interface HelpRequest {
  id: number;
  userId: string;
  name: string;
  email: string;
  kind: HelpKind;
  askedAt: Date;
}

export const openHelp = (sql: Sql) => sql<HelpRequest[]>`
  select h.id::int, h.user_id as "userId", coalesce(nullif(u.display_name, ''), u.email) as name, u.email, h.kind, h.asked_at as "askedAt"
  from signin_help h join users u on u.id = h.user_id where h.settled_at is null order by h.asked_at`;

/** Close what someone has open: `by` is the admin who saw to it, or null when they got in by themselves. */
export async function settleHelp(sql: Sql, userId: string, by: string | null, kind?: HelpKind): Promise<void> {
  await sql`update signin_help set settled_at = now(), settled_by = ${by} where user_id = ${userId} and settled_at is null ${kind ? sql`and kind = ${kind}` : sql``}`;
}

/** Close one without doing anything about it: not them, or already sorted out. */
export async function dismissHelp(sql: Sql, who: { actorId: string; ip?: string | null }, id: number): Promise<void> {
  const [h] = await sql<{ user_id: string; kind: HelpKind }[]>`
    update signin_help set settled_at = now(), settled_by = ${who.actorId} where id = ${id} and settled_at is null returning user_id, kind`;
  if (!h) throw new NotFound("that request is already closed");
  await audit(sql, { actorId: who.actorId, ip: who.ip, action: "signin.help_closed", targetUserId: h.user_id, detail: { kind: h.kind } });
}
