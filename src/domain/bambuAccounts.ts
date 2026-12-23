import { audit } from "../auth/rbac.ts";
import { decryptSecret, encryptSecret } from "../auth/totp.ts";
import type { Sql } from "../db/index.ts";
import { logger } from "../obs/log.ts";
import * as bambu from "../bambu/cloud.ts";
import { BambuError, type Region, type Tokens } from "../bambu/cloud.ts";
import { notifyUser } from "./alerts.ts";
import { diag } from "./diag.ts";
import { BRAND } from "../brand.ts";

/**
 * Linking a person's Bambu account to Parsec (PARSEC-T-21.3). Sign-in can take two requests (password, then an
 * emailed or authenticator code), so the step in between is held here for 15 minutes, in memory: a restart just
 * means starting again. The password is passed straight to Bambu and never kept, not even here.
 */

const log = logger("bambu");
const PENDING_MS = 15 * 60_000;

interface Pending {
  region: Region;
  email: string;
  step: "code" | "tfa";
  tfaKey?: string;
  at: number;
}
const pending = new Map<string, Pending>();

function pendingFor(userId: string): Pending | null {
  const p = pending.get(userId);
  if (!p) return null;
  if (Date.now() - p.at > PENDING_MS) {
    pending.delete(userId);
    return null;
  }
  return p;
}

export type SignInStep = { next: "linked"; account: AccountView } | { next: "code"; email: string } | { next: "tfa"; email: string };

export interface AccountView {
  linked: true;
  id: number;
  email: string;
  region: Region;
  /** The cloud MQTT username, u_<uid>. */
  mqttUser: string | null;
  status: "linked" | "needs_signin" | "error";
  lastError: string | null;
  linkedAt: Date;
  expiresAt: Date | null;
  lastCheckedAt: Date | null;
}

type Row = {
  id: number;
  user_id: string;
  region: Region;
  email: string;
  bambu_uid: string | null;
  access_token: string;
  status: AccountView["status"];
  last_error: string | null;
  linked_at: Date;
  expires_at: Date | null;
  last_checked_at: Date | null;
  expiry_warned_at: Date | null;
};

const view = (r: Row): AccountView => ({
  linked: true,
  id: r.id,
  email: r.email,
  region: r.region,
  mqttUser: r.bambu_uid ? `u_${r.bambu_uid}` : null,
  status: r.status,
  lastError: r.last_error,
  linkedAt: r.linked_at,
  expiresAt: r.expires_at,
  lastCheckedAt: r.last_checked_at,
});

export async function accountRow(sql: Sql, userId: string): Promise<Row | null> {
  const [r] = await sql<Row[]>`select * from bambu_accounts where user_id = ${userId}`;
  return r ?? null;
}

/** What the Account page shows: the linked account, or a sign-in waiting for its code. */
export async function accountState(sql: Sql, userId: string) {
  const r = await accountRow(sql, userId);
  const p = pendingFor(userId);
  return { account: r ? view(r) : null, pending: p ? { step: p.step, email: p.email, region: p.region } : null };
}

/** Step 1. No password: Bambu emails a code. */
export async function startSignIn(sql: Sql, secretKey: string, userId: string, input: { email: string; password?: string; region: Region; captcha?: bambu.CaptchaSolution }): Promise<SignInStep> {
  const email = input.email.trim();
  pending.delete(userId);
  if (!input.password) {
    await bambu.sendEmailCode(input.region, email);
    pending.set(userId, { region: input.region, email, step: "code", at: Date.now() });
    void diag(sql, "bambu.signin.code_sent", { message: "asked Bambu to email a sign-in code", detail: { region: input.region } });
    return { next: "code", email };
  }
  const r = await bambu.passwordSignIn(input.region, email, input.password, input.captcha);
  if (r.kind === "token") return { next: "linked", account: await saveAccount(sql, secretKey, userId, input.region, email, r.tokens) };
  if (r.kind === "code") {
    // Bambu wants a code on top of the password; it doesn't always send one by itself.
    await bambu.sendEmailCode(input.region, email);
    pending.set(userId, { region: input.region, email, step: "code", at: Date.now() });
    void diag(sql, "bambu.signin.code_sent", { message: "password accepted; Bambu wants an emailed code", detail: { region: input.region } });
    return { next: "code", email };
  }
  pending.set(userId, { region: input.region, email, step: "tfa", tfaKey: r.tfaKey, at: Date.now() });
  void diag(sql, "bambu.signin.tfa", { message: "password accepted; Bambu wants an authenticator code", detail: { region: input.region } });
  return { next: "tfa", email };
}

export class NoPendingSignIn extends Error {
  constructor() {
    super("that sign-in timed out; start again");
  }
}

