import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { projectDirs } from "../projects.ts";
import { keyFor, type ImportContext, type ImportedPart, type Importer, type ImportResult } from "./types.ts";

/**
 * A folder of STLs (PARSEC-REQ-022). Quantity from a `_xN` suffix (`wall_x12.stl` is 12 of `wall`) or a manifest CSV;
 * each subfolder is a section. A CSV anywhere in the selection can set, per file: qty, name, section, filament
 * (Bambu code or name) and preset. Columns are matched by header name; the file column is required.
 */

/** `wall_x12.stl` -> { name: 'wall', qty: 12 }. Also `wall-x12`, `wall x12`, `wall_12x`. */
export function quantityFromName(file: string): { name: string; qty: number } {
  const stem = basename(file).replace(/\.[^.]+$/, "");
  const m = /^(.*?)[\s_-]+(?:x(\d{1,4})|(\d{1,4})x)$/i.exec(stem);
  if (m && m[1]) return { name: m[1].replace(/[_-]+/g, " ").trim(), qty: Math.max(1, Number(m[2] ?? m[3])) };
  return { name: stem.replace(/[_-]+/g, " ").trim(), qty: 1 };
}

/** Minimal RFC 4180 CSV: quoted fields, doubled quotes, commas or semicolons. */
export function parseCsv(text: string): string[][] {
  const delim = (text.split("\n")[0].match(/;/g)?.length ?? 0) > (text.split("\n")[0].match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) endField();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else field += ch;
  }
  if (field || row.length) endRow();
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

interface ManifestRow {
  qty?: number;
  name?: string;
  section?: string;
  filament?: string;
  preset?: "strength" | "standard";
}

const HEADERS: Record<string, string[]> = {
  file: ["file", "stl", "filename", "path"],
  qty: ["qty", "quantity", "count", "copies", "n"],
  name: ["name", "part", "title"],
  section: ["section", "group", "folder", "step"],
  filament: ["filament", "colour", "color", "material"],
  preset: ["preset", "profile"],
};

export function readManifest(text: string, filaments: { code: string; name: string }[], warnings: string[], source: string): Map<string, ManifestRow> {
  const out = new Map<string, ManifestRow>();
  const [head, ...rows] = parseCsv(text);
  if (!head) return out;
  const col = (k: string) => head.findIndex((h) => HEADERS[k].includes(h.trim().toLowerCase()));
  const c = Object.fromEntries(Object.keys(HEADERS).map((k) => [k, col(k)]));
  if (c.file < 0) {
    warnings.push(`${source}: no file column (one of ${HEADERS.file.join(", ")}); ignored`);
    return out;
  }
  for (const r of rows) {
    const file = r[c.file]?.trim();
    if (!file) continue;
    const m: ManifestRow = {};
    if (c.qty >= 0 && r[c.qty]?.trim()) {
      const q = Number(r[c.qty]);
      if (Number.isInteger(q) && q >= 0 && q <= 100_000) m.qty = q;
      else warnings.push(`${source}: ${file}: quantity '${r[c.qty]}' isn't a whole number; ignored`);
    }
    if (c.name >= 0 && r[c.name]?.trim()) m.name = r[c.name].trim().slice(0, 120);
    if (c.section >= 0 && r[c.section]?.trim()) m.section = r[c.section].trim().slice(0, 80);
    if (c.filament >= 0 && r[c.filament]?.trim()) {
      const v = r[c.filament].trim().toLowerCase();
      const f = filaments.find((x) => x.code === v || x.name.toLowerCase() === v || x.name.toLowerCase() === v.replace(/^pla basic\s+/, ""));
      if (f) m.filament = f.code;
      else warnings.push(`${source}: ${file}: no Bambu PLA Basic filament called '${r[c.filament]}'`);
    }
    if (c.preset >= 0 && r[c.preset]?.trim()) {
      const p = r[c.preset].trim().toLowerCase();
      if (p.includes("strength")) m.preset = "strength";
      else if (p.includes("standard")) m.preset = "standard";
    }
    out.set(basename(file).toLowerCase(), m);
  }
  return out;
}

/** Turn STL paths (plus any CSVs) into parts. Used directly, and by the zip importer on what it unpacks. */
export function partsFromFiles(ctx: ImportContext, stls: string[], csvs: string[]): ImportResult {
  const warnings: string[] = [];
  const manifest = new Map<string, ManifestRow>();
  for (const csv of csvs) {
    const text = readFileSync(join(projectDirs(ctx.project).files, csv), "utf8");
    for (const [k, v] of readManifest(text, ctx.filaments, warnings, csv)) manifest.set(k, v);
  }
  const used = new Set<string>();
  const parts: ImportedPart[] = stls.map((path) => {
    const fromName = quantityFromName(path);
    const m = manifest.get(basename(path).toLowerCase());
    if (m) used.add(basename(path).toLowerCase());
    const folder = dirname(path);
    return {
      key: keyFor(path),
      name: m?.name ?? fromName.name,
      stl: path,
      qty: m?.qty ?? fromName.qty,
      section: m?.section ?? (folder === "." ? "Main" : folder.split("/").pop()!),
      ...(m?.filament ? { filament: m.filament } : {}),
      ...(m?.preset ? { preset: m.preset } : {}),
    };
  });
  for (const k of manifest.keys()) if (!used.has(k)) warnings.push(`manifest lists ${k}, which isn't in this import`);
  return { parts, warnings };
}

export const folderImporter: Importer = {
  id: "folder",
  label: "Folder of STLs",
  pick: (paths) => paths.filter((p) => /\.(stl|csv)$/i.test(p)),
  async read(ctx, paths) {
    return partsFromFiles(
      ctx,
      paths.filter((p) => /\.stl$/i.test(p)),
      paths.filter((p) => /\.csv$/i.test(p)),
    );
  },
};
