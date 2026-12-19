import { randomBytes } from "node:crypto";
import { createAuthClient, type AuthClient } from "@d3cloudio/auth-client";
import type { Sql } from "../db/index.ts";
import { BRAND } from "../brand.ts";

/**
 * Sign in with D3 Auth — the second of the two login paths (GL-001), ported from Kurō. An identity nobody has linked
 * is refused unless the sign-in started from an invite link, which creates the account (PARSEC-REQ-020). Linking an
 * identity to an existing account happens only from a signed-in session. Discovery failing at boot leaves the
 * client null and every other route untouched.
 */

const TRANSACTION_TTL_MS = 10 * 60 * 1000;
export const TX_COOKIE = "parsec_oidc_tx";

interface PendingSignIn {
  verifier: string;
  state: string;
  nonce: string;
  expiresAt: number;
  linkToUserId?: string;
  invite?: string;
}

export interface CompletedSignIn {
  iss: string;
  sub: string;
  email?: string;
  name?: string;
  idToken: string;
  linkToUserId?: string;
  /** The invite token the sign-in started from, if any. */
  invite?: string;
}

export interface BeginOptions {
  linkToUserId?: string;
  invite?: string;
}

export interface OidcClient {
  issuer: string;
  beginSignIn(opts?: BeginOptions): Promise<{ url: string; tx: string }>;
  completeSignIn(callbackUrl: URL, tx: string, state: string): Promise<CompletedSignIn>;
  endSessionUrl(idToken: string, returnTo: string): Promise<string | null>;
}

export class OidcError extends Error {}

export interface OidcConfig {
  issuer?: string;
  clientId?: string;
  clientSecret?: string;
  baseUrl: string;
}

/** Discover the provider, or return null when unconfigured or unreachable. Never throws. */
export async function createOidcClient(cfg: OidcConfig): Promise<OidcClient | null> {
  if (!cfg.issuer || !cfg.clientId || !cfg.clientSecret) return null;
  const issuer = cfg.issuer;
  let client: AuthClient;
  try {
    client = await createAuthClient({
      issuer,
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
      redirectUri: new URL("/auth/oidc/callback", cfg.baseUrl).toString(),
      scope: "openid profile email",
      ssoMode: "optional",
      ...(issuer.startsWith("http://") ? { allowInsecureHttp: true } : {}),
    });
  } catch (error) {
    console.warn(`[auth] D3 Auth discovery failed (${error instanceof Error ? error.message : String(error)}); the password path is unaffected`);
    return null;
  }

  const pending = new Map<string, PendingSignIn>();
  const sweep = () => {
    const now = Date.now();
    for (const [key, value] of pending) if (value.expiresAt <= now) pending.delete(key);
  };

  return {
    issuer,
    async beginSignIn(opts = {}) {
      sweep();
      const start = await client.beginSignIn();
      const tx = randomBytes(32).toString("base64url");
      pending.set(tx, {
        verifier: start.verifier,
        state: start.state,
        nonce: start.nonce,
        expiresAt: Date.now() + TRANSACTION_TTL_MS,
        ...(opts.linkToUserId ? { linkToUserId: opts.linkToUserId } : {}),
        ...(opts.invite ? { invite: opts.invite } : {}),
      });
      return { url: start.url, tx };
    },
    async completeSignIn(callbackUrl, tx, state) {
      const started = pending.get(tx);
      pending.delete(tx);
      // This browser started it, and it is the sign-in it started — a pasted callback URL is useless.
      if (!started) throw new OidcError("no sign-in is in progress for this browser");
      if (started.expiresAt <= Date.now()) throw new OidcError("the sign-in took too long");
      if (started.state !== state) throw new OidcError("state did not match");
      let session;
      try {
        session = await client.completeSignIn(callbackUrl, { verifier: started.verifier, state: started.state, nonce: started.nonce });
      } catch (error) {
        throw new OidcError(error instanceof Error ? error.message : String(error));
      }
      const email = session.identity.claims["email"];
      const name = session.identity.claims["name"];
      return {
        iss: session.identity.iss,
        sub: session.identity.sub,
        ...(typeof email === "string" ? { email } : {}),
        ...(typeof name === "string" ? { name } : {}),
        idToken: session.idToken,
        ...(started.linkToUserId ? { linkToUserId: started.linkToUserId } : {}),
        ...(started.invite ? { invite: started.invite } : {}),
      };
    },
    async endSessionUrl(idToken, returnTo) {
      try {
        return await client.endSessionUrl({ idToken, returnTo });
      } catch {
        return null;
      }
    },
  };
}

/**
 * Resolve a completed sign-in to an account. **By (iss, sub), never by email** (GL-001): an invite creates a new
 * account for an unknown identity, and refuses if its email already belongs to someone (they link from Settings).
 * The caller redeems the invite.
 */
export async function resolveIdentity(sql: Sql, completed: CompletedSignIn): Promise<string> {
  const claims = sql.json({ email: completed.email ?? null });
  const [existing] = await sql<{ id: string; user_id: string }[]>`select id, user_id from identities where iss = ${completed.iss} and sub = ${completed.sub}`;
  if (existing) {
    await sql`update identities set last_login_at = now(), claims = ${claims} where id = ${existing.id}`;
    return existing.user_id;
  }
  if (completed.linkToUserId) {
    await sql`insert into identities (user_id, iss, sub, last_login_at, claims) values (${completed.linkToUserId}, ${completed.iss}, ${completed.sub}, now(), ${claims})`;
    return completed.linkToUserId;
  }
  if (completed.invite) {
    const email = (completed.email ?? `${completed.sub}@${new URL(completed.iss).hostname}`).toLowerCase();
    const [user] = await sql<{ id: string }[]>`
      insert into users (email, display_name) values (${email}, ${completed.name ?? ""}) on conflict (email) do nothing returning id`;
    if (!user) throw new OidcError(`There's already a ${BRAND.name} account with this email. Sign in with your password, link D3 Auth from Settings, then open the invite again.`);
    await sql`insert into identities (user_id, iss, sub, last_login_at, claims) values (${user.id}, ${completed.iss}, ${completed.sub}, now(), ${claims})`;
    return user.id;
  }
  throw new OidcError(`This D3 Auth account is not linked to ${BRAND.name}. Sign in with your password, then link it from Settings.`);
}
