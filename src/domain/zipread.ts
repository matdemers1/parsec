import { closeSync, createReadStream, openSync, readSync, fstatSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { createInflateRaw, inflateRawSync } from "node:zlib";
import { strFromU8, unzipSync } from "fflate";

/**
 * Reading entries of a zip (a 3MF) one at a time, as text, without holding the archive or its unpacked contents in
 * memory: a Bambu Studio project can be 200 MB packed and a gigabyte of mesh XML unpacked (PARSEC-T-6.4). The central
 * directory is read from the end of the file; each entry is inflated as it streams off the disk.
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

interface Entry {
  name: string;
  method: number;
  compressed: number;
  offset: number;
}

const u16 = (b: Buffer, o: number) => b.readUInt16LE(o);
const u32 = (b: Buffer, o: number) => b.readUInt32LE(o);

export class ZipError extends Error {}

/** A zip file on disk. Zip64 archives (over 4 GB) aren't read. */
export function openZip(path: string): ZipSource {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    const tailLen = Math.min(size, 65_557);
    const tail = Buffer.alloc(tailLen);
    readSync(fd, tail, 0, tailLen, size - tailLen);
    let e = tailLen - 22;
    while (e >= 0 && u32(tail, e) !== 0x06054b50) e--;
    if (e < 0) throw new ZipError("not a zip file");
    const count = u16(tail, e + 10);
    const cdSize = u32(tail, e + 12);
    const cdOff = u32(tail, e + 16);
    if (cdOff === 0xffffffff || count === 0xffff) throw new ZipError("zip64 archives aren't supported");
    const cd = Buffer.alloc(cdSize);
    readSync(fd, cd, 0, cdSize, cdOff);
    const entries = new Map<string, Entry>();
    for (let p = 0, i = 0; i < count; i++) {
      if (u32(cd, p) !== 0x02014b50) throw new ZipError("damaged zip directory");
      const nameLen = u16(cd, p + 28), extraLen = u16(cd, p + 30), commentLen = u16(cd, p + 32);
      const name = cd.toString("utf8", p + 46, p + 46 + nameLen);
      entries.set(name, { name, method: u16(cd, p + 10), compressed: u32(cd, p + 20), offset: u32(cd, p + 42) });
      p += 46 + nameLen + extraLen + commentLen;
    }
    const dataStart = (en: Entry) => {
      const h = Buffer.alloc(30);
      readSync(fd, h, 0, 30, en.offset);
      if (u32(h, 0) !== 0x04034b50) throw new ZipError(`damaged zip entry ${en.name}`);
      return en.offset + 30 + u16(h, 26) + u16(h, 28);
    };
    async function* chunks(name: string): AsyncIterable<string> {
      const en = entries.get(name);
      if (!en) return;
      if (en.method !== 0 && en.method !== 8) throw new ZipError(`${name}: compression method ${en.method} isn't supported`);
      const start = dataStart(en);
      const raw = createReadStream("", { fd, autoClose: false, start, end: start + en.compressed - 1, highWaterMark: 1 << 20 });
      const stream = en.method === 8 ? raw.pipe(createInflateRaw({ chunkSize: 1 << 20 })) : raw;
      const dec = new StringDecoder("utf8");
      for await (const b of stream as AsyncIterable<Buffer>) yield dec.write(b);
      const rest = dec.end();
      if (rest) yield rest;
    }
    return {
      names: [...entries.keys()],
      chunks,
      async text(name) {
        if (!entries.has(name)) return null;
        let s = "";
        for await (const c of chunks(name)) s += c;
        return s;
      },
      async bytes(name) {
        const en = entries.get(name);
        if (!en) return null;
        const raw = Buffer.alloc(en.compressed);
        readSync(fd, raw, 0, en.compressed, dataStart(en));
        return en.method === 8 ? inflateRawSync(raw) : en.method === 0 ? raw : null;
      },
      close: () => closeSync(fd),
    };
  } catch (e) {
    closeSync(fd);
    throw e;
  }
}

/** A zip already in memory (a 3MF inside another upload): entries unpacked one at a time. */
export function memoryZip(raw: Uint8Array): ZipSource {
  const names: string[] = [];
  unzipSync(raw, { filter: (f) => (names.push(f.name), false) });
  const one = (name: string) => unzipSync(raw, { filter: (f) => f.name === name })[name];
  return {
    names,
    async *chunks(name) {
      const b = one(name);
      if (b) yield strFromU8(b);
    },
    async text(name) {
      const b = one(name);
      return b ? strFromU8(b) : null;
    },
    close() {},
  };
}
