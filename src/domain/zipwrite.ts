import { closeSync, openSync, writeSync } from "node:fs";
import { constants, crc32, deflateRawSync } from "node:zlib";

/**
 * Writes a zip with Node's own zlib: a plate's 3MF is tens of megabytes of XML, which it packs in half the time a
 * JavaScript deflate takes. Files go in a piece at a time, so a mesh of millions of triangles is never one string.
 * Sizes are written in each file's header, not after it, for the readers that want them there.
 */
interface Sink {
  write(bytes: Uint8Array): void;
  /** Fill in bytes written earlier. */
  patch(at: number, bytes: Uint8Array): void;
}

const LEVEL = 6;
/** Text is gathered to about this much before it's packed. */
const PIECE = 1 << 20;

export class ZipWriter {
  private at = 0;
  private entries: { name: Buffer; crc: number; packed: number; size: number; at: number }[] = [];
  constructor(private sink: Sink) {}

  add(path: string, content: string | Uint8Array | Iterable<string>) {
    const name = Buffer.from(path, "utf8");
    const e = { name, crc: 0, packed: 0, size: 0, at: this.at };
    this.put(this.header(e));
    const pack = (raw: Uint8Array, last: boolean) => {
      e.crc = crc32(raw, e.crc);
      e.size += raw.length;
      // A piece that isn't the last ends on a byte boundary with the stream still open, so the next one follows on.
      const out = deflateRawSync(raw, { level: LEVEL, finishFlush: last ? constants.Z_FINISH : constants.Z_SYNC_FLUSH });
      e.packed += out.length;
      this.put(out);
    };
    if (typeof content === "string") pack(Buffer.from(content, "utf8"), true);
    else if (content instanceof Uint8Array) pack(content, true);
    else {
      let text: string[] = [], n = 0;
      for (const s of content) {
        text.push(s);
        n += s.length;
        if (n < PIECE) continue;
        pack(Buffer.from(text.join(""), "utf8"), false);
        text = [];
        n = 0;
      }
      pack(Buffer.from(text.join(""), "utf8"), true);
    }
    this.sink.patch(e.at, this.header(e));
    this.entries.push(e);
  }

  end() {
    const start = this.at;
    for (const e of this.entries) {
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0);
      h.writeUInt16LE(20, 4);
      this.header(e).copy(h, 6, 4, 30);
      h.writeUInt32LE(e.at, 42);
      this.put(h);
      this.put(e.name);
    }
    const h = Buffer.alloc(22);
    h.writeUInt32LE(0x06054b50, 0);
    h.writeUInt16LE(this.entries.length, 8);
    h.writeUInt16LE(this.entries.length, 10);
    h.writeUInt32LE(this.at - start, 12);
    h.writeUInt32LE(start, 16);
    this.put(h);
  }

  private header(e: { name: Buffer; crc: number; packed: number; size: number }) {
    const h = Buffer.alloc(30 + e.name.length);
    const d = new Date();
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    // Names are UTF-8; deflated.
    h.writeUInt16LE(0x0800, 6);
    h.writeUInt16LE(8, 8);
    h.writeUInt16LE((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), 10);
    h.writeUInt16LE(((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(), 12);
    h.writeUInt32LE(e.crc, 14);
    h.writeUInt32LE(e.packed, 18);
    h.writeUInt32LE(e.size, 22);
    h.writeUInt16LE(e.name.length, 26);
    e.name.copy(h, 30);
    return h;
  }

  private put(bytes: Uint8Array) {
    this.sink.write(bytes);
    this.at += bytes.length;
  }
}

/** A zip in memory. */
export function zipBytes(fill: (zip: ZipWriter) => void): Uint8Array {
  const parts: { at: number; bytes: Uint8Array }[] = [];
  let at = 0;
  const zip = new ZipWriter({
    write: (bytes) => {
      parts.push({ at, bytes });
      at += bytes.length;
    },
    patch: (to, bytes) => void (parts.find((p) => p.at === to)!.bytes = bytes),
  });
  fill(zip);
  zip.end();
  return new Uint8Array(Buffer.concat(parts.map((p) => p.bytes)));
}

/** A zip straight to a file. */
export function zipFile(path: string, fill: (zip: ZipWriter) => void) {
  const fd = openSync(path, "w");
  try {
    const all = (bytes: Uint8Array, at?: number) => {
      for (let o = 0; o < bytes.length; ) o += writeSync(fd, bytes, o, bytes.length - o, at === undefined ? null : at + o);
    };
    let end = 0;
    const zip = new ZipWriter({
      write: (bytes) => {
        all(bytes, end);
        end += bytes.length;
      },
      patch: (to, bytes) => all(bytes, to),
    });
    fill(zip);
    zip.end();
  } finally {
    closeSync(fd);
  }
}
