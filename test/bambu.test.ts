import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { upsertOwner } from "../src/auth/login.ts";
import { createToken } from "../src/auth/tokens.ts";
import { jwtClaims, maskEmail, setBambuTransport, tokensFrom } from "../src/bambu/cloud.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { checkAccounts } from "../src/domain/bambuAccounts.ts";
import { createApp } from "../src/server.ts";

/** P-21 / T-21.3: linking a Bambu account, against a stand-in for Bambu's API. */

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (claims: Record<string, unknown>) => `${b64({ alg: "HS256" })}.${b64(claims)}.c2lnbmF0dXJlc2ln`;
const TOKEN = jwt({ username: "u_1111", exp: Math.floor(Date.now() / 1000) + 90 * 86400, n: 1 });
const TFA_TOKEN = jwt({ username: "u_2222", n: 2 });
const DEAD_TOKEN = jwt({ username: "u_3333", n: 3 });
const PASSWORD = "bambu-password-do-not-log";

// ---------- a stand-in for Bambu ----------
const sent: { email: string; type: string }[] = [];
let csrfWorks = true;
let firewall = false;
let robotCheck = false;
const dead = new Set<string>();
const bambu = new Hono();
bambu.post("/v1/user-service/user/login", async (c) => {
  if (firewall) return c.html("<html>Attention Required! | Cloudflare</html>", 403);
  const b = await c.req.json<{ account: string; password?: string; code?: string; captcha_id?: string; pass_token?: string }>();
  // The robot check: refuse until a solved GeeTest result (pass_token) is forwarded.
  if (robotCheck && b.pass_token !== "ok-token")
    return c.json({ error: "We need to confirm that you are not a robot.", captchaId: "abc", apiServers: ["gcaptcha4.geetest.com"], staticServers: ["static.geetest.com"] }, 418);
  if (b.code !== undefined) {
    if (b.code === "123456") return c.json({ accessToken: TOKEN, refreshToken: TOKEN, expiresIn: 7776000, loginType: "" });
    if (b.code === "111111") return c.json({ code: 1, error: "expired" }, 400);
    return c.json({ code: 2, error: "incorrect" }, 400);
  }
  // Bambu's own wording, 2026-12-13.
  if (b.password !== PASSWORD) return c.json({ code: 1, error: "Incorrect account or password." }, 400);
  if (b.account.startsWith("code")) return c.json({ loginType: "verifyCode", accessToken: "" });
  if (b.account.startsWith("tfa")) return c.json({ loginType: "tfa", tfaKey: "tfa-key-1" });
  return c.json({ accessToken: b.account.startsWith("dead") ? DEAD_TOKEN : TOKEN, refreshToken: TOKEN, expiresIn: 7776000, loginType: "" });
});
bambu.post("/v1/user-service/user/sendemail/code", async (c) => {
  sent.push(await c.req.json());
  return c.json({});
});
bambu.get("/api/csrf", (c) => (csrfWorks ? c.body(null, 204, { "Set-Cookie": "bbl_csrf_token=csrf123; Path=/" }) : c.body(null, 204)));
bambu.post("/api/sign-in/tfa", async (c) => {
  if (c.req.header("x-bbl-csrf-token") !== "csrf123") return c.json({ error: "missing_cookie" }, 403);
  const b = await c.req.json<{ tfaKey: string; tfaCode: string }>();
  if (b.tfaKey !== "tfa-key-1" || b.tfaCode !== "654321") return c.text("Incorrect code", 400);
  return c.json({}, 200, { "Set-Cookie": `token=${TFA_TOKEN}; Path=/; HttpOnly` });
});
const authed = (c: { req: { header: (n: string) => string | undefined } }) => {
  const t = (c.req.header("authorization") ?? "").replace(/^Bearer /, "");
  return t && !dead.has(t) && t !== DEAD_TOKEN ? t : null;
};
bambu.get("/v1/design-user-service/my/preference", (c) => {
  const t = authed(c);
  if (!t) return c.json({ message: "unauthorized" }, 401);
  return c.json({ uid: Number(String(jwtClaims(t)?.username).slice(2)) });
});
bambu.get("/v1/iot-service/api/user/bind", (c) => {
  if (!authed(c)) return c.json({ message: "unauthorized" }, 401);
  return c.json({
    message: "success",
    code: null,
    devices: [
      { dev_id: "03919D000000001", name: "A1 one", online: true, print_status: "RUNNING", dev_model_name: "N2S", dev_product_name: "A1", dev_access_code: "SECRET99", nozzle_diameter: 0.4 },
      { dev_id: "03919D000000002", name: "A1 two", online: false, print_status: "IDLE", dev_model_name: "N2S", dev_product_name: "A1", dev_access_code: "SECRET98", nozzle_diameter: 0.4 },
    ],
  });
});

