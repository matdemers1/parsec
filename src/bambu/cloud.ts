
import { BRAND } from "../brand.ts";/**
 * Bambu Lab's cloud API (PARSEC-T-21.3): every call Parsec makes to Bambu lives here, so when Bambu changes something
 * there's one place to fix. The API is unofficial; the shapes follow the maintained Home Assistant integration
 * (greghesp/ha-bambulab, pybambu/bambu_cloud.py) and the OpenBambuAPI notes, as of December 2026.
 *
 * Sign-in has three shapes: a token straight away; "verifyCode", where Bambu emails a six-digit code; or "tfa", an
 * authenticator-app code, checked on bambulab.com (not the API host) behind a CSRF cookie, with the token returned as
 * a cookie. Tokens last about 90 days. Bambu's refresh endpoint answers 401 these days, so there is no refresh: the
 * person signs in again.
 *
 * Nothing here logs or stores anything; callers decide what to keep. Errors carry a `kind` the routes turn into words.
 */

export type Region = "global" | "cn";

export type BambuErrorKind =
  | "bad_password"
  | "code_incorrect"
  | "code_expired"
  | "unauthorized"
  | "blocked"
  | "rate_limited"
  /** Bambu wants a human to pass a robot check (HTTP 418 + a GeeTest captcha), usually after several wrong tries. Parsec can't. */
  | "captcha"
  | "csrf"
  | "network"
  | "unexpected";

export class BambuError extends Error {
  constructor(
    public kind: BambuErrorKind,
    message: string,
    public status?: number,
    /** A captcha error carries the GeeTest challenge Bambu handed back, for the browser to solve. */
    public data?: unknown,
  ) {
    super(message);
    this.name = "BambuError";
  }
}

export interface Hosts {
  /** api.bambulab.com: sign-in, devices, tasks. */
  api: string;
  /** bambulab.com: the authenticator-app (TFA) sign-in step. */
  web: string;
  /** Cloud MQTT broker host. */
  mqtt: string;
}

export const HOSTS: Record<Region, Hosts> = {
  global: { api: "https://api.bambulab.com", web: "https://bambulab.com", mqtt: "us.mqtt.bambulab.com" },
  cn: { api: "https://api.bambulab.cn", web: "https://bambulab.cn", mqtt: "cn.mqtt.bambulab.com" },
};

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Tests swap in a fake Bambu (and hosts); production uses the real ones. */
let transport: { fetch: Fetch; hosts?: Partial<Record<Region, Hosts>> } = { fetch: (i, init) => fetch(i, init) };
export function setBambuTransport(t: { fetch: Fetch; hosts?: Partial<Record<Region, Hosts>> } | null) {
  transport = t ?? { fetch: (i, init) => fetch(i, init) };
}
export const hostsFor = (region: Region): Hosts => transport.hosts?.[region] ?? HOSTS[region];

// Parsec says who it is rather than posing as another client, so Bambu can tell it apart if it ever needs to.
const HEADERS: Record<string, string> = {
  "User-Agent": "parsec-print-planner/1.0 (+https://parsec.dormice.ai)",
  "X-BBL-Client-Name": "parsec",
  "X-BBL-Client-Type": "homeautomation",
  "X-BBL-Client-Version": "01.00.00.00",
  "X-BBL-Language": "en-US",
  "X-BBL-OS-Type": "linux",
  accept: "application/json",
  "Content-Type": "application/json",
};

const TIMEOUT_MS = 15_000;