/** Step 2: the emailed code, or the authenticator code, whichever step 1 asked for. */
export async function finishSignIn(sql: Sql, secretKey: string, userId: string, code: string, captcha?: bambu.CaptchaSolution): Promise<AccountView> {
  const p = pendingFor(userId);
  if (!p) throw new NoPendingSignIn();
  const clean = code.replace(/\s+/g, "");
  let tokens: Tokens;
  try {
    tokens = p.step === "tfa" ? await bambu.tfaSignIn(p.region, p.tfaKey!, clean) : await bambu.codeSignIn(p.region, p.email, clean, captcha);
  } catch (e) {
    // An expired emailed code: send a fresh one so the next try can work.
    if (e instanceof BambuError && e.kind === "code_expired" && p.step === "code") {
      await bambu.sendEmailCode(p.region, p.email).catch(() => {});
      p.at = Date.now();
    }
    throw e;
  }
  pending.delete(userId);
  return saveAccount(sql, secretKey, userId, p.region, p.email, tokens);
}

/** The authenticator step failed for want of Bambu's cookie: fall back to an emailed code. */
export async function resendCode(sql: Sql, userId: string): Promise<{ email: string }> {
  const p = pendingFor(userId);
  if (!p) throw new NoPendingSignIn();
  await bambu.sendEmailCode(p.region, p.email);
  pending.set(userId, { region: p.region, email: p.email, step: "code", at: Date.now() });
  void diag(sql, "bambu.signin.code_sent", { message: "sent a new sign-in code", detail: { region: p.region } });
  return { email: p.email };
}

export const cancelSignIn = (userId: string) => void pending.delete(userId);

/**
 * Link by pasting a Bambu access token (PARSEC-T-21.9). No password and no robot check: the person gets a token from
 * a real Bambu client (where Bambu's captcha works natively) and Parsec only checks it works. This is the reliable
 * path — Bambu's login captcha can't be passed from a server (see T-21.8). The token is sealed like any sign-in.
 */
export async function linkWithToken(sql: Sql, secretKey: string, userId: string, input: { token: string; email: string; region: Region }): Promise<AccountView> {
  const token = input.token.trim().replace(/^Bearer\s+/i, "");
  let uid: string;
  try {
    uid = await bambu.userId(input.region, token);
  } catch (e) {
    if (e instanceof BambuError && e.kind === "unauthorized")
      throw new BambuError("unauthorized", "Bambu didn't accept that token. Copy it again from bambulab.com — make sure it's the whole value and hasn't expired.", e.status);
    throw e;
  }
  pending.delete(userId);
  return saveAccount(sql, secretKey, userId, input.region, input.email.trim(), bambu.tokensFrom({ accessToken: token }), uid);
}

async function saveAccount(sql: Sql, secretKey: string, userId: string, region: Region, email: string, tokens: Tokens, knownUid?: string): Promise<AccountView> {
  // Which Bambu account this is; a failure here still links, and the check job tries again later.
  let uid: string | null = knownUid ?? null;
  let note: string | null = null;
  if (uid === null) {
    try {
      uid = await bambu.userId(region, tokens.accessToken);
    } catch (e) {
      note = `signed in, but couldn't read the account id yet: ${(e as Error).message}`;
      log.warn({ err: e }, "couldn't read the Bambu uid after sign-in");
    }
  }
  const before = await accountRow(sql, userId);
  const [r] = await sql<Row[]>`
    insert into bambu_accounts (user_id, region, email, bambu_uid, access_token, refresh_token, expires_at, status, last_error, last_checked_at, expiry_warned_at)
    values (${userId}, ${region}, ${email}, ${uid}, ${encryptSecret(tokens.accessToken, secretKey)},
      ${tokens.refreshToken ? encryptSecret(tokens.refreshToken, secretKey) : null}, ${tokens.expiresAt}, 'linked', ${note}, now(), null)
    on conflict (user_id) do update set region = excluded.region, email = excluded.email, bambu_uid = coalesce(excluded.bambu_uid, bambu_accounts.bambu_uid),
      access_token = excluded.access_token, refresh_token = excluded.refresh_token, expires_at = excluded.expires_at, status = 'linked',
      last_error = excluded.last_error, last_checked_at = now(), expiry_warned_at = null, updated_at = now(),
      linked_at = case when bambu_accounts.email = excluded.email then bambu_accounts.linked_at else now() end
    returning *`;
  await audit(sql, { actorId: userId, action: before ? "bambu.relinked" : "bambu.linked", targetUserId: userId, detail: { region, bambuUid: uid } });
  void diag(sql, "bambu.signin.ok", { bambuAccountId: r.id, message: before ? "signed in to Bambu again" : "linked a Bambu account", detail: { region, uid, expiresAt: tokens.expiresAt } });
  return view(r);
}