// ---------- Parsec ----------
const app = createApp(() => null);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const j = async (r: Response | Promise<Response>): Promise<any> => (await r).json();
const OWNER = { email: "admin@parsec.test", password: "integration-admin-password" };
let ip = 0;
async function req(path: string, init: RequestInit & { cookie?: string; json?: unknown; bearer?: string; ip?: string } = {}) {
  const headers: Record<string, string> = {
    Origin: "http://localhost:5183",
    ...(init.cookie ? { Cookie: init.cookie } : {}),
    ...(init.bearer ? { Authorization: `Bearer ${init.bearer}` } : {}),
    ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
    "cf-connecting-ip": init.ip ?? `10.31.0.${++ip}`,
  };
  return app.request(path, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
}
const cookieOf = (r: Response) => (r.headers.get("set-cookie") ?? "").split(";")[0];
let admin = "";
let adminId = "";
const signin = (json: unknown, ipAddr?: string) => req("/api/bambu/signin", { method: "POST", cookie: admin, json, ip: ipAddr });
const code = (c: string, ipAddr?: string) => req("/api/bambu/signin/code", { method: "POST", cookie: admin, json: { code: c }, ip: ipAddr });
const linkToken = (json: unknown) => req("/api/bambu/signin/token", { method: "POST", cookie: admin, json });

beforeAll(async () => {
  setBambuTransport({
    fetch: async (url, init) => bambu.request(url, init),
    hosts: { global: { api: "http://api.bambu.test", web: "http://web.bambu.test", mqtt: "mqtt.bambu.test" } },
  });
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
  await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, OWNER.email, OWNER.password);
  admin = cookieOf(await req("/api/auth/login", { method: "POST", json: OWNER }));
  adminId = (await sql<{ id: string }[]>`select id from users where email = ${OWNER.email}`)[0].id;
}, 60_000);

afterAll(async () => {
  setBambuTransport(null);
  await sql.end();
});

beforeEach(async () => {
  sent.length = 0;
  csrfWorks = true;
  firewall = false;
  dead.clear();
  await sql`delete from bambu_accounts`;
  await sql`delete from auth_throttle`;
  await req("/api/bambu/signin/cancel", { method: "POST", cookie: admin });
});

describe("the Bambu client", () => {
  it("reads expiry from expiresIn, else the token, else 90 days", () => {
    const now = Date.UTC(2026, 11, 13);
    expect(tokensFrom({ accessToken: "x", expiresIn: 86400 }, now).expiresAt.getTime()).toBe(now + 86_400_000);
    expect(tokensFrom({ accessToken: jwt({ exp: 2_000_000_000 }) }, now).expiresAt.getTime()).toBe(2_000_000_000_000);
    expect(tokensFrom({ accessToken: "opaque" }, now).expiresAt.getTime()).toBe(now + 90 * 86_400_000);
  });
  it("masks an email for people who don't own it", () => {
    expect(maskEmail("matthew@example.com")).toBe("ma•••@example.com");
  });
});

