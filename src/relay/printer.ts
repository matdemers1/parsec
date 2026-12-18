import { EventEmitter } from "node:events";
import type { Client } from "basic-ftp";
import type { MqttClient } from "mqtt";
import { askForEverything, backoffMs, connectPrinter, ftpSession, ftpUpload, lanError, peerFingerprint } from "../lan/bambu.ts";
import type { SavedPrinter } from "./store.ts";

/** Who dials the printer, in error messages. */
export const WHO = "the relay";

export interface Ports {
  /** Tests: stand-in printers listen elsewhere than 8883 and 990. */
  mqtt?: number;
  ftp?: number;
}

/**
 * The relay's connection to one printer (PARSEC-T-23.5), the same as the watcher's on a self-hosted install: MQTT for
 * reports and commands, FTPS for files, the access code from the relay's own disk. It emits:
 * - "report" (msg): a message from the printer, as it arrived;
 * - "state" (connected, error): the connection came up or went down, and why;
 * - "fingerprint" (fp): the certificate seen on the first connection, to pin.
 */
export class PrinterLink extends EventEmitter {
  connected = false;
  error: string | null = null;
  private client: MqttClient | null = null;
  private ended = false;
  private attempt = 0;
  private timer: NodeJS.Timeout | null = null;
  private ftp: Promise<unknown> = Promise.resolve();

  constructor(
    public printer: SavedPrinter,
    private ports: Ports = {},
  ) {
    super();
  }

  get serial() {
    return this.printer.serial;
  }

  start() {
    if (this.client || this.ended) return;
    const p = this.printer;
    const client = connectPrinter({ host: p.host, port: this.ports.mqtt, code: p.code, clientPrefix: "parsec-relay" });
    this.client = client;
    client.on("connect", () => {
      const fp = peerFingerprint(client);
      if (p.fingerprint && fp && p.fingerprint !== fp) {
        // Someone else answering at the printer's address: don't hand them commands or trust their reports.
        this.ended = true;
        this.setState(false, "the printer's certificate changed since the relay first saw it; if you replaced the printer or reset it, remove it from the relay and add it again");
        client.end(true);
        return;
      }
      if (!p.fingerprint && fp) this.emit("fingerprint", fp);
      this.attempt = 0;
      this.setState(true, null);
      client.subscribe(`device/${p.serial}/report`, { qos: 0 });
      askForEverything(client, p.serial);
    });
    client.on("message", (_topic, payload) => {
      try {
        const msg = JSON.parse(payload.toString());
        if (msg && typeof msg === "object" && !Array.isArray(msg)) this.emit("report", msg);
      } catch {
        // Not JSON: printers don't send that, so it isn't anything to pass on.
      }
    });
    // The error comes before the close: kept until then, so the state says why it closed.
    let why: string | null = null;
    client.on("error", (e) => {
      why = lanError(e.message, p.host, WHO);
    });
    client.on("close", () => {
      if (!this.ended || this.connected) this.setState(false, why ?? this.error ?? `the connection to ${p.host} closed`);
      why = null;
      if (this.ended) return;
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        this.timer = null;
        if (!this.ended) client.reconnect();
      }, backoffMs(this.attempt++, 60_000));
    });
  }

  stop() {
    this.ended = true;
    if (this.timer) clearTimeout(this.timer);
    this.client?.end(true);
    this.client = null;
    this.connected = false;
  }

  /** Publish to the printer's request topic, once per payload; resolves when the broker took them all. */
  async publish(payloads: Record<string, unknown>[]) {
    const c = this.client;
    if (!c || !this.connected) throw new Error(`the relay isn't connected to the printer${this.error ? `: ${this.error}` : ""}`);
    for (const m of payloads) {
      await new Promise<void>((ok, fail) => c.publish(`device/${this.serial}/request`, JSON.stringify(m), { qos: 1 }, (e) => (e ? fail(e) : ok())));
    }
  }

  /** Put a file in the root of the printer's storage, one FTPS session at a time. */
  upload(name: string, bytes: Uint8Array, onProgress?: (done: number) => void, idleMs?: number) {
    return ftpUpload((fn, limitMs, idle) => this.session(fn, limitMs, idle), name, bytes, idleMs, onProgress);
  }

  private session<T>(fn: (c: Client) => Promise<T>, limitMs: number, idleMs: number): Promise<T> {
    const run = this.ftp.catch(() => {}).then(() => ftpSession({ host: this.printer.host, port: this.ports.ftp, code: this.printer.code }, fn, limitMs, idleMs, WHO));
    this.ftp = run;
    return run;
  }

  private setState(connected: boolean, error: string | null) {
    const changed = this.connected !== connected || this.error !== error;
    this.connected = connected;
    this.error = error;
    if (changed) this.emit("state", connected, error);
  }
}

/**
 * Check an address and access code before saving them: a one-off MQTT login. Resolves with the certificate's
 * fingerprint, or rejects with words the owner can act on.
 */
export function checkLogin(host: string, code: string, ports: Ports = {}, timeoutMs = 12_000): Promise<string | null> {
  return new Promise((ok, fail) => {
    const client = connectPrinter({ host, port: ports.mqtt, code, clientPrefix: "parsec-relay" });
    let error = "";
    const done = (e: string | null, fp: string | null = null) => {
      clearTimeout(timer);
      client.removeAllListeners();
      client.on("error", () => {});
      client.end(true);
      if (e) fail(new Error(e));
      else ok(fp);
    };
    const timer = setTimeout(() => done(`no answer from ${host} on port 8883: check the printer is on with LAN mode and Developer Mode on`), timeoutMs);
    client.on("connect", () => done(null, peerFingerprint(client)));
    client.on("error", (e) => (error = lanError(e.message, host, WHO)));
    client.on("close", () => done(error || `${host} closed the connection`));
  });
}
