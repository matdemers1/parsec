import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Sql } from "../db/index.ts";
import { catalogue, LEGACY_LINES, materialKey, materialLine, slug } from "./bambuProfiles.ts";
import { deltaE00, hexToLab, type Filament } from "./colours.ts";
import { BRAND } from "../brand.ts";
import { kindOf, lineOf } from "../shared/shelf.ts";

/**
 * What a project prints in (PARSEC-T-13.1). Every material is one Bambu filament line: its colours (seed/<seed>), and per
 * printer its stock filament profile, from which the 3MF templates are made (seed/profiles/project-<model>-<preset><suffix>.json,
 * tools/profiles/make-templates.sh). PLA Basic is the default and keeps the unsuffixed files it always had, so PLA
 * projects (the v1 build among them) write the same 3MFs as before.
 *
 * Since PARSEC-T-22.2 a material is any filament line in Bambu Studio's catalogue (bambuProfiles.ts): 'bambu-pla-matte',
 * 'generic-petg', 'polylite-pla'. Every Bambu line comes with Bambu's colour list (seed/bambu-colours.json, from
 * tools/profiles/colours.py); for other brands people add their own colours (filaments.owner_id), and an import adds
 * the colours its file uses.
 */

export const MATERIALS = {
  "pla-basic": { name: "PLA Basic", seed: "bambu-pla-basic.json", suffix: "", density: 1.26, black: "10101" },
  // Density as Bambu's own "Bambu PETG HF @BBL …" profiles have it; it's what the slicer weighs grams with.
  "petg-hf": { name: "PETG HF", seed: "bambu-petg-hf.json", suffix: "-petg-hf", density: 1.28, black: "33102" },
} as const;

/** A material key: 'pla-basic', 'petg-hf', or a catalogue line's slug. */
export type Material = string;
type Legacy = keyof typeof MATERIALS;
export const DEFAULT_MATERIAL: Material = "pla-basic";
/** The materials that come with Bambu's colour list (seed/<seed>). */
export const MATERIAL_IDS = Object.keys(MATERIALS) as Legacy[];
export const isLegacy = (m: string): m is Legacy => m in MATERIALS;

/**
 * 'petg-hf', 'PETG HF', 'petg_hf' or 'Bambu PETG HF' -> 'petg-hf'; a catalogue line by name or slug ('Generic PETG',
 * 'generic-petg') -> its key; anything else null.
 */
export function parseMaterial(v: unknown): Material | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const k = v.trim().toLowerCase().replace(/^bambu\s+/, "").replace(/[\s_]+/g, "-");
  const legacy = MATERIAL_IDS.find((m) => m === k);
  if (legacy) return legacy;
  const want = slug(v);
  // materialLine finds a saved key whose name has a '+' its key doesn't ('esun-pla' for eSUN PLA+).
  const line = Object.keys(catalogue().lines).find((l) => slug(l) === want || slug(l) === `bambu-${want}`) ?? materialLine(want);
  return line ? materialKey(line) : null;
}

/** Whether Parsec can print in it: a seeded material, or a line in the catalogue. */
export const knownMaterial = (m: string) => isLegacy(m) || materialLine(m) !== null;

/** What to call it: "PLA Basic" and "PETG HF" as always, else the line ("Bambu PLA Matte", "Generic PETG"). */
export function materialName(m: Material): string {
  if (isLegacy(m)) return MATERIALS[m].name;
  return materialLine(m) ?? m;
}

/** Who makes it, as its profile says: "Bambu Lab", "Polymaker", or "Generic". */
export function materialMaker(m: Material): string {
  const line = isLegacy(m) ? LEGACY_LINES[m] : materialLine(m);
  return (line && catalogue().lines[line]?.vendor) || (isLegacy(m) || m.startsWith("bambu-") ? "Bambu Lab" : "Generic");
}

/** Its maker, line and kind, as the Filament page names them. */
export function described(m: Material, own: string | null): { maker: string; line: string; kind: string } {
  const full = materialName(m);
  return { maker: own ?? materialMaker(m), line: lineOf(full, materialMaker(m)), kind: kindOf(full) };
}

/** g/cm³, from the line's profile (what the slicer weighs grams with); PLA's 1.24 if unknown. */
export function materialDensity(m: Material): number {
  if (isLegacy(m)) return MATERIALS[m].density;
  const line = materialLine(m);
  return (line && catalogue().lines[line]?.density) || 1.24;
}

/** A colour in Bambu's list: gradient and multi-colour filaments have more than one hex. */
export interface BambuColour extends Filament {
  kind?: "gradient" | "multi";
  hexes?: string[];
}

let bambuLists: Map<Material, BambuColour[]> | null = null;

/**
 * Bambu's colours for each Bambu filament line, by material key (seed/bambu-colours.json). Gradient and multi-colour
 * spools are left out: one hex can't stand for them, and matching a colour to the nearest would land on them.
 */