describe("signing in", () => {
  it("links straight away when Bambu hands back a token, and never shows or logs the token or password", async () => {
    const r = await signin({ email: "maker@example.com", password: PASSWORD });
    expect(r.status).toBe(200);
    const b = await j(r);
    expect(b).toMatchObject({ next: "linked", account: { email: "maker@example.com", region: "global", mqttUser: "u_1111", status: "linked" } });
    const state = await req("/api/bambu", { cookie: admin }).then((x) => x.text());
    expect(state).not.toContain(TOKEN);
    const [row] = await sql<{ access_token: string; bambu_uid: string; expires_at: Date }[]>`select access_token, bambu_uid, expires_at from bambu_accounts`;
    expect(row.access_token).not.toContain(TOKEN.slice(0, 20));
    expect(row.bambu_uid).toBe("1111");
    expect(row.expires_at.getTime()).toBeGreaterThan(Date.now() + 89 * 86_400_000);
    const leaks = await sql<{ n: number }[]>`
      select (select count(*) from diag_events where detail::text like ${`%${PASSWORD}%`} or message like ${`%${PASSWORD}%`} or detail::text like ${`%${TOKEN.slice(0, 30)}%`})
        + (select count(*) from audit_log where detail::text like ${`%${PASSWORD}%`}) as n`;
    expect(leaks[0].n).toBe(0);
    const audit = await sql<{ action: string }[]>`select action from audit_log where action like 'bambu.%'`;
    expect(audit.map((a) => a.action)).toContain("bambu.linked");
  });

  it("links by pasting an access token, even past Bambu's robot check; a dead token is refused", async () => {
    // The paste-a-token path never touches the login endpoint, so the robot check can't block it (PARSEC-T-21.9).
    robotCheck = true;
    try {
      const ok = await j(linkToken({ token: `Bearer ${TOKEN}`, email: "maker@example.com" }));
      expect(ok).toMatchObject({ next: "linked", account: { mqttUser: "u_1111", email: "maker@example.com", status: "linked" } });
      expect(sent).toHaveLength(0); // no emailed code

      const bad = await linkToken({ token: DEAD_TOKEN, email: "maker@example.com" });
      expect(bad.status).toBe(400);
      expect((await j(bad)).kind).toBe("unauthorized");
      // the bad retry didn't unlink the good account
      expect((await j(req("/api/bambu", { cookie: admin }))).account.status).toBe("linked");
    } finally {
      robotCheck = false;
    }
  });

  it("with no password, Bambu emails a code; a wrong code is refused, an expired one sends a fresh one", async () => {
    const r = await j(signin({ email: "maker@example.com" }));
    expect(r).toEqual({ next: "code", email: "maker@example.com" });
    expect(sent).toEqual([{ email: "maker@example.com", type: "codeLogin" }]);
    expect((await j(req("/api/bambu", { cookie: admin }))).pending).toMatchObject({ step: "code", email: "maker@example.com" });

    const wrong = await code("999999");
    expect(wrong.status).toBe(400);
    expect((await j(wrong)).kind).toBe("code_incorrect");
    const expired = await code("111111");
    expect((await j(expired)).kind).toBe("code_expired");
    expect(sent).toHaveLength(2);

    const ok = await j(code("123 456"));
    expect(ok).toMatchObject({ next: "linked", account: { mqttUser: "u_1111" } });
    expect((await j(req("/api/bambu", { cookie: admin }))).pending).toBeNull();
  });

  it("a password that Bambu wants a code for too: Parsec asks Bambu to send it", async () => {
    expect(await j(signin({ email: "code@example.com", password: PASSWORD }))).toEqual({ next: "code", email: "code@example.com" });
    expect(sent.map((s) => s.email)).toEqual(["code@example.com"]);
    expect((await j(code("123456"))).next).toBe("linked");
  });

  it("an authenticator code goes to bambulab.com with its cookie, and the token comes back as a cookie", async () => {
    expect(await j(signin({ email: "tfa@example.com", password: PASSWORD }))).toEqual({ next: "tfa", email: "tfa@example.com" });
    expect((await code("000000")).status).toBe(400);
    const ok = await j(code("654321"));
    expect(ok).toMatchObject({ next: "linked", account: { mqttUser: "u_2222" } });
  });

  it("when Bambu's cookie step fails, it says so and the person can switch to an emailed code", async () => {
    csrfWorks = false;
    await signin({ email: "tfa@example.com", password: PASSWORD });
    const r = await code("654321");
    expect(r.status).toBe(409);
    expect(await j(r)).toMatchObject({ kind: "csrf", fallback: "code" });
    expect(await j(req("/api/bambu/signin/resend", { method: "POST", cookie: admin }))).toEqual({ email: "tfa@example.com" });
    expect((await j(code("123456"))).next).toBe("linked");
  });

  it("a code with no sign-in in progress asks to start again", async () => {
    const r = await code("123456");
    expect(r.status).toBe(409);
    expect((await j(r)).restart).toBe(true);
  });

  it("wrong passwords slow down; Bambu's firewall doesn't count against the person", async () => {
    const from = "10.32.0.1";
    for (let i = 0; i < 4; i++) {
      const r = await signin({ email: "maker@example.com", password: "nope" }, from);
      expect(r.status).toBe(400);
      const b = await j(r);
      expect(b.kind).toBe("bad_password");
      expect(b.error).toMatch(/Google or Apple/);
    }
    const slowed = await signin({ email: "maker@example.com", password: PASSWORD }, from);
    expect(slowed.status).toBe(429);
    expect(slowed.headers.get("retry-after")).toBeTruthy();

    await sql`delete from auth_throttle`;
    firewall = true;
    for (let i = 0; i < 5; i++) {
      const r = await signin({ email: "maker@example.com", password: PASSWORD }, from);
      expect(r.status).toBe(424);
      expect((await j(r)).kind).toBe("blocked");
    }
    firewall = false;
    const events = await sql<{ kind: string }[]>`select kind from diag_events where kind = 'bambu.signin.failed'`;
    expect(events.length).toBeGreaterThanOrEqual(9);
  });

  it("hands Bambu's robot check to the person, then signs in with the solved result", async () => {
    await sql`delete from auth_throttle`;
    robotCheck = true;
    try {
      // Bambu asks for the check: Parsec passes the challenge to the browser (200, not a failure).
      const asked = await signin({ email: "maker@example.com", password: PASSWORD }, "10.32.0.2");
      expect(asked.status).toBe(200);
      const b = await j(asked);
      expect(b.next).toBe("captcha");
      expect(b.captcha.captchaId).toBe("abc");
      // It isn't counted as a wrong password, so there's no slow-down.
      expect((await sql`select 1 from auth_throttle`).length).toBe(0);
      // The person solves it; Parsec forwards the result and Bambu lets them in.
      const solved = await signin(
        { email: "maker@example.com", password: PASSWORD, captcha: { captchaId: "abc", lotNumber: "l", captchaOutput: "o", passToken: "ok-token", genTime: "g" } },
        "10.32.0.2",
      );
      expect(solved.status).toBe(200);
      expect((await j(solved)).next).toBe("linked");
      expect((await sql`select 1 from diag_events where kind = 'bambu.signin.captcha'`).length).toBeGreaterThanOrEqual(1);
    } finally {
      robotCheck = false;
      await sql`delete from auth_throttle where 1=1`;
      await sql`delete from bambu_accounts`;
    }
  });
});

