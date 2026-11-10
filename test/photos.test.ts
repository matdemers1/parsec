import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { storePhoto } from "../src/domain/photos.ts";

describe("photo uploads (PARSEC-T-2.2)", () => {
  it("re-encodes without EXIF or GPS, upright and resized", async () => {
    // A 3000×2000 JPEG carrying GPS, a camera model and a 90° orientation flag.
    const jpeg = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: "#c96" } })
      .withExif({ IFD0: { Make: "TestCam", Model: "X" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "40/1 44/1 0/1", GPSLongitudeRef: "W", GPSLongitude: "73/1 59/1 0/1" } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const before = await sharp(jpeg).metadata();
    expect(before.exif).toBeDefined();
    expect(before.orientation).toBe(6);
    expect(jpeg.includes(Buffer.from("TestCam"))).toBe(true);
    const dir = mkdtempSync(join(tmpdir(), "parsec-photos-"));
    const stored = await storePhoto(dir, jpeg);
    for (const f of [stored.file, stored.thumb]) {
      const buf = readFileSync(join(dir, "photos", f));
      const meta = await sharp(buf).metadata();
      expect(meta.format).toBe("webp");
      expect(meta.exif).toBeUndefined();
      expect(meta.xmp).toBeUndefined();
      expect(buf.includes(Buffer.from("TestCam"))).toBe(false);
    }
    // Orientation 6 means "rotate 90°": the stored photo is portrait, and no bigger than 2000 px.
    expect(stored.h).toBeGreaterThan(stored.w);
    expect(Math.max(stored.w, stored.h)).toBe(2000);
  });
});
