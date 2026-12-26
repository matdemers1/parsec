import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { zipBytes, zipFile, type ZipWriter } from "../src/domain/zipwrite.ts";

/** About 5 MB, so it's packed in several pieces, with letters that aren't one byte each. */
const lines = Array.from({ length: 200_000 }, (_, i) => `<vertex x="${i / 7}" n="é${i}"/>\n`);
const fill = (zip: ZipWriter) => {
  zip.add("small.txt", "hello");
  zip.add("3D/Objects/größe.model", lines);
  zip.add("empty.txt", []);
  zip.add("bytes.bin", new Uint8Array([0, 1, 2, 255]));
};

describe("zip writer", () => {
  it("gives back what went in, pieces and all, in memory and in a file", () => {
    const dir = mkdtempSync(join(tmpdir(), "parsec-zip-"));
    try {
      const path = join(dir, "a.zip");
      zipFile(path, fill);
      for (const bytes of [zipBytes(fill), new Uint8Array(readFileSync(path))]) {
        const out = unzipSync(bytes);
        expect(Object.keys(out)).toEqual(["small.txt", "3D/Objects/größe.model", "empty.txt", "bytes.bin"]);
        expect(strFromU8(out["small.txt"])).toBe("hello");
        expect(strFromU8(out["3D/Objects/größe.model"]) === lines.join("")).toBe(true);
        expect(out["empty.txt"]).toHaveLength(0);
        expect([...out["bytes.bin"]]).toEqual([0, 1, 2, 255]);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("says each file's size and checksum in its own header, not after it", () => {
    const b = Buffer.from(zipBytes((z) => z.add("a", lines)));
    const text = Buffer.from(lines.join(""), "utf8");
    // No "sizes follow" flag.
    expect(b.readUInt16LE(6) & 8).toBe(0);
    expect(b.readUInt32LE(14)).toBe(crc32(text));
    expect(b.readUInt32LE(22)).toBe(text.length);
    // The packed size leads straight to the directory.
    expect(b.readUInt32LE(30 + 1 + b.readUInt32LE(18))).toBe(0x02014b50);
  });
});
