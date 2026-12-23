import * as webpush from "web-push";
import { decryptSecret, encryptSecret } from "../auth/totp.ts";
import type { Sql } from "../db/index.ts";
import type { Telemetry } from "../shared/telemetry.ts";
import { BRAND } from "../brand.ts";
import { handsOn } from "./handsOn.ts";

/**
 * Alerts (PARSEC-T-17.6): what a printer's reports mean for the person who owns it, and getting that to them without
 * the Bambu app. Three kinds, each switched on or off per channel:
 * - errors: a new printer error (HMS), or a pause that waits on someone (filament ran out, a nozzle clog…);
 * - failed: a print failed, or was stopped part-way;
 * - finished: a print finished (the bed needs clearing).
 * Channels: Bark (the owner's own Bark server URL) and browser notifications (Web Push), one choice per browser. What
 * comes during someone's quiet hours waits for the morning (PARSEC-T-46.1).
 */

export type AlertKind = "errors" | "failed" | "finished";
export interface Alert {
  kind: AlertKind;
  title: string;
  body: string;
  /** Repeats with the same key within a few minutes are dropped. */
  key: string;
  /** The printer's job name, on a finished print: the link can open that plate's check-in (PARSEC: print check-in). */
  job?: string | null;
}

/** What the last report said, for telling what's new. */
export interface AlertState {
  state: string | null;
  job: string | null;
  hms: string[];
  stage: number | null;
  printError: string | null;
}

const ACTIVE = new Set(["RUNNING", "PAUSE", "PREPARE", "SLICING"]);

/**
 * The alerts a new report brings, and the state to compare the next one with. The first report after connecting is
 * the baseline: errors already showing then were there before Parsec looked, and don't alert again on every restart.
 */
export function alertsFor(prev: AlertState | null, t: Telemetry, printer: string): { alerts: Alert[]; next: AlertState } {
  const next: AlertState = {
    state: t.state,
    job: t.job.name,
    hms: t.hms.filter((h) => h.severity !== "info").map((h) => h.code),
    // A pause you made yourself (16) isn't news.
    stage: t.stage?.attention && t.stage.code !== 16 ? t.stage.code : null,
    printError: t.printError?.code ?? null,
  };
  if (!prev) return { alerts: [], next };
  const out: Alert[] = [];
  const job = t.job.name ?? prev.job ?? "the print";
  for (const h of t.hms) {
    if (h.severity === "info" || prev.hms.includes(h.code)) continue;
    out.push({ kind: "errors", title: `${printer}: ${h.text ?? "printer error"}`, body: `HMS ${h.code}${t.state === "PAUSE" ? " · the print is paused" : ""}`, key: `hms:${h.code}` });
  }
  if (next.stage !== null && next.stage !== prev.stage && t.stage) {
    const what = t.stage.label.replace(/^Paused: /, "");
    out.push({ kind: "errors", title: `${printer} paused: ${what}`, body: `${job}${t.job.layer && t.job.layers ? ` · layer ${t.job.layer} of ${t.job.layers}` : ""}`, key: `stage:${next.stage}` });
  }
  const was = !!prev.state && ACTIVE.has(prev.state);
  if (t.state === "FAILED" && prev.state !== "FAILED") {
    out.push({ kind: "failed", title: `${printer}: print failed`, body: [job, t.printError?.text ?? (t.printError ? `error ${t.printError.code}` : null)].filter(Boolean).join(" · "), key: `failed:${job}` });
  } else if (t.state === "IDLE" && was) {
    out.push({ kind: "failed", title: `${printer}: print stopped`, body: `${job} ended before it finished`, key: `stopped:${job}` });
  } else if (t.state === "FINISH" && was) {
    out.push({ kind: "finished", title: `${printer} finished ${job}`, body: "Clear the bed for the next plate.", key: `finish:${job}`, job: t.job.name ?? prev.job });
  }
  return { alerts: out, next };
}

// ---------- settings ----------

export interface Channels {
  errors: boolean;
  failed: boolean;
  finished: boolean;
}
/**
 * Quiet hours (PARSEC-T-46.1): from and to in minutes after midnight where the person is, past midnight when `from` is
 * the later one. Kinds in `through` arrive anyway; everything else waits and comes as one message when they end.
 */
