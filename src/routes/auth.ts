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
import { audit, type Permission, type SiteRole } from "../auth/rbac.ts";
import { isPermission } from "../shared/access.ts";
import { noAuditHere } from "../auth/guard.ts";
import { obsContext } from "../obs/context.ts";
import { passwordProblem, securitySettings } from "../domain/security.ts";
import { maintenanceState } from "../domain/maintenance.ts";
import { unseenAlertCount } from "../domain/adminAlerts.ts";
import { humanMessage, turnstileKeys, verifyHuman } from "../auth/turnstile.ts";
import { pendingCount, siteSettings } from "../domain/admin.ts";
import { resolveToken, type Scope } from "../auth/tokens.ts";
import { RELAY_PREFIX } from "../domain/relay.ts";
import { defaultProject, findInvite, Forbidden, NotFound, redeemInvite, type Project, type Role } from "../domain/projects.ts";
import { askForHelp, settleHelp } from "../domain/signinHelp.ts";
import { findResetLink, redeemResetLink } from "../domain/passwordReset.ts";
import { BRAND } from "../brand.ts";
import { trustsForwarding } from "../net/trustedProxy.ts";

export type Env = {
  Variables: {
    requestId?: string;
    userId?: string;
    sessionId?: string;
    token?: { id: number; scope: Scope };
    /** What the signed-in account may do (PARSEC-P-35), and when two-factor the rules ask of it falls due (PARSEC-T-34.4). */
    permissions?: Set<Permission>;
    twoFactorDue?: Date | null;
    project: Project;
    role: Role | null;
    host?: boolean;
  };
};

const permissionSet = (p: string[]) => new Set(p.filter(isPermission));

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
    const t = await resolveToken(sql, bearer, c.req.header("user-agent") ?? null);
    if (!t) return c.json({ error: "that API token isn't valid (revoked, expired or mistyped)" }, 401);
    // A token can't step around two-factor the rules require: once it's due, the account sets it up in the browser first.
    if (t.twoFactorDue && t.twoFactorDue.getTime() <= Date.now()) return c.json({ error: "this account has to set up two-factor sign-in in the browser before its API tokens work" }, 401);
    c.set("userId", t.userId);
    c.set("token", { id: t.id, scope: t.scope });
    c.set("permissions", permissionSet(t.permissions));
    noteCaller(c, t.id);
    return next();
  }
  const token = sessions.readSessionCookie(c, config.secure);
  if (token) {
    const s = await sessions.resolve(sql, token);
    if (s) {
      c.set("userId", s.userId);
      c.set("sessionId", s.sessionId);
      c.set("permissions", permissionSet(s.permissions));
      c.set("twoFactorDue", s.twoFactorDue);
    }
  }
  noteCaller(c);
  await next();
}

/**
 * Where the request came from, for the audit log. A call MCP makes into the app keeps the outside caller's address
 * (it runs inside that request), not the app's own.
 */
function noteCaller(c: Context<Env>, tokenId?: number) {
  const ctx = obsContext();
  if (!ctx) return;
  const ip = clientIp(c);
  if (!ctx.ip || ip !== "unknown") ctx.ip = ip;
  ctx.userAgent ??= c.req.header("user-agent")?.slice(0, 300);
  if (tokenId !== undefined) ctx.tokenId = tokenId;
}

/**
 * What an API token may not touch, whatever its scope: signing in and passwords, tokens themselves, invites and
 * members and printer shares (who gets in), the admin panel, printers' LAN access codes, and alert settings (the Bark URL carries a device key). Those stay
 * in the browser.
 */
