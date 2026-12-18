import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import tls from "node:tls";
import { Client } from "basic-ftp";
import mqtt, { type MqttClient } from "mqtt";

/**
 * Talking to a Bambu printer over the LAN, with nothing of Parsec's server in it (no database, no settings), so the
 * watcher on a self-hosted install and the relay on a customer's network (PARSEC-T-23.5) use the same code.
 *
 * - MQTT on port 8883: TLS with the printer's self-signed certificate, user `bblp`, the access code as password.
 *   Reports arrive on `device/<serial>/report`; commands go to `device/<serial>/request`.
 * - FTPS on port 990, implicit TLS, the same login: the printer's storage card.
 * - The certificate on port 8883 names the printer's serial, so it can be read without logging in.
 */

/** Bambu's model codes (ha-bambulab's list) → Parsec's printer models. */
export const MODEL_CODES: Record<string, string> = {
  "BL-P001": "x1c",
  "BL-P002": "x1",
  C13: "x1e",
  C11: "p1p",
  C12: "p1s",
  N1: "a1-mini",
  N2S: "a1",
  O1D: "h2d",
  O1S: "h2s",
};

/** Printer hosts must be on the local network: private IPv4, or a .local/.lan/.home name. */
export function isLanHost(host: string): boolean {
  const ip = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ip) {
    const [a, b] = [Number(ip[1]), Number(ip[2])];
    if (ip.slice(1).some((x) => Number(x) > 255)) return false;
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  return /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?)*\.(local|lan|home|internal)$/i.test(host);
}

/** What a failed MQTT connection means, in words the owner can act on. `who` says what's dialling. */
export function lanError(message: string, host: string, who = "Parsec's server"): string {
  if (message.includes("Not authorized") || message.includes("Bad username")) return "the printer refused the access code";
  if (/connack timeout|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ECONNREFUSED/.test(message))
    return `no answer from ${host} on port 8883: check the printer is on with LAN mode and Developer Mode on, and that ${who} can reach your printers' network (${message})`;
  return message;
}

/**
 * How long to wait before reconnecting: 15 s, doubling to `capMs`, ±20 % so many connections don't retry in step.
 */
export function backoffMs(attempt: number, capMs: number, rand = Math.random): number {
  const base = Math.min(capMs, 15_000 * 2 ** Math.min(attempt, 10));
  return Math.round(base * (0.8 + 0.4 * rand()));
}

/** An MQTT connection to a printer. Reconnects are left to the caller (`reconnectPeriod: 0`). */
export function connectPrinter(t: { host: string; port?: number; code: string; clientPrefix?: string }): MqttClient {
  return mqtt.connect({
    protocol: "mqtts",
    host: t.host,
    port: t.port ?? 8883,
    username: "bblp",
    password: t.code,
    clientId: `${t.clientPrefix ?? "parsec"}-${randomBytes(4).toString("hex")}`,
    // The printer's certificate is self-signed: callers pin its fingerprint instead (`peerFingerprint`).
    rejectUnauthorized: false,
    reconnectPeriod: 0,
    connectTimeout: 10_000,
    protocolVersion: 4,
  });
}

/** The SHA-256 fingerprint of the certificate a connected client was shown, for pinning. */
export function peerFingerprint(client: MqttClient): string | null {
  return (client.stream as tls.TLSSocket).getPeerCertificate?.()?.fingerprint256 ?? null;
}

/** Ask for a full report and the firmware versions, which printers only send when asked. */
export function askForEverything(client: MqttClient, serial: string) {
  client.publish(`device/${serial}/request`, JSON.stringify({ pushing: { sequence_id: "0", command: "pushall" } }));
  client.publish(`device/${serial}/request`, JSON.stringify({ info: { sequence_id: "0", command: "get_version" } }));
}

/** Where the serial reader dials: the printer's own MQTT port, unless a test points it at a stand-in. */
export const serialProbe: { host: string | null; port: number; timeoutMs: number } = { host: null, port: 8883, timeoutMs: 6000 };

