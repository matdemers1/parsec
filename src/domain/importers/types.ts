import type { Sql } from "../../db/index.ts";
import type { Material } from "../materials.ts";
import type { Project } from "../projects.ts";
import type { Preset } from "../settings.ts";
import type { Down } from "../stl.ts";

/**
 * Importers (PARSEC-REQ-024): each turns some of a project's source files into the same part list, and the import
 * pipeline (imports.ts) does the rest: measure, orient, fit, slice, review, commit. They live apart from the core so
 * a new source (another model format, a marketplace's manifest) is one more file here.
 */
export interface ImportedPart {
  /** Unique within the project; becomes parts.elem. */
  key: string;
  name: string;
  /** The STL, as a path in the project's source folder. */
  stl: string;
  qty: number;
  /** Build-order group: a subfolder, a CSV column, a 3MF plate. Sections become build order until P-7's steps. */
  section: string;
  /** Bambu filament code, if the source says. */
  filament?: string;
  /** The colour the source gave it (#RRGGBB), kept so filaments can be set per file colour (PARSEC-T-6.7). */
  sourceColour?: string;
  preset?: Preset;
  /** The side it prints on, when the source says (a Bambu project's piece as laid on its plate). */
  down?: Down;
  /** Print only on `down`: the source was laid out to print. */
  fixedDown?: boolean;
  supports?: boolean;
  noBrim?: boolean;
  /** A negative part (a connector's hole) as an STL in the part's own frame, cut out when it's printed. */
  cutterStl?: string;
  /** A multi-colour piece (PARSEC-T-22.4): the colour of each of its slots (#RRGGBB, slot 1 = sourceColour)... */
  palette?: string[];
  /** ...and its painted triangles (a PartPaint file in the project's source folder). */
  paint?: string;
  /** Importer-specific fields (the v1 importer's booklet page, steps, colour). */
  extra?: Record<string, unknown>;
}

export interface ImportContext {
  sql: Sql;
  project: Project;
  userId: string | null;
  /** Every Bambu filament Parsec knows, for matching a CSV's filament column by code or name in the project's material. */
  filaments: ManifestFilament[];
  /** What the project prints in (PARSEC-T-13.1). */
  material: Material;
}

/** A filament a manifest may name; no material means PLA Basic. */
export interface ManifestFilament {
  code: string;
  name: string;
  hex?: string;
  material?: Material;
}

export interface ImportResult {
  parts: ImportedPart[];
  warnings: string[];
  /** Elements the source lists but has no STL for (the v1 build's Appendix C). */
  unprintable?: string[];
}

export interface Importer {
  id: string;
  label: string;
  /** The files (source-folder paths) this importer reads, out of a selection. */
  pick(paths: string[]): string[];
  read(ctx: ImportContext, paths: string[], all: string[]): Promise<ImportResult>;
}

/** A part key from a file path: lower-case, safe, stable for the same path. */
export const keyFor = (path: string) =>
  path
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "part";