describe("a linked account", () => {
  it("lists the account's printers without their LAN codes", async () => {
    await signin({ email: "maker@example.com", password: PASSWORD });
    const r = await req("/api/bambu/devices", { cookie: admin });
    const text = await r.text();
    expect(text).not.toContain("SECRET9");
    const extra = { libraryKey: "a1", attached: null, sameSerial: null };
    expect(JSON.parse(text).devices).toEqual([
      { serial: "03919D000000001", name: "A1 one", online: true, printStatus: "RUNNING", modelCode: "N2S", productName: "A1", nozzle: 0.4, ...extra },
      { serial: "03919D000000002", name: "A1 two", online: false, printStatus: "IDLE", modelCode: "N2S", productName: "A1", nozzle: 0.4, ...extra },
    ]);
  });

  it("a token Bambu stops accepting turns into 'sign in again'", async () => {
    await signin({ email: "dead@example.com", password: PASSWORD });
    await checkAccounts(sql, config.secretKey, config.baseUrl);
    const s = await j(req("/api/bambu", { cookie: admin }));
    expect(s.account).toMatchObject({ status: "needs_signin" });
    expect((await j(req("/api/bambu/check", { method: "POST", cookie: admin }))).ok).toBe(false);
    // Signing in again fixes it.
    await signin({ email: "maker@example.com", password: PASSWORD });
    expect((await j(req("/api/bambu", { cookie: admin }))).account.status).toBe("linked");
    expect((await j(req("/api/bambu/check", { method: "POST", cookie: admin }))).ok).toBe(true);
  });

  it("warns once, a week before the sign-in runs out", async () => {
    await signin({ email: "maker@example.com", password: PASSWORD });
    await sql`update bambu_accounts set expires_at = now() + interval '3 days'`;
    await checkAccounts(sql, config.secretKey, config.baseUrl);
    const [a] = await sql<{ expiry_warned_at: Date | null }[]>`select expiry_warned_at from bambu_accounts`;
    expect(a.expiry_warned_at).not.toBeNull();
    await checkAccounts(sql, config.secretKey, config.baseUrl);
    expect((await sql`select 1 from diag_events where kind = 'bambu.token.expiring'`).length).toBe(1);
  });

  it("unlinking deletes Parsec's copy; an admin can unlink someone else's", async () => {
    await signin({ email: "maker@example.com", password: PASSWORD });
    expect((await req("/api/bambu", { method: "DELETE", cookie: admin })).status).toBe(200);
    expect((await sql`select 1 from bambu_accounts`).length).toBe(0);
    expect((await req("/api/bambu", { method: "DELETE", cookie: admin })).status).toBe(404);
    await signin({ email: "maker@example.com", password: PASSWORD });
    expect((await req(`/api/admin/users/${adminId}/bambu`, { method: "DELETE", cookie: admin })).status).toBe(204);
    const [a] = await sql<{ detail: { by: string } }[]>`select detail from audit_log where action = 'bambu.unlinked' order by id desc limit 1`;
    expect(a.detail.by).toBe("self");
  });

  it("API tokens can't reach it, and signed-out visitors can't either", async () => {
    const t = await createToken(sql, adminId, { name: "test", scope: "write" });
    expect((await req("/api/bambu", { bearer: t.token })).status).toBe(403);
    expect((await req("/api/bambu")).status).toBe(401);
  });
});
