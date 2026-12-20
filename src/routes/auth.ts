import { Hono, type Context, type Next } from "hono";
import { publicBrand } from "../brand.ts";
import { getConnInfo } from "@hono/node-server/conninfo";
import { getCookie } from "hono/cookie";
import QRCode from "qrcode";
import { z } from "zod";
import { config } from "../config.ts";
import { capabilities, edition } from "../edition.ts";
import { accountPlan } from "../domain/plans.ts";
import { sql } from "../db/index.ts";
import * as login from "../auth/login.ts";
import { verifyPassword } from "../auth/passwords.ts";
import { OidcError, resolveIdentity, TX_COOKIE, type OidcClient } from "../auth/oidc.ts";
import * as sessions from "../auth/sessions.ts";
import * as throttle from "../auth/throttle.ts";
import { audit, can, permissionsOf, type SiteRole } from "../auth/rbac.ts";
import { humanMessage, turnstileKeys, verifyHuman } from "../auth/turnstile.ts";
import { notifyAdmins, pendingCount, siteSettings } from "../domain/admin.ts";
import { resolveToken, type Scope } from "../auth/tokens.ts";
import { RELAY_PREFIX } from "../domain/relay.ts";
import { findInvite, Forbidden, NotFound, redeemInvite, type Project, type Role } from "../domain/projects.ts";
import { findResetLink, MIN_PASSWORD, redeemResetLink } from "../domain/passwordReset.ts";
import { BRAND } from "../brand.ts";
import { trustsForwarding } from "../net/trustedProxy.ts";

export type Env = { Variables: { requestId?: string; userId?: string; sessionId?: string; token?: { id: number; scope: Scope }; project: Project; role: Role | null; host?: boolean } };

const deps: login.AuthDeps = { sql, secretKey: config.secretKey, pepper: config.pepper };

export function clientIp(c: Context): string {
  let remote: string | undefined;
  try {
    remote = getConnInfo(c).remote.address;
  } catch {
    remote = undefined;
  }
  // Behind cloudflared, Cloudflare's header is the visitor, but only on connections from the tunnel (PARSEC-T-25.5).
  const cf = c.req.header("cf-connecting-ip");
  if (cf && trustsForwarding(remote)) return cf;
  return remote ?? "unknown";
}

/** Attach the session when a cookie presents one, or the user behind an API token (PARSEC-T-12.1). Never rejects; guards decide. */
export async function attachAuth(c: Context<Env>, next: Next) {
  const bearer = /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1];
  // A relay's secret (PARSEC-T-23.4) is never a user: only the relay routes read it, and only on /api/relay.
  if (bearer?.startsWith(RELAY_PREFIX)) return c.req.path.startsWith("/api/relay/") ? next() : c.json({ error: "a relay's secret only works for the relay itself" }, 401);
  if (bearer) {
    const t = await resolveToken(sql, bearer);
    if (!t) return c.json({ error: "that API token isn't valid (revoked, expired or mistyped)" }, 401);
    c.set("userId", t.userId);
    c.set("token", { id: t.id, scope: t.scope });
    return next();
  }
  const token = sessions.readSessionCookie(c, config.secure);
  if (token) {
    const s = await sessions.resolve(sql, token);
    if (s) {
      c.set("userId", s.userId);
      c.set("sessionId", s.sessionId);
    }
  }
  await next();
}

/**
 * What an API token may not touch, whatever its scope: signing in and passwords, tokens themselves, invites and
 * members and printer shares (who gets in), the admin panel, printers' LAN access codes, and alert settings (the Bark URL carries a device key). Those stay
 * in the browser.
 */
const TOKEN_OFF_LIMITS = [/^\/api\/admin(\/|$)/, /^\/api\/auth(\/|$)/, /^\/auth\//, /^\/api\/me\/tokens(\/|$)/, /^\/api(\/p\/[^/]+)?\/(members|invites|share-links)(\/|$)/, /^\/api\/printers\/[^/]+\/(lan|shares|connection|relay)(\/|$)/, /^\/api\/relays(\/|$)/, /^\/api\/people(\/|$)/, /^\/api\/me\/alerts(\/|$)/, /^\/api\/bambu(\/|$)/];

/** Keep API tokens to their scope: read tokens only read (the MCP endpoint checks each tool itself). */
export async function tokenGuard(c: Context<Env>, next: Next) {
  const t = c.get("token");
  if (t) {
    const path = c.req.path;
    if (TOKEN_OFF_LIMITS.some((re) => re.test(path))) return c.json({ error: `API tokens can't do this; use ${BRAND.name} in the browser` }, 403);
    if (t.scope === "read" && !["GET", "HEAD"].includes(c.req.method) && path !== "/mcp") return c.json({ error: "this token is read-only" }, 403);
  }
  await next();
}

/** Signed in as anyone. Project routes check the role on top (routes/api.ts). */
export async function requireUser(c: Context<Env>, next: Next) {
  if (!c.get("userId")) return c.json({ error: "sign in first" }, 401);
  await next();
}

/**
 * Cross-site requests can't carry the Lax cookie on POST, but a same-site sibling could; require the Origin of
 * a mutating request to be ours.
 */
export async function sameOrigin(c: Context, next: Next) {
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    const origin = c.req.header("origin");
    if (origin && origin !== new URL(config.baseUrl).origin) return c.json({ error: "cross-origin request refused" }, 403);
  }
  await next();
}

