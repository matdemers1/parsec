import { Hono, type Context } from "hono";
import { z } from "zod";
import { requirePermission } from "../auth/rbac.ts";
import * as throttle from "../auth/throttle.ts";
import { BambuError, userId as bambuUserId } from "../bambu/cloud.ts";
import { config } from "../config.ts";
import { sql } from "../db/index.ts";
import { accessToken, accountRow, accountState, cancelSignIn, finishSignIn, NoPendingSignIn, resendCode, startSignIn, unlink } from "../domain/bambuAccounts.ts";
import { addDevice, attachDevice, accountDevices, detachDevice } from "../domain/cloudPrinters.ts";
import { diag } from "../domain/diag.ts";
import { Forbidden, NotFound } from "../domain/projects.ts";
import { getWatcher, SEED_DIR } from "./api.ts";
import { serverError } from "../obs/http.ts";
import { bad, body } from "./access.ts";
import { clientIp, type Env } from "./auth.ts";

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
// Wrong answers from the person count towards the slow-down, and so does Bambu's robot check (more tries only
// prolong it); Bambu's other trouble doesn't.
const THEIR_FAULT = new Set<BambuError["kind"]>(["bad_password", "code_incorrect", "code_expired", "unauthorized", "captcha"]);

const Region = z.enum(["global", "cn"]);
const SignIn = z.object({ email: z.string().trim().email().max(200), password: z.string().max(200).optional(), region: Region.default("global") });
const Code = z.object({ code: z.string().trim().regex(/^\d[\d\s]{3,9}$/, "the code is the digits from the email or your authenticator app") });

/**
 * Bambu's robot check is on Parsec's server, not on one account: after a friend's ten quick wrong passwords (2026-12-13)
 * it refused the owner's first try, and the emailed code too. So once Bambu asks, nobody's sign-in goes to Bambu for
 * an hour: more tries only prolong it. Asking for an emailed code stops as well, since the code would go stale first.
 * Kept in memory: a restart forgets it, which costs one more refused try at most.
 */
const ROBOT_PAUSE_MS = 60 * 60_000;
let robotCheckUntil = 0;
export const clearRobotCheck = () => {
  robotCheckUntil = 0;
};
function robotMessage(now = Date.now()) {
  const min = Math.max(1, Math.ceil((robotCheckUntil - now) / 60_000));
  return `Bambu is asking for a robot check on sign-ins from Parsec's server, after too many failed tries from it earlier. It isn't your password or code. Parsec can't do Bambu's check, so it won't ask Bambu again for about ${min} min; then start over and use a fresh code.`;
}

export function bambuRoutes() {
  const r = new Hono<Env>();
  r.onError((e, c) => serverError(c, e, "bambu", "something went wrong on Parsec's side"));
  r.use("*", requirePermission(sql, "printers.manage"));

  const keys = (c: Context<Env>) => ({ account: `bambu:${c.get("userId")}`, ip: `bambu:${clientIp(c)}` });
  const me = (c: Context<Env>) => c.get("userId")!;

  /** Run a sign-in step: throttle first, then turn Bambu's refusals into a clear answer and a diagnostic event. */
  async function step<T>(c: Context<Env>, what: string, fn: () => Promise<T>) {
    if (robotCheckUntil > Date.now())
      return c.json({ error: robotMessage(), kind: "captcha", retryAt: new Date(robotCheckUntil).toISOString() }, 429, { "Retry-After": String(Math.ceil((robotCheckUntil - Date.now()) / 1000)) });
    const t = await throttle.check(sql, keys(c));
    if (!t.allowed) return c.json({ error: `too many tries; wait ${Math.ceil(t.retryAfterMs / 1000)} s` }, 429, { "Retry-After": String(Math.ceil(t.retryAfterMs / 1000)) });
    try {
      const out = await fn();
      await throttle.clear(sql, keys(c));
      return c.json(out);
    } catch (e) {
      if (e instanceof NoPendingSignIn) return c.json({ error: e.message, restart: true }, 409);
      if (!(e instanceof BambuError)) throw e;
      if (THEIR_FAULT.has(e.kind)) await throttle.recordFailure(sql, keys(c));
      if (e.kind === "captcha") {
        if (robotCheckUntil <= Date.now()) void diag(sql, "bambu.robot_check", { level: "warn", message: `Bambu asked for a robot check; Parsec pauses every Bambu sign-in for ${ROBOT_PAUSE_MS / 60_000} min` });
        robotCheckUntil = Date.now() + ROBOT_PAUSE_MS;
        return c.json({ error: robotMessage(), kind: e.kind, retryAt: new Date(robotCheckUntil).toISOString() }, STATUS[e.kind]);
      }
      void diag(sql, `bambu.signin.failed`, { level: THEIR_FAULT.has(e.kind) ? "info" : "warn", message: `${what}: ${e.message}`, detail: { kind: e.kind, status: e.status } });
      return c.json({ error: e.message, kind: e.kind, ...(e.kind === "csrf" ? { fallback: "code" } : {}) }, STATUS[e.kind]);
    }
  }

  r.get("/", async (c) => c.json(await accountState(sql, me(c))));

  r.post("/signin", async (c) => {
    const b = SignIn.safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return step(c, "sign-in", () => startSignIn(sql, config.secretKey, me(c), { email: b.data.email, password: b.data.password || undefined, region: b.data.region }));
  });

  r.post("/signin/code", async (c) => {
    const b = Code.safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return step(c, "code", async () => ({ next: "linked" as const, account: await finishSignIn(sql, config.secretKey, me(c), b.data.code) }));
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