const TOKEN_OFF_LIMITS = [/^\/api\/admin(\/|$)/, /^\/api\/auth(\/|$)/, /^\/auth\//, /^\/api\/me\/tokens(\/|$)/, /^\/api(\/p\/[^/]+)?\/(members|invites|share-links|groups)(\/|$)/, /^\/api\/me\/(sessions|export)(\/|$)/, /^\/api\/me$/, /^\/api\/printers\/[^/]+\/(lan|shares|connection|relay|groups)(\/|$)/, /^\/api\/relays(\/|$)/, /^\/api\/people(\/|$)/, /^\/api\/me\/alerts(\/|$)/, /^\/api\/bambu(\/|$)/];

/** Keep API tokens to their scope: read tokens only read (the MCP endpoint checks each tool itself). */
export async function tokenGuard(c: Context<Env>, next: Next) {
  const t = c.get("token");
  if (t) {
    const path = c.req.path;
    if (TOKEN_OFF_LIMITS.some((re) => re.test(path))) return c.json({ error: `API tokens can't do this; use ${BRAND.name} in the browser` }, 403);
    if (t.scope === "read" && !["GET", "HEAD"].includes(c.req.method) && path !== "/mcp") return c.json({ error: "this token is read-only" }, 403);
    // Deleting a whole project, or carrying one off, stays in the browser too (PARSEC-T-36.5).
    if (/^\/api(\/p\/[^/]+)?\/project(\/export)?$/.test(path) && ["DELETE", "GET"].includes(c.req.method) && (c.req.method === "DELETE" || path.endsWith("/export")))
      return c.json({ error: `API tokens can't do this; use ${BRAND.name} in the browser` }, 403);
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
    const email = parsed.data.email.trim().toLowerCase().slice(0, 320);
    const outcome = await login.login(deps, { ...parsed.data, ip: clientIp(c), userAgent: c.req.header("user-agent") }, (userId, mail, until) =>
      void audit(sql, { actorId: null, action: "auth.locked", targetUserId: userId, detail: { email: mail, until } }),
    );
    // Every sign-in and every failure is in the audit log (PARSEC-T-34.1); waiting for a code isn't either yet.
    const failed = (reason: string) => audit(sql, { actorId: null, action: "auth.failed", detail: { email, reason } });
    switch (outcome.kind) {
      case "throttled": {
        noAuditHere();
        const seconds = Math.ceil(outcome.retryAfterMs / 1000);
        c.header("Retry-After", String(seconds));
        return c.json({ error: `too many attempts; try again in ${seconds}s`, retryAfterSeconds: seconds }, 429);
      }
      case "rejected":
        await failed(parsed.data.totpCode ? "wrong password or code" : "wrong password");
        // One message for every failure — wrong account, wrong password, wrong code.
        return c.json({ error: "invalid credentials" }, 401);
      case "totp_required":
        noAuditHere();
        return c.json({ status: "totp_required" });
      case "locked": {
        await failed("locked");
        const minutes = Math.max(1, Math.ceil((outcome.until.getTime() - Date.now()) / 60_000));
        return c.json({ error: `this account is locked after too many wrong passwords; try again in ${minutes} minute${minutes === 1 ? "" : "s"}, or ask an admin to unlock it`, status: "locked" }, 403);
      }
      case "pending":
        await failed("waiting for approval");
        return c.json({ error: "your account is waiting for an admin to let you in; try again once they have", status: "pending" }, 403);
      case "disabled":
        await failed("account turned off");
        return c.json({ error: "this account has been turned off; ask an admin", status: "disabled" }, 403);
      case "session":
        await audit(sql, { actorId: outcome.userId, action: "auth.signed_in", targetUserId: outcome.userId, detail: { method: "password" } });
        await settleHelp(sql, outcome.userId, null); // they got in by themselves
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
    const weak = await passwordProblem(sql, input.password, input.email);
    if (weak) return c.json({ error: weak }, 400);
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
      // Admins hear of it from the audit entry (src/domain/adminAlerts.ts).
      await audit(sql, { actorId: userId, ip, action: "signup.requested", targetUserId: userId, detail: { email: input.email.trim().toLowerCase(), name: input.displayName?.trim() ?? "", note: input.note?.slice(0, 120) ?? "" } });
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

  /**
   * "Forgot your password?" and "Lost your phone?" (PARSEC-T-46.2): tells the admins, since Parsec sends no email. It
   * answers the same, and as fast, whether or not the address has an account: the looking up happens after the answer.
   */
  r.post("/help", async (c) => {
    const parsed = z.object({ email: z.string().min(3).max(320), kind: z.enum(["password", "phone"]).default("password"), human: z.string().max(2048).optional() }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "type the email you sign in with" }, 400);
    const ip = clientIp(c);
    const tkeys = { account: `help:${ip}`, ip: `help:${ip}` };
    if (!(await throttle.check(sql, tkeys)).allowed) return c.json({ error: "too many tries; wait a few minutes" }, 429);
    // Unlike asking for an account, this also works where the human check isn't set up: it can only remind an admin.
    if (turnstileKeys()) {
      const check = await verifyHuman(parsed.data.human, ip, "help");
      if (!check.ok) return c.json({ error: humanMessage[check.reason] }, check.reason === "unreachable" ? 502 : 400);
    }
    await throttle.recordFailure(sql, tkeys);
    noAuditHere(); // askForHelp logs it, when there's an account to ask for
    void askForHelp(sql, parsed.data.email, parsed.data.kind, ip).catch((e) => console.error("[sign-in help]", e));
    return c.json({ status: "asked" }, 202);
  });

  /** A password reset link an admin made (PARSEC-T-18.6): who it's for, so the page can say so. */
  r.get("/reset/:token", async (c) => {
    const link = await findResetLink(sql, c.req.param("token"));
    if (!link) return c.json({ error: "this reset link has been used, replaced or has expired; ask an admin for a new one" }, 404);
    return c.json(link);
  });

  r.post("/reset/:token", async (c) => {
    const parsed = z.object({ password: z.string().min(1).max(1024) }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "send the new password" }, 400);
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
    if (!id) noAuditHere();
    if (id) await sessions.revoke(sql, id).catch(() => {});
    sessions.clearSessionCookie(c, config.secure);
    return c.json({ ok: true });
  });

  /** Who am I. The app calls this on load. */
  r.get("/session", async (c) => {
    const userId = c.get("userId");
    if (!userId) {
      const site = await siteSettings(sql);
      const rules = await securitySettings(sql);
      // The default project, when it's public, is linked from the sign-in page; an install without one links nothing.
      const def = await defaultProject(sql);
      const showcase = def?.public ? { slug: def.slug, name: def.name } : null;
      return c.json({ authenticated: false, oidcAvailable: oidc() !== null, signupMode: site.signupMode, passwordMin: rules.passwordMin, turnstileSiteKey: turnstileKeys()?.siteKey ?? null, edition: edition(), capabilities: capabilities(), brand: publicBrand(), showcase, defaultProject: def !== null });
    }
    const perms = c.get("permissions") ?? new Set<Permission>();
    const due = c.get("twoFactorDue") ?? null;
    const m = await maintenanceState(sql);
    const [roleRow] = await sql<{ name: string }[]>`select r.name from users u join roles r on r.id = u.role where u.id = ${userId}`;
    const [u] = await sql<{ email: string; display_name: string; totp: Date | null; has_password: boolean; password_at: Date | null; linked: number; role: SiteRole; print_from: "studio" | "app" }[]>`
      select u.print_from, u.email, u.display_name, c.totp_confirmed_at as totp, c.password_hash is not null as has_password, c.password_updated_at as password_at, u.role,
        (select count(*)::int from identities i where i.user_id = u.id) as linked
      from users u left join credentials c on c.user_id = u.id where u.id = ${userId}`;
    return c.json({
      authenticated: true,
      user: { id: userId, email: u.email, displayName: u.display_name },
      // How they like to print (PARSEC-T-39.3): the plate's file for Bambu Studio, or started from here.
      printFrom: u.print_from,
      hasPassword: u.has_password === true,
      passwordChangedAt: u.has_password ? u.password_at : null,
      totpEnrolled: u.totp !== null,
      d3AuthLinked: u.linked > 0,
      role: u.role,
      roleName: roleRow?.name ?? u.role,
      permissions: [...perms].sort(),
      // Can open Admin: holds any admin permission.
      isAdmin: [...perms].some((p) => p.startsWith("admin.")),
      canCreateProjects: perms.has("projects.create"),
      // Requests waiting on an admin, and alerts they haven't seen, for the badge in the sidebar (PARSEC-T-34.5).
      ...(perms.has("admin.users") ? { pendingRequests: await pendingCount(sql) } : {}),
      ...(perms.has("admin.audit") ? { adminAlerts: await unseenAlertCount(sql, userId) } : {}),
      // Two-factor the rules ask of them (PARSEC-T-34.4): due when; past that date, only setting it up works.
      twoFactorDue: due,
      passwordMin: (await securitySettings(sql)).passwordMin,
      maintenance: m.on ? { message: m.message, since: m.since } : null,
      oidcAvailable: oidc() !== null,
      // Which edition this is and what it can do with printers (PARSEC-T-23.1).
      edition: edition(),
      capabilities: capabilities(),
      brand: publicBrand(),
      // Their plan on hosted Parsec (PARSEC-T-23.2); null when self-hosted.
      plan: await accountPlan(sql, userId),
      // Whether the old root paths (/queues, /api/project…) have a project behind them; a new install may have none.
      defaultProject: (await defaultProject(sql)) !== null,
    });
  });

  r.post("/password", requireUser, async (c) => {
    const body = z.object({ current: z.string().min(1).max(1024), next: z.string().min(1).max(1024) }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "send the current password and the new one" }, 400);
    const userId = c.get("userId")!;
    const [row] = await sql<{ email: string; hash: string }[]>`select u.email, c.password_hash as hash from users u join credentials c on c.user_id = u.id where u.id = ${userId}`;
    if (!row) return c.json({ error: "this account signs in with D3 Auth and has no password" }, 400);
    const weak = await passwordProblem(sql, body.data.next, row.email);
    if (weak) return c.json({ error: `the new password: ${weak.replace(/^the password /, "")}` }, 400);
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
      await audit(sql, { actorId: userId, action: "auth.signed_in", targetUserId: userId, detail: { method: "D3 Auth" } });
      sessions.writeSessionCookie(c, s.token, config.secure);
      return c.redirect(to);
    } catch (e) {
      if (e instanceof OidcError) return c.redirect(`/signin?${new URLSearchParams({ error: e.message })}`);
      throw e;
    }
  });
  return r;
}
