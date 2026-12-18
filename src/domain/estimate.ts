import { DEFAULT_MATERIAL, type Material, materialDensity } from "./materials.ts";
import type { Preset } from "./settings.ts";

export interface Slice {
  scale: number;
  preset: Preset;
  grams: number;
  seconds: number;
  /** The printer model it was sliced for; '' for the v1 seed data (sliced on the Mac, used for any printer). */
  model?: string;
}

/**
 * The slices to estimate a part from, per preset: the ones made for `model` (the first project printer that takes
 * the part) if there are any, else the model-less seed slices, else whatever there is.
 */
export function slicesFor(slices: Slice[], model: string | undefined): Slice[] {
  const out: Slice[] = [];
  for (const preset of ["strength", "standard"] as const) {
    const all = slices.filter((s) => s.preset === preset);
    const mine = all.filter((s) => model !== undefined && s.model === model);
    const seed = all.filter((s) => !s.model);
    out.push(...(mine.length ? mine : seed.length ? seed : all));
  }
  return out;
}

export interface Estimate {
  grams: number;
  seconds: number;
  /** How the number was found: 'sliced' at this scale, 'scaled' from another sliced scale, or 'volume' from the mesh. */
  source: "sliced" | "scaled" | "volume";
}

/** Grams go with the cube of scale; time somewhere between area and volume. */
export const GRAMS_EXP = 3;
export const SECONDS_EXP = 2.5;

/**
 * Per-piece grams and print time at a scale and preset (PARSEC-REQ-012).
 * `fallback` gives grams and seconds per 1:1 mm³ for parts that were never sliced (split parts, late STLs).
 */
export function estimate(
  slices: Slice[],
  scale: number,
  preset: Preset,
  vol1to1: number,
  fallback: Record<Preset, { gramsPerMm3: number; secondsPerMm3: number }>,
): Estimate {
  const same = slices.filter((s) => s.preset === preset);
  const exact = same.find((s) => Math.abs(s.scale - scale) < 1e-6);
  if (exact) return { grams: exact.grams, seconds: exact.seconds, source: "sliced" };
  if (same.length > 0) {
    const near = same.reduce((a, b) => (Math.abs(b.scale - scale) < Math.abs(a.scale - scale) ? b : a));
    const r = scale / near.scale;
    return { grams: near.grams * r ** GRAMS_EXP, seconds: near.seconds * r ** SECONDS_EXP, source: "scaled" };
  }
  // Never sliced: the median rate for this preset times the scaled volume.
  const v = vol1to1 * scale ** 3;
  return { grams: v * fallback[preset].gramsPerMm3, seconds: v * fallback[preset].secondsPerMm3, source: "volume" };
}

/**
 * Rates for a project where nothing is sliced yet (a fresh kit print): measured on VAULT parts sliced with Bambu Studio
 * 2.09, standard settings, PLA (an S1F front 0.00059 g and 0.057 s per mm³ of solid volume; L7² Module 4F 0.00060 g,
 * 0.053 s). Strength adds walls and infill. As soon as anything in the project is sliced, its median takes over.
 */
export const DEFAULT_RATES: Record<Preset, { gramsPerMm3: number; secondsPerMm3: number }> = {
  standard: { gramsPerMm3: 0.0006, secondsPerMm3: 0.055 },
  strength: { gramsPerMm3: 0.0008, secondsPerMm3: 0.07 },
};

/** DEFAULT_RATES for a material: the same volume of PETG HF weighs 1.28/1.26 of PLA Basic's. */
export function defaultRates(material: Material = DEFAULT_MATERIAL): Record<Preset, { gramsPerMm3: number; secondsPerMm3: number }> {
  const k = materialDensity(material) / materialDensity("pla-basic");
  if (k === 1) return DEFAULT_RATES;
  return {
    standard: { ...DEFAULT_RATES.standard, gramsPerMm3: DEFAULT_RATES.standard.gramsPerMm3 * k },
    strength: { ...DEFAULT_RATES.strength, gramsPerMm3: DEFAULT_RATES.strength.gramsPerMm3 * k },
  };
}

/** Median grams and seconds per scaled mm³ across sliced parts, per preset, at the scale nearest `scale`. */
export function fallbackRates(
  rows: { vol: number; slices: Slice[] }[],
  scale: number,
  material: Material = DEFAULT_MATERIAL,
): Record<Preset, { gramsPerMm3: number; secondsPerMm3: number }> {
  const out = {} as Record<Preset, { gramsPerMm3: number; secondsPerMm3: number }>;
  for (const preset of ["strength", "standard"] as const) {
    const g: number[] = [];
    const t: number[] = [];
    for (const r of rows) {
      if (!r.vol) continue;
      const e = estimate(r.slices, scale, preset, r.vol, { strength: { gramsPerMm3: 0, secondsPerMm3: 0 }, standard: { gramsPerMm3: 0, secondsPerMm3: 0 } });
      if (e.source === "volume") continue;
      const v = r.vol * scale ** 3;
      g.push(e.grams / v);
      t.push(e.seconds / v);
    }
    out[preset] = g.length ? { gramsPerMm3: median(g), secondsPerMm3: median(t) } : defaultRates(material)[preset];
  }
  return out;
}

function median(a: number[]): number {
  if (a.length === 0) return 0;
  const s = [...a].sort((p, q) => p - q);
  return s[Math.floor(s.length / 2)];
}
