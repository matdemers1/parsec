import { randomUUID } from "node:crypto";
import type { Sql } from "../db/index.ts";
import { edition } from "../edition.ts";
import { VERSION } from "../version.ts";

/**
 * The install count (PARSEC-T-24.5): off unless PARSEC_INSTALL_PING=on. A self-hosted install that turns it on sends,
 * once a day, a random id for this install (made here, kept in app_keys, tied to nothing else), its version and edition,
 * how many printers it has and what it runs on. Never names, emails, projects, addresses or anything a person typed.
 * The receiving server sees the request's IP address like any web request; it keeps only the count.
 */

export const DEFAULT_PING_URL = "https://parsecprint.com/api/ping";
const DAY = 24 * 3600_000;

export interface PingPayload {
  install: string;
  version: string;
  edition: string;
  printers: number;
  platform: string;
}

export function pingEnabled(env: NodeJS.ProcessEnv = process.env) {
  return /^(on|true|1|yes)$/i.test(env.PARSEC_INSTALL_PING?.trim() ?? "") && edition() === "self";
}

async function installId(sql: Sql): Promise<string> {
  await sql`insert into app_keys (name, value) values ('install_id', ${randomUUID()}) on conflict (name) do nothing`;
  const [r] = await sql<{ value: string }[]>`select value from app_keys where name = 'install_id'`;
  return r.value;
}

/** Exactly what is sent; shown in the README so anyone can check it. */
export async function pingPayload(sql: Sql): Promise<PingPayload> {
  const [p] = await sql<{ n: number }[]>`select count(*)::int as n from printers where owner_id is not null`;
  return { install: await installId(sql), version: VERSION, edition: edition(), printers: p.n, platform: `${process.platform}-${process.arch}` };
}

/** Sends one ping. Failures are ignored: counting must never get in anyone's way. */
export async function sendPing(sql: Sql, url: string, post: typeof fetch = fetch): Promise<boolean> {
  try {
    const r = await post(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(await pingPayload(sql)), signal: AbortSignal.timeout(10_000) });
    return r.ok;
  } catch {
    return false;
  }
}

/** Starts the daily ping when it's turned on; returns a stop function (a no-op when it's off). */
export function startInstallPing(sql: Sql, env: NodeJS.ProcessEnv = process.env, post: typeof fetch = fetch): () => void {
  if (!pingEnabled(env)) return () => {};
  const url = env.PARSEC_INSTALL_PING_URL?.trim() || DEFAULT_PING_URL;
  const first = setTimeout(() => void sendPing(sql, url, post), 60_000);
  const daily = setInterval(() => void sendPing(sql, url, post), DAY);
  first.unref();
  daily.unref();
  console.log(`[ping] install count on: once a day to ${url} (PARSEC_INSTALL_PING)`);
  return () => {
    clearTimeout(first);
    clearInterval(daily);
  };
}
