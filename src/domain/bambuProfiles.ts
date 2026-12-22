import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Bed, Preset, Rect } from "./settings.ts";
import { BRAND } from "../brand.ts";

/**
 * Bambu Studio's profiles, from the slicer service (PARSEC-T-22.1): every printer and nozzle size it has, the process
 * presets for each, and every filament line it has a preset for (Bambu's own, Generic, Polymaker, eSUN, SUNLU…). The
 * catalogue comes from the Bambu Studio the slicer runs, so Parsec never offers a profile the slicer lacks. With no
 * slicer (tests, a Mac without Bambu Studio) it is the seed: 0.4 nozzles, PLA Basic and PETG HF, as Parsec always had.
 *
 * Project settings for a 3MF (its "template") come the same way: the seed's files for the old combinations, so those
 * 3MFs stay byte for byte what they were, and Bambu Studio's own CLI for the rest, kept in DATA_DIR/templates.
 */

export interface BambuMachine {
  /** printer_model, e.g. "Bambu Lab X1 Carbon". */
  model: string;
  nozzle: number;
  extruders: number;
  processes: { name: string; layer: number }[];
  /** Parsec's two presets on this machine: Standard, and Strength (null: Standard with `strengthFill` laid over). */
  standard: string;
  strength: string | null;
  strengthFill: Record<string, string> | null;
  /** Filament line ("Bambu PLA Matte") -> its preset for this machine. */
  filaments: Record<string, string>;
}

export interface FilamentLine {
  /** Bambu's filament id (GFA00): what an AMS reports for a tagged spool. */
  id: string;
  type: string;
  vendor: string;
  density: number;
  /** The profile's price per kg, in its own currency. */
  cost: number;
  /** Nozzle hardness it needs (Bambu's required_nozzle_HRC): carbon and glass fibre want hardened steel. */
  hrc: number;
  support: boolean;
  soluble: boolean;
  temp: number;
}

export interface BambuCatalogue {
  version: string;
  source: "slicer" | "seed";
  /** By machine preset name, e.g. "Bambu Lab X1 Carbon 0.6 nozzle". */
  machines: Record<string, BambuMachine>;
  lines: Record<string, FilamentLine>;
}

/** The two materials Parsec had before the catalogue keep their short keys (and their seed files and colours). */
export const LEGACY_LINES: Record<string, string> = { "pla-basic": "Bambu PLA Basic", "petg-hf": "Bambu PETG HF" };
const LEGACY_FACTS: Record<string, FilamentLine> = {
  "Bambu PLA Basic": { id: "GFA00", type: "PLA", vendor: "Bambu Lab", density: 1.26, cost: 15.99, hrc: 3, support: false, soluble: false, temp: 220 },
  "Bambu PETG HF": { id: "GFG02", type: "PETG", vendor: "Bambu Lab", density: 1.28, cost: 15.99, hrc: 3, support: false, soluble: false, temp: 245 },
};

export const slug = (s: string) =>
  s
    .toLowerCase()
    // "Bambu PLA Silk+" and "Bambu PLA Silk" are different lines: '+' is spelt out, not dropped.
    .replace(/\+/g, "-plus-")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** The slug with '+' dropped, as every key was made before Silk+ and Tough+ got their own. */
const slugWithoutPlus = (s: string) => slug(s.replace(/\+/g, " "));

/**
 * A filament line's material key: 'pla-basic' and 'petg-hf' as before, else its slug ('bambu-pla-matte', 'generic-petg').
 * Only Bambu's own lines spell '+' out ('bambu-pla-silk-plus'): Bambu sells PLA Silk and PLA Silk+, PLA Tough and PLA
 * Tough+. Other brands' lines keep the key projects and colours are already saved under ('esun-pla' for eSUN PLA+).
 */
export function materialKey(line: string): string {
  const legacy = Object.entries(LEGACY_LINES).find(([, l]) => l === line)?.[0];
  return legacy ?? (line.startsWith("Bambu ") ? slug(line) : slugWithoutPlus(line));
}

/** The filament line a material key names, if the catalogue has it. */
export function materialLine(key: string, cat = catalogue()): string | null {
  if (LEGACY_LINES[key]) return LEGACY_LINES[key];
  const lines = Object.keys(cat.lines);
  return lines.find((l) => materialKey(l) === key) ?? lines.find((l) => slug(l) === key) ?? null;
}

/** A printer in seed/printer-library.json (read here, not through printers.ts, which pulls in the watcher). */
export interface LibraryPrinter {
  key: string;
  model: string;
  name: string;
  bed: Bed;
  exclude: Rect[];
  nozzle: number;
  extruders: number;
  presets: { machine: string; strength: string; standard: string; filament: string; filaments?: Record<string, string> };
}

const libraries = new Map<string, LibraryPrinter[]>();
export function printerLibrary(seedDir: string): LibraryPrinter[] {
  let lib = libraries.get(seedDir);
  if (!lib) {
    lib = (JSON.parse(readFileSync(join(seedDir, "printer-library.json"), "utf8")) as { printers: LibraryPrinter[] }).printers;
    libraries.set(seedDir, lib);
  }
  return lib;
}

