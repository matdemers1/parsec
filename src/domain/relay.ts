import { createHash, randomBytes, randomInt } from "node:crypto";
import { EventEmitter } from "node:events";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import { hashToken } from "../auth/sessions.ts";
import { config } from "../config.ts";
import type { Sql } from "../db/index.ts";
import { capabilities } from "../edition.ts";
import { diag } from "./diag.ts";
import { Forbidden, NotFound } from "./projects.ts";
import { BRAND } from "../brand.ts";

/**
 * Parsec relays, the server side (PARSEC-T-23.4). A relay is a small program on the customer's own network (T-23.5)
 * that holds their printers' access codes and talks to them over the LAN the way the watcher does on a self-hosted
 * install. Parsec never dials the customer's network: the relay keeps one outbound WebSocket to Parsec, and everything
 * goes over it.
 *
 * Pairing: someone signed in makes a one-time code in Settings (15 minutes), types it into the relay, and the relay
 * trades it at POST /api/relay/pair for its own secret (`prl_…`, shown once, stored as a hash). The relay then opens
 * /api/relay/ws with `Authorization: Bearer prl_…`. Removing the relay in Settings closes it and forgets the secret.
 *
 * The protocol (version 1), JSON text frames:
 * - Parsec → relay: `welcome` (which printers to watch), `watch` (that list changed), `command` (MQTT payloads to
 *   publish to a printer, sequence ids already set), `upload` (fetch a plate file over HTTPS from `url`, with the same
 *   bearer, and put it on the printer over FTPS as `name`).
 * - relay → Parsec: `hello` (its version and the printers it reaches: serial, model, name, never an access code or an
 *   address), `printers` (that list changed), `state` (whether it's connected to a printer, and why not), `report`
 *   (a printer's MQTT message as it arrived), `progress` and `result` (for a command or an upload).
 * A relay only hears about, and only reports for, printers its owner attached to it; anything else is dropped.
 */

export const RELAY_PREFIX = "prl_";
export const RELAY_PROTOCOL = 1;
export const PAIRING_MINUTES = 15;
const MAX_RELAYS = 10;
const MAX_OPEN_CODES = 5;
/** Unambiguous letters and digits (no 0/O, 1/I/L): 31 symbols, 8 of them, about 40 bits. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

const Serial = z.string().regex(/^[A-Z0-9]{6,32}$/);
const RelayPrinter = z.object({ serial: Serial, model: z.string().max(40).nullish(), name: z.string().max(80).nullish() });
export type RelayPrinter = z.infer<typeof RelayPrinter>;

/** What a relay may send. Anything else is ignored. */
export const RelayMessage = z.discriminatedUnion("t", [
  z.object({ t: z.literal("hello"), protocol: z.number().int(), version: z.string().max(40), printers: z.array(RelayPrinter).max(50) }),
  z.object({ t: z.literal("printers"), printers: z.array(RelayPrinter).max(50) }),
  z.object({ t: z.literal("state"), serial: Serial, connected: z.boolean(), error: z.string().max(500).nullish() }),
  z.object({ t: z.literal("report"), serial: Serial, msg: z.record(z.string(), z.unknown()) }),
  z.object({ t: z.literal("progress"), id: z.string().max(40), stage: z.enum(["fetching", "uploading", "starting"]), done: z.number().nonnegative().optional(), total: z.number().nonnegative().optional() }),
  z.object({ t: z.literal("result"), id: z.string().max(40), ok: z.boolean(), error: z.string().max(1000).nullish() }),
]);
export type RelayMessage = z.infer<typeof RelayMessage>;

// ---------- pairing ----------

const normCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** A one-time pairing code for a new relay, shown as ABCD-EFGH. */
export async function createPairing(sql: Sql, userId: string): Promise<{ code: string; expiresAt: Date }> {
  if (!capabilities().relay) throw new Forbidden("relays are off on this server");
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from relay_pairings where user_id = ${userId} and used_at is null and expires_at > now()`;
  if (n >= MAX_OPEN_CODES) throw new Forbidden(`${MAX_OPEN_CODES} pairing codes are already waiting; use one, or wait ${PAIRING_MINUTES} minutes`);
  let raw = "";
  for (let i = 0; i < 8; i++) raw += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  const expiresAt = new Date(Date.now() + PAIRING_MINUTES * 60_000);
  await sql`insert into relay_pairings (user_id, code_hash, expires_at) values (${userId}, ${hashToken(raw)}, ${expiresAt})`;
  return { code: `${raw.slice(0, 4)}-${raw.slice(4)}`, expiresAt };
}

/**
 * A relay trades a pairing code for its secret. The code works once, within its 15 minutes, for an account that's
 * still active. Null when it doesn't (one answer for every reason, so the form says nothing about codes).
 */
export async function pairRelay(sql: Sql, code: string, input: { name?: string; version?: string }): Promise<{ relayId: number; token: string; name: string } | null> {
  if (!capabilities().relay) return null;
  const raw = normCode(code);
  if (raw.length !== 8) return null;
  return sql.begin(async (tx) => {
    const [p] = await tx<{ id: number; user_id: string }[]>`
      select p.id, p.user_id from relay_pairings p join users u on u.id = p.user_id
      where p.code_hash = ${hashToken(raw)} and p.used_at is null and p.expires_at > now() and u.status = 'active' for update of p`;
    if (!p) return null;
    const [{ n }] = await tx<{ n: number }[]>`select count(*)::int as n from relays where owner_id = ${p.user_id} and revoked_at is null`;
    if (n >= MAX_RELAYS) throw new Forbidden(`${MAX_RELAYS} relays at most; remove one in Settings first`);
    const token = RELAY_PREFIX + randomBytes(30).toString("base64url");
    const name = input.name?.trim().slice(0, 60) || "Relay";
    const [r] = await tx<{ id: number }[]>`
      insert into relays (owner_id, name, prefix, token_hash, version) values (${p.user_id}, ${name}, ${token.slice(0, 10)}, ${hashToken(token)}, ${input.version?.slice(0, 40) ?? null})
      returning id`;
    await tx`update relay_pairings set used_at = now(), relay_id = ${r.id} where id = ${p.id}`;
    return { relayId: r.id, token, name };
  });
}

/** The relay behind a secret, or null (revoked, mistyped, or its owner turned off). */
export async function resolveRelay(sql: Sql, token: string): Promise<{ id: number; ownerId: string; name: string } | null> {
  if (!token.startsWith(RELAY_PREFIX) || token.length > 100) return null;
  const [r] = await sql<{ id: number; owner_id: string; name: string }[]>`
    select r.id, r.owner_id, r.name from relays r join users u on u.id = r.owner_id
    where r.token_hash = ${hashToken(token)} and r.revoked_at is null and u.status = 'active'`;
  return r ? { id: r.id, ownerId: r.owner_id, name: r.name } : null;
}

export const bearerOf = (header: string | undefined) => /^Bearer\s+(\S+)$/i.exec(header ?? "")?.[1] ?? null;

// ---------- relays in Settings ----------

export interface RelayView {
  id: number;
  name: string;
  prefix: string;
  version: string | null;
  connected: boolean;
  createdAt: Date;
  lastSeenAt: Date | null;
  /**
   * What the relay reaches, and which Parsec printer each is. `connected` is what the relay last said about a printer
   * it was asked to watch; null when it wasn't asked, or isn't connected itself.
   */
  printers: { serial: string; model: string | null; name: string | null; connected: boolean | null; error: string | null; printerId: number | null; printerName: string | null }[];
}

export async function listRelays(sql: Sql, userId: string): Promise<RelayView[]> {
  const rows = await sql<{ id: number; name: string; prefix: string; version: string | null; printers: RelayPrinter[]; created_at: Date; last_seen_at: Date | null }[]>`
    select id, name, prefix, version, printers, created_at, last_seen_at from relays where owner_id = ${userId} and revoked_at is null order by id`;
  const attached = await sql<{ relay_id: number; serial: string; printer_id: number; name: string }[]>`
    select pr.relay_id, pr.serial, pr.printer_id, p.name from printer_relay pr join printers p on p.id = pr.printer_id join relays r on r.id = pr.relay_id
    where r.owner_id = ${userId} and r.revoked_at is null`;
  return rows.map((r) => {
    const live = relayHub.live(r.id);
    const serials = new Map<string, RelayPrinter>((live?.printers ?? r.printers).map((p) => [p.serial, p]));
    // A printer attached here that the relay no longer lists still shows, so it can be moved or dropped.
    for (const a of attached) if (a.relay_id === r.id && !serials.has(a.serial)) serials.set(a.serial, { serial: a.serial });
    return {
      id: r.id,
      name: r.name,
      prefix: r.prefix,
      version: live?.version ?? r.version,
      connected: !!live,
      createdAt: r.created_at,
      lastSeenAt: live ? new Date() : r.last_seen_at,
      printers: [...serials.values()].map((p) => {
        const a = attached.find((x) => x.relay_id === r.id && x.serial === p.serial);
        const st = live?.states.get(p.serial);
        return { serial: p.serial, model: p.model ?? null, name: p.name ?? null, connected: st ? st.connected : null, error: st?.error ?? null, printerId: a?.printer_id ?? null, printerName: a?.name ?? null };
      }),
    };
  });
}

export async function renameRelay(sql: Sql, userId: string, id: number, name: string) {
  const r = await sql`update relays set name = ${name.trim().slice(0, 60)} where id = ${id} and owner_id = ${userId} and revoked_at is null`;
  if (!r.count) throw new NotFound("no such relay");
}

/**
 * Remove a relay: its secret stops working at once, its connection closes, and the printers it carried go back to
 * showing the plan. Returns those printers' ids.
 */
export async function revokeRelay(sql: Sql, userId: string, id: number): Promise<number[]> {
  const printers = await sql.begin(async (tx) => {
    const r = await tx`update relays set revoked_at = now() where id = ${id} and owner_id = ${userId} and revoked_at is null`;
    if (!r.count) throw new NotFound("no such relay");
    const ids = (await tx<{ printer_id: number }[]>`delete from printer_relay where relay_id = ${id} returning printer_id`).map((x) => x.printer_id);
    if (ids.length) {
      await tx`update printers set connection = 'none' where id = any(${ids}::int[]) and connection = 'relay'`;
      await tx`update printer_status set connected = false, error = null, updated_at = now() where printer_id = any(${ids}::int[])`;
    }
    return ids;
  });
  relayHub.close(id, 4001, "removed");
  return printers;
}

/**
 * Watch a printer through one of your relays: which relay, and which of the printers it reaches (by serial). The
 * switch to the relay is setConnection's, so the plan check stays in one place.
 */
export async function attachRelayPrinter(sql: Sql, userId: string, printerId: number, input: { relayId: number; serial: string }) {
  if (!capabilities().relay) throw new Forbidden("relays are off on this server");
  const [p] = await sql`select 1 from printers where id = ${printerId} and owner_id = ${userId}`;
  if (!p) throw new NotFound("no such printer");
  const [r] = await sql`select 1 from relays where id = ${input.relayId} and owner_id = ${userId} and revoked_at is null`;
  if (!r) throw new NotFound("no such relay");
  const serial = input.serial.trim().toUpperCase();
  if (!Serial.safeParse(serial).success) throw new Forbidden("a printer's serial is letters and digits, as on its Device screen");
  const [taken] = await sql<{ name: string }[]>`
    select p.name from printer_relay pr join printers p on p.id = pr.printer_id where pr.relay_id = ${input.relayId} and pr.serial = ${serial} and pr.printer_id <> ${printerId}`;
  if (taken) throw new Forbidden(`that printer is already ${taken.name} in ${BRAND.name}`);
  await sql`
    insert into printer_relay (printer_id, relay_id, serial) values (${printerId}, ${input.relayId}, ${serial})
    on conflict (printer_id) do update set relay_id = excluded.relay_id, serial = excluded.serial, attached_at = now()`;
}

export async function detachRelayPrinter(sql: Sql, userId: string, printerId: number) {
  const [p] = await sql`select 1 from printers where id = ${printerId} and owner_id = ${userId}`;
  if (!p) throw new NotFound("no such printer");
  await sql`delete from printer_relay where printer_id = ${printerId}`;
  await sql`update printers set connection = 'none' where id = ${printerId} and connection = 'relay'`;
}

/** The relay a printer is watched through right now, if it is. */
export async function relayFor(sql: Sql, printerId: number): Promise<{ relayId: number; serial: string } | null> {
  const [r] = await sql<{ relay_id: number; serial: string }[]>`
    select pr.relay_id, pr.serial from printer_relay pr join printers p on p.id = pr.printer_id join relays y on y.id = pr.relay_id
    where pr.printer_id = ${printerId} and p.connection = 'relay' and y.revoked_at is null`;
  return r?.relay_id ? { relayId: r.relay_id, serial: r.serial } : null;
}

// ---------- the live connections ----------

interface Pending {
  resolve: () => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
  onProgress?: (stage: string, done?: number, total?: number) => void;
  file?: string;
}

interface Live {
  relayId: number;
  ownerId: string;
  name: string;
  ws: WebSocket;
  version: string | null;
  printers: RelayPrinter[];
  /** Per serial: whether the relay is connected to that printer, and why not. */
  states: Map<string, { connected: boolean; error: string | null }>;
  watch: string[];
  pending: Map<string, Pending>;
  alive: boolean;
  /** What the relay sent, handled one message at a time. */
  queue: Promise<unknown>;
}

/** A file waiting for a relay to fetch it: only that relay, only until the upload ends or 30 minutes pass. */
interface WaitingFile {
  relayId: number;
  name: string;
  bytes: Uint8Array;
  expires: number;
}

/**
 * The relays connected now. It emits:
 * - "relay" (relayId, connected): a relay came or went.
 * - "state" (relayId, serial, connected, error): the relay's connection to one printer.
 * - "report" (relayId, serial, msg): a printer's message, only for a printer Parsec asked it to watch.
 * The watcher listens and treats a relay printer like any other feed.
 */
export class RelayHub extends EventEmitter {
  private conns = new Map<number, Live>();
  private wanted = new Map<number, string[]>();
  private files = new Map<string, WaitingFile>();
  private wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
  private pinger: NodeJS.Timeout | null = null;
  private seq = 0;

  constructor() {
    super();
    this.setMaxListeners(50);
  }

  live(relayId: number): { version: string | null; printers: RelayPrinter[]; states: Map<string, { connected: boolean; error: string | null }> } | null {
    const c = this.conns.get(relayId);
    return c ? { version: c.version, printers: c.printers, states: c.states } : null;
  }

  connected(relayId: number) {
    return this.conns.has(relayId);
  }

  printerState(relayId: number, serial: string): { connected: boolean; error: string | null } | null {
    return this.conns.get(relayId)?.states.get(serial) ?? null;
  }

  /** The watcher's list of printers a relay should watch; sent to the relay when it changes. */
  setWatch(relayId: number, serials: string[]) {
    const next = [...new Set(serials)].sort();
    this.wanted.set(relayId, next);
    const c = this.conns.get(relayId);
    if (c && JSON.stringify(c.watch) !== JSON.stringify(next)) {
      c.watch = next;
      this.send(c, { t: "watch", serials: next });
    }
  }

  /** Publish MQTT payloads to a printer through its relay, and wait for the relay to say it did. */
  command(relayId: number, serial: string, payloads: Record<string, unknown>[], timeoutMs = 15_000): Promise<void> {
    const c = this.conns.get(relayId);
    if (!c) return Promise.reject(new Error("the printer's relay isn't connected right now"));
    if (!c.watch.includes(serial)) return Promise.reject(new Error("the relay isn't watching that printer"));
    const id = `c${++this.seq}`;
    const done = this.expect(c, id, timeoutMs, "the relay didn't confirm the command");
    this.send(c, { t: "command", id, serial, payloads });
    return done;
  }

  /**
   * Put a file on a printer through its relay: the relay fetches it from Parsec over HTTPS and uploads it over FTPS.
   * Resolves when the relay says it's on the printer.
   */
  upload(relayId: number, serial: string, name: string, bytes: Uint8Array, opts: { timeoutMs?: number; onProgress?: Pending["onProgress"] } = {}): Promise<void> {
    const c = this.conns.get(relayId);
    if (!c) return Promise.reject(new Error("the printer's relay isn't connected right now"));
    if (!c.watch.includes(serial)) return Promise.reject(new Error("the relay isn't watching that printer"));
    const id = `u${++this.seq}`;
    const key = randomBytes(24).toString("base64url");
    const timeoutMs = opts.timeoutMs ?? 20 * 60_000;
    this.files.set(key, { relayId, name, bytes, expires: Date.now() + Math.max(timeoutMs, 30 * 60_000) });
    const done = this.expect(c, id, timeoutMs, "the relay didn't finish putting the file on the printer", opts.onProgress, key);
    this.send(c, {
      t: "upload",
      id,
      serial,
      name,
      url: `${config.baseUrl.replace(/\/$/, "")}/api/relay/files/${key}`,
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    return done;
  }

  /** A waiting file, for the relay it's meant for. */
  file(relayId: number, key: string): WaitingFile | null {
    const f = this.files.get(key);
    if (!f || f.relayId !== relayId) return null;
    if (f.expires < Date.now()) {
      this.files.delete(key);
      return null;
    }
    return f;
  }

  close(relayId: number, code = 1000, reason = "") {
    const c = this.conns.get(relayId);
    if (c) c.ws.close(code, reason);
  }

  /** Tests: close everything. */
  stop() {
    for (const c of this.conns.values()) c.ws.terminate();
    this.conns.clear();
    this.wanted.clear();
    this.files.clear();
    if (this.pinger) clearInterval(this.pinger);
    this.pinger = null;
  }

  /** /api/relay/ws: a relay's secret in the Authorization header, then the socket is the relay's. */
  async handleUpgrade(sql: Sql, req: IncomingMessage, socket: Duplex, head: Buffer) {
    const refuse = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    if (!capabilities().relay) return refuse("404 Not Found");
    const token = bearerOf(req.headers.authorization);
    const relay = token ? await resolveRelay(sql, token) : null;
    if (!relay) return refuse("401 Unauthorized");
    this.wss.handleUpgrade(req, socket, head, (ws) => this.accept(sql, relay, ws));
  }

  /**
   * The relay's socket: listened to at once, so nothing it sends straight after connecting is lost, but handled in
   * order, after Parsec has looked up what it should watch and welcomed it.
   */
  private accept(sql: Sql, relay: { id: number; ownerId: string; name: string }, ws: WebSocket) {
    // One connection per relay: a second one (a restart that raced the old socket's close) replaces the first.
    const old = this.conns.get(relay.id);
    if (old) {
      this.drop(old, "replaced by a newer connection");
      old.ws.close(4002, "replaced");
    }
    const c: Live = { relayId: relay.id, ownerId: relay.ownerId, name: relay.name, ws, version: null, printers: [], states: new Map(), watch: this.wanted.get(relay.id) ?? [], pending: new Map(), alive: true, queue: Promise.resolve() };
    this.conns.set(relay.id, c);
    this.startPinging();
    const fail = (e: unknown) => console.log(`[relay] relay ${c.relayId}: ${(e as Error).message}`);
    ws.on("pong", () => (c.alive = true));
    ws.on("message", (data, isBinary) => {
      if (isBinary) return;
      let parsed: RelayMessage;
      try {
        const r = RelayMessage.safeParse(JSON.parse(data.toString()));
        if (!r.success) return;
        parsed = r.data;
      } catch {
        return;
      }
      c.queue = c.queue.then(() => this.onMessage(sql, c, parsed)).catch(fail);
    });
    ws.on("close", () => {
      if (this.conns.get(relay.id) !== c) return;
      this.drop(c, "the relay disconnected");
      void sql`update relays set last_seen_at = now() where id = ${relay.id}`.catch(() => {});
      void diag(sql, "relay.down", { level: "warn", userId: relay.ownerId, requestId: null, message: `relay ${relay.name} disconnected`, detail: { relayId: relay.id } });
    });
    ws.on("error", () => ws.terminate());
    c.queue = (async () => {
      if (!this.wanted.has(relay.id)) c.watch = await relayWatchList(sql, relay.id);
      await sql`update relays set last_seen_at = now() where id = ${relay.id}`;
      void diag(sql, "relay.up", { userId: relay.ownerId, requestId: null, message: `relay ${relay.name} connected`, detail: { relayId: relay.id, watching: c.watch.length } });
      console.log(`[relay] relay ${relay.id} connected (${c.watch.length} printer${c.watch.length === 1 ? "" : "s"} to watch)`);
      this.send(c, { t: "welcome", protocol: RELAY_PROTOCOL, relayId: relay.id, name: relay.name, watch: c.watch });
      if (this.conns.get(relay.id) === c) this.emit("relay", relay.id, true);
    })().catch(fail);
  }

  private async onMessage(sql: Sql, c: Live, m: RelayMessage) {
    switch (m.t) {
      case "hello":
      case "printers": {
        c.printers = m.printers;
        if (m.t === "hello") c.version = m.version;
        await sql`update relays set printers = ${sql.json(m.printers as never)}, version = coalesce(${m.t === "hello" ? m.version : null}, version), last_seen_at = now() where id = ${c.relayId}`;
        if (m.t === "hello" && m.protocol !== RELAY_PROTOCOL) console.log(`[relay] relay ${c.relayId} speaks protocol ${m.protocol}; this server speaks ${RELAY_PROTOCOL}`);
        return;
      }
      case "state": {
        if (!c.watch.includes(m.serial)) return;
        c.states.set(m.serial, { connected: m.connected, error: m.error ?? null });
        this.emit("state", c.relayId, m.serial, m.connected, m.error ?? null);
        return;
      }
      case "report": {
        if (!c.watch.includes(m.serial)) return;
        // A report means the relay reaches the printer, whether or not it said so first.
        if (!c.states.get(m.serial)?.connected) {
          c.states.set(m.serial, { connected: true, error: null });
          this.emit("state", c.relayId, m.serial, true, null);
        }
        this.emit("report", c.relayId, m.serial, m.msg);
        return;
      }
      case "progress":
        c.pending.get(m.id)?.onProgress?.(m.stage, m.done, m.total);
        return;
      case "result": {
        const p = c.pending.get(m.id);
        if (!p) return;
        c.pending.delete(m.id);
        clearTimeout(p.timer);
        if (p.file) this.files.delete(p.file);
        if (m.ok) p.resolve();
        else p.reject(new Error(m.error || "the relay said it couldn't"));
      }
    }
  }

  private expect(c: Live, id: string, timeoutMs: number, late: string, onProgress?: Pending["onProgress"], file?: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        c.pending.delete(id);
        if (file) this.files.delete(file);
        reject(new Error(late));
      }, timeoutMs);
      timer.unref?.();
      c.pending.set(id, { resolve, reject, timer, onProgress, file });
    });
  }

  /** A connection gone: what was waiting on it fails, and its printers are offline. */
  private drop(c: Live, why: string) {
    if (this.conns.get(c.relayId) === c) this.conns.delete(c.relayId);
    for (const [id, p] of c.pending) {
      clearTimeout(p.timer);
      if (p.file) this.files.delete(p.file);
      p.reject(new Error(`${why} before it finished`));
      c.pending.delete(id);
    }
    if (!this.conns.has(c.relayId)) this.emit("relay", c.relayId, false);
  }

  private send(c: Live, msg: Record<string, unknown>) {
    if (c.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify(msg));
  }

  /** A ping every 30 s; a relay that didn't answer the last one is gone (a dead network never says so). */
  private startPinging() {
    if (this.pinger) return;
    this.pinger = setInterval(() => {
      for (const c of this.conns.values()) {
        if (!c.alive) {
          c.ws.terminate();
          continue;
        }
        c.alive = false;
        c.ws.ping();
      }
    }, 30_000);
    this.pinger.unref?.();
  }
}

/** Which printers a relay should watch: attached to it and switched to the relay. */
export async function relayWatchList(sql: Sql, relayId: number): Promise<string[]> {
  return (await sql<{ serial: string }[]>`
    select pr.serial from printer_relay pr join printers p on p.id = pr.printer_id where pr.relay_id = ${relayId} and p.connection = 'relay' order by pr.serial`).map((r) => r.serial);
}

export const relayHub = new RelayHub();
