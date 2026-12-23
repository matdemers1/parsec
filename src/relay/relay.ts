import { createHash } from "node:crypto";
import { hostname } from "node:os";
import WebSocket from "ws";
import { z } from "zod";
import pkg from "../../package.json" with { type: "json" };
import { backoffMs, readPrinterSerial } from "../lan/bambu.ts";
import { checkLogin, PrinterLink, WHO, type Ports } from "./printer.ts";
import type { SavedPrinter, Store } from "./store.ts";

/**
 * A Parsec relay (PARSEC-T-23.5): the program on a customer's own network that connects their printers to a Parsec
 * they can't reach directly (hosted Parsec at parsecprint.com, or a self-hosted one away from home). It keeps one
 * outbound WebSocket to Parsec, speaks protocol 1 (src/domain/relay.ts, docs/API.md "Relays"), and talks to the
 * printers over the LAN with the same code as the watcher (src/lan/bambu.ts). Access codes and addresses stay here.
 *
 * Parsec says which printers to watch; the relay connects only to those, and passes on their reports as they arrive.
 * Everything it sends and fetches goes to the Parsec it paired with, whatever a message names: its secret never goes
 * anywhere else.
 */

export const RELAY_VERSION: string = pkg.version;
export const PROTOCOL = 1;
/** The biggest plate file the relay takes: Bambu printers' own limit is well under this. */
const MAX_FILE = 512 * 1024 * 1024;