/** The machine preset name for a printer model and nozzle: "Bambu Lab X1 Carbon 0.6 nozzle". */
export const machineName = (lib: Pick<LibraryPrinter, "model">, nozzle: number) => `${lib.model} ${nozzle} nozzle`;

let current: BambuCatalogue | null = null;
let seedDirUsed = "seed";

/** The seed's catalogue: each library printer's 0.4 nozzle with its two presets, PLA Basic and PETG HF. */
export function seedCatalogue(seedDir: string): BambuCatalogue {
  const machines: Record<string, BambuMachine> = {};
  for (const p of printerLibrary(seedDir)) {
    const presets = p.presets;
    const fils = presets.filaments ?? { "pla-basic": presets.filament };
    machines[presets.machine] = {
      model: p.model,
      nozzle: p.nozzle,
      extruders: p.extruders,
      processes: [{ name: presets.standard, layer: 0.2 }],
      standard: presets.standard,
      // The seed's own templates already carry its Strength, whatever it was made from.
      strength: presets.strength,
      strengthFill: null,
      filaments: Object.fromEntries(Object.entries(fils).map(([k, name]) => [LEGACY_LINES[k] ?? k, name])),
    };
  }
  return { version: "seed", source: "seed", machines, lines: { ...LEGACY_FACTS } };
}

/** The catalogue in use: the slicer's once loaded, else the seed's. */
export function catalogue(seedDir = seedDirUsed): BambuCatalogue {
  current ??= seedCatalogue(seedDir);
  return current;
}

/** For tests: use this catalogue (null: back to the seed). */
export function setCatalogue(cat: BambuCatalogue | null) {
  current = cat;
  templates.clear();
}

/** What gives Parsec Bambu Studio's catalogue and templates: the slicer (SliceBackend). */
export interface ProfileSource {
  catalog(): Promise<Omit<BambuCatalogue, "source">>;
  template(req: TemplateRequest): Promise<Record<string, unknown>>;
}

export interface TemplateRequest {
  machine: string;
  process: string;
  /** One filament preset per filament slot. */
  filaments: string[];
  overrides?: Record<string, string>;
}

let source: ProfileSource | null = null;
let templatesDir: string | null = null;

/**
 * Load the catalogue: at once from the copy kept in DATA_DIR (so a restart while the slicer is down still knows it),
 * then from the slicer, which replaces it. The legacy lines are always there (old projects and the seed templates).
 */
export async function loadCatalogue(src: ProfileSource | null, dataDir: string, seedDir: string): Promise<BambuCatalogue> {
  seedDirUsed = seedDir;
  source = src;
  templatesDir = join(dataDir, "templates");
  const saved = join(dataDir, "bambu-catalogue.json");
  const use = (cat: BambuCatalogue) => {
    for (const [line, facts] of Object.entries(LEGACY_FACTS)) cat.lines[line] ??= facts;
    if (current?.version !== cat.version) templates.clear();
    current = cat;
  };
  current = seedCatalogue(seedDir);
  if (src && existsSync(saved)) {
    try {
      use(JSON.parse(readFileSync(saved, "utf8")) as BambuCatalogue);
    } catch {
      // A broken copy: the slicer's answer replaces it below.
    }
  }
  if (src) {
    try {
      const cat: BambuCatalogue = { ...(await src.catalog()), source: "slicer" };
      mkdirSync(dataDir, { recursive: true });
      // The web and the worker share /data and both load this at start (PARSEC-T-25.3): each its own temporary file.
      const part = `${saved}.${randomUUID()}.part`;
      writeFileSync(part, JSON.stringify(cat));
      renameSync(part, saved);
      use(cat);
    } catch (e) {
      console.error("[profiles] slicer catalogue", (e as Error).message);
    }
  }
  console.log(`[profiles] ${current.source} catalogue ${current.version}: ${Object.keys(current.machines).length} printer/nozzle profiles, ${Object.keys(current.lines).length} filament lines`);
  return current;
}

/** A printer model (library key) with a nozzle: its machine in the catalogue, or null when Bambu Studio has none. */
export function machineFor(seedDir: string, model: string, nozzle: number): BambuMachine | null {
  const lib = printerLibrary(seedDir).find((p) => p.key === model);
  if (!lib) return null;
  return catalogue(seedDir).machines[machineName(lib, nozzle)] ?? null;
}

/** The nozzle sizes the catalogue has for a printer model. */
export function nozzlesFor(seedDir: string, model: string): number[] {
  const lib = printerLibrary(seedDir).find((p) => p.key === model);
  if (!lib) return [];
  return Object.values(catalogue(seedDir).machines)
    .filter((m) => m.model === lib.model)
    .map((m) => m.nozzle)
    .sort((a, b) => a - b);
}