export async function unlink(sql: Sql, userId: string, actorId: string, ip?: string | null): Promise<boolean> {
  // Its printers stop being watched through the cloud; their LAN settings, if any, are still there to switch back to.
  await sql`update printers set connection = 'none' where connection = 'cloud' and id in (
    select c.printer_id from printer_cloud c join bambu_accounts a on a.id = c.bambu_account_id where a.user_id = ${userId})`;
  const [r] = await sql<{ id: number }[]>`delete from bambu_accounts where user_id = ${userId} returning id`;
  pending.delete(userId);
  if (!r) return false;
  await audit(sql, { actorId, action: "bambu.unlinked", targetUserId: userId, ip, detail: { by: actorId === userId ? "self" : "admin" } });
  void diag(sql, "bambu.unlinked", { userId, message: actorId === userId ? "unlinked their Bambu account" : "an admin unlinked this Bambu account" });
  return true;
}

/** The access token, for the cloud connection (T-21.4). Null unless the account is linked. */
export function accessToken(r: Pick<Row, "access_token" | "status">, secretKey: string): string | null {
  if (r.status !== "linked") return null;
  try {
    return decryptSecret(r.access_token, secretKey);
  } catch {
    return null;
  }
}

/** Bambu refused the stored token: stop using it until the person signs in again. */
export async function markNeedsSignIn(sql: Sql, accountId: number, why: string) {
  const [r] = await sql<{ user_id: string }[]>`
    update bambu_accounts set status = 'needs_signin', last_error = ${why}, last_checked_at = now(), updated_at = now() where id = ${accountId} returning user_id`;
  if (r) void diag(sql, "bambu.token.rejected", { level: "warn", userId: r.user_id, bambuAccountId: accountId, requestId: null, message: why });
}

/**
 * Check every linked account still works (Bambu's cheapest call), every 6 hours. A refused token marks the account
 * "needs sign-in" and tells its owner; a token within a week of expiring tells them once to sign in again ahead of it.
 * Network trouble and Bambu's firewall don't count against the account.
 */
export async function checkAccounts(sql: Sql, secretKey: string, baseUrl: string, now = new Date()) {
  // Not for turned-off accounts (PARSEC-T-21.6): nobody to tell, and nothing to watch.
  const rows = await sql<Row[]>`select a.* from bambu_accounts a join users u on u.id = a.user_id where a.status = 'linked' and u.status = 'active'`;
  for (const r of rows) {
    const token = accessToken(r, secretKey);
    if (!token) {
      await markNeedsSignIn(sql, r.id, `${BRAND.name} couldn't read the stored token`);
      continue;
    }
    try {
      const uid = await bambu.userId(r.region, token);
      await sql`update bambu_accounts set last_checked_at = now(), last_error = null, bambu_uid = coalesce(bambu_uid, ${uid}) where id = ${r.id}`;
    } catch (e) {
      if (e instanceof BambuError && e.kind === "unauthorized") {
        await markNeedsSignIn(sql, r.id, `Bambu no longer accepts ${BRAND.name}'s sign-in`);
        await notifyUser(sql, { secretKey, baseUrl }, r.user_id, { title: "Sign in to Bambu again", body: `${BRAND.name}'s link to your Bambu account stopped working, so your cloud printers aren't being watched.`, key: `bambu-signin:${r.id}` }, "/account#bambu");
        continue;
      }
      await sql`update bambu_accounts set last_error = ${(e as Error).message}, last_checked_at = now() where id = ${r.id}`;
      void diag(sql, "bambu.check.failed", { level: "warn", userId: r.user_id, bambuAccountId: r.id, requestId: null, message: (e as Error).message, detail: { kind: (e as BambuError).kind } });
      continue;
    }
    if (r.expires_at && r.expires_at.getTime() - now.getTime() < 7 * 86_400_000 && !r.expiry_warned_at) {
      await sql`update bambu_accounts set expiry_warned_at = now() where id = ${r.id}`;
      await notifyUser(sql, { secretKey, baseUrl }, r.user_id, { title: "Bambu sign-in expires soon", body: `${BRAND.name}'s sign-in to your Bambu account ends ${r.expires_at.toDateString()}. Sign in again in Settings to keep your printers watched.`, key: `bambu-expiry:${r.id}` }, "/account#bambu");
      void diag(sql, "bambu.token.expiring", { userId: r.user_id, bambuAccountId: r.id, requestId: null, message: `expires ${r.expires_at.toISOString()}` });
    }
  }
}

export function startAccountChecks(sql: Sql, secretKey: string, baseUrl: string) {
  const run = () => void checkAccounts(sql, secretKey, baseUrl).catch((e) => log.warn({ err: e }, "Bambu account check failed"));
  setTimeout(run, 60_000).unref();
  return setInterval(run, 6 * 3_600_000).unref();
}

/** For Admin → People: link status per person, never tokens. */
export async function accountsForAdmin(sql: Sql) {
  return sql<{ userId: string; email: string; region: Region; status: AccountView["status"]; lastCheckedAt: Date | null; expiresAt: Date | null }[]>`
    select user_id as "userId", email, region, status, last_checked_at as "lastCheckedAt", expires_at as "expiresAt" from bambu_accounts`;
}
