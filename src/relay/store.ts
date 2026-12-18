import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

/**
 * What a Parsec relay keeps on its own disk (PARSEC-T-23.5): which Parsec it's paired with and its secret there, and
 * the printers it reaches with their addresses and access codes. None of the printer details ever go to Parsec except
 * serial, model and name. One JSON file, readable only by the relay's user.
 */

const Saved = z.object({
  serial: z.string(),
  host: z.string(),
  code: z.string(),
  model: z.string().nullable().default(null),
  name: z.string().nullable().default(null),
  /** The certificate the printer showed the first time, pinned like the watcher does on a self-hosted install. */
  fingerprint: z.string().nullable().default(null),
});
export type SavedPrinter = z.infer<typeof Saved>;

const State = z.object({
  /** The Parsec it's paired with, as an origin: https://parsecprint.com. */
  server: z.string().nullable().default(null),
  token: z.string().nullable().default(null),
  relayId: z.number().nullable().default(null),
  /** Its name in Parsec. */
  name: z.string().nullable().default(null),
  printers: z.array(Saved).default([]),
});
export type RelayState = z.infer<typeof State>;

/** Where the file lives: $PARSEC_RELAY_DATA (the Docker image uses /data), else ~/.parsec-relay. */
export function dataDir(): string {
  return process.env.PARSEC_RELAY_DATA ?? join(homedir(), ".parsec-relay");
}

export class Store {
  readonly file: string;
  state: RelayState;

  constructor(dir = dataDir()) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.file = join(dir, "relay.json");
    this.state = existsSync(this.file) ? State.parse(JSON.parse(readFileSync(this.file, "utf8"))) : State.parse({});
  }

  /** Change the state and write it at once: to a new file, then renamed over the old, so a crash never leaves half. */
  update(fn: (s: RelayState) => void) {
    fn(this.state);
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state, null, 2), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.file);
  }

  printer(serial: string): SavedPrinter | undefined {
    return this.state.printers.find((p) => p.serial === serial);
  }
}
