import { FAMILIES, familyOf } from "./colour.ts";

/** The filament shelf (PARSEC-P-43), as the server reports it and the Filament page draws it. */

export type SpoolStatus = "sealed" | "open" | "empty";

/** How far ahead to buy for. */
export type Span = "weeks" | "month" | "all";
export const SPAN_DAYS: Record<Span, number> = { weeks: 14, month: 30, all: Infinity };

export interface ShelfFilament {
  code: string;
  name: string;
  hex: string;
  material: string;
  /** What it is, whoever makes it: "PLA", "PLA Silk", "PETG". */
  kind: string;
  /** Its own line: "PETG HF", "PLA Basic". */
  line: string;
  maker: string;
  /** A colour someone added, rather than Bambu's. */
  custom: boolean;
  onHand: number;
  spools: number;
  needNext: number;
  needAll: number;
  short: boolean;
  unassigned: number;
  projects: { id: number; slug: string; name: string; needAll: number; plates: number }[];
  /** Queued and printing plates that use it. */
  plates: number;
  /** Grams its plates in the next two weeks and the next month take. */
  need: { weeks: number; month: number };
  /** One for each 1 kg spool to buy, on top of the shelf: when the plate that needs it starts; null when no printer has a date for it. */
  buyBy: (string | null)[];
}

export interface SpoolOrder {
  id: number;
  code: string;
  grams: number;
  orderedAt: string;
}

const BASE = /\b(PLA|PETG|PET|ABS|ASA|TPU|PAHT|PA\d*|PPA|PPS|PC|PVA|HIPS|PCTG|PP|PE|EVA|BVOH)(?=$|[\s+-])/i;
const FINISH = ["Silk", "Matte", "Wood", "Marble", "Metal", "Galaxy", "Sparkle", "Glow", "Translucent", "Aero", "Tough"];

/**
 * A filament line with its maker and its trade name off: "Bambu PETG HF" and "Generic PETG" are PETG, "PolyTerra PLA
 * Matte" is PLA Matte, "Bambu PLA Silk+" PLA Silk, "Bambu PAHT-CF" PAHT CF.
 */
export function kindOf(line: string): string {
  if (/support/i.test(line)) return "Support";
  const name = line.replace(/[-_]/g, " ");
  const base = BASE.exec(name)?.[1].toUpperCase();
  if (!base) return line;
  const fibre = /\b(CF|GF)\d*\b/i.exec(name)?.[1].toUpperCase();
  const finish = FINISH.find((f) => name.toLowerCase().includes(f.toLowerCase()));
  return [base, fibre ?? finish].filter(Boolean).join(" ");
}

/** "Bambu PLA Matte" by Bambu Lab is the line "PLA Matte"; so is its key, which is all there is without the catalogue. */
export function lineOf(line: string, maker: string): string {
  if (/^[a-z0-9-]+$/.test(line))
    return lineOf(
      line
        .replace(/-plus$/, "+")
        .split("-")
        .map((w) => (/^(pla|petg|pet|abs|asa|tpu|pa\d*|paht|ppa|pps|pc|pva|cf|gf|hf|ams|fr|\d+a)\+?$/.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
        .join(" "),
      maker,
    );
  const first = maker.split(" ")[0].toLowerCase();
  const cut = [first, "generic"].find((w) => w && line.toLowerCase().startsWith(`${w} `));
  return cut ? line.slice(cut.length + 1) : line;
}

const KINDS = ["PLA", "PETG", "PET", "ABS", "ASA", "TPU"];
const kindRank = (k: string) => {
  const i = KINDS.indexOf(k.split(" ")[0]);
  return i < 0 ? KINDS.length : i;
};
/** PLA first with its finishes after it, then PETG, ABS, ASA, TPU, and the rest by name. */
export const byKind = (a: string, b: string) => kindRank(a) - kindRank(b) || a.length - b.length || a.localeCompare(b);

/** Colours in the order a shelf goes: white to black, then around the wheel. */
export const byColour = (a: { hex: string; name: string }, b: { hex: string; name: string }) =>
  FAMILIES.indexOf(familyOf(a.hex)) - FAMILIES.indexOf(familyOf(b.hex)) || a.name.localeCompare(b.name);

const DAY = 86400_000;
const SPOOL = 1000;

/**
 * What a filament's plates take and when (PARSEC-T-43.2): grams in the next two weeks and month, and the moment each
 * further spool is needed, counting from what's on the shelf. A plate with no date comes last.
 */
export function buyPlan(uses: { at: number | null; grams: number }[], onHand: number, now: number): Pick<ShelfFilament, "need" | "buyBy"> {
  const list = [...uses].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  const within = (days: number) => list.reduce((a, u) => a + (u.at !== null && u.at <= now + days * DAY ? u.grams : 0), 0);
  const buyBy: (string | null)[] = [];
  let taken = 0;
  for (const u of list) {
    taken += u.grams;
    // A hair under a gram is rounding, not a spool.
    while (taken - Math.max(0, onHand) - buyBy.length * SPOOL > 0.5) buyBy.push(u.at === null ? null : new Date(u.at).toISOString());
  }
  return { need: { weeks: within(SPAN_DAYS.weeks), month: within(SPAN_DAYS.month) }, buyBy };
}

/** The spools to buy for a span, soonest first: those needed inside it, less what's already on the way. */
export function toBuy(f: Pick<ShelfFilament, "buyBy">, span: Span, ordered: number, now: number): (string | null)[] {
  const end = now + SPAN_DAYS[span] * DAY;
  return f.buyBy.filter((at) => span === "all" || (at !== null && Date.parse(at) <= end)).slice(ordered);
}

export const needIn = (f: Pick<ShelfFilament, "need" | "needAll">, span: Span) => (span === "all" ? f.needAll : f.need[span]);