const Serial = z.string().regex(/^[A-Z0-9]{6,32}$/);
/** What Parsec may send. Anything else is ignored. */
const FromParsec = z.discriminatedUnion("t", [
  z.object({ t: z.literal("welcome"), protocol: z.number(), relayId: z.number(), name: z.string(), watch: z.array(Serial) }),
  z.object({ t: z.literal("watch"), serials: z.array(Serial) }),
  z.object({ t: z.literal("command"), id: z.string().max(40), serial: Serial, payloads: z.array(z.record(z.string(), z.unknown())).max(20) }),
  z.object({ t: z.literal("upload"), id: z.string().max(40), serial: Serial, name: z.string().regex(/^[\w.\- ]{1,200}$/), url: z.string(), size: z.number().int().nonnegative(), sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
]);
type FromParsec = z.infer<typeof FromParsec>;

export interface RelayStatus {
  version: string;
  paired: boolean;
  server: string | null;
  name: string | null;
  /** The connection to Parsec. */
  parsec: { connected: boolean; error: string | null; since: string | null };
  printers: { serial: string; host: string; model: string | null; name: string | null; watched: boolean; connected: boolean; error: string | null }[];
}

export interface RelayOptions {
  ports?: Ports;
  log?: (line: string) => void;
}

/** Make a server address an origin: "parsecprint.com" → "https://parsecprint.com". */
export function serverOrigin(input: string): string {
  const raw = input.trim();
  const u = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("the server address must start with https://");
  return u.origin;
}

/** The name a relay pairs with: the one given, $PARSEC_RELAY_NAME (the install script sets the machine's), or its host name. */
function defaultName(given?: string): string {
  return (given?.trim() || process.env.PARSEC_RELAY_NAME?.trim() || hostname().replace(/\.local$/, "")).slice(0, 60) || "Relay";
}

/**
 * Error text bound for Parsec, without the printer's address: socket errors name it ("ECONNREFUSED 192.168.1.40:990"),
 * and the address stays on the relay like the access code.
 */
export function scrub(text: string | null, host: string): string | null {
  if (!text) return text;
  const named = host ? new RegExp(`${host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(:\\d+)?`, "g") : null;
  return (named ? text.replace(named, "the printer") : text).replace(/\b\d{1,3}(\.\d{1,3}){3}(:\d+)?\b/g, "the printer");
}

export class Relay {
  private ws: WebSocket | null = null;
  private watch = new Set<string>();
  private links = new Map<string, PrinterLink>();
  private attempt = 0;
  private timer: NodeJS.Timeout | null = null;
  private stopped = true;
  private parsec: RelayStatus["parsec"] = { connected: false, error: null, since: null };
  private log: (line: string) => void;

  constructor(
    private store: Store,
    private opts: RelayOptions = {},
  ) {
    this.log = opts.log ?? ((l) => console.log(l));
  }

  start() {
    this.stopped = false;
    if (this.store.state.token) this.connect();
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const ws = this.ws;
    this.ws = null;
    ws?.close(1000, "relay stopping");
    for (const l of this.links.values()) l.stop();
    this.links.clear();
  }

  status(): RelayStatus {
    const s = this.store.state;
    return {
      version: RELAY_VERSION,
      paired: Boolean(s.token),
      server: s.server,
      name: s.name,
      parsec: { ...this.parsec },
      printers: s.printers.map((p) => {
        const l = this.links.get(p.serial);
        return { serial: p.serial, host: p.host, model: p.model, name: p.name, watched: this.watch.has(p.serial), connected: l?.connected ?? false, error: l?.error ?? null };
      }),
    };
  }

  // ---------- pairing ----------

  /** Trade a one-time code from Parsec (Settings → Connections) for this relay's secret, and connect. */
  async pair(server: string, code: string, name?: string) {
    const origin = serverOrigin(server);
    const res = await fetch(`${origin}/api/relay/pair`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, name: defaultName(name), version: RELAY_VERSION }),
      signal: AbortSignal.timeout(15_000),
    }).catch((e) => {
      throw new Error(`couldn't reach ${origin} (${(e as Error).message})`);
    });
    const body = (await res.json().catch(() => ({}))) as { relayId?: number; name?: string; token?: string; error?: string };
    if (!res.ok || !body.token) throw new Error(body.error ?? (res.status === 404 ? `${origin} isn't a Parsec that takes relays` : `${origin} answered ${res.status}`));
    this.disconnect();
    this.store.update((s) => {
      s.server = origin;
      s.token = body.token!;
      s.relayId = body.relayId ?? null;
      s.name = body.name ?? null;
    });
    this.parsec = { connected: false, error: null, since: null };
    this.log(`[relay] paired with ${origin} as "${body.name}"`);
    if (!this.stopped) this.connect();
  }

  /** Forget the pairing (Parsec forgets it when it's removed there). */
  unpair() {
    this.disconnect();
    this.store.update((s) => {
      s.token = null;
      s.relayId = null;
      s.name = null;
    });
    this.parsec = { connected: false, error: null, since: null };
  }

  // ---------- printers ----------

  /**
   * Add a printer by address and access code: the serial comes from its certificate, and the code is checked with a
   * login before it's saved. Adding one already here (same serial) updates its address and code.
   */
  async addPrinter(input: { host: string; code: string; name?: string | null; model?: string | null }): Promise<SavedPrinter> {
    const host = input.host.trim();
    const code = input.code.trim();
    if (!host) throw new Error("the printer's address is needed (e.g. 192.168.1.40)");
    if (!/^[A-Za-z0-9]{6,16}$/.test(code)) throw new Error("the access code is the 8 characters on the printer's screen (Settings → LAN only / Network)");
    const r = await readPrinterSerial(host, WHO);
    if ("error" in r) throw new Error(r.error);
    const fingerprint = await checkLogin(host, code, this.opts.ports);
    const prev = this.store.printer(r.serial);
    const saved: SavedPrinter = { serial: r.serial, host, code, model: input.model ?? prev?.model ?? null, name: input.name?.trim() || prev?.name || null, fingerprint };
    this.store.update((s) => {
      s.printers = [...s.printers.filter((p) => p.serial !== r.serial), saved];
    });
    this.links.get(r.serial)?.stop();
    this.links.delete(r.serial);
    this.syncLinks();
    this.sendPrinters();
    this.log(`[relay] added printer ${r.serial}${saved.name ? ` (${saved.name})` : ""}`);
    return saved;
  }

  removePrinter(serial: string) {
    if (!this.store.printer(serial)) throw new Error("no such printer on this relay");
    this.store.update((s) => {
      s.printers = s.printers.filter((p) => p.serial !== serial);
    });
    this.links.get(serial)?.stop();
    this.links.delete(serial);
    this.sendPrinters();
  }

  // ---------- the connection to Parsec ----------

  private connect() {
    const { server, token } = this.store.state;
    if (!server || !token || this.ws || this.stopped) return;
    const url = `${server.replace(/^http/, "ws")}/api/relay/ws`;
    const ws = new WebSocket(url, { headers: { Authorization: `Bearer ${token}` }, handshakeTimeout: 15_000, maxPayload: 1 << 20 });
    this.ws = ws;
    let refused: number | null = null;
    ws.on("unexpected-response", (_req, res) => {
      refused = res.statusCode ?? 0;
      res.resume();
      ws.terminate();
    });
    ws.on("open", () => {
      this.attempt = 0;
      this.parsec = { connected: true, error: null, since: new Date().toISOString() };
      this.log(`[relay] connected to ${server}`);
      this.send({ t: "hello", protocol: PROTOCOL, version: RELAY_VERSION, printers: this.printerList() });
    });
    ws.on("message", (data) => {
      let msg: FromParsec;
      try {
        const parsed = FromParsec.safeParse(JSON.parse(data.toString()));
        if (!parsed.success) return;
        msg = parsed.data;
      } catch {
        return;
      }
      void this.onMessage(msg).catch((e) => this.log(`[relay] ${(e as Error).message}`));
    });
    ws.on("error", (e) => {
      this.parsec.error = `couldn't reach ${server} (${e.message})`;
    });
    ws.on("close", (code, reason) => {
      if (this.ws !== ws) return; // one this relay already let go of
      this.ws = null;
      const was = this.parsec.connected;
      this.parsec = { connected: false, error: this.parsec.error, since: null };
      for (const l of this.links.values()) l.stop();
      this.links.clear();
      this.watch.clear();
      if (code === 4001 || refused === 401) {
        // Removed in Parsec, or its secret no longer works: trying again won't help.
        this.parsec.error = `${server} doesn't know this relay any more (it was removed there): pair it again with a new code`;
        this.log(`[relay] ${this.parsec.error}`);
        this.store.update((s) => {
          s.token = null;
          s.relayId = null;
        });
        return;
      }
      if (code === 4002) {
        // Another copy of this relay connected with the same secret; two would take turns forever.
        this.parsec.error = "another relay with this one's secret connected to Parsec, so this one stopped: run only one copy, then restart it";
        this.log(`[relay] ${this.parsec.error}`);
        return;
      }
      if (refused) this.parsec.error = `${server} refused the connection (${refused})`;
      else if (was) this.parsec.error = `the connection to ${server} closed${reason.length ? ` (${reason.toString()})` : ""}; trying again`;
      if (!this.stopped) {
        const wait = Math.min(backoffMs(this.attempt++, 60_000), was ? 2_000 : Infinity);
        this.timer = setTimeout(() => {
          this.timer = null;
          this.connect();
        }, wait);
      }
    });
  }

  private disconnect() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const ws = this.ws;
    this.ws = null;
    ws?.close(1000, "re-paired");
    for (const l of this.links.values()) l.stop();
    this.links.clear();
    this.watch.clear();
  }

  private async onMessage(m: FromParsec) {
    switch (m.t) {
      case "welcome":
        if (m.protocol !== PROTOCOL) this.log(`[relay] Parsec speaks protocol ${m.protocol}, this relay ${PROTOCOL}: update the relay`);
        if (m.name !== this.store.state.name) this.store.update((s) => (s.name = m.name));
        this.setWatch(m.watch, true);
        return;
      case "watch":
        this.setWatch(m.serials, false);
        return;
      case "command": {
        const l = this.links.get(m.serial);
        try {
          if (!l || !this.watch.has(m.serial)) throw new Error("this relay doesn't reach that printer");
          await l.publish(m.payloads);
          this.send({ t: "result", id: m.id, ok: true });
        } catch (e) {
          this.send({ t: "result", id: m.id, ok: false, error: scrub((e as Error).message, l?.printer.host ?? "") });
        }
        return;
      }
      case "upload":
        try {
          await this.upload(m);
          this.send({ t: "result", id: m.id, ok: true });
        } catch (e) {
          this.log(`[relay] upload to ${m.serial} failed: ${(e as Error).message}`);
          this.send({ t: "result", id: m.id, ok: false, error: scrub((e as Error).message, this.store.printer(m.serial)?.host ?? "") });
        }
        return;
    }
  }

  /** Fetch a plate from Parsec, check it, and put it on the printer over FTPS. */
  private async upload(m: Extract<FromParsec, { t: "upload" }>) {
    const l = this.links.get(m.serial);
    if (!l || !this.watch.has(m.serial)) throw new Error("this relay doesn't reach that printer");
    if (m.size > MAX_FILE) throw new Error("the file is bigger than a relay takes");
    const { server, token } = this.store.state;
    // Only the path is taken from the message: the secret goes to the Parsec this relay paired with, nowhere else.
    const path = new URL(m.url, server!).pathname;
    if (!path.startsWith("/api/relay/files/")) throw new Error("Parsec named a file the relay won't fetch");
    this.send({ t: "progress", id: m.id, stage: "fetching", done: 0, total: m.size });
    const res = await fetch(`${server}${path}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10 * 60_000) });
    if (!res.ok) throw new Error(`couldn't fetch the file from Parsec (${res.status})`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length !== m.size || createHash("sha256").update(bytes).digest("hex") !== m.sha256) throw new Error("the file arrived damaged; send it again");
    let last = 0;
    this.send({ t: "progress", id: m.id, stage: "uploading", done: 0, total: m.size });
    await l.upload(m.name, bytes, (done) => {
      if (Date.now() - last < 1000) return;
      last = Date.now();
      this.send({ t: "progress", id: m.id, stage: "uploading", done: Math.min(done, m.size), total: m.size });
    });
  }

  /** Parsec's list of printers to watch: connect to those, let go of the rest. */
  private setWatch(serials: string[], fresh: boolean) {
    this.watch = new Set(serials);
    this.syncLinks();
    // Say where each watched printer stands; after a welcome Parsec knows nothing yet.
    for (const s of serials) {
      const l = this.links.get(s);
      if (l && (fresh || l.connected || l.error)) this.send({ t: "state", serial: s, connected: l.connected, error: scrub(l.error, l.printer.host) });
      if (!l) this.send({ t: "state", serial: s, connected: false, error: "this relay hasn't been given that printer: add it on the relay's setup page" });
    }
  }

  private syncLinks() {
    for (const [serial, l] of this.links) {
      if (!this.watch.has(serial) || !this.store.printer(serial)) {
        l.stop();
        this.links.delete(serial);
      }
    }
    for (const p of this.store.state.printers) {
      if (!this.watch.has(p.serial) || this.links.has(p.serial)) continue;
      const l = new PrinterLink(p, this.opts.ports);
      l.on("report", (msg) => this.links.get(p.serial) === l && this.send({ t: "report", serial: p.serial, msg }));
      l.on("state", (connected: boolean, error: string | null) => {
        if (this.links.get(p.serial) !== l) return;
        this.log(`[relay] printer ${p.serial}: ${connected ? `connected at ${p.host}` : error}`);
        this.send({ t: "state", serial: p.serial, connected, error: scrub(error, p.host) });
      });
      l.on("fingerprint", (fp: string) =>
        this.store.update((st) => {
          const saved = st.printers.find((q) => q.serial === p.serial);
          if (saved) saved.fingerprint = fp;
        }),
      );
      this.links.set(p.serial, l);
      l.start();
    }
  }

  private printerList() {
    return this.store.state.printers.map((p) => ({ serial: p.serial, model: p.model, name: p.name }));
  }

  private sendPrinters() {
    this.send({ t: "printers", printers: this.printerList() });
  }

  private send(m: Record<string, unknown>) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }
}
