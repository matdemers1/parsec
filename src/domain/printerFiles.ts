import type { Writable } from "node:stream";
import type { Client } from "basic-ftp";
import { decryptSecret } from "../auth/totp.ts";
import type { Sql } from "../db/index.ts";
import { capabilities, HOSTED_PRINTERS } from "../edition.ts";
import { relayFor, relayHub } from "./relay.ts";
import { ftpSession, ftpUpload, TRANSFER_IDLE_MS } from "../lan/bambu.ts";

/**
 * A printer's own storage over FTPS (PARSEC-T-17.5): implicit TLS on port 990, user bblp, the access code, a
 * self-signed certificate. Used to put a plate's sliced 3MF where the printer can start it, and to list and fetch
 * timelapses. Printers take few connections, so each printer gets one at a time.
 */

/** Tests: dial this instead of the saved host and port 990. */
export const ftpTarget: { host: string | null; port: number } = { host: null, port: 990 };

const queues = new Map<number, Promise<unknown>>();

/**
 * One FTPS session with a printer (`ftpSession` in src/lan/bambu.ts), one at a time per printer: printers take few
 * connections.
 */
export async function withPrinterFtp<T>(sql: Sql, secretKey: string, printerId: number, fn: (c: Client) => Promise<T>, limitMs = 60_000, idleMs = 30_000): Promise<T> {
  // Hosted Parsec never dials a printer itself (PARSEC-T-23.1), even one an earlier self-hosted setup left on LAN.
  if (!capabilities().lan) throw new Error(HOSTED_PRINTERS);
  const [lan] = await sql<{ host: string; access_code: string }[]>`select host, access_code from printer_lan where printer_id = ${printerId} and enabled`;
  if (!lan) throw new Error("live status isn't set up for this printer");
  const code = decryptSecret(lan.access_code, secretKey);
  const prev = queues.get(printerId) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(() => ftpSession({ host: ftpTarget.host ?? lan.host, port: ftpTarget.port, code }, fn, limitMs, idleMs));
  queues.set(printerId, run);
  return run as Promise<T>;
}

export { TRANSFER_IDLE_MS };

export async function uploadToPrinter(sql: Sql, secretKey: string, printerId: number, name: string, bytes: Uint8Array, idleMs = TRANSFER_IDLE_MS) {
  // Through a relay (PARSEC-T-23.4): it fetches the file from Parsec and uploads it over FTPS itself, retrying as it
  // sees fit; the access code never leaves the owner's network.
  const relay = await relayFor(sql, printerId);
  if (relay) return relayHub.upload(relay.relayId, relay.serial, name, bytes);
  await ftpUpload((fn, limitMs, idle) => withPrinterFtp(sql, secretKey, printerId, fn, limitMs, idle), name, bytes, idleMs);
}

/** When a timelapse was made: the listing's date, or the one in its name (video_2026-09-16_21-49-49.mp4). */
export function timelapseDate(name: string, listed?: Date): string | null {
  if (listed && !Number.isNaN(listed.getTime())) return listed.toISOString();
  const m = /(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/.exec(name);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` : null;
}

export interface Timelapse {
  name: string;
  bytes: number;
  at: string | null;
  thumbnail: boolean;
}

/** The printer's timelapse videos, newest first. */
export async function listTimelapses(sql: Sql, secretKey: string, printerId: number): Promise<Timelapse[]> {
  return withPrinterFtp(sql, secretKey, printerId, async (c) => {
    const files = await c.list("/timelapse").catch(() => []);
    const thumbs = new Set((await c.list("/timelapse/thumbnail").catch(() => [])).map((f) => f.name));
    return files
      .filter((f) => f.isFile && /\.(mp4|avi)$/i.test(f.name))
      .map((f) => ({ name: f.name, bytes: f.size, at: timelapseDate(f.name, f.modifiedAt), thumbnail: thumbs.has(f.name.replace(/\.\w+$/, ".jpg")) }))
      .sort((a, b) => (b.at ?? b.name).localeCompare(a.at ?? a.name));
  });
}

/** Only plain file names inside /timelapse: no paths. */
export const safeName = (name: string) => /^[\w.\- ]{1,200}$/.test(name) && !name.includes("..");

export async function downloadFromPrinter(sql: Sql, secretKey: string, printerId: number, path: string, to: Writable) {
  await withPrinterFtp(sql, secretKey, printerId, (c) => c.downloadTo(to, path), 15 * 60_000, TRANSFER_IDLE_MS);
}
