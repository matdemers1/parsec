import type { Sql } from "../db/index.ts";
import { deltaE00, hexToLab, type Filament } from "./colours.ts";

/**
 * What a project prints in (PARSEC-T-13.1). Every material is one Bambu filament line: its colours (seed/<seed>), and per
 * printer its stock filament profile, from which the 3MF templates are made (seed/profiles/project-<model>-<preset><suffix>.json,
 * tools/profiles/make-templates.sh). PLA Basic is the default and keeps the unsuffixed files it always had, so PLA
 * projects (the v1 build among them) write the same 3MFs as before.
 */

export const MATERIALS = {
  "pla-basic": { name: "PLA Basic", seed: "bambu-pla-basic.json", suffix: "", density: 1.26, black: "10101" },
  // Density as Bambu's own "Bambu PETG HF @BBL …" profiles have it; it's what the slicer weighs grams with.
  "petg-hf": { name: "PETG HF", seed: "bambu-petg-hf.json", suffix: "-petg-hf", density: 1.28, black: "33102" },
} as const;

export type Material = keyof typeof MATERIALS;
export const DEFAULT_MATERIAL: Material = "pla-basic";
export const MATERIAL_IDS = Object.keys(MATERIALS) as Material[];

/** 'petg-hf', 'PETG HF', 'petg_hf' or 'Bambu PETG HF' -> 'petg-hf'; anything else null. */
export function parseMaterial(v: unknown): Material | null {
  if (typeof v !== "string") return null;
  const k = v.trim().toLowerCase().replace(/^bambu\s+/, "").replace(/[\s_]+/g, "-");
  return MATERIAL_IDS.find((m) => m === k) ?? null;
}

/** The material's colours, from the filaments table. */
export async function materialFilaments(sql: Sql, material: Material): Promise<Filament[]> {
  return sql<Filament[]>`select code, name, hex from filaments where material = ${material} order by name`;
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
