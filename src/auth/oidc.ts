import { randomBytes } from "node:crypto";
import { createAuthClient, type AuthClient } from "@d3cloudio/auth-client";
import type { Sql } from "../db/index.ts";

/**
 * Sign in with D3 Auth — the second of the two login paths (GL-001), ported from Kurō. Parsec has one owner:
 * no just-in-time provisioning (an identity nobody has linked is refused), and linking happens only from a
 * signed-in session. Discovery failing at boot leaves the client null and every other route untouched.
 */

const TRANSACTION_TTL_MS = 10 * 60 * 1000;
export const TX_COOKIE = "parsec_oidc_tx";

interface PendingSignIn {
  verifier: string;
  state: string;
  nonce: string;
  expiresAt: number;
  linkToUserId?: string;
}

export interface CompletedSignIn {
  iss: string;
  sub: string;
  email?: string;
  idToken: string;
  linkToUserId?: string;
}

export interface OidcClient {
  issuer: string;
  beginSignIn(linkToUserId?: string): Promise<{ url: string; tx: string }>;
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
    async beginSignIn(linkToUserId) {
      sweep();
      const start = await client.beginSignIn();
      const tx = randomBytes(32).toString("base64url");
      pending.set(tx, { verifier: start.verifier, state: start.state, nonce: start.nonce, expiresAt: Date.now() + TRANSACTION_TTL_MS, ...(linkToUserId ? { linkToUserId } : {}) });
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
      return {
        iss: session.identity.iss,
        sub: session.identity.sub,
        ...(typeof email === "string" ? { email } : {}),
        idToken: session.idToken,
        ...(started.linkToUserId ? { linkToUserId: started.linkToUserId } : {}),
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

/** Resolve a completed sign-in to the owner. **By (iss, sub), never by email** (GL-001). */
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
  throw new OidcError("This D3 Auth account is not linked to Parsec. Sign in with your password, then link it from Settings.");
}