export interface Quiet {
  from: number;
  to: number;
  through: AlertKind[];
}
export interface AlertSettings {
  barkUrl: string | null;
  bark: Channels;
  quiet: Quiet | null;
}
const DEFAULT_BARK: Channels = { errors: true, failed: true, finished: false };

export async function alertSettings(sql: Sql, secretKey: string, userId: string): Promise<AlertSettings> {
  const [r] = await sql<{ bark_url: string | null; bark: Channels; quiet: Quiet | null }[]>`select bark_url, bark, quiet from alert_settings where user_id = ${userId}`;
  let barkUrl: string | null;
  try {
    barkUrl = r?.bark_url ? decryptSecret(r.bark_url, secretKey) : null;
  } catch {
    barkUrl = null;
  }
  return { barkUrl, bark: r?.bark ?? DEFAULT_BARK, quiet: r?.quiet ?? null };
}

export async function saveAlertSettings(sql: Sql, secretKey: string, userId: string, input: { barkUrl?: string | null; bark?: Channels; quiet?: Quiet | null }) {
  const cur = await alertSettings(sql, secretKey, userId);
  const barkUrl = input.barkUrl === undefined ? cur.barkUrl : input.barkUrl;
  const quiet = input.quiet === undefined ? cur.quiet : input.quiet;
  const sealed = barkUrl ? encryptSecret(barkUrl, secretKey) : null;
  await sql`
    insert into alert_settings (user_id, bark_url, bark, quiet) values (${userId}, ${sealed}, ${sql.json((input.bark ?? cur.bark) as never)}, ${quiet ? sql.json(quiet as never) : null})
    on conflict (user_id) do update set bark_url = excluded.bark_url, bark = excluded.bark, quiet = excluded.quiet, updated_at = now()`;
}

/** Whether it's quiet at `now` on a clock in `tz`. It goes by what the clock on the wall says, so clock changes need no care. */
export function isQuiet(q: Quiet | null, tz: string, now = new Date()): boolean {
  if (!q || q.from === q.to) return false;
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", hour: "numeric", minute: "numeric" }).formatToParts(now).map((x) => [x.type, Number(x.value)]));
  const at = p.hour * 60 + p.minute;
  return q.from < q.to ? at >= q.from && at < q.to : at >= q.from || at < q.to;
}

/** A Bark push URL is the server and the device key: https://bark.example/<key>. Nothing else is accepted. */
export function parseBarkUrl(url: string): { origin: string; key: string } | null {
  try {
    const u = new URL(url.trim());
    const key = u.pathname.split("/").filter(Boolean)[0];
    if (u.protocol !== "https:" || !key || !/^[A-Za-z0-9_-]{8,64}$/.test(key) || u.username || u.password) return null;
    return { origin: u.origin, key };
  } catch {
    return null;
  }
}

// ---------- sending ----------