export function bambuColourLists(seedDir = process.env.SEED_DIR ?? "seed"): Map<Material, BambuColour[]> {
  if (bambuLists) return bambuLists;
  const out = new Map<Material, BambuColour[]>();
  const path = join(resolve(seedDir), "bambu-colours.json");
  if (existsSync(path)) {
    const { lines } = JSON.parse(readFileSync(path, "utf8")) as { lines: Record<string, { id: string; colours: BambuColour[] }> };
    for (const [line, l] of Object.entries(lines)) out.set(materialKey(line), l.colours.filter((c) => !c.kind));
  }
  bambuLists = out;
  return out;
}

/** Whether a material comes with Bambu's own colours. */
export const hasBambuColours = (m: Material) => isLegacy(m) || (bambuColourLists().get(m)?.length ?? 0) > 0;

/** Every material Parsec can print in, seeded ones first, with the line's facts. */
export function allMaterials() {
  const cat = catalogue();
  const legacy = new Set(Object.values(LEGACY_LINES));
  const lines = [...Object.values(LEGACY_LINES), ...Object.keys(cat.lines).filter((l) => !legacy.has(l)).sort()];
  return lines.map((line) => {
    const id = materialKey(line);
    const f = cat.lines[line];
    return { id, name: materialName(id), line, vendor: f?.vendor ?? "", type: f?.type ?? "", density: f?.density ?? 1.24, hrc: f?.hrc ?? 0, cost: f?.cost ?? 0, support: f?.support ?? false, seeded: isLegacy(id), bambuColours: hasBambuColours(id) };
  });
}

/** Whose colours count: a project's members', or one person's. */
export type ColourScope = { projectId?: number; userId?: string | null };

/**
 * The colours in scope, as a condition on `filaments` (PARSEC-T-23.3): Bambu's (no owner), plus with a project those its
 * members added, with a user their own. With neither, Bambu's only: one account never sees or uses another's colours.
 */
export const colourScope = (sql: Sql, scope: ColourScope = {}) =>
  scope.projectId !== undefined
    ? sql`(owner_id is null or owner_id in (select user_id from project_members where project_id = ${scope.projectId}))`
    : scope.userId
      ? sql`(owner_id is null or owner_id = ${scope.userId})`
      : sql`owner_id is null`;

/** The material's colours, from the filaments table: Bambu's and, in scope, the ones people added (PARSEC-T-22.2). */
export async function materialFilaments(sql: Sql, material: Material, scope: ColourScope = {}): Promise<Filament[]> {
  return sql<Filament[]>`select code, name, hex from filaments where material = ${material} and ${colourScope(sql, scope)} order by name`;
}

/** A colour by code, if it's in scope (and of that material); null for an unknown code or someone else's colour. */
export async function scopedColour(sql: Sql, code: string, scope: ColourScope, material?: Material): Promise<(Filament & { material: Material }) | null> {
  const [f] = await sql<(Filament & { material: Material })[]>`
    select code, name, hex, material from filaments where code = ${code} and ${colourScope(sql, scope)} and ${material ? sql`material = ${material}` : sql`true`}`;
  return f ?? null;
}

export interface Colour extends Filament {
  material: Material;
  /** Added by someone (theirs to change), not from Bambu's list. */
  custom: boolean;
  mine: boolean;
  costPerKg: number | null;
  /** Who makes it: what the person who added it said, or whose line it is. */
  maker: string;
  /** The line without its maker: "PLA Matte". */
  line: string;
  /** What it is, whoever makes it: "PETG". */
  kind: string;
}

/** Every colour a person can use: Bambu's and their own, optionally of one material. */
export async function userColours(sql: Sql, userId: string | null, material?: Material): Promise<Colour[]> {
  const rows = await sql<{ code: string; name: string; hex: string; material: string; owner_id: string | null; cost_per_kg: number | null; maker: string | null }[]>`
    select code, name, hex, material, owner_id, cost_per_kg, maker from filaments
    where (owner_id is null or owner_id = ${userId}) and ${material ? sql`material = ${material}` : sql`true`} order by material, name`;
  return rows.map((r) => ({ code: r.code, name: r.name, hex: r.hex, material: r.material, custom: r.owner_id !== null, mine: r.owner_id !== null && r.owner_id === userId, costPerKg: r.cost_per_kg, ...described(r.material, r.maker) }));
}

const HEX = /^#[0-9A-Fa-f]{6}$/;
const newCode = () => `c${Math.random().toString(36).slice(2, 9)}`;

/** Add a colour of a material (PARSEC-T-22.2). Its code is made up ('c…'); Bambu's are its product codes. */
export async function addColour(sql: Sql, userId: string, input: { material: Material; name: string; hex: string; costPerKg?: number | null; maker?: string | null }): Promise<Colour> {
  if (!knownMaterial(input.material)) throw new Error(`${BRAND.name} doesn't know the filament ${input.material}`);
  if (!HEX.test(input.hex)) throw new Error("a colour is #RRGGBB");
  const name = input.name.trim().slice(0, 60);
  if (!name) throw new Error("give the colour a name");
  const maker = input.maker?.trim().slice(0, 40) || null;
  // Two makers can both call one White; one maker can't, and Bambu's list is Bambu Lab's.
  const [dupe] = await sql`
    select 1 from filaments where material = ${input.material} and lower(name) = lower(${name}) and (owner_id is null or owner_id = ${userId})
      and coalesce(lower(maker), ${materialMaker(input.material).toLowerCase()}) = ${(maker ?? materialMaker(input.material)).toLowerCase()}`;
  if (dupe) throw new Error(`${materialName(input.material)} already has a colour called ${name}`);
  const code = newCode();
  await sql`insert into filaments (code, name, hex, material, owner_id, cost_per_kg, maker) values (${code}, ${name}, ${input.hex.toUpperCase()}, ${input.material}, ${userId}, ${input.costPerKg ?? null}, ${maker})`;
  return { code, name, hex: input.hex.toUpperCase(), material: input.material, custom: true, mine: true, costPerKg: input.costPerKg ?? null, ...described(input.material, maker) };
}

