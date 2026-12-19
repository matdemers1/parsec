import { Hono, type Context } from "hono";
import { z } from "zod";
import { requirePermission } from "../auth/rbac.ts";
import * as throttle from "../auth/throttle.ts";
import { BambuError, userId as bambuUserId, type CaptchaChallenge } from "../bambu/cloud.ts";
import { config } from "../config.ts";
import { sql } from "../db/index.ts";
import { accessToken, accountRow, accountState, cancelSignIn, finishSignIn, linkWithToken, NoPendingSignIn, resendCode, startSignIn, unlink } from "../domain/bambuAccounts.ts";
import { addDevice, attachDevice, accountDevices, detachDevice } from "../domain/cloudPrinters.ts";
import { diag } from "../domain/diag.ts";
import { Forbidden, NotFound } from "../domain/projects.ts";
import { getWatcher, SEED_DIR } from "./api.ts";
import { serverError } from "../obs/http.ts";
import { bad, body } from "./access.ts";
import { clientIp, type Env } from "./auth.ts";
import { BRAND } from "../brand.ts";

/**
 * /api/bambu (PARSEC-T-21.3): link your Bambu account by signing in to Bambu here. Browser only (API tokens are
 * refused, like LAN codes) and only for people who may run printers. Failed attempts slow down per person and
 * address, the same doubling delay as Parsec's own sign-in, so Parsec never hammers Bambu with someone's password.
 */

// Never 502/503/504: Cloudflare swaps those for its own page, and the person sees no reason at all (a friend, 2026-12-13).
const STATUS: Record<BambuError["kind"], 400 | 409 | 424 | 429> = {
  bad_password: 400,
  code_incorrect: 400,
  code_expired: 400,
  unauthorized: 400,
  csrf: 409,
  rate_limited: 429,
  captcha: 429,
  blocked: 424,
  network: 424,
  unexpected: 424,
};
// Wrong answers from the person count towards the slow-down; Bambu's robot check and its own trouble don't (the
// person solves the robot check and tries again — PARSEC-T-21.8).
const THEIR_FAULT = new Set<BambuError["kind"]>(["bad_password", "code_incorrect", "code_expired", "unauthorized"]);

const Region = z.enum(["global", "cn"]);
// A solved GeeTest result the browser sends back so the login can go through (PARSEC-T-21.8).
const Captcha = z.object({
  captchaId: z.string().max(100),
  lotNumber: z.string().max(200),
  captchaOutput: z.string().max(8000),
  passToken: z.string().max(8000),
  genTime: z.string().max(40),
});
const SignIn = z.object({ email: z.string().trim().email().max(200), password: z.string().max(200).optional(), region: Region.default("global"), captcha: Captcha.optional() });
const Code = z.object({ code: z.string().trim().regex(/^\d[\d\s]{3,9}$/, "the code is the digits from the email or your authenticator app"), captcha: Captcha.optional() });
// Paste-a-token sign-in (PARSEC-T-21.9): the reliable way to link, since Bambu's login robot check can't be passed from a server.
const Token = z.object({ token: z.string().trim().min(20).max(4000), email: z.string().trim().email().max(200), region: Region.default("global") });

