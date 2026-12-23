/**
 * Filters for the Plates page: pick a plate to send now by its filament, its grams, or whether the spools already loaded
 * on its printer cover it, so a print can start without walking to the printer. Shared by the web app and the tests.
 */

export interface FilterPlate {
  filament: { code: string };
  /** A multi-colour plate's filaments in slot order, with grams when known. */
  filaments?: { code: string; grams: number | null }[] | null;
  grams: number;
  hours?: number;
}

export interface Spool {
  filamentCode: string;
  /** Grams left; null when the printer can't tell. */
  grams: number | null;
}

export interface PlateFilter {
  /** Only plates that use this filament code. */
  filament?: string | null;
  /** Only plates of at most this many grams in all. */
  maxGrams?: number | null;
  /** Only plates that print in at most this many hours. */
  maxHours?: number | null;
  /** Only plates the printer's loaded spools cover (with SPARE to go). */
  fitsLoaded?: boolean;
}

/** A spool covers a filament when it has this much more than the slicer's estimate: tags and estimates are rough. */
export const SPARE = 1.1;

/** What each of the plate's filaments needs, in grams. A multi-colour plate without a split counts its whole weight against each. */
export function plateNeeds(p: FilterPlate): { code: string; grams: number }[] {
  if (p.filaments?.length) return p.filaments.map((f) => ({ code: f.code, grams: f.grams ?? p.grams }));
  return [{ code: p.filament.code, grams: p.grams }];
}

/** Whether the loaded spools cover the plate: each filament needs one spool of it with enough left. "unknown": loaded, amount not known. */
export function coverage(p: FilterPlate, spools: Spool[]): "yes" | "unknown" | "no" {
  let result: "yes" | "unknown" = "yes";
  for (const need of plateNeeds(p)) {
    const same = spools.filter((s) => s.filamentCode === need.code);
    if (same.some((s) => s.grams !== null && s.grams >= need.grams * SPARE)) continue;
    if (same.some((s) => s.grams === null)) result = "unknown";
    else return "no";
  }
  return result;
}

/** `spools`: what the plate's printer has loaded, or null when it doesn't say (then "fits what's loaded" matches nothing). */
export function plateMatches(p: FilterPlate, f: PlateFilter, spools: Spool[] | null): boolean {
  if (f.filament && p.filament.code !== f.filament && !p.filaments?.some((x) => x.code === f.filament)) return false;
  if (f.maxGrams != null && p.grams > f.maxGrams) return false;
  if (f.maxHours != null && (p.hours ?? 0) > f.maxHours) return false;
  if (f.fitsLoaded && (!spools || coverage(p, spools) === "no")) return false;
  return true;
}