/** Hardness of a nozzle as the printer reports its material (Bambu Studio's own figures). */
export const NOZZLE_HRC: Record<string, number> = { stainless_steel: 20, hardened_steel: 55, tungsten_carbide: 85 };
export const NOZZLE_TYPES = Object.keys(NOZZLE_HRC);

/**
 * Why a printer can't print a material, in words; null when it can. Unknown nozzle material counts as stainless steel
 * (Bambu's softest), so a fibre-filled filament asks for the nozzle to be set first.
 */
export function cannotPrint(seedDir: string, printer: { model: string; nozzle: number; nozzleType?: string | null; name?: string }, material: string): string | null {
  const cat = catalogue(seedDir);
  const line = materialLine(material, cat);
  if (!line) return `${BRAND.name} doesn't know the filament ${material}`;
  const m = machineFor(seedDir, printer.model, printer.nozzle);
  if (!m) return `Bambu Studio has no ${printer.nozzle} mm nozzle profile for this printer`;
  if (!m.filaments[line]) return `Bambu Studio has no ${line} profile for a ${printer.nozzle} mm nozzle on this printer`;
  const need = cat.lines[line]?.hrc ?? 0;
  const have = NOZZLE_HRC[printer.nozzleType ?? ""] ?? NOZZLE_HRC.stainless_steel;
  if (need > have) return `${line} wears out a ${printer.nozzleType ? printer.nozzleType.replace("_", " ") : "stainless steel"} nozzle: it needs hardened steel`;
  return null;
}

// ---------- templates ----------

export interface TemplateSpec {
  /** Printer model key in seed/printer-library.json. */
  model: string;
  nozzle: number;
  preset: Preset;
  material: string;
  /** Filament slots: 1 for a one-colour plate. */
  slots: number;
}

const templates = new Map<string, Record<string, unknown>>();
const templateKey = (t: TemplateSpec) => `${t.model}-${t.nozzle}-${t.preset}-${t.material}-x${t.slots}`;

/** The seed's own file covers it: a 0.4 nozzle, one filament, PLA Basic or PETG HF. */
export const seedCovers = (t: TemplateSpec) => t.nozzle === 0.4 && t.slots === 1 && t.material in LEGACY_LINES;

/** Make sure a template is ready for projectTemplate (threemf.ts): read from disk, or have Bambu Studio make it. */
export async function ensureTemplate(seedDir: string, t: TemplateSpec): Promise<void> {
  if (seedCovers(t) || templates.has(templateKey(t))) return;
  const cat = catalogue(seedDir);
  const file = templatesDir ? join(templatesDir, `${templateKey(t)}@${cat.version}.json`) : null;
  if (file && existsSync(file)) {
    templates.set(templateKey(t), JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>);
    return;
  }
  const req = templateRequest(seedDir, t);
  if (!source) throw new Error(`printing ${materialLine(t.material, cat) ?? t.material} on a ${t.nozzle} mm nozzle${t.slots > 1 ? ` in ${t.slots} filaments` : ""} needs ${BRAND.name}'s slicer service`);
  const settings = await source.template(req);
  templates.set(templateKey(t), settings);
  if (file) {
    mkdirSync(templatesDir!, { recursive: true });
    const part = `${file}.${randomUUID()}.part`;
    writeFileSync(part, JSON.stringify(settings));
    renameSync(part, file);
  }
}

/** What to ask Bambu Studio for: the machine, the preset's process, and the material's filament preset in every slot. */
export function templateRequest(seedDir: string, t: TemplateSpec): TemplateRequest {
  const m = machineFor(seedDir, t.model, t.nozzle);
  if (!m) throw new Error(`Bambu Studio has no ${t.nozzle} mm nozzle profile for printer model ${t.model}`);
  const line = materialLine(t.material);
  const fil = line ? m.filaments[line] : undefined;
  if (!fil) throw new Error(`Bambu Studio has no ${line ?? t.material} profile for that printer with a ${t.nozzle} mm nozzle`);
  const process = t.preset === "strength" ? (m.strength ?? m.standard) : m.standard;
  const overrides = t.preset === "strength" && !m.strength && m.strengthFill ? m.strengthFill : undefined;
  return { machine: machineNameOf(seedDir, t.model, t.nozzle), process, filaments: Array.from({ length: t.slots }, () => fil), ...(overrides ? { overrides } : {}) };
}

const machineNameOf = (seedDir: string, model: string, nozzle: number) => machineName(printerLibrary(seedDir).find((p) => p.key === model)!, nozzle);

/** A template made earlier by ensureTemplate; null when it wasn't (the seed's files are threemf.ts's own business). */
export function readyTemplate(t: TemplateSpec): Record<string, unknown> | null {
  return templates.get(templateKey(t)) ?? null;
}

/** For tests: put a template in place as if Bambu Studio had made it. */
export function putTemplate(t: TemplateSpec, settings: Record<string, unknown>) {
  templates.set(templateKey(t), settings);
}
