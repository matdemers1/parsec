import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";

/**
 * Who and which request the current code is working for (PARSEC-T-21.2). The request middleware opens one per HTTP
 * request; logs and diagnostic events read it so they carry the request id and user without being passed them.
 */
export interface ObsContext {
  requestId: string;
  userId?: string;
  /** For the audit log (PARSEC-T-34.1): where the request came from, and the API token it used. */
  ip?: string;
  userAgent?: string;
  tokenId?: number;
  /** Set once something in this request has written its own audit entry. */
  audited?: boolean;
}

const store = new AsyncLocalStorage<ObsContext>();

export const obsContext = (): ObsContext | undefined => store.getStore();
export const withObsContext = <T>(ctx: ObsContext, fn: () => T): T => store.run(ctx, fn);

// Crockford-ish base32 without look-alikes: easy to read out over a message ("Problem ID 7KQ2MX9A").
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
export function newRequestId(): string {
  const b = randomBytes(8);
  let s = "";
  for (const x of b) s += ALPHABET[x % ALPHABET.length];
  return s;
}

/** An id a client or proxy sent, if it's safe to reuse. */
export function acceptRequestId(v: string | undefined): string | null {
  return v && /^[A-Za-z0-9-]{6,64}$/.test(v) ? v : null;
}
