import { request, type IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { decryptSecret } from "../auth/totp.ts";
import { cookieName, resolve } from "../auth/sessions.ts";
import { config } from "../config.ts";
import type { Sql } from "../db/index.ts";
import { reachablePrinters } from "./sharing.ts";

/**
 * Live camera (PARSEC-T-17.3). go2rtc runs beside the app (the `camera` service) and reads each watched printer's
 * RTSPS feed only while someone is watching, one connection to the printer however many people watch. Parsec adds the
 * streams to go2rtc at runtime from the LAN settings, so access codes never sit in a file, and only the printer's owner
 * reaches them, through these routes: go2rtc has no published port.
 *
 * Streams: `p<id>` is the printer's own H.264 (played in the browser over a WebSocket as fragmented MP4, no
 * re-encoding); `p<id>-mjpeg` re-encodes it as MJPEG for browsers without Media Source Extensions (older iPhones).
 */

export const cameraBase = () => process.env.GO2RTC_URL?.replace(/\/$/, "") || null;
export const streamName = (printerId: number) => `p${printerId}`;

interface LanRow {
  printer_id: number;
  host: string;
  access_code: string;
  updated_at: Date;
}

/** Which version of each printer's stream go2rtc has, so unchanged ones aren't re-added. */
const registered = new Map<number, string>();

/**
 * Make go2rtc's streams match the saved LAN settings: add new or changed printers, drop removed ones, and re-add any
 * go2rtc lost (it keeps added streams in memory, so a restart forgets them). Safe to call often.
 */
export async function syncCameras(sql: Sql, secretKey: string, log: (s: string) => void = console.log): Promise<void> {
  const base = cameraBase();
  if (!base) return;
  const res = await fetch(`${base}/api/streams`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`go2rtc said ${res.status}`);
  const have = new Set(Object.keys((await res.json()) as Record<string, unknown>));
  const rows = await sql<LanRow[]>`select printer_id, host, access_code, updated_at from printer_lan where enabled`;
  const want = new Set(rows.map((r) => r.printer_id));
  for (const r of rows) {
    const version = `${r.host}|${r.access_code}|${r.updated_at.getTime()}`;
    const name = streamName(r.printer_id);
    if (registered.get(r.printer_id) === version && have.has(name) && have.has(`${name}-mjpeg`)) continue;
    let code: string;
    try {
      code = decryptSecret(r.access_code, secretKey);
    } catch {
      continue; // The watcher already says the stored code can't be read.
    }
    // rtspx: RTSP over TLS without checking the certificate, which the printer signs itself.
    const src = `rtspx://bblp:${encodeURIComponent(code)}@${r.host}:322/streaming/live/1`;
    for (const [n, s] of [
      [name, src],
      [`${name}-mjpeg`, `ffmpeg:${name}#video=mjpeg#width=1280`],
    ]) {
      // PUT adds a stream; PATCH replaces the source of one go2rtc already has.
      const put = await fetch(`${base}/api/streams?name=${encodeURIComponent(n)}&src=${encodeURIComponent(s)}`, { method: have.has(n) ? "PATCH" : "PUT", signal: AbortSignal.timeout(5000) });
      // go2rtc adds the stream, then tries to save it to its config, which is read-only on purpose (the source holds
      // the access code): that failure is expected.
      if (!put.ok && !(await put.text()).includes("read-only file system")) throw new Error(`go2rtc refused stream ${n}: ${put.status}`);
    }
    registered.set(r.printer_id, version);
    log(`[camera] printer ${r.printer_id}: stream ready`);
  }
  for (const n of have) {
    const id = Number(/^p(\d+)(-mjpeg)?$/.exec(n)?.[1]);
    if (id && !want.has(id)) {
      await fetch(`${base}/api/streams?src=${encodeURIComponent(n)}`, { method: "DELETE", signal: AbortSignal.timeout(5000) });
      registered.delete(id);
    }
  }
}

let syncNow: () => Promise<unknown> = async () => {};
/** After LAN settings change: bring the camera streams in line now rather than within the minute. */
export const syncCamerasNow = () => syncNow();

export function startCameraSync(sql: Sql, secretKey: string, everyMs = 60_000) {
  if (!cameraBase()) {
    console.log("[camera] no GO2RTC_URL: live camera off");
    return;
  }
  let warned = false;
  const sync = () =>
    syncCameras(sql, secretKey).then(
      () => (warned = false),
      (e) => {
        if (!warned) console.log(`[camera] ${(e as Error).message}`);
        warned = true;
      },
    );
  syncNow = sync;
  void sync();
  setInterval(sync, everyMs).unref();
}

/** The printer's id when this user owns it and its camera is set up; null otherwise. */
export async function ownedPrinter(sql: Sql, userId: string, id: number): Promise<number | null> {
  // Anyone the printer is shared with may watch it (PARSEC-P-19).
  const [r] = await sql<{ id: number }[]>`select p.id from printers p join printer_lan l on l.printer_id = p.id where p.id = ${id} and p.id in ${reachablePrinters(sql, userId)} and l.enabled`;
  return r?.id ?? null;
}

const cookieValue = (header: string | undefined, name: string) => {
  for (const part of (header ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
};

/**
 * The live view's WebSocket, /api/printers/<id>/camera/ws: checked like any other request (same origin, a signed-in
 * owner of that printer), then joined to go2rtc's own WebSocket for that stream. Anything else upgrading is closed.
 */
export async function cameraUpgrade(sql: Sql, req: IncomingMessage, socket: Duplex, head: Buffer) {
  const refuse = (status: string) => {
    socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  };
  const m = /^\/api\/printers\/(\d+)\/camera\/ws(?:\?|$)/.exec(req.url ?? "");
  const base = cameraBase();
  if (!m || !base) return refuse("404 Not Found");
  if (req.headers.origin && req.headers.origin !== new URL(config.baseUrl).origin) return refuse("403 Forbidden");
  const token = cookieValue(req.headers.cookie, cookieName(config.secure));
  const session = token ? await resolve(sql, token) : null;
  if (!session) return refuse("401 Unauthorized");
  const id = await ownedPrinter(sql, session.userId, Number(m[1]));
  if (!id) return refuse("404 Not Found");

  const target = new URL(`${base}/api/ws?src=${streamName(id)}`);
  const up = request({
    host: target.hostname,
    port: target.port,
    path: target.pathname + target.search,
    headers: {
      Connection: "Upgrade",
      Upgrade: "websocket",
      "Sec-WebSocket-Key": req.headers["sec-websocket-key"] ?? "",
      "Sec-WebSocket-Version": req.headers["sec-websocket-version"] ?? "13",
      ...(req.headers["sec-websocket-extensions"] ? { "Sec-WebSocket-Extensions": req.headers["sec-websocket-extensions"] } : {}),
    },
  });
  up.on("upgrade", (res, upSocket, upHead) => {
    const lines = [`HTTP/1.1 101 Switching Protocols`];
    for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) lines.push(`${k}: ${Array.isArray(v) ? v.join(", ") : v}`);
    socket.write(lines.join("\r\n") + "\r\n\r\n");
    if (upHead.length) socket.write(upHead);
    if (head.length) upSocket.write(head);
    upSocket.pipe(socket).pipe(upSocket);
    const close = () => {
      upSocket.destroy();
      socket.destroy();
    };
    upSocket.on("error", close);
    socket.on("error", close);
    upSocket.on("close", close);
    socket.on("close", close);
  });
  up.on("response", () => refuse("502 Bad Gateway"));
  up.on("error", () => refuse("502 Bad Gateway"));
  up.end();
}
