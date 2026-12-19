import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';
import { BRAND } from "../brand.ts";

/**
 * TOTP, with the shared secret encrypted at rest under the KEK.
 *
 * Two properties matter beyond "the code is right": a used step is never accepted twice — a code
 * read over someone's shoulder is good for at most one login — and the secret is useless to anyone
 * reading the database without the key from the environment.
 */

export const TOTP_PERIOD = 30;
export const TOTP_DIGITS = 6;
/** One step either side, for clock skew. Wider than this is a meaningfully larger window. */
export const TOTP_WINDOW = 1;

const ALGORITHM = 'aes-256-gcm';

function keyFrom(kek: string): Buffer {
  const key = Buffer.from(kek, 'base64');
  if (key.length < 32) throw new Error('KEK must decode to at least 32 bytes');
  return key.subarray(0, 32);
}

/**
 * Sealed secrets carry the id of the key that sealed them (PARSEC-T-24.1), so PARSEC_SECRET_KEY can be rotated: set
 * the new key, list the old one in PARSEC_SECRET_KEY_OLD, run `parsec secrets reseal`, then drop the old one. The id
 * is the first 8 characters of the key's SHA-256 (base64url), which says which key it was and nothing about it.
 */
export function keyId(kek: string): string {
  return createHash('sha256').update(keyFrom(kek)).digest('base64url').slice(0, 8);
}

let retired: string[] = [];

/** Keys that may still open old secrets but never seal new ones (PARSEC_SECRET_KEY_OLD, set by src/config.ts). */
export function retireKeys(keys: string[]) {
  for (const k of keys) keyFrom(k);
  retired = [...keys];
}

/** Which key sealed this value: its id, or null for a value sealed before key ids (iv.ciphertext.tag). */
export function sealedWith(stored: string): string | null {
  const parts = stored.split('.');
  return parts.length === 4 ? parts[0] : null;
}

export function encryptSecret(plaintext: string, kek: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, keyFrom(kek), iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  // kid.iv.ciphertext.tag, each base64url — self-describing, with no second column to keep in step.
  return [keyId(kek), ...[iv, enc, cipher.getAuthTag()].map((b) => b.toString('base64url'))].join('.');
}

function open(parts: string[], kek: string): string {
  const [ivPart, dataPart, tagPart] = parts;
  const decipher = createDecipheriv(ALGORITHM, keyFrom(kek), Buffer.from(ivPart, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagPart, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(dataPart, 'base64url')), decipher.final()]).toString('utf8');
}

/** Opens a sealed value with `kek` or, for one an older key sealed, with that retired key. */
export function decryptSecret(stored: string, kek: string): string {
  const parts = stored.split('.');
  if (parts.length === 4) {
    const [kid, ...rest] = parts;
    const key = [kek, ...retired].find((k) => keyId(k) === kid);
    if (!key) throw new Error(`sealed with a key ${BRAND.name} doesn't have (${kid}); is PARSEC_SECRET_KEY_OLD missing it?`);
    return open(rest, key);
  }
  if (parts.length !== 3 || parts.some((p) => p === '')) throw new Error('stored TOTP secret is malformed');
  // Sealed before key ids: try the current key, then the retired ones.
  let last: unknown;
  for (const key of [kek, ...retired]) {
    try {
      return open(parts, key);
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

export function generateSecret(): string {
  return new Secret({ size: 20 }).base32;
}

function totpFor(secret: string, label: string): TOTP {
  return new TOTP({
    issuer: `${BRAND.name}`,
    label,
    algorithm: 'SHA1',
    digits: TOTP_DIGITS,
    period: TOTP_PERIOD,
    secret: Secret.fromBase32(secret),
  });
}

export function provisioningUri(secret: string, label: string): string {
  return totpFor(secret, label).toString();
}

export interface TotpResult {
  readonly valid: boolean;
  /** The step the code matched, stored so the same code cannot be replayed. */
  readonly step?: number;
}

/**
 * Validate a code. `lastStep` is the most recent step already accepted for this account; a code at
 * or before it is refused even when it is otherwise still inside the window.
 */
export function verifyCode(
  secret: string,
  code: string,
  label: string,
  lastStep: number | null,
  now: Date = new Date(),
): TotpResult {
  const delta = totpFor(secret, label).validate({
    token: code.replace(/\s+/g, ''),
    window: TOTP_WINDOW,
    timestamp: now.getTime(),
  });
  if (delta === null) return { valid: false };

  const step = Math.floor(now.getTime() / 1000 / TOTP_PERIOD) + delta;
  if (lastStep !== null && step <= lastStep) return { valid: false };
  return { valid: true, step };
}