/** Change a colour you added. Bambu's own can't be changed. */
export async function updateColour(sql: Sql, userId: string, code: string, patch: { name?: string; hex?: string; costPerKg?: number | null; maker?: string | null }) {
  if (patch.hex !== undefined && !HEX.test(patch.hex)) throw new Error("a colour is #RRGGBB");
  const r = await sql`
    update filaments set name = coalesce(${patch.name?.trim().slice(0, 60) || null}, name), hex = coalesce(${patch.hex?.toUpperCase() ?? null}, hex),
      cost_per_kg = ${patch.costPerKg === undefined ? sql`cost_per_kg` : patch.costPerKg},
      maker = ${patch.maker === undefined ? sql`maker` : patch.maker?.trim().slice(0, 40) || null}
    where code = ${code} and owner_id = ${userId}`;
  if (r.count === 0) throw new Error("that isn't a colour you added");
  // Parts are named by their filament's colour.
  if (patch.name) await sql`update parts set colour = ${patch.name.trim().slice(0, 60)} where filament_code = ${code}`;
}

/** Remove a colour you added that nothing uses yet. */
export async function deleteColour(sql: Sql, userId: string, code: string) {
  const [f] = await sql`select 1 from filaments where code = ${code} and owner_id = ${userId}`;
  if (!f) throw new Error("that isn't a colour you added");
  const [used] = await sql`
    select 1 where exists (select 1 from parts where filament_code = ${code} or ${code} = any(palette))
      or exists (select 1 from plates where filament_code = ${code} or ${code} = any(filaments))
      or exists (select 1 from spools where code = ${code}) or exists (select 1 from spool_orders where code = ${code})
      or exists (select 1 from barcodes where code = ${code})`;
  if (used) throw new Error("parts, plates, spools or barcodes use that colour; change them first");
  await sql`delete from filaments where code = ${code} and owner_id = ${userId}`;
}

/**
 * A colour of a material for a hex a file gave (PARSEC-T-22.2): the material's own colour of that hex if it has one,
 * else a new colour named after the nearest PLA Basic colour ("Red"), so a filament with no colour list still imports.
 */
export async function ensureColour(sql: Sql, material: Material, hex: string, ownerId: string | null, name?: string): Promise<string> {
  const h = hex.slice(0, 7).toUpperCase();
  const [same] = await sql<{ code: string }[]>`
    select code from filaments where material = ${material} and upper(hex) = ${h} and (owner_id is null or owner_id = ${ownerId}) order by owner_id nulls first limit 1`;
  if (same) return same.code;
  let label = name?.trim();
  if (!label) {
    const named = sameColour({ code: "", name: "", hex: h }, await materialFilaments(sql, "pla-basic"));
    label = named?.name ?? h;
  }
  const taken = new Set((await sql<{ name: string }[]>`select lower(name) as name from filaments where material = ${material} and (owner_id is null or owner_id = ${ownerId})`).map((r) => r.name));
  let final = label;
  for (let i = 2; taken.has(final.toLowerCase()); i++) final = `${label} ${i}`;
  const code = newCode();
  await sql`insert into filaments (code, name, hex, material, owner_id) values (${code}, ${final}, ${h}, ${material}, ${ownerId})`;
  return code;
}

/** The colour a part gets when its source names none: Black if the material has it, else its first colour. */
export async function defaultFilament(sql: Sql, material: Material, scope: ColourScope = {}): Promise<string | null> {
  if (isLegacy(material)) return MATERIALS[material].black;
  const [f] = await sql<{ code: string }[]>`select code from filaments where material = ${material} and ${colourScope(sql, scope)} order by (lower(name) = 'black') desc, name limit 1`;
  return f?.code ?? null;
}

/**
 * The same colour in another material: the filament of that name, else the nearest by CIEDE2000. PETG HF has no Light
 * Gray, so PLA Basic Light Gray becomes PETG HF Gray.
 */
export function sameColour(from: Filament, palette: Filament[]): Filament | null {
  if (!palette.length) return null;
  const named = palette.find((f) => f.name.toLowerCase() === from.name.toLowerCase());
  if (named) return named;
  const lab = hexToLab(from.hex);
  return palette.reduce((a, b) => (deltaE00(lab, hexToLab(b.hex)) < deltaE00(lab, hexToLab(a.hex)) ? b : a));
}