const LoginBody = z.object({ email: z.string().min(1).max(320), password: z.string().min(1).max(1024), totpCode: z.string().max(16).optional() });
const SignUpBody = z.object({
  invite: z.string().min(10).max(100).optional(),
  email: z.string().min(3).max(320),
  password: z.string().min(12).max(1024),
  displayName: z.string().max(80).optional(),
  /** What a request without an invite says about itself, for the admin who reads it. */
  note: z.string().max(500).optional(),
  /** The Turnstile widget's answer (PARSEC-P-18). */
  human: z.string().max(2048).optional(),
});

export function authRoutes(oidc: () => OidcClient | null) {
  const r = new Hono<Env>();

  r.post("/login", async (c) => {
    const parsed = LoginBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "email and password are required" }, 400);
    const outcome = await login.login(deps, { ...parsed.data, ip: clientIp(c), userAgent: c.req.header("user-agent") });
    switch (outcome.kind) {
      case "throttled": {
        const seconds = Math.ceil(outcome.retryAfterMs / 1000);
        c.header("Retry-After", String(seconds));
        return c.json({ error: `too many attempts; try again in ${seconds}s`, retryAfterSeconds: seconds }, 429);
      }
      case "rejected":
        // One message for every failure — wrong account, wrong password, wrong code.
        return c.json({ error: "invalid credentials" }, 401);
      case "totp_required":
        return c.json({ status: "totp_required" });
      case "pending":
        return c.json({ error: "your account is waiting for an admin to let you in; try again once they have", status: "pending" }, 403);
      case "disabled":
        return c.json({ error: "this account has been turned off; ask an admin", status: "disabled" }, 403);
      case "session":
        sessions.writeSessionCookie(c, outcome.token, config.secure);
        return c.json({ status: "signed_in" });
    }
  });

  /**
   * Make an account (PARSEC-REQ-020, PARSEC-P-18). With an invite link it works at once. Without one it's a request: the
   * account waits, unable to sign in, until an admin approves it. Both pass Turnstile first. A request answers the same
   * whether or not the email already has an account, so the form can't be used to find out who has one.
   */
  r.post("/signup", async (c) => {
    const parsed = SignUpBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "an email and a password of at least 12 characters are required" }, 400);
    const { invite, human, ...input } = parsed.data;
    const ip = clientIp(c);
    if (invite && !(await findInvite(sql, invite))) return c.json({ error: "this invite link has been used or has expired" }, 404);
    if (!invite && (await siteSettings(sql)).signupMode === "closed") return c.json({ error: `${BRAND.name} isn't taking requests for accounts right now; ask someone for an invite link` }, 403);
    // Throttled like sign-in, by address: each attempt costs a password hash.
    const tkeys = { account: `signup:${ip}`, ip: `signup:${ip}` };
    const gate = await throttle.check(sql, tkeys);
    if (!gate.allowed) return c.json({ error: "too many tries; wait a few minutes" }, 429);
    const check = await verifyHuman(human, ip, "signup");
    if (!check.ok) return c.json({ error: humanMessage[check.reason] }, check.reason === "not_set_up" ? 503 : check.reason === "unreachable" ? 502 : 400);
    await throttle.recordFailure(sql, tkeys); // every sign-up counts against the address, so it can't be scripted past the widget
    let userId: string;
    try {
      userId = await login.signUp(deps, { ...input, pending: !invite });
    } catch (e) {
      if (e instanceof login.SignUpError) {
        if (!invite && e.message.startsWith("there's already")) return c.json({ status: "pending" }, 202);
        return c.json({ error: e.message }, 400);
      }
      throw e;
    }
    if (!invite) {
      await audit(sql, { actorId: userId, ip, action: "signup.requested", targetUserId: userId, detail: { email: input.email.trim().toLowerCase() } });
      const who = input.displayName?.trim() || input.email.trim().toLowerCase();
      void notifyAdmins(sql, config.secretKey, config.baseUrl, { title: `Someone wants a ${BRAND.name} account`, body: `${who}${input.note ? `: ${input.note.slice(0, 120)}` : ""}`, key: `signup:${userId}` }, "/admin");
      return c.json({ status: "pending" }, 202);
    }
    try {
      await redeemInvite(sql, invite, userId);
    } catch (e) {
      // Raced with another use of the same link: the account stays, without the access.
      if (e instanceof NotFound) return c.json({ error: e.message }, 404);
      throw e;
    }
    await audit(sql, { actorId: userId, ip, action: "signup.invited", targetUserId: userId, detail: { email: input.email.trim().toLowerCase() } });
    const s = await sessions.issue(sql, userId, "password", { ip, userAgent: c.req.header("user-agent") });
    sessions.writeSessionCookie(c, s.token, config.secure);
    return c.json({ status: "signed_in" });
  });

  /** A password reset link an admin made (PARSEC-T-18.6): who it's for, so the page can say so. */
  r.get("/reset/:token", async (c) => {
    const link = await findResetLink(sql, c.req.param("token"));
    if (!link) return c.json({ error: "this reset link has been used, replaced or has expired; ask an admin for a new one" }, 404);
    return c.json(link);
  });

  r.post("/reset/:token", async (c) => {
    const parsed = z.object({ password: z.string().min(MIN_PASSWORD).max(1024) }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: `the password needs at least ${MIN_PASSWORD} characters` }, 400);
    try {
      return c.json(await redeemResetLink(sql, config.pepper, c.req.param("token"), parsed.data.password, clientIp(c)));
    } catch (e) {
      if (e instanceof NotFound) return c.json({ error: e.message }, 404);
      if (e instanceof Forbidden) return c.json({ error: e.message }, 400);
      throw e;
    }
  });

  r.post("/logout", async (c) => {
    const id = c.get("sessionId");
    if (id) await sessions.revoke(sql, id).catch(() => {});
    sessions.clearSessionCookie(c, config.secure);
    return c.json({ ok: true });
  });

  /** Who am I. The app calls this on load. */
  r.get("/session", async (c) => {
    const userId = c.get("userId");
    if (!userId) {
      const site = await siteSettings(sql);
      return c.json({ authenticated: false, oidcAvailable: oidc() !== null, signupMode: site.signupMode, turnstileSiteKey: turnstileKeys()?.siteKey ?? null, edition: edition(), capabilities: capabilities(), brand: publicBrand() });
    }
    const [u] = await sql<{ email: string; display_name: string; totp: Date | null; has_password: boolean; linked: number; role: SiteRole }[]>`
      select u.email, u.display_name, c.totp_confirmed_at as totp, c.password_hash is not null as has_password, u.role,
        (select count(*)::int from identities i where i.user_id = u.id) as linked
      from users u left join credentials c on c.user_id = u.id where u.id = ${userId}`;
    return c.json({
      authenticated: true,
      user: { id: userId, email: u.email, displayName: u.display_name },
      hasPassword: u.has_password === true,
      totpEnrolled: u.totp !== null,
      d3AuthLinked: u.linked > 0,
      role: u.role,
      permissions: permissionsOf(u.role),
      isAdmin: u.role === "admin",
      canCreateProjects: can(u.role, "projects.create"),
      // Requests waiting on an admin, for the badge in the sidebar.
      ...(can(u.role, "admin.users") ? { pendingRequests: await pendingCount(sql) } : {}),
      oidcAvailable: oidc() !== null,
      // Which edition this is and what it can do with printers (PARSEC-T-23.1).
      edition: edition(),
      capabilities: capabilities(),
      brand: publicBrand(),
      // Their plan on hosted Parsec (PARSEC-T-23.2); null when self-hosted.
      plan: await accountPlan(sql, userId),
    });
  });

  r.post("/password", requireUser, async (c) => {
    const body = z.object({ current: z.string().min(1).max(1024), next: z.string().min(12).max(1024) }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "the new password needs at least 12 characters" }, 400);
    const userId = c.get("userId")!;
    const [row] = await sql<{ email: string; hash: string }[]>`select u.email, c.password_hash as hash from users u join credentials c on c.user_id = u.id where u.id = ${userId}`;
    if (!row) return c.json({ error: "this account signs in with D3 Auth and has no password" }, 400);
    if (!(await verifyPassword(row.hash, body.data.current, config.pepper))) return c.json({ error: "the current password is wrong" }, 400);
    // upsertOwner ends every session, this one included; issue a fresh one so the owner stays signed in here.
    await login.upsertOwner(deps, row.email, body.data.next);
    const s = await sessions.issue(sql, userId, "password", { ip: clientIp(c), userAgent: c.req.header("user-agent") });
    sessions.writeSessionCookie(c, s.token, config.secure);
    await sql`insert into events (user_id, action) values (${userId}, 'password_changed')`;
    await audit(sql, { actorId: userId, ip: clientIp(c), action: "user.password_changed", targetUserId: userId });
    return c.body(null, 204);
  });

  r.post("/totp/enrol", requireUser, async (c) => {
    const { secret, uri } = await login.beginTotpEnrolment(deps, c.get("userId")!);
    return c.json({ secret, uri, qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) });
  });

  r.post("/totp/confirm", requireUser, async (c) => {
    const body = z.object({ code: z.string().min(6).max(10) }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "a code is required" }, 400);
    if (!(await login.confirmTotpEnrolment(deps, c.get("userId")!, body.data.code))) return c.json({ error: "that code did not match" }, 400);
    await sql`insert into events (user_id, action) values (${c.get("userId")!}, 'totp_enrolled')`;
    await audit(sql, { actorId: c.get("userId")!, ip: clientIp(c), action: "user.totp_enrolled", targetUserId: c.get("userId")! });
    return c.body(null, 204);
  });

  return r;
}