async function call(url: string, init: RequestInit & { token?: string; headers?: Record<string, string> } = {}): Promise<Response> {
  const { token, headers, ...rest } = init;
  try {
    return await transport.fetch(url, {
      ...rest,
      headers: { ...HEADERS, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new BambuError("network", `couldn't reach Bambu (${(e as Error).message})`);
  }
}

export const ROBOT_CHECK = "Bambu wants a quick robot check before it signs you in";

/** A GeeTest v4 challenge Bambu hands back (HTTP 418) so a person can prove they're human (PARSEC-T-21.8). */
export interface CaptchaChallenge {
  captchaId: string;
  apiServers?: string[];
  staticServers?: string[];
  [k: string]: unknown;
}
/** What GeeTest hands back once the person solves it, passed on to Bambu. */
export interface CaptchaSolution {
  captchaId: string;
  lotNumber: string;
  captchaOutput: string;
  passToken: string;
  genTime: string;
}
/**
 * The one place that decides how a solved captcha rides along with a login. Bambu doesn't document it, so this sends
 * GeeTest's own field names (snake_case) at the top level — the usual shape. If Bambu wants them nested or named
 * differently, this is the only line to change; the full 418 body and the retry's answer are logged, so one real
 * sign-in shows the right shape.
 */
function withCaptcha(base: Record<string, unknown>, c?: CaptchaSolution): Record<string, unknown> {
  if (!c) return base;
  return { ...base, captcha_id: c.captchaId, lot_number: c.lotNumber, captcha_output: c.captchaOutput, pass_token: c.passToken, gen_time: c.genTime };
}
/** Bambu's robot-check refusal, with the challenge pulled out when the body is the GeeTest JSON. Null if it isn't one. */
function captchaError(text: string, status?: number): BambuError | null {
  if (!/captchaId|not a robot/i.test(text)) return null;
  let data: CaptchaChallenge | undefined;
  try {
    const b = JSON.parse(text) as CaptchaChallenge;
    if (b && b.captchaId) data = b;
  } catch {
    /* not JSON: still a robot check, just without the challenge to show */
  }
  return new BambuError("captcha", data ? ROBOT_CHECK : `${ROBOT_CHECK} (${text.slice(0, 200)})`, status, data);
}
const WRONG_PASSWORD =
  `Bambu says that email and password don't match. If you sign in to Bambu with Google or Apple there's no Bambu password: leave it blank and ${BRAND.name} emails you a code.`;

/** Turn Bambu's (and Cloudflare's) refusals into kinds. Returns the body text for callers that look further. */
async function refuse(res: Response, where: string): Promise<never> {
  const text = await res.text().catch(() => "");
  if ((res.status === 403 || res.status === 429) && /cloudflare/i.test(text))
    throw new BambuError("blocked", "Bambu's firewall (Cloudflare) turned the request away; try again later", res.status);
  const cap = captchaError(text, res.status);
  if (cap) throw cap;
  if (res.status === 429) throw new BambuError("rate_limited", "Bambu says too many requests; wait a few minutes and try again", 429);
  if (res.status === 403 && text.includes("missing_cookie")) throw new BambuError("csrf", "Bambu wanted a browser cookie for this step", 403);
  if (res.status === 401 || res.status === 403) throw new BambuError("unauthorized", "Bambu didn't accept the sign-in; sign in again", res.status);
  throw new BambuError("unexpected", `Bambu answered ${res.status} to ${where}${text ? `: ${text.slice(0, 200)}` : ""}`, res.status);
}

async function json<T>(res: Response, where: string): Promise<T> {
  if (!res.ok) await refuse(res, where);
  try {
    return (await res.json()) as T;
  } catch {
    throw new BambuError("unexpected", `Bambu's answer to ${where} wasn't JSON`, res.status);
  }
}

export interface Tokens {
  accessToken: string;
  refreshToken: string | null;
  /** From Bambu's expiresIn, else the token's own `exp`, else 90 days. */
  expiresAt: Date;
}

export type SignIn = { kind: "token"; tokens: Tokens } | { kind: "code" } | { kind: "tfa"; tfaKey: string };

interface LoginBody {
  accessToken?: string;
  refreshToken?: string;
  expiresIn?: number;
  loginType?: string;
  tfaKey?: string;
  code?: number | string;
}

export function tokensFrom(b: { accessToken: string; refreshToken?: string | null; expiresIn?: number | null }, now = Date.now()): Tokens {
  const fromJwt = jwtClaims(b.accessToken)?.exp;
  const expiresAt = b.expiresIn ? new Date(now + b.expiresIn * 1000) : typeof fromJwt === "number" ? new Date(fromJwt * 1000) : new Date(now + 90 * 86_400_000);
  return { accessToken: b.accessToken, refreshToken: b.refreshToken || null, expiresAt };
}

/** Step 1: email and password. */
export async function passwordSignIn(region: Region, email: string, password: string, captcha?: CaptchaSolution): Promise<SignIn> {
  const res = await call(`${hostsFor(region).api}/v1/user-service/user/login`, { method: "POST", body: JSON.stringify(withCaptcha({ account: email, password, apiError: "" }, captcha)) });
  if (res.status === 400) {
    const text = await res.text().catch(() => "");
    const cap = captchaError(text, 400);
    if (cap) throw cap;
    // Bambu's text has been "Incorrect password" and "Incorrect account or password." (2026-12-13).
    if (/incorrect|password|account.*(not.*exist|not.*registered)/i.test(text)) throw new BambuError("bad_password", WRONG_PASSWORD, 400);
    throw new BambuError("unexpected", `Bambu refused the sign-in: ${text.slice(0, 200)}`, 400);
  }
  const b = await json<LoginBody>(res, "sign-in");
  if (b.accessToken) return { kind: "token", tokens: tokensFrom({ accessToken: b.accessToken, refreshToken: b.refreshToken, expiresIn: b.expiresIn }) };
  if (b.loginType === "verifyCode") return { kind: "code" };
  if (b.loginType === "tfa" && b.tfaKey) return { kind: "tfa", tfaKey: b.tfaKey };
  throw new BambuError("unexpected", `Bambu asked for a kind of sign-in ${BRAND.name} doesn't know (${b.loginType ?? "none"})`);
}

/** Ask Bambu to email a sign-in code. */
export async function sendEmailCode(region: Region, email: string): Promise<void> {
  const res = await call(`${hostsFor(region).api}/v1/user-service/user/sendemail/code`, { method: "POST", body: JSON.stringify({ email, type: "codeLogin" }) });
  if (!res.ok) await refuse(res, "sending the code");
}

/** Step 2a: the code Bambu emailed. */
export async function codeSignIn(region: Region, email: string, code: string, captcha?: CaptchaSolution): Promise<Tokens> {
  const res = await call(`${hostsFor(region).api}/v1/user-service/user/login`, { method: "POST", body: JSON.stringify(withCaptcha({ account: email, code }, captcha)) });
  if (res.status === 400) {
    const raw = await res.clone().text().catch(() => "");
    const cap = captchaError(raw, 400);
    if (cap) throw cap;
    const b = (await res.json().catch(() => ({}))) as LoginBody;
    if (Number(b.code) === 1) throw new BambuError("code_expired", "that code has expired; ask for a new one", 400);
    if (Number(b.code) === 2) throw new BambuError("code_incorrect", "that code isn't right; check the latest email from Bambu", 400);
    throw new BambuError("unexpected", "Bambu refused the code", 400);
  }
  const b = await json<LoginBody>(res, "the code");
  if (!b.accessToken) throw new BambuError("unexpected", "Bambu accepted the code but sent no token");
  return tokensFrom({ accessToken: b.accessToken, refreshToken: b.refreshToken, expiresIn: b.expiresIn });
}

/** Step 2b: an authenticator-app code, on bambulab.com behind a CSRF cookie; the token comes back as a cookie. */
export async function tfaSignIn(region: Region, tfaKey: string, code: string): Promise<Tokens> {
  const web = hostsFor(region).web;
  const csrfRes = await call(`${web}/api/csrf`, { method: "GET" });
  const csrf = cookie(csrfRes, "bbl_csrf_token");
  if (!csrf) {
    if (!csrfRes.ok) await refuse(csrfRes, "the authenticator step");
    throw new BambuError("csrf", "Bambu's authenticator step didn't hand out its cookie; use an emailed code instead");
  }
  const res = await call(`${web}/api/sign-in/tfa`, {
    method: "POST",
    headers: { "x-bbl-csrf-token": csrf, Cookie: `bbl_csrf_token=${csrf}` },
    body: JSON.stringify({ tfaKey, tfaCode: code }),
  });
  if (res.status === 400) {
    const text = await res.text().catch(() => "");
    if (/incorrect code/i.test(text)) throw new BambuError("code_incorrect", "that authenticator code isn't right", 400);
    throw new BambuError("unexpected", `Bambu refused the authenticator code: ${text.slice(0, 200)}`, 400);
  }
  if (!res.ok) await refuse(res, "the authenticator code");
  const token = cookie(res, "token");
  if (!token) throw new BambuError("unexpected", "Bambu accepted the authenticator code but sent no token");
  return tokensFrom({ accessToken: token });
}

function cookie(res: Response, name: string): string | null {
  const all = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie") ?? ""];
  for (const c of all) {
    const m = new RegExp(`(?:^|[,;]\\s*)${name}=([^;]+)`).exec(c);
    if (m) return decodeURIComponent(m[1]);
  }
  return null;
}

/** The token's claims, if it's a JWT (base64url). */
export function jwtClaims(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Bambu's user id, which makes the cloud MQTT username ('u_' + uid). Newer tokens don't carry it, so it's asked for;
 * an older JWT's `username` is the fallback. Also the cheap call used to check a token still works.
 */
export async function userId(region: Region, token: string): Promise<string> {
  const res = await call(`${hostsFor(region).api}/v1/design-user-service/my/preference`, { token });
  if (res.ok) {
    const b = (await res.json().catch(() => ({}))) as { uid?: number | string };
    if (b.uid !== undefined && b.uid !== null && String(b.uid)) return String(b.uid);
  } else if (res.status === 401 || res.status === 403 || res.status === 429) await refuse(res, "the account check");
  const u = jwtClaims(token)?.username;
  if (typeof u === "string" && u.startsWith("u_")) return u.slice(2);
  if (!res.ok) await refuse(res, "the account check");
  throw new BambuError("unexpected", "Bambu didn't say which account this is");
}

export interface Device {
  serial: string;
  name: string;
  online: boolean;
  printStatus: string | null;
  /** Bambu's model code, e.g. BL-P001 (X1C), N2S (A1). */
  modelCode: string | null;
  /** Its marketing name, e.g. "X1 Carbon", "A1". */
  productName: string | null;
  nozzle: number | null;
  /** The LAN access code Bambu reports. Never stored or returned by Parsec; only here so the type is honest. */
  accessCode?: string;
}

interface RawDevice {
  dev_id?: string;
  name?: string;
  online?: boolean;
  print_status?: string;
  dev_model_name?: string;
  dev_product_name?: string;
  dev_access_code?: string;
  nozzle_diameter?: number;
}

/** The printers bound to the account. */
export async function devices(region: Region, token: string): Promise<Device[]> {
  const b = await json<{ devices?: RawDevice[] }>(await call(`${hostsFor(region).api}/v1/iot-service/api/user/bind`, { token }), "the printer list");
  return (b.devices ?? [])
    .filter((d): d is RawDevice & { dev_id: string } => typeof d.dev_id === "string" && d.dev_id.length > 0)
    .map((d) => ({
      serial: d.dev_id,
      name: d.name ?? d.dev_id,
      online: !!d.online,
      printStatus: d.print_status ?? null,
      modelCode: d.dev_model_name ?? null,
      productName: d.dev_product_name ?? null,
      nozzle: typeof d.nozzle_diameter === "number" ? d.nozzle_diameter : null,
    }));
}

export interface Task {
  id: number;
  serial: string;
  title: string;
  designTitle: string | null;
  plateIndex: number | null;
  /** 2 finished, 3 failed or stopped (observed); others unknown. */
  status: number;
  startedAt: Date | null;
  endedAt: Date | null;
  /** The slicer's estimate, seconds (not how long it took). */
  estSeconds: number | null;
  grams: number | null;
  cover: string | null;
  raw: Record<string, unknown>;
}

/** Recent print jobs on the account (Bambu returns about 20 unless asked for more). */
export async function tasks(region: Region, token: string, opts: { serial?: string; limit?: number } = {}): Promise<Task[]> {
  const q = new URLSearchParams();
  if (opts.serial) q.set("deviceId", opts.serial);
  if (opts.limit) q.set("limit", String(opts.limit));
  const b = await json<{ hits?: Record<string, unknown>[] }>(await call(`${hostsFor(region).api}/v1/user-service/my/tasks${q.size ? `?${q}` : ""}`, { token }), "the print history");
  const date = (v: unknown) => (typeof v === "string" && v ? new Date(v) : null);
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return (b.hits ?? [])
    .filter((t) => typeof t.id === "number" && (!opts.serial || t.deviceId === opts.serial))
    .map((t) => ({
      id: t.id as number,
      serial: String(t.deviceId ?? ""),
      title: String(t.title ?? ""),
      designTitle: typeof t.designTitle === "string" && t.designTitle ? t.designTitle : null,
      plateIndex: num(t.plateIndex),
      status: Number(t.status ?? 0),
      startedAt: date(t.startTime),
      endedAt: date(t.endTime),
      estSeconds: num(t.costTime),
      grams: num(t.weight),
      cover: typeof t.cover === "string" && t.cover ? t.cover : null,
      raw: t,
    }));
}

/** "ma•••@gmail.com", for showing an account to someone who isn't its owner. */
export function maskEmail(email: string): string {
  const [user, domain] = email.split("@");
  if (!domain) return "•••";
  return `${user.slice(0, Math.min(2, user.length))}•••@${domain}`;
}
