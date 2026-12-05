import { Readable, type Writable } from "node:stream";
import { Client } from "basic-ftp";
import { decryptSecret } from "../auth/totp.ts";
import type { Sql } from "../db/index.ts";

/**
 * A printer's own storage over FTPS (PARSEC-T-17.5): implicit TLS on port 990, user bblp, the access code, a
 * self-signed certificate. Used to put a plate's sliced 3MF where the printer can start it, and to list and fetch
 * timelapses. Printers take few connections, so each printer gets one at a time.
 */

/** Tests: dial this instead of the saved host and port 990. */
export const ftpTarget: { host: string | null; port: number } = { host: null, port: 990 };

const queues = new Map<number, Promise<unknown>>();

export async function withPrinterFtp<T>(sql: Sql, secretKey: string, printerId: number, fn: (c: Client) => Promise<T>): Promise<T> {
  const [lan] = await sql<{ host: string; access_code: string }[]>`select host, access_code from printer_lan where printer_id = ${printerId} and enabled`;
  if (!lan) throw new Error("live status isn't set up for this printer");
  const code = decryptSecret(lan.access_code, secretKey);
  const prev = queues.get(printerId) ?? Promise.resolve();
  const run = prev
    .catch(() => {})
    .then(async () => {
      const c = new Client(30_000);
      try {
        await c.access({ host: ftpTarget.host ?? lan.host, port: ftpTarget.port, user: "bblp", password: code, secure: "implicit", secureOptions: { rejectUnauthorized: false } });
        return await fn(c);
      } catch (e) {
        const m = (e as Error).message;
        if (/ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|timeout/i.test(m)) throw new Error(`couldn't reach the printer's storage on port 990 (${m}); is the printer on, and can Parsec's server reach it?`, { cause: e });
        if (/530|login/i.test(m)) throw new Error("the printer refused the access code for its storage", { cause: e });
        throw e;
      } finally {
        c.close();
      }
    });
  queues.set(printerId, run);
  return run as Promise<T>;
}

export async function uploadToPrinter(sql: Sql, secretKey: string, printerId: number, name: string, bytes: Uint8Array) {
  await withPrinterFtp(sql, secretKey, printerId, (c) => c.uploadFrom(Readable.from(Buffer.from(bytes)), `/${name}`));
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
      .map((f) => ({ name: f.name, bytes: f.size, at: f.modifiedAt?.toISOString() ?? null, thumbnail: thumbs.has(f.name.replace(/\.\w+$/, ".jpg")) }))
      .sort((a, b) => (b.at ?? b.name).localeCompare(a.at ?? a.name));
  });
}

/** Only plain file names inside /timelapse: no paths. */
export const safeName = (name: string) => /^[\w.\- ]{1,200}$/.test(name) && !name.includes("..");

export async function downloadFromPrinter(sql: Sql, secretKey: string, printerId: number, path: string, to: Writable) {
  await withPrinterFtp(sql, secretKey, printerId, (c) => c.downloadTo(to, path));
}
