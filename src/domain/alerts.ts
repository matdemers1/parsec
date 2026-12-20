import * as webpush from "web-push";
import { decryptSecret, encryptSecret } from "../auth/totp.ts";
import type { Sql } from "../db/index.ts";
import type { Telemetry } from "../shared/telemetry.ts";
import { BRAND } from "../brand.ts";

/**
 * Alerts (PARSEC-T-17.6): what a printer's reports mean for the person who owns it, and getting that to them without
 * the Bambu app. Three kinds, each switched on or off per channel:
 * - errors: a new printer error (HMS), or a pause that waits on someone (filament ran out, a nozzle clog…);
 * - failed: a print failed, or was stopped part-way;
 * - finished: a print finished (the bed needs clearing).
 * Channels: Bark (the owner's own Bark server URL) and browser notifications (Web Push).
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
export interface AlertSettings {
  barkUrl: string | null;
  bark: Channels;
  web: Channels;
}
const DEFAULTS = { bark: { errors: true, failed: true, finished: false }, web: { errors: true, failed: true, finished: true } };

export async function alertSettings(sql: Sql, secretKey: string, userId: string): Promise<AlertSettings> {
  const [r] = await sql<{ bark_url: string | null; bark: Channels; web: Channels }[]>`select bark_url, bark, web from alert_settings where user_id = ${userId}`;
  let barkUrl: string | null;
  try {
    barkUrl = r?.bark_url ? decryptSecret(r.bark_url, secretKey) : null;
  } catch {
    barkUrl = null;
  }
  return { barkUrl, bark: r?.bark ?? DEFAULTS.bark, web: r?.web ?? DEFAULTS.web };
}

export async function saveAlertSettings(sql: Sql, secretKey: string, userId: string, input: { barkUrl?: string | null; bark?: Channels; web?: Channels }) {
  const cur = await alertSettings(sql, secretKey, userId);
  const barkUrl = input.barkUrl === undefined ? cur.barkUrl : input.barkUrl;
  const sealed = barkUrl ? encryptSecret(barkUrl, secretKey) : null;
  await sql`
    insert into alert_settings (user_id, bark_url, bark, web) values (${userId}, ${sealed}, ${sql.json((input.bark ?? cur.bark) as never)}, ${sql.json((input.web ?? cur.web) as never)})
    on conflict (user_id) do update set bark_url = excluded.bark_url, bark = excluded.bark, web = excluded.web, updated_at = now()`;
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

export async function sendWeb(sql: Sql, secretKey: string, baseUrl: string, userId: string, a: Pick<Alert, "title" | "body" | "key">, link: string): Promise<number> {
  const keys = await vapidKeys(sql, secretKey);
  const subs = await sql<{ id: number; endpoint: string; p256dh: string; auth: string }[]>`select id, endpoint, p256dh, auth from push_subscriptions where user_id = ${userId}`;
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

const recent = new Map<string, number>();
const QUIET_MS = 10 * 60_000;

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
  const s = await alertSettings(sql, secretKey, p.owner_id);
  const link = `${baseUrl}/printers/${p.code}`;
  for (let a of alerts) {
    const k = `${printerId}:${a.key}`;
    if (Date.now() - (recent.get(k) ?? 0) < QUIET_MS) continue;
    recent.set(k, Date.now());
    const plate = a.kind === "finished" && a.job && checkInFor ? await checkInFor(a.job).catch(() => null) : null;
    if (plate) a = { ...a, body: "Clear the bed, then say how it went: failed pieces can print again." };
    const to = plate ? `${baseUrl}${plate}` : link;
    if (s.barkUrl && s.bark[a.kind]) await sendBark(s.barkUrl, a, to).catch((e) => log(`[alerts] Bark: ${(e as Error).message}`));
    if (s.web[a.kind]) await sendWeb(sql, secretKey, baseUrl, p.owner_id, a, to).catch((e) => log(`[alerts] browser: ${(e as Error).message}`));
    log(`[alerts] printer ${printerId}: ${a.kind}: ${a.title}`);
  }
}
