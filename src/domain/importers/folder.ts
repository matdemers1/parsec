import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DEFAULT_MATERIAL, MATERIAL_IDS, MATERIALS, sameColour, type Material } from "../materials.ts";
import { projectDirs } from "../projects.ts";
import { keyFor, type ImportContext, type ImportedPart, type Importer, type ImportResult, type ManifestFilament } from "./types.ts";

/**
 * A folder of STLs (PARSEC-REQ-022). Quantity from a `_xN` suffix (`wall_x12.stl` is 12 of `wall`) or a manifest CSV;
 * each subfolder is a section. A CSV anywhere in the selection can set, per file: qty, name, section, filament
 * (Bambu code or name, in the project's material) and preset. Columns are matched by header name; the file column is
 * required.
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

/** 'Bambu PETG HF Black', 'PETG HF Black', 'petg-hf black' -> { material: 'petg-hf', name: 'black' }. */
function splitMaterial(v: string): { material: Material | null; name: string } {
  const s = v.trim().toLowerCase().replace(/^bambu\s+/, "");
  for (const m of MATERIAL_IDS) {
    for (const prefix of [MATERIALS[m].name.toLowerCase(), m]) if (s.startsWith(`${prefix} `)) return { material: m, name: s.slice(prefix.length).trim() };
  }
  return { material: null, name: s };
}

/**
 * A manifest's filament cell -> a filament of the project's material (PARSEC-T-13.1): its code, or its name with or
 * without the material ('Black', 'PETG HF Black'). A colour of another material ('10101', 'PLA Basic Black') becomes
 * the same colour in this one, with a warning saying so; a colour this material doesn't make is a warning.
 */
export function resolveFilament(cell: string, filaments: ManifestFilament[], material: Material): { code?: string; warning?: string } {
  const mat = (f: ManifestFilament) => f.material ?? DEFAULT_MATERIAL;
  const mine = filaments.filter((f) => mat(f) === material);
  const v = cell.trim().toLowerCase();
  const { material: said, name } = splitMaterial(v);
  const byCode = filaments.find((f) => f.code === v);
  const hit = byCode ?? (said ? filaments.find((f) => mat(f) === said && f.name.toLowerCase() === name) : mine.find((f) => f.name.toLowerCase() === name));
  const label = MATERIALS[material].name;
  if (hit && mat(hit) === material) return { code: hit.code };
  if (hit) {
    const same = sameColour({ code: hit.code, name: hit.name, hex: hit.hex ?? "#808080" }, mine.map((f) => ({ code: f.code, name: f.name, hex: f.hex ?? "#808080" })));
    if (same) {
      const exact = same.name.toLowerCase() === hit.name.toLowerCase();
      return {
        code: same.code,
        warning: `'${cell}' is ${MATERIALS[mat(hit)].name} ${hit.name}; this project prints ${label}, so ${label} ${same.name} (${same.code})${exact ? "" : ", the nearest colour"}`,
      };
    }
  }
  return { warning: `no Bambu ${label} filament called '${cell}'` };
}

export function readManifest(text: string, filaments: ManifestFilament[], warnings: string[], source: string, material: Material = DEFAULT_MATERIAL): Map<string, ManifestRow> {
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
      const f = resolveFilament(r[c.filament], filaments, material);
      if (f.code) m.filament = f.code;
      if (f.warning) warnings.push(`${source}: ${file}: ${f.warning}`);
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
    for (const [k, v] of readManifest(text, ctx.filaments, warnings, csv, ctx.material)) manifest.set(k, v);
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
