import { Readable, type Writable } from "node:stream";
import { Client } from "basic-ftp";
import { decryptSecret } from "../auth/totp.ts";
import type { Sql } from "../db/index.ts";
import { capabilities, HOSTED_PRINTERS } from "../edition.ts";
import { relayFor, relayHub } from "./relay.ts";

/**
 * A printer's own storage over FTPS (PARSEC-T-17.5): implicit TLS on port 990, user bblp, the access code, a
 * self-signed certificate. Used to put a plate's sliced 3MF where the printer can start it, and to list and fetch
 * timelapses. Printers take few connections, so each printer gets one at a time.
 */

/** Tests: dial this instead of the saved host and port 990. */
export const ftpTarget: { host: string | null; port: number } = { host: null, port: 990 };

const queues = new Map<number, Promise<unknown>>();

/**
 * One FTPS session with a printer, one at a time per printer. `limitMs` bounds the whole session: a data connection the
 * network blocks (the passive ports, 50000-50100 on Bambu printers) would otherwise hang until the socket gives up.
 * `idleMs` is how long a socket may go quiet: an X1C taking a big file stops reading for 10-30 s at a time while it
 * writes to its card, and longer still before it confirms the end, so transfers get more room than listings.
 */
export async function withPrinterFtp<T>(sql: Sql, secretKey: string, printerId: number, fn: (c: Client) => Promise<T>, limitMs = 60_000, idleMs = 30_000): Promise<T> {
  // Hosted Parsec never dials a printer itself (PARSEC-T-23.1), even one an earlier self-hosted setup left on LAN.
  if (!capabilities().lan) throw new Error(HOSTED_PRINTERS);
  const [lan] = await sql<{ host: string; access_code: string }[]>`select host, access_code from printer_lan where printer_id = ${printerId} and enabled`;
  if (!lan) throw new Error("live status isn't set up for this printer");
  const code = decryptSecret(lan.access_code, secretKey);
  const prev = queues.get(printerId) ?? Promise.resolve();
  const run = prev
    .catch(() => {})
    .then(async () => {
      const c = new Client(idleMs);
      // The last command sent, to tell a dead link from a printer whose card hangs: vsftpd opens the card when it signs
      // you in, so a printer that takes the password and then goes quiet is stuck on its SD card, not the network.
      let last = "";
      c.ftp.verbose = true;
      c.ftp.log = (m: string) => {
        // basic-ftp sends QUIT as it gives up; what counts is what it was waiting on before that.
        if (m.startsWith("> ") && !m.startsWith("> QUIT")) last = m.slice(2).split(" ")[0];
      };
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const work = (async () => {
          await c.access({ host: ftpTarget.host ?? lan.host, port: ftpTarget.port, user: "bblp", password: code, secure: "implicit", secureOptions: { rejectUnauthorized: false } });
          return await fn(c);
        })();
        const limit = new Promise<never>((_, fail) => {
          timer = setTimeout(() => {
            c.close();
            fail(new Error(`the printer's storage didn't answer within ${Math.round(limitMs / 1000)} s`));
          }, limitMs);
        });
        return await Promise.race([work, limit]);
      } catch (e) {
        const m = (e as Error).message;
        if (last === "PASS" && /timeout/i.test(m))
          throw new Error(
            "the printer took the access code, then its storage stopped answering (it opens the SD card at sign-in): the card is likely full, failing or busy. Turn off camera recording if it's on, restart the printer, and if it keeps happening format the card on the printer",
            { cause: e },
          );
        if (/data socket/i.test(m)) throw new Error(`the printer stopped taking data partway through (${m}); it may be busy writing to its storage, so try again`, { cause: e });
        if (/ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|timeout/i.test(m)) throw new Error(`couldn't reach the printer's storage on port 990 (${m}); is the printer on, and can Parsec's server reach it?`, { cause: e });
        if (/530|login/i.test(m)) throw new Error("the printer refused the access code for its storage", { cause: e });
        if (/^55[23]\b/.test(m)) throw new Error(`the printer couldn't save the file (${m}): its storage card is missing, full or read-only. Check the card in the printer`, { cause: e });
        throw e;
      } finally {
        clearTimeout(timer);
        c.close();
      }
    });
  queues.set(printerId, run);
  return run as Promise<T>;
}

/** Quiet time a transfer may have before it's given up: the X1C has gone 12 s mid-file and 10 s before confirming. */
export const TRANSFER_IDLE_MS = 120_000;

export async function uploadToPrinter(sql: Sql, secretKey: string, printerId: number, name: string, bytes: Uint8Array, idleMs = TRANSFER_IDLE_MS) {
  // Through a relay (PARSEC-T-23.4): it fetches the file from Parsec and uploads it over FTPS itself, retrying as it
  // sees fit; the access code never leaves the owner's network.
  const relay = await relayFor(sql, printerId);
  if (relay) return relayHub.upload(relay.relayId, relay.serial, name, bytes);
  // Big plates are tens of megabytes over Wi-Fi, at about half a megabyte a second. A stalled upload is tried once more:
  // STOR replaces the part that arrived.
  const once = () => withPrinterFtp(sql, secretKey, printerId, (c) => c.uploadFrom(Readable.from(Buffer.from(bytes)), `/${name}`), 10 * 60_000, idleMs);
  try {
    await once();
  } catch (e) {
    if (!/partway through/.test((e as Error).message)) throw e;
    await once();
  }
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