export async function sendBark(url: string, a: Pick<Alert, "title" | "body" | "kind">, link: string) {
  const b = parseBarkUrl(url);
  if (!b) throw new Error("that isn't a Bark push URL (https://your-bark-server/your-device-key)");
  const res = await fetch(`${b.origin}/push`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ device_key: b.key, title: a.title, body: a.body, group: `${BRAND.name}`, url: link, level: a.kind === "finished" ? "active" : "timeSensitive", isArchive: "1" }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Bark said ${res.status}`);
}

let vapid: { publicKey: string; privateKey: string } | null = null;
/** The server's Web Push keys, made on first use and kept (private key sealed). */
export async function vapidKeys(sql: Sql, secretKey: string) {
  if (vapid) return vapid;
  const rows = await sql<{ name: string; value: string }[]>`select name, value from app_keys where name in ('vapid_public', 'vapid_private')`;
  const pub = rows.find((r) => r.name === "vapid_public")?.value;
  const priv = rows.find((r) => r.name === "vapid_private")?.value;
  if (pub && priv) vapid = { publicKey: pub, privateKey: decryptSecret(priv, secretKey) };
  else {
    const k = webpush.generateVAPIDKeys();
    await sql`insert into app_keys (name, value) values ('vapid_public', ${k.publicKey}), ('vapid_private', ${encryptSecret(k.privateKey, secretKey)}) on conflict (name) do nothing`;
    vapid = null;
    return vapidKeys(sql, secretKey);
  }
  return vapid;
}

/** Web Push wants an https: or mailto: contact for the sender; a local http address gets a placeholder. */
const vapidSubject = (baseUrl: string) => (baseUrl.startsWith("https://") ? baseUrl : "mailto:parsec@localhost");

/** To a person's browsers and phones: all of them, one, or those that want this kind. How many took it. */
export async function sendWeb(sql: Sql, secretKey: string, baseUrl: string, userId: string, a: Pick<Alert, "title" | "body" | "key">, link: string, only: { kind?: AlertKind; device?: number } = {}): Promise<number> {
  const subs = await sql<{ id: number; endpoint: string; p256dh: string; auth: string }[]>`
    select id, endpoint, p256dh, auth from push_subscriptions
    where user_id = ${userId} and (${only.device ?? null}::bigint is null or id = ${only.device ?? null}) and (${only.kind ?? null}::text is null or coalesce((channels->>${only.kind ?? ""})::boolean, true))`;
  if (!subs.length) return 0;
  const keys = await vapidKeys(sql, secretKey);
  let sent = 0;
  for (const s of subs) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title: a.title, body: a.body, url: link, tag: a.key }), {
        vapidDetails: { subject: vapidSubject(baseUrl), publicKey: keys.publicKey, privateKey: keys.privateKey },
        TTL: 3600,
        timeout: 15_000,
      });
      await sql`update push_subscriptions set last_ok_at = now() where id = ${s.id}`;
      sent++;
    } catch (e) {
      // The browser dropped the subscription (uninstalled, notifications turned off): forget it.
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await sql`delete from push_subscriptions where id = ${s.id}`;
    }
  }
  return sent;
}

// ---------- to one person, minding their quiet hours ----------

export interface Ctx {
  secretKey: string;
  baseUrl: string;
}
/** `note`: news about your account or your projects rather than a print. It goes everywhere you've set up. */
export type MessageKind = AlertKind | "note";
export interface Message {
  kind: MessageKind;
  title: string;
  body: string;
  key: string;
}

/** Send one message on the channels its person chose, or keep it until their quiet hours end. Never throws. */
export async function deliver(sql: Sql, ctx: Ctx, userId: string, m: Message, link: string, now = new Date()) {
  try {
    const s = await alertSettings(sql, ctx.secretKey, userId);
    if (s.quiet && !s.quiet.through.some((k) => k === m.kind) && isQuiet(s.quiet, (await handsOn(sql, userId)).tz, now)) {
      await sql`insert into held_alerts (user_id, kind, title, body, link) values (${userId}, ${m.kind}, ${m.title}, ${m.body}, ${link})`;
      return;
    }
    await send(sql, ctx, userId, s, m, link);
  } catch (e) {
    console.warn("[alerts]", (e as Error).message);
  }
}

async function send(sql: Sql, ctx: Ctx, userId: string, s: AlertSettings, m: Message, link: string) {
  const { kind } = m;
  if (s.barkUrl && (kind === "note" || s.bark[kind])) await sendBark(s.barkUrl, { ...m, kind: kind === "note" ? "finished" : kind }, link).catch((e) => console.warn(`[alerts] Bark: ${(e as Error).message}`));
  await sendWeb(sql, ctx.secretKey, ctx.baseUrl, userId, m, link, kind === "note" ? {} : { kind }).catch((e) => console.warn(`[alerts] browser: ${(e as Error).message}`));
}

/** Tell one person something that isn't about a print: a page to open goes with it. Never throws. */
export const notifyUser = (sql: Sql, ctx: Ctx, userId: string, a: { title: string; body: string; key: string }, path: string) => deliver(sql, ctx, userId, { ...a, kind: "note" }, new URL(path, ctx.baseUrl).toString());

export interface Held {
  kind: MessageKind;
  title: string;
  body: string;
  link: string;
}

/** What waited, as one message: the count of each kind in the title, what each was below it. One on its own stays itself. */
export function digest(held: Held[], home: string): Omit<Held, "kind"> {
  if (held.length === 1) return held[0];
  const n = (k: MessageKind) => held.filter((h) => h.kind === k).length;
  const say = (k: MessageKind, one: string, many: string) => (n(k) ? [`${n(k)} ${n(k) === 1 ? one : many}`] : []);
  const order: MessageKind[] = ["failed", "errors", "finished", "note"];
  const lines = [...held].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)).map((h) => h.title);
  return {
    title: `While it was quiet: ${[...say("failed", "failed", "failed"), ...say("errors", "needs you", "need you"), ...say("finished", "finished", "finished"), ...say("note", "message", "messages")].join(", ")}`,
    body: [...lines.slice(0, 6), ...(lines.length > 6 ? [`and ${lines.length - 6} more`] : [])].join("\n"),
    link: home,
  };
}

/** Send what waited to everyone whose quiet hours are over. Each place only hears about the kinds it takes. */
export async function releaseHeld(sql: Sql, ctx: Ctx, now = new Date()) {
  for (const { user_id } of await sql<{ user_id: string }[]>`select distinct user_id from held_alerts`) {
    const s = await alertSettings(sql, ctx.secretKey, user_id);
    if (isQuiet(s.quiet, (await handsOn(sql, user_id)).tz, now)) continue;
    const held = (await sql<(Held & { id: string })[]>`delete from held_alerts where user_id = ${user_id} returning id, kind, title, body, link`).sort((a, b) => Number(a.id) - Number(b.id));
    const key = `quiet:${now.getTime()}`;
    const part = (c: Channels) => held.filter((h) => h.kind === "note" || c[h.kind]);
    const mine = s.barkUrl ? part(s.bark) : [];
    if (mine.length) {
      const d = digest(mine, ctx.baseUrl);
      await sendBark(s.barkUrl!, { ...d, kind: "finished" }, d.link).catch((e) => console.warn(`[alerts] Bark: ${(e as Error).message}`));
    }
    for (const dev of await sql<{ id: number; channels: Channels }[]>`select id, channels from push_subscriptions where user_id = ${user_id}`) {
      const theirs = part(dev.channels);
      if (!theirs.length) continue;
      const d = digest(theirs, ctx.baseUrl);
      await sendWeb(sql, ctx.secretKey, ctx.baseUrl, user_id, { ...d, key }, d.link, { device: dev.id }).catch((e) => console.warn(`[alerts] browser: ${(e as Error).message}`));
    }
  }
}

/** Look every minute for quiet hours that ended. */
export function startQuietHours(sql: Sql, ctx: Ctx) {
  setInterval(() => void releaseHeld(sql, ctx).catch((e) => console.warn("[alerts]", (e as Error).message)), 60_000).unref();
}

const recent = new Map<string, number>();
const REPEAT_MS = 10 * 60_000;

/**
 * Send a printer's new alerts to its owner on the channels they chose. Failures are logged, never thrown. A finished
 * print of one of the owner's plates links to that plate, which asks how it went, when `checkInFor` finds one.
 */
export async function notify(
  sql: Sql,
  secretKey: string,
  baseUrl: string,
  printerId: number,
  alerts: Alert[],
  log: (s: string) => void = console.log,
  checkInFor?: (job: string) => Promise<string | null>,
) {
  if (!alerts.length) return;
  const [p] = await sql<{ owner_id: string; code: string }[]>`select owner_id, code from printers where id = ${printerId}`;
  if (!p) return;
  const link = `${baseUrl}/printers/${p.code}`;
  for (let a of alerts) {
    const k = `${printerId}:${a.key}`;
    if (Date.now() - (recent.get(k) ?? 0) < REPEAT_MS) continue;
    recent.set(k, Date.now());
    const plate = a.kind === "finished" && a.job && checkInFor ? await checkInFor(a.job).catch(() => null) : null;
    if (plate) a = { ...a, body: "Clear the bed, then say how it went: failed pieces can print again." };
    await deliver(sql, { secretKey, baseUrl }, p.owner_id, a, plate ? `${baseUrl}${plate}` : link);
    log(`[alerts] printer ${printerId}: ${a.kind}: ${a.title}`);
  }
}
