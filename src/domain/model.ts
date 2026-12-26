import type { Sql } from "../db/index.ts";
import type { Poly } from "../shared/geom.ts";
import { estimate, fallbackRates, slicesFor, type Estimate, type Slice } from "./estimate.ts";
import { fitPart, type Fit } from "./fit.ts";
import type { Material } from "./materials.ts";
import { sliceKey, type Preset, type PrinterProfile, type Settings } from "./settings.ts";
import { fitSize, type Down, type FitScale, type FitZones } from "./stl.ts";

/** A part with everything derived from the current settings (PARSEC-REQ-001): recomputed, never stored. */
export interface PartView {
  elem: string;
  n: number;
  /** Display name (generic parts); the v1 build's parts are known by element number. */
  name: string;
  colour: string;
  /** Generic parts print in this filament; v1 parts map their LEGO colour instead. */
  filament: string | null;
  /** A multi-colour part's filaments, slot 1 = `filament` (PARSEC-T-22.4); null for one colour. */
  palette: string[] | null;
  /** The share of its grams each slot takes, from its slice; null until it's sliced. */
  shares: number[] | null;
  qty: number;
  /** Build order: the v1 booklet page, or for generic parts the rank of the first step that uses them. */
  page: number;
  /** Generic parts: pieces needed at each step rank, in order (PARSEC-T-7.3). v1 parts need all of them at `page`. */
  /** `batch`: a started kit group (PARSEC-T-10.6), printed in turn and never sharing a plate with another. */
  needs?: { at: number; qty: number; batch?: number }[];
  /** Top-down outline resting on `down`, 1:1, when outline nesting is on (PARSEC-T-8.1). */
  outline?: Poly[];
  steps: string;
  confidence: string;
  stl: string;
  /** 1:1 size with the clearance fit applied: what actually prints, before the project scale. */
  size: [number, number, number];
  vol: number;
  down: Down;
  fitScale: FitScale;
  /** Cylinders of the part that print smaller across (its pins), on top of fitScale. */
  fitZones: FitZones;
  /** Printed only on its modelled side (library parts); the fit check and planner don't try others. */
  fixedDown: boolean;
  /** The one printer it should print on, picked by hand (PARSEC-T-41.3); null is any that takes it. */
  onlyPrinter: number | null;
  /** Printed with supports on (library files marked "Turn On Supports"). */
  supports: boolean;
  /** Read from a model library rather than the project's own files (PARSEC-T-10.3). */
  libraryFileId: number | null;
  fitNote: string;
  /** Printed with no brim, rather than Bambu's auto brim. */
  noBrim: boolean;
  /** Millimetres added to its holes at print size (Bambu's hole compensation); 0 is none. */
  holeMm: number;
  preset: Preset;
  presetAuto: Preset;
  presetRule: string;
  presetOverridden: boolean;
  fit: Fit;
  /** Per piece, at the current scale, for the part's preset. */
  est: Estimate;
  /** Per piece for both presets, for totals. */
  estBoth: Record<Preset, Estimate>;
}

interface PartRow {
  elem: string;
  n: number;
  name?: string;
  colour: string;
  filament_code?: string | null;
  palette?: string[] | null;
  qty: number;
  page: number;
  steps: string;
  confidence: string;
  stl: string;
  size_x: number;
  size_y: number;
  size_z: number;
  vol_mm3: number;
  down: Down;
  preset_auto: Preset;
  preset_rule: string;
  preset_override: Preset | null;
  fit_scale?: number[] | null;
  fit_zones?: FitZones;
  fit_note?: string;
  no_brim?: boolean;
  hole_mm?: number;
  fixed_down?: boolean;
  printer_id?: number | null;
  supports?: boolean;
  library_file_id?: number | null;
}

export async function loadParts(sql: Sql, projectId: number, s: Settings, printers: PrinterProfile[]): Promise<PartView[]> {
  const [{ rows, slices }, [p]] = await Promise.all([partRows(sql, [projectId]), sql<{ material: Material }[]>`select material from projects where id = ${projectId}`]);
  return buildParts(rows.get(projectId) ?? [], slices.get(projectId) ?? [], s, printers, p?.material);
}

/** Several projects' parts and slices as stored, by project, for `buildParts`. */
export async function partRows(sql: Sql, projectIds: number[]) {
  const [rows, slices] = await Promise.all([
    sql<(PartRow & { project_id: number })[]>`select * from parts where project_id = any(${projectIds}::int[]) and import_id is null order by project_id, n`,
    sql<(Slice & { elem: string; project_id: number })[]>`select project_id, elem, scale, preset, grams, seconds, model, grams_each from part_slices where project_id = any(${projectIds}::int[])`,
  ]);
  return { rows: Map.groupBy(rows, (r) => r.project_id), slices: Map.groupBy(slices, (r) => r.project_id) };
}

