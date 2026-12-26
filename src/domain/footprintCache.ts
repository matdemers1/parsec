import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Poly } from "../shared/geom.ts";
import { offThread } from "../work/offThread.ts";
import { fitKey, type Down, type FitScale, type FitZones } from "./stl.ts";

/** A part's footprint (footprint.ts), cached per element, resting side and clearance fit, under the project's data folder. */
export async function footprintCached(dataDir: string, elem: string, down: Down, src: string, fit_scale: FitScale, fit_zones: FitZones): Promise<Poly[]> {
  const tag = createHash("sha256").update(`${elem}|${down}|${fitKey(fit_scale, fit_zones)}|2`).digest("hex").slice(0, 16);
  const out = join(dataDir, "footprints", `${elem.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 60)}-${tag}.json`);
  if (existsSync(out)) return JSON.parse(await readFile(out, "utf8")) as Poly[];
  return offThread("outline", out, { src, down, fit_scale, fit_zones, out });
}
