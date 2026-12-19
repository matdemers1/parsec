/**
 * Scrubbing secrets out of anything Parsec logs or keeps for diagnostics (PARSEC-T-21.2).
 *
 * Two layers: keys that name a secret have their whole value replaced, and strings are searched for the secret shapes
 * Parsec handles (URL credentials such as the camera's `rtspx://bblp:<code>@host`, bearer tokens, JWTs). A password or
 * code that reaches a log through some other field name is still only as safe as these patterns, so new secret-bearing
 * fields should use one of the names below.
 */

const SECRET_KEY =
  /^(password|passwd|pass|newpassword|currentpassword|code|otp|totp|secret|token|accesstoken|access_token|refreshtoken|refresh_token|accesscode|access_code|apikey|api_key|authorization|cookie|setcookie|set-cookie|barkurl|bark_url|tfakey|tfa_key|privatekey|private_key|vapidprivate)$/i;

export const REDACTED = "[redacted]";

const URL_CREDS = /([a-z][a-z0-9+.-]*:\/\/)([^\s/:@]+):([^\s/@]+)@/gi;
const BEARER = /\b(bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
// Parsec API tokens are `pst_…` (TOKEN_PREFIX in src/auth/tokens.ts), relay secrets `prl_…` (src/domain/relay.ts).
const PARSEC_TOKEN = /\b(?:pst|prl)_[A-Za-z0-9_-]{8,}/g;

/**
 * Routes whose path carries a secret (PARSEC-T-24.1): drop-off links, password reset links, invites and a relay's
 * waiting files. The secret segment is replaced before the path reaches the access log or a diagnostic event, so a
 * log line can't be replayed as the link. A new route with a secret in its path adds its prefix here (and a case in
 * test/diag.test.ts).
 */
const PATH_SECRETS = [/^(\/api\/share\/)[^/]+/, /^(\/api\/auth\/reset\/)[^/]+/, /^(\/api\/invites\/)[^/]+/, /^(\/api\/relay\/files\/)[^/]+/];

export function redactPath(path: string): string {
  for (const re of PATH_SECRETS) if (re.test(path)) return path.replace(re, `$1${REDACTED}`);
  return scrubString(path, 500);
}

export function scrubString(s: string, max = 4000): string {
  let out = s.replace(URL_CREDS, `$1$2:${REDACTED}@`).replace(BEARER, `$1 ${REDACTED}`).replace(JWT, REDACTED).replace(PARSEC_TOKEN, REDACTED);
  if (out.length > max) out = `${out.slice(0, max)}… (${out.length - max} more chars)`;
  return out;
}

/** A deep copy of `v` with secrets removed and sizes capped, safe to log or store. Never throws. */
export function scrub(v: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (v == null || typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v === "string") return scrubString(v);
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "function" || typeof v === "symbol") return undefined;
  if (v instanceof Date) return v.toISOString();
  if (v instanceof Error) {
    const e: Record<string, unknown> = { type: v.name, message: scrubString(v.message) };
    if (v.stack) e.stack = scrubString(v.stack, 8000);
    const code = (v as { code?: unknown }).code;
    if (code !== undefined) e.code = code;
    if (v.cause !== undefined && depth < 4) e.cause = scrub(v.cause, depth + 1, seen);
    return e;
  }
  if (typeof v !== "object") return String(v);
  if (seen.has(v)) return "[circular]";
  if (depth >= 6) return "[deep]";
  seen.add(v);
  if (Array.isArray(v)) {
    const items = v.slice(0, 100).map((x) => scrub(x, depth + 1, seen));
    if (v.length > 100) items.push(`… ${v.length - 100} more`);
    return items;
  }
  if (Buffer.isBuffer(v)) return `[${v.length} bytes]`;
  const out: Record<string, unknown> = {};
  let n = 0;
  for (const [k, x] of Object.entries(v)) {
    if (++n > 100) {
      out["…"] = "more keys";
      break;
    }
    out[k] = SECRET_KEY.test(k.replace(/[\s]/g, "")) && x != null && x !== "" ? REDACTED : scrub(x, depth + 1, seen);
  }
  return out;
}
