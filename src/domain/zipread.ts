import { closeSync, createReadStream, fstatSync, openSync, readSync } from "node:fs";
import { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { createInflateRaw, inflateRawSync } from "node:zlib";
import { edition } from "../edition.ts";
import { registerWorkError } from "../work/jobs.ts";

/**
 * Reading entries of a zip (a 3MF, or a zip of STLs) one at a time, without holding the archive or its unpacked
 * contents in memory: a Bambu Studio project can be 200 MB packed and a gigabyte of mesh XML unpacked (PARSEC-T-6.4).
 * The central directory is read from the end of the file; each entry is inflated on its own.
 *
 * Every inflate has a ceiling (PARSEC-T-25.4): an entry's size, what's left of the archive's total, and how far it may
 * grow from its packed size. The sizes a zip declares can lie, so the ceilings apply to the bytes actually inflated,
 * and a zip bomb stops at the limit instead of filling memory.
 */
export interface ZipSource {
  /** Entry names, in the archive's order. */
  names: string[];
  /** An entry's text, in chunks. */
  chunks(name: string): AsyncIterable<string>;
  /** A whole (small) entry as text, or null when it isn't there. */
  text(name: string): Promise<string | null>;
  /** A whole (small) entry's bytes, or null when it isn't there (images inside a 3MF). */
  bytes?(name: string): Promise<Buffer | null>;
  close(): void;
}

export interface ZipLimits {
  /** The packed archive. */
  archive: number;
  /** One entry, unpacked. */
  entry: number;
  /** Everything read from one archive, unpacked. */
  total: number;
  /** Unpacked ÷ packed, for entries over 1 MB unpacked. */
  ratio: number;
}

const MB = 2 ** 20;
/** Hosted: what a stranger's upload may make the server unpack. */
export const HOSTED_ZIP_LIMITS: ZipLimits = { archive: 500 * MB, entry: 256 * MB, total: 1024 * MB, ratio: 100 };
/** Self-hosted: the owner's own big Bambu projects (a gigabyte of mesh XML) still read; a bomb still stops. */
export const SELF_ZIP_LIMITS: ZipLimits = { archive: 4096 * MB, entry: 2048 * MB, total: 4096 * MB, ratio: 200 };
export const zipLimits = (): ZipLimits => (edition() === "hosted" ? HOSTED_ZIP_LIMITS : SELF_ZIP_LIMITS);

export class ZipError extends Error {}
/** The archive breaks a limit: say which, plainly (shown to the person who uploaded it). */
export class ZipLimitError extends ZipError {}
// Read on the worker, answered by the web (PARSEC-T-25.3): the more specific class first.
registerWorkError("ZipLimitError", ZipLimitError, (m) => new ZipLimitError(m));
registerWorkError("ZipError", ZipError, (m) => new ZipError(m));

interface Entry {
  name: string;
  method: number;
  compressed: number;
  /** As the archive declares it; checked again against what's inflated. */
  size: number;
  offset: number;
}

/** What the reader needs from the bytes: their length and a slice. A file on disk or a buffer in memory. */
interface Bytes {
  size: number;
  read(pos: number, len: number): Buffer;
  /** A stream of [start, end] for big entries; buffers return a one-chunk stream. */
  stream(start: number, end: number): Readable;
}

const u16 = (b: Buffer, o: number) => b.readUInt16LE(o);
const u32 = (b: Buffer, o: number) => b.readUInt32LE(o);
const mb = (n: number) => `${Math.round(n / MB)} MB`;

function directory(src: Bytes): Map<string, Entry> {
  const tailLen = Math.min(src.size, 65_557);
  if (tailLen < 22) throw new ZipError("not a zip file");
  const tail = src.read(src.size - tailLen, tailLen);
  let e = tailLen - 22;
  while (e >= 0 && u32(tail, e) !== 0x06054b50) e--;
  if (e < 0) throw new ZipError("not a zip file");
  const count = u16(tail, e + 10);
  const cdSize = u32(tail, e + 12);
  const cdOff = u32(tail, e + 16);
  if (cdOff === 0xffffffff || count === 0xffff) throw new ZipError("zip64 archives aren't supported");
  if (cdOff + cdSize > src.size) throw new ZipError("damaged zip directory");
  const cd = src.read(cdOff, cdSize);
  const entries = new Map<string, Entry>();
  for (let p = 0, i = 0; i < count; i++) {
    if (p + 46 > cd.length || u32(cd, p) !== 0x02014b50) throw new ZipError("damaged zip directory");
    const nameLen = u16(cd, p + 28), extraLen = u16(cd, p + 30), commentLen = u16(cd, p + 32);
    const name = cd.toString("utf8", p + 46, p + 46 + nameLen);
    entries.set(name, { name, method: u16(cd, p + 10), compressed: u32(cd, p + 20), size: u32(cd, p + 24), offset: u32(cd, p + 42) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** The reading state of one archive: its entries and how much of its total is left. */
class Reader {
  readonly entries: Map<string, Entry>;
  private left: number;
  constructor(
    private src: Bytes,
    readonly limits: ZipLimits,
  ) {
    if (src.size > limits.archive) throw new ZipLimitError(`the archive is ${mb(src.size)}; ${mb(limits.archive)} at most`);
    this.entries = directory(src);
    this.left = limits.total;
  }

  private dataStart(en: Entry) {
    const h = this.src.read(en.offset, 30);
    if (h.length < 30 || u32(h, 0) !== 0x04034b50) throw new ZipError(`damaged zip entry ${en.name}`);
    return en.offset + 30 + u16(h, 26) + u16(h, 28);
  }

  /** The most this entry may inflate to, checked before reading it. */
  private ceiling(en: Entry) {
    if (en.method !== 0 && en.method !== 8) throw new ZipError(`${en.name}: compression method ${en.method} isn't supported`);
    if (en.size > this.limits.entry) throw new ZipLimitError(`${en.name} unpacks to ${mb(en.size)}; ${mb(this.limits.entry)} at most for one file`);
    if (en.size > this.left) throw new ZipLimitError(`the archive unpacks to more than ${mb(this.limits.total)}`);
    return Math.min(this.limits.entry, this.left);
  }

  /** Charges inflated bytes to the archive, and checks how far the entry grew. */
  private charge(en: Entry, n: number, total: number) {
    this.left -= n;
    if (this.left < 0) throw new ZipLimitError(`the archive unpacks to more than ${mb(this.limits.total)}`);
    if (total > MB && total > this.limits.ratio * Math.max(en.compressed, 1))
      throw new ZipLimitError(`${en.name} unpacks more than ${this.limits.ratio} times its packed size; that looks like a zip bomb`);
  }

  bytes(name: string): Buffer | null {
    const en = this.entries.get(name);
    if (!en) return null;
    const max = this.ceiling(en);
    const raw = this.src.read(this.dataStart(en), en.compressed);
    let out: Buffer;
    if (en.method === 0) out = raw;
    else {
      try {
        // One byte past the ceiling, so going over is seen rather than cut off quietly.
        out = inflateRawSync(raw, { maxOutputLength: max + 1 });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE") throw new ZipLimitError(`${en.name} unpacks to more than ${mb(max)}`);
        throw new ZipError(`${en.name}: ${(e as Error).message}`);
      }
    }
    if (out.length > max) throw new ZipLimitError(`${en.name} unpacks to more than ${mb(max)}`);
    this.charge(en, out.length, out.length);
    return out;
  }

  async *stream(name: string): AsyncIterable<Buffer> {
    const en = this.entries.get(name);
    if (!en) return;
    const max = this.ceiling(en);
    const start = this.dataStart(en);
    const raw = this.src.stream(start, start + en.compressed - 1);
    const inflate = en.method === 8 ? createInflateRaw({ chunkSize: MB }) : null;
    const chunks: AsyncIterable<Buffer> = inflate ? raw.pipe(inflate) : raw;
    let total = 0;
    try {
      for await (const b of chunks) {
        total += b.length;
        if (total > max) throw new ZipLimitError(`${en.name} unpacks to more than ${mb(max)}`);
        this.charge(en, b.length, total);
        yield b;
      }
    } finally {
      inflate?.destroy();
    }
  }
}

function source(reader: Reader, close: () => void): ZipSource {
  async function* chunks(name: string): AsyncIterable<string> {
    const dec = new StringDecoder("utf8");
    for await (const b of reader.stream(name)) yield dec.write(b);
    const rest = dec.end();
    if (rest) yield rest;
  }
  return {
    names: [...reader.entries.keys()],
    chunks,
    async text(name) {
      if (!reader.entries.has(name)) return null;
      let s = "";
      for await (const c of chunks(name)) s += c;
      return s;
    },
    async bytes(name) {
      return reader.bytes(name);
    },
    close,
  };
}

function fileBytes(fd: number): Bytes {
  return {
    size: fstatSync(fd).size,
    read(pos, len) {
      const b = Buffer.alloc(len);
      const n = readSync(fd, b, 0, len, pos);
      return n === len ? b : b.subarray(0, n);
    },
    stream: (start, end) => createReadStream("", { fd, autoClose: false, start, end, highWaterMark: MB }),
  };
}

function bufferBytes(raw: Uint8Array): Bytes {
  const buf = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  return {
    size: buf.length,
    read: (pos, len) => buf.subarray(pos, pos + len),
    stream: (start, end) => Readable.from([buf.subarray(start, end + 1)]),
  };
}

/** A zip file on disk. Zip64 archives (over 4 GB) aren't read. */
export function openZip(path: string, limits: ZipLimits = zipLimits()): ZipSource {
  const fd = openSync(path, "r");
  try {
    return source(new Reader(fileBytes(fd), limits), () => closeSync(fd));
  } catch (e) {
    closeSync(fd);
    throw e;
  }
}

/** A zip already in memory (a 3MF inside another upload): entries unpacked one at a time. */
export function memoryZip(raw: Uint8Array, limits: ZipLimits = zipLimits()): ZipSource {
  return source(new Reader(bufferBytes(raw), limits), () => {});
}

export interface ZipEntryInfo {
  name: string;
  /** As declared by the archive; the real size is checked while unpacking. */
  originalSize: number;
}

/**
 * The entries `keep` picks, unpacked, within the limits: a drop-in for fflate's unzipSync with a filter, but reading a
 * file entry by entry (never the whole archive) and stopping a bomb at the ceiling instead of at the declared size.
 */
export function unzipLimited(zip: string | Uint8Array, keep: (f: ZipEntryInfo) => boolean, limits: ZipLimits = zipLimits()): Record<string, Uint8Array> {
  const fd = typeof zip === "string" ? openSync(zip, "r") : null;
  try {
    const reader = new Reader(fd === null ? bufferBytes(zip as Uint8Array) : fileBytes(fd), limits);
    const out: Record<string, Uint8Array> = {};
    for (const en of reader.entries.values()) if (keep({ name: en.name, originalSize: en.size })) out[en.name] = reader.bytes(en.name)!;
    return out;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** Entry names and declared sizes, without unpacking anything. */
export function zipEntries(zip: Uint8Array, limits: ZipLimits = zipLimits()): ZipEntryInfo[] {
  return [...new Reader(bufferBytes(zip), limits).entries.values()].map((e) => ({ name: e.name, originalSize: e.size }));
}