/**
 * A Bambu printer's serial number, read from the certificate its MQTT port presents (PARSEC-T-9.2): Bambu's CA issues
 * each printer a certificate whose common name is its serial (for example 00M09A350100456). No login is needed.
 */
export function readPrinterSerial(host: string, who = "Parsec's server"): Promise<{ serial: string } | { error: string }> {
  return new Promise((resolve) => {
    const done = (r: { serial: string } | { error: string }) => {
      sock.destroy();
      resolve(r);
    };
    const sock = tls.connect({ host: serialProbe.host ?? host, port: serialProbe.port, rejectUnauthorized: false, timeout: serialProbe.timeoutMs }, () => {
      const cn = sock.getPeerCertificate()?.subject?.CN;
      const serial = Array.isArray(cn) ? cn[0] : cn;
      done(serial && /^[A-Z0-9]{8,32}$/.test(serial) ? { serial } : { error: `the printer at ${host} didn't name its serial; type it in` });
    });
    sock.on("timeout", () => done({ error: `no answer from ${host} on port ${serialProbe.port}: check the address, that the printer is on, and that ${who} can reach your printers' network` }));
    sock.on("error", (e) => done({ error: `couldn't reach ${host} on port ${serialProbe.port} (${(e as NodeJS.ErrnoException).code ?? e.message}): check the address and that ${who} can reach your printers' network` }));
  });
}

export interface FtpTarget {
  host: string;
  port?: number;
  code: string;
}

/**
 * One FTPS session with a printer. `limitMs` bounds the whole session: a data connection the network blocks (the
 * passive ports, 50000-50100 on Bambu printers) would otherwise hang until the socket gives up. `idleMs` is how long
 * a socket may go quiet: an X1C taking a big file stops reading for 10-30 s at a time while it writes to its card, and
 * longer still before it confirms the end, so transfers get more room than listings. Errors say what to do.
 * Printers take few connections: callers keep it to one session per printer at a time.
 */
export async function ftpSession<T>(t: FtpTarget, fn: (c: Client) => Promise<T>, limitMs = 60_000, idleMs = 30_000, who = "Parsec's server"): Promise<T> {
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
      await c.access({ host: t.host, port: t.port ?? 990, user: "bblp", password: t.code, secure: "implicit", secureOptions: { rejectUnauthorized: false } });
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
    if (/ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|timeout/i.test(m)) throw new Error(`couldn't reach the printer's storage on port 990 (${m}); is the printer on, and can ${who} reach it?`, { cause: e });
    if (/530|login/i.test(m)) throw new Error("the printer refused the access code for its storage", { cause: e });
    if (/^55[23]\b/.test(m)) throw new Error(`the printer couldn't save the file (${m}): its storage card is missing, full or read-only. Check the card in the printer`, { cause: e });
    throw e;
  } finally {
    clearTimeout(timer);
    c.close();
  }
}

/** Quiet time a transfer may have before it's given up: the X1C has gone 12 s mid-file and 10 s before confirming. */
export const TRANSFER_IDLE_MS = 120_000;

/**
 * Put a file in the root of the printer's storage. Big plates are tens of megabytes over Wi-Fi, at about half a
 * megabyte a second. A stalled upload is tried once more: STOR replaces the part that arrived. `session` lets the
 * caller queue sessions per printer.
 */
export async function ftpUpload(
  session: <T>(fn: (c: Client) => Promise<T>, limitMs: number, idleMs: number) => Promise<T>,
  name: string,
  bytes: Uint8Array,
  idleMs = TRANSFER_IDLE_MS,
  onProgress?: (done: number) => void,
) {
  const once = () =>
    session(async (c) => {
      if (onProgress) c.trackProgress((i) => onProgress(i.bytes));
      try {
        return await c.uploadFrom(Readable.from(Buffer.from(bytes)), `/${name}`);
      } finally {
        c.trackProgress();
      }
    }, 10 * 60_000, idleMs);
  try {
    await once();
  } catch (e) {
    if (!/partway through/.test((e as Error).message)) throw e;
    await once();
  }
}
