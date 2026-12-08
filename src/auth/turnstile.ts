import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "../config.ts";

/**
 * Cloudflare Turnstile (PARSEC-P-18): proves a person is at the keyboard on the two forms strangers can reach, asking
 * for an account and a drop-off link. The browser solves the widget and sends its token; the server asks Cloudflare.
 * Fails closed: if Turnstile isn't set up in production, those forms refuse.
 */

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** Cloudflare's published test keys: the first always passes, the second always fails. Never in production. */
export const TEST_SITE_KEY = "1x00000000000000000000AA";
const TEST_PASS = "1x0000000000000000000000000000000AA";
const TEST_FAIL = "2x0000000000000000000000000000000AA";
const isTestSecret = (s: string) => s === TEST_PASS || s === TEST_FAIL;

export function turnstileKeys(): { siteKey: string; secret: string } | null {
  const { siteKey, secret } = config.turnstile;
  if (!siteKey || !secret) return null;
  if (config.production && isTestSecret(secret)) return null;
  return { siteKey, secret };
}

export type HumanCheck = { ok: true } | { ok: false; reason: "not_set_up" | "missing" | "failed" | "unreachable" };

export async function verifyHuman(token: string | undefined | null, ip: string | undefined, action?: string): Promise<HumanCheck> {
  const keys = turnstileKeys();
  if (!keys) return { ok: false, reason: "not_set_up" };
  if (!token || token.length > 2048) return { ok: false, reason: "missing" };
  // The test secrets answer without the network, so tests and a dev stack offline still work.
  if (keys.secret === TEST_PASS) return { ok: true };
  if (keys.secret === TEST_FAIL) return { ok: false, reason: "failed" };
  const form = new URLSearchParams({ secret: keys.secret, response: token });
  if (ip && ip !== "unknown") form.set("remoteip", ip);
  try {
    const res = await fetch(VERIFY_URL, { method: "POST", body: form, signal: AbortSignal.timeout(10_000) });
    const out = (await res.json()) as { success?: boolean; action?: string; hostname?: string; "error-codes"?: string[] };
    if (!out.success) {
      console.warn("[turnstile] rejected:", (out["error-codes"] ?? []).join(","));
      return { ok: false, reason: "failed" };
    }
    // A token solved for another form (or another site using the same widget) doesn't count here.
    if (action && out.action && out.action !== action) return { ok: false, reason: "failed" };
    if (config.production && out.hostname && out.hostname !== new URL(config.baseUrl).hostname) return { ok: false, reason: "failed" };
    return { ok: true };
  } catch (e) {
    console.error("[turnstile] couldn't reach Cloudflare:", (e as Error).message);
    return { ok: false, reason: "unreachable" };
  }
}

export const humanMessage: Record<Exclude<HumanCheck, { ok: true }>["reason"], string> = {
  not_set_up: "this form isn't open yet: the human check still has to be set up",
  missing: "finish the human check first",
  failed: "the human check didn't pass; try it again",
  unreachable: "couldn't reach Cloudflare to run the human check; try again in a minute",
};

// ---------- a pass for the drop-off page ----------
// One check per visit, not per file: a solved token buys a signed pass for that link, good for a few hours.

const PASS_TTL_MS = 4 * 3600_000;

const sign = (body: string) => createHmac("sha256", config.secretKey).update(`human-pass:${body}`).digest("base64url");

export function issueHumanPass(linkId: number, now = Date.now()): { pass: string; expiresAt: Date } {
  const exp = now + PASS_TTL_MS;
  const body = `${linkId}.${exp}`;
  return { pass: `${body}.${sign(body)}`, expiresAt: new Date(exp) };
}

export function checkHumanPass(pass: string | undefined | null, linkId: number, now = Date.now()): boolean {
  if (!pass) return false;
  const [id, exp, mac] = pass.split(".");
  if (!id || !exp || !mac || Number(id) !== linkId || !(Number(exp) > now)) return false;
  const want = Buffer.from(sign(`${id}.${exp}`));
  const got = Buffer.from(mac);
  return want.length === got.length && timingSafeEqual(want, got);
}
