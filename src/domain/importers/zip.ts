import { join } from "node:path";
import { unzipLimited, ZipError } from "../zipread.ts";
import { projectDirs, storageUsage } from "../projects.ts";
import { addGeneratedFile } from "../uploads.ts";
import { partsFromFiles } from "./folder.ts";
import type { Importer } from "./types.ts";

/** A zip of STLs (and CSVs): unpacked into a folder named after it, then read like a folder. */

export const ZIP_MAX_ENTRIES = 5000;

export const zipImporter: Importer = {
  id: "zip",
  label: "Zip of STLs",
  pick: (paths) => paths.filter((p) => /\.zip$/i.test(p)),
  async read(ctx, paths) {
    const warnings: string[] = [];
    const stls: string[] = [];
    const csvs: string[] = [];
    for (const zip of paths) {
      const usage = ctx.userId ? await storageUsage(ctx.sql, ctx.userId) : { quota: Infinity, used: 0 };
      let budget = Math.min(2 * 2 ** 30, usage.quota - usage.used);
      let entries = 0;
      let refused = "";
      // The filter sees each entry's declared size before anything is inflated; the reader then holds every entry to
      // the upload limits as it unpacks it, read from disk one entry at a time (PARSEC-T-25.4).
      let files: Record<string, Uint8Array>;
      try {
        files = unzipLimited(join(projectDirs(ctx.project).files, zip), (f) => {
          const name = f.name.replace(/\\/g, "/");
          if (name.endsWith("/") || name.split("/").some((s) => s.startsWith(".") || s === "__MACOSX") || !/\.(stl|csv)$/i.test(name)) return false;
          if (++entries > ZIP_MAX_ENTRIES || f.originalSize > budget) {
            refused ||= entries > ZIP_MAX_ENTRIES ? `over ${ZIP_MAX_ENTRIES} files` : "bigger than your remaining storage";
            return false;
          }
          budget -= f.originalSize;
          return true;
        });
      } catch (e) {
        if (!(e instanceof ZipError)) throw e;
        warnings.push(`${zip}: ${e.message}`);
        continue;
      }
      if (refused) warnings.push(`${zip}: stopped unpacking: ${refused}`);
      const folder = zip.replace(/\.zip$/i, "");
      for (const [name, bytes] of Object.entries(files)) {
        const path = await addGeneratedFile(ctx.sql, ctx.project, ctx.userId, `${folder}/${name}`, bytes);
        (/\.csv$/i.test(name) ? csvs : stls).push(path);
      }
      if (!Object.keys(files).some((n) => /\.stl$/i.test(n))) warnings.push(`${zip}: no STL files inside`);
    }
    const r = partsFromFiles(ctx, stls, csvs);
    return { parts: r.parts, warnings: [...warnings, ...r.warnings] };
  },
};
