import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, readdirSync, renameSync, rmSync, statSync, utimesSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";
import { REDACTED } from "../obs/redact.ts";

/**
 * Secrets out of the raw printer archive (RawArchive in history.ts), and only those: everything else in a message stays
 * exactly as the printer sent it. `scrub` in src/obs/redact.ts is for logs and would damage the archive: it blanks every
 * `code` (HMS errors), cuts long lists and strings, and stops at six levels.
 *
 * What printers echo on their report topic, seen in real archives (field names only):
 *   system.get_access_code  access_code
 *   liveview.prepare        authkey, passwd, ttcode, ttcode_enc
 *   bind (report)           ticket
 *   print.project_file      url, a signed link to the print file
 * The names are matched at any depth, in any message, so a firmware that moves one doesn't bring it back.
 */
const SECRET_NAMES = ["access_code", "authkey", "passwd", "password", "ttcode", "ttcode_enc", "ticket", "access_token", "refresh_token", "token", "secret"];
const SECRETS = new Set(SECRET_NAMES);

// A web link's query is where its signature is; the path says which file. `user:password@` goes too.
const URL_QUERY = /(https?:\/\/[^\s"'<>?\\]+)\?[^\s"'<>\\]*/gi;
const URL_LOGIN = /([a-z][a-z0-9+.-]*:\/\/)[^\s/:@"]+:[^\s/@"]+@/gi;
const cleanUrls = (s: string) => (s.includes("://") ? s.replace(URL_QUERY, "$1").replace(URL_LOGIN, `$1${REDACTED}@`) : s);

/** `msg` without its secrets. Never changes `msg` itself (the watcher still needs it); returns it when there are none. */
export function scrubMessage(msg: unknown): unknown {
  if (typeof msg === "string") return cleanUrls(msg);
  if (typeof msg !== "object" || msg === null) return msg;
  if (Array.isArray(msg)) {
    const out = msg.map(scrubMessage);
    return out.some((v, i) => v !== msg[i]) ? out : msg;
  }
  let changed = false;
  const out = Object.entries(msg).map(([k, v]): [string, unknown] => {
    const to = SECRETS.has(k.toLowerCase()) && v !== null && v !== "" ? REDACTED : scrubMessage(v);
    if (to !== v) changed = true;
    return [k, to];
  });
  return changed ? Object.fromEntries(out) : msg;
}

// For a line cut short by a crash, which isn't JSON any more: the same names and links, found in the text.
const CUT_SECRET = new RegExp(`("(?:${SECRET_NAMES.join("|")})"\\s*:\\s*)(?!"")(?:"(?:[^"\\\\]|\\\\.)*(?:"|\\\\?$)|[^\\s",}\\]]+)`, "gi");

/** One line of a day file, scrubbed. A line with nothing to hide comes back byte for byte. */
export function scrubLine(line: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return cleanUrls(line.replace(CUT_SECRET, `$1"${REDACTED}"`));
  }
  const clean = scrubMessage(parsed);
  return clean === parsed ? line : JSON.stringify(clean);
}

/** Lines split on \n alone: node's readline also splits on U+2028, which JSON leaves as it is inside a string. */
async function* linesOf(path: string): AsyncGenerator<string> {
  const file = createReadStream(path);
  const src = path.endsWith(".gz") ? createGunzip() : file;
  if (src !== file) {
    file.on("error", (e) => src.destroy(e));
    file.pipe(src as ReturnType<typeof createGunzip>);
  }
  src.setEncoding("utf8");
  let rest = "";
  try {
    for await (const chunk of src as AsyncIterable<string>) {
      const parts = (rest + chunk).split("\n");
      rest = parts.pop()!;
      for (const p of parts) yield `${p}\n`;
    }
    if (rest) yield rest;
  } finally {
    file.destroy();
    src.destroy();
  }
}

/** Scrub one day file in place, or with `fix` false only count. The new file takes the old one's name once it's whole. */
async function scrubFile(path: string, fix: boolean): Promise<{ lines: number; changed: number }> {
  let lines = 0;
  let changed = 0;
  const read = async function* () {
    for await (const raw of linesOf(path)) {
      const end = raw.endsWith("\n") ? "\n" : "";
      const line = end ? raw.slice(0, -1) : raw;
      const clean = scrubLine(line);
      lines++;
      if (clean !== line) changed++;
      yield clean + end;
    }
  };
  // Counting first leaves files with nothing in them alone.
  for await (const _ of read());
  if (!fix || !changed) return { lines, changed };

  const before = statSync(path);
  const tmp = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`);
  lines = changed = 0;
  try {
    const out = createWriteStream(tmp, { flags: "wx", mode: before.mode & 0o777, flush: true });
    if (path.endsWith(".gz")) await pipeline(Readable.from(read()), createGzip({ level: 9 }), out);
    else await pipeline(Readable.from(read()), out);
    // The server may have written to it or zipped it meanwhile.
    const now = statSync(path);
    if (now.ino !== before.ino || now.size !== before.size || now.mtimeMs !== before.mtimeMs) throw new Error("it changed while it was read; run this again");
    utimesSync(tmp, before.atime, before.mtime);
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
  return { lines, changed };
}

export interface ScrubReport {
  files: { printerId: number; file: string; lines: number; changed: number }[];
  /** Today's files: the server has them open, so they wait for the day to end. */
  skipped: { printerId: number; file: string }[];
  failed: { printerId: number; file: string; error: string }[];
}

/** Every finished day on file (UTC days, as RawArchive names them), for one printer or all, removed printers included. */
export async function scrubArchive(historyDir: string, opts: { fix?: boolean; printerId?: number; today?: string } = {}): Promise<ScrubReport> {
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const report: ScrubReport = { files: [], skipped: [], failed: [] };
  const names = (dir: string) => {
    try {
      return readdirSync(dir).sort();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
  };
  const ids = opts.printerId !== undefined ? [opts.printerId] : names(historyDir).filter((n) => /^\d+$/.test(n)).map(Number);
  for (const printerId of ids) {
    const folder = join(historyDir, String(printerId), "raw");
    for (const file of names(folder)) {
      const day = /^(\d{4}-\d{2}-\d{2})\.ndjson(\.gz)?$/.exec(file)?.[1];
      if (!day) continue;
      if (day >= today) {
        report.skipped.push({ printerId, file });
        continue;
      }
      try {
        report.files.push({ printerId, file, ...(await scrubFile(join(folder, file), !!opts.fix)) });
      } catch (e) {
        report.failed.push({ printerId, file, error: (e as Error).message });
      }
    }
  }
  return report;
}