export function buildParts(rows: PartRow[], slices: (Slice & { elem: string; grams_each?: number[] | null })[], s: Settings, printers: PrinterProfile[], material?: Material): PartView[] {
  const byElem = new Map<string, Slice[]>();
  // Each slot's share of a multi-colour part's grams (PARSEC-T-22.5): from the slice its estimate comes from (its first
  // printer, its preset, the build's scale), else the nearest one; Strength and Standard split the colours differently.
  const each = new Map<string, { model: string; preset: string; scale: number; grams: number[] }[]>();
  for (const sl of slices)
    if (sl.grams_each?.length) each.set(sl.elem, [...(each.get(sl.elem) ?? []), { model: sl.model ?? "", preset: sl.preset, scale: Number(sl.scale), grams: sl.grams_each }]);
  const eachFor = (elem: string, model: string | undefined, preset: string) => {
    const all = each.get(elem) ?? [];
    const score = (e: (typeof all)[number]) => (e.preset === preset ? 4 : 0) + (e.model === model ? 2 : 0) + (Math.abs(e.scale - s.scale) < 1e-6 ? 1 : 0);
    return [...all].sort((a, b) => score(b) - score(a))[0]?.grams;
  };
  for (const sl of slices) {
    const a = byElem.get(sl.elem) ?? [];
    a.push({ scale: Number(sl.scale), preset: sl.preset, grams: sl.grams, seconds: sl.seconds, model: sl.model ?? "" });
    byElem.set(sl.elem, a);
  }
  const rates = fallbackRates(rows.map((r) => ({ vol: r.vol_mm3, slices: byElem.get(r.elem) ?? [] })), s.scale, material);
  return rows.map((r) => {
    const fitScale = (r.fit_scale as FitScale | undefined) ?? null;
    const size = fitSize([r.size_x, r.size_y, r.size_z], fitScale);
    const vol = fitScale ? r.vol_mm3 * fitScale[0] * fitScale[1] * fitScale[2] : r.vol_mm3;
    const preset = r.preset_override ?? r.preset_auto;
    const fit = fitPart(size, r.down, s.scale, printers, r.fixed_down ?? false, r.printer_id ?? null, r.palette?.length || 1);
    const first = printers.find((p) => p.id === fit.printers[0]);
    const sl = slicesFor(byElem.get(r.elem) ?? [], first ? sliceKey(first) : undefined);
    const estBoth = {
      strength: estimate(sl, s.scale, "strength", vol, rates),
      standard: estimate(sl, s.scale, "standard", vol, rates),
    };
    return {
      elem: r.elem,
      n: r.n,
      name: r.name ?? "",
      colour: r.colour,
      filament: r.filament_code ?? null,
      palette: r.palette && r.palette.length > 1 ? r.palette : null,
      shares: sharesOf(r.palette, eachFor(r.elem, first ? sliceKey(first) : undefined, preset)),
      qty: r.qty,
      page: r.page,
      steps: r.steps,
      confidence: r.confidence,
      stl: r.stl,
      size,
      vol,
      down: r.down,
      fitScale,
      fitZones: r.fit_zones?.length ? r.fit_zones : null,
      fixedDown: r.fixed_down ?? false,
      onlyPrinter: r.printer_id ?? null,
      supports: r.supports ?? false,
      libraryFileId: r.library_file_id ?? null,
      fitNote: r.fit_note ?? "",
      noBrim: r.no_brim ?? false,
      holeMm: r.hole_mm ?? 0,
      preset,
      presetAuto: r.preset_auto,
      presetRule: r.preset_rule,
      presetOverridden: r.preset_override !== null,
      fit,
      est: estBoth[preset],
      estBoth,
    };
  });
}

export interface Totals {
  parts: number;
  pieces: number;
  printablePieces: number;
  grams: Record<Preset | "mix", number>;
  seconds: Record<Preset | "mix", number>;
  split: { parts: number; pieces: number };
  /** Fit some of the project's printers but not all. */
  limited: { parts: number; pieces: number };
}

export function totals(parts: PartView[]): Totals {
  const t: Totals = {
    parts: parts.length,
    pieces: 0,
    printablePieces: 0,
    grams: { strength: 0, standard: 0, mix: 0 },
    seconds: { strength: 0, standard: 0, mix: 0 },
    split: { parts: 0, pieces: 0 },
    limited: { parts: 0, pieces: 0 },
  };
  for (const p of parts) {
    t.pieces += p.qty;
    t.grams.strength += p.estBoth.strength.grams * p.qty;
    t.grams.standard += p.estBoth.standard.grams * p.qty;
    t.grams.mix += p.est.grams * p.qty;
    t.seconds.strength += p.estBoth.strength.seconds * p.qty;
    t.seconds.standard += p.estBoth.standard.seconds * p.qty;
    t.seconds.mix += p.est.seconds * p.qty;
    if (p.fit.needsSplit) {
      t.split.parts++;
      t.split.pieces += p.qty;
    } else t.printablePieces += p.qty;
    if (p.fit.limited) {
      t.limited.parts++;
      t.limited.pieces += p.qty;
    }
  }
  return t;
}

function sharesOf(palette: string[] | null | undefined, grams: number[] | undefined): number[] | null {
  if (!palette || palette.length < 2 || !grams || grams.length !== palette.length) return null;
  const total = grams.reduce((a, b) => a + b, 0);
  return total > 0 ? grams.map((g) => g / total) : null;
}
