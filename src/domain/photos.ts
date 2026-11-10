import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

/**
 * Owner photo posts (PARSEC-T-2.2). Every upload is re-encoded: turned upright from its EXIF orientation, resized,
 * and written as WebP with no metadata at all, so no GPS or camera data ever reaches the public page.
 */
export interface StoredPhoto {
  file: string;
  thumb: string;
  w: number;
  h: number;
}

export const MAX_PHOTO_BYTES = 25 * 1024 * 1024;

export async function storePhoto(dataDir: string, input: Buffer): Promise<StoredPhoto> {
  const dir = join(dataDir, "photos");
  mkdirSync(dir, { recursive: true });
  const id = randomBytes(9).toString("base64url");
  // sharp drops metadata unless asked to keep it; rotate() first applies the orientation it is about to drop.
  const full = await sharp(input, { failOn: "error" }).rotate().resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
  const thumb = await sharp(full.data).resize({ width: 720, height: 720, fit: "inside", withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
  writeFileSync(join(dir, `${id}.webp`), full.data);
  writeFileSync(join(dir, `${id}-t.webp`), thumb);
  return { file: `${id}.webp`, thumb: `${id}-t.webp`, w: full.info.width, h: full.info.height };
}