export function oidcRoutes(oidc: () => OidcClient | null) {
  const r = new Hono<Env>();
  const txCookie = (value: string, maxAge: number) =>
    [`${TX_COOKIE}=${value}`, "Path=/auth/oidc/callback", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAge}`, ...(config.secure ? ["Secure"] : [])].join("; ");

  /** `?link=1` from a signed-in session attaches the identity to that account; `?invite=<token>` signs up from an invite. */
  r.get("/start", async (c) => {
    const client = oidc();
    if (!client) return c.json({ error: "Sign in with D3 Auth is not set up yet" }, 503);
    const linkTo = c.req.query("link") === "1" ? c.get("userId") : undefined;
    const invite = c.req.query("invite") || undefined;
    if (invite && !(await findInvite(sql, invite))) return c.redirect(`/signin?${new URLSearchParams({ error: "this invite link has been used or has expired" })}`);
    const { url, tx } = await client.beginSignIn({ linkToUserId: linkTo, invite });
    c.header("Set-Cookie", txCookie(tx, 600));
    return c.redirect(url);
  });

  r.get("/callback", async (c) => {
    c.header("Set-Cookie", txCookie("", 0), { append: true });
    const client = oidc();
    if (!client) return c.json({ error: "Sign in with D3 Auth is not set up yet" }, 503);
    const tx = getCookie(c, TX_COOKIE);
    if (!tx) return c.json({ error: "no sign-in is in progress for this browser" }, 400);
    try {
      const completed = await client.completeSignIn(new URL(c.req.url.replace(/^https?:\/\/[^/]+/, ""), config.baseUrl), tx, c.req.query("state") ?? "");
      const userId = await resolveIdentity(sql, completed);
      const [acct] = await sql<{ status: string }[]>`select status from users where id = ${userId}`;
      if (acct?.status !== "active")
        return c.redirect(`/signin?${new URLSearchParams({ error: acct?.status === "pending" ? "your account is waiting for an admin to let you in" : "this account has been turned off; ask an admin" })}`);
      let to = "/";
      if (completed.invite) {
        const inv = await redeemInvite(sql, completed.invite, userId).catch((e) => {
          if (e instanceof NotFound) return null;
          throw e;
        });
        if (inv?.projectId) {
          const [p] = await sql<{ slug: string }[]>`select slug from projects where id = ${inv.projectId}`;
          if (p) to = `/p/${p.slug}`;
        }
      }
      const s = await sessions.issue(sql, userId, "oidc", { ip: clientIp(c), userAgent: c.req.header("user-agent"), idTokenSub: completed.sub });
      sessions.writeSessionCookie(c, s.token, config.secure);
      return c.redirect(to);
    } catch (e) {
      if (e instanceof OidcError) return c.redirect(`/signin?${new URLSearchParams({ error: e.message })}`);
      throw e;
    }
  });
  return r;
}