export function bambuRoutes() {
  const r = new Hono<Env>();
  r.onError((e, c) => serverError(c, e, "bambu", `something went wrong on ${BRAND.name}'s side`));
  r.use("*", requirePermission(sql, "printers.manage"));

  const keys = (c: Context<Env>) => ({ account: `bambu:${c.get("userId")}`, ip: `bambu:${clientIp(c)}` });
  const me = (c: Context<Env>) => c.get("userId")!;

  /** Run a sign-in step: throttle first, then turn Bambu's refusals into a clear answer and a diagnostic event. */
  async function step<T>(c: Context<Env>, what: string, fn: () => Promise<T>) {
    const t = await throttle.check(sql, keys(c));
    if (!t.allowed) return c.json({ error: `too many tries; wait ${Math.ceil(t.retryAfterMs / 1000)} s` }, 429, { "Retry-After": String(Math.ceil(t.retryAfterMs / 1000)) });
    try {
      const out = await fn();
      await throttle.clear(sql, keys(c));
      return c.json(out);
    } catch (e) {
      if (e instanceof NoPendingSignIn) return c.json({ error: e.message, restart: true }, 409);
      if (!(e instanceof BambuError)) throw e;
      // Bambu wants a robot check: hand the challenge to the browser to solve, then it re-submits with the result.
      if (e.kind === "captcha") {
        void diag(sql, "bambu.signin.captcha", { message: `${what}: Bambu asked for a robot check`, detail: { gotChallenge: !!e.data } });
        return c.json({ next: "captcha", captcha: (e.data as CaptchaChallenge | undefined) ?? null });
      }
      if (THEIR_FAULT.has(e.kind)) await throttle.recordFailure(sql, keys(c));
      void diag(sql, `bambu.signin.failed`, { level: THEIR_FAULT.has(e.kind) ? "info" : "warn", message: `${what}: ${e.message}`, detail: { kind: e.kind, status: e.status } });
      return c.json({ error: e.message, kind: e.kind, ...(e.kind === "csrf" ? { fallback: "code" } : {}) }, STATUS[e.kind]);
    }
  }

  r.get("/", async (c) => c.json(await accountState(sql, me(c))));

  r.post("/signin", async (c) => {
    const b = SignIn.safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return step(c, "sign-in", () => startSignIn(sql, config.secretKey, me(c), { email: b.data.email, password: b.data.password || undefined, region: b.data.region, captcha: b.data.captcha }));
  });

  r.post("/signin/code", async (c) => {
    const b = Code.safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return step(c, "code", async () => ({ next: "linked" as const, account: await finishSignIn(sql, config.secretKey, me(c), b.data.code, b.data.captcha) }));
  });

  r.post("/signin/token", async (c) => {
    const b = Token.safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return step(c, "access token", async () => ({ next: "linked" as const, account: await linkWithToken(sql, config.secretKey, me(c), b.data) }));
  });

  r.post("/signin/resend", (c) => step(c, "new code", () => resendCode(sql, me(c))));

  r.post("/signin/cancel", (c) => {
    cancelSignIn(me(c));
    return c.json({ ok: true });
  });

  /** Ask Bambu now whether the link still works. */
  r.post("/check", async (c) => {
    const row = await accountRow(sql, me(c));
    if (!row) return c.json({ error: "no Bambu account linked" }, 404);
    const token = accessToken(row, config.secretKey);
    if (!token) return c.json({ ok: false, status: row.status, error: "sign in to Bambu again" });
    try {
      await bambuUserId(row.region, token);
      await sql`update bambu_accounts set last_checked_at = now(), last_error = null where id = ${row.id}`;
      return c.json({ ok: true });
    } catch (e) {
      if (!(e instanceof BambuError)) throw e;
      if (e.kind === "unauthorized") await sql`update bambu_accounts set status = 'needs_signin', last_error = ${e.message}, last_checked_at = now() where id = ${row.id}`;
      else await sql`update bambu_accounts set last_error = ${e.message}, last_checked_at = now() where id = ${row.id}`;
      void diag(sql, "bambu.check.failed", { level: "warn", bambuAccountId: row.id, message: e.message, detail: { kind: e.kind } });
      return c.json({ ok: false, error: e.message, kind: e.kind });
    }
  });

  r.get("/devices", async (c) => {
    try {
      const d = await accountDevices(sql, config.secretKey, SEED_DIR, me(c));
      return d ? c.json({ devices: d }) : c.json({ error: "no Bambu account linked" }, 404);
    } catch (e) {
      if (!(e instanceof BambuError)) throw e;
      void diag(sql, "bambu.devices.failed", { level: "warn", message: e.message, detail: { kind: e.kind } });
      return c.json({ error: e.message, kind: e.kind }, STATUS[e.kind]);
    }
  });

  /** Watch one of your printers through the cloud as this Bambu device (PARSEC-T-21.4). */
  r.post("/devices/:serial/attach", async (c) => {
    const b = z.object({ printerId: z.number().int(), use: z.boolean().default(true) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return cloudStep(c, async () => {
      await attachDevice(sql, config.secretKey, me(c), c.req.param("serial"), b.data.printerId, b.data.use);
      await getWatcher()?.sync();
      return { ok: true };
    });
  });

  /** Add this Bambu device as a new printer, watched through the cloud. */
  r.post("/devices/:serial/add", async (c) => {
    const b = z.object({ model: z.string().min(1).max(40).optional(), name: z.string().trim().min(1).max(60).optional() }).safeParse((await body(c)) ?? {});
    if (!b.success) return bad(c, b.error);
    return cloudStep(c, async () => {
      const p = await addDevice(sql, config.secretKey, SEED_DIR, me(c), c.req.param("serial"), b.data);
      await getWatcher()?.sync();
      return { printer: p };
    });
  });

  /** Stop watching a printer through the cloud. */
  r.delete("/printers/:id", async (c) => {
    const ok = await detachDevice(sql, me(c), Number(c.req.param("id")));
    await getWatcher()?.sync();
    return ok ? c.json({ ok: true }) : c.json({ error: "that printer isn't attached to Bambu" }, 404);
  });

  /** Bambu's refusals as clear answers; Parsec's own (not found, not allowed) as theirs. */
  async function cloudStep<T>(c: Context<Env>, fn: () => Promise<T>) {
    try {
      return c.json(await fn());
    } catch (e) {
      if (e instanceof NotFound) return c.json({ error: e.message }, 404);
      if (e instanceof Forbidden) return c.json({ error: e.message }, 403);
      if (!(e instanceof BambuError)) throw e;
      void diag(sql, "bambu.devices.failed", { level: "warn", message: e.message, detail: { kind: e.kind } });
      return c.json({ error: e.message, kind: e.kind }, STATUS[e.kind]);
    }
  }

  r.delete("/", async (c) => (await unlink(sql, me(c), me(c), clientIp(c))) ? c.json({ ok: true }) : c.json({ error: "no Bambu account linked" }, 404));

  r.all("*", (c) => c.json({ error: "not found" }, 404));
  return r;
}
