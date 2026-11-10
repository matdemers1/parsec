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

/** Median grams and seconds per scaled mm³ across sliced parts, per preset, at the scale nearest `scale`. */
export function fallbackRates(
  rows: { vol: number; slices: Slice[] }[],
  scale: number,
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
    out[preset] = { gramsPerMm3: median(g), secondsPerMm3: median(t) };
  }
  return out;
}

function median(a: number[]): number {
  if (a.length === 0) return 0;
  const s = [...a].sort((p, q) => p - q);
  return s[Math.floor(s.length / 2)];
}
