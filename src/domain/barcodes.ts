import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Sql } from "../db/index.ts";

/**
 * What the barcodes on Bambu's boxes stand for (seed/bambu-barcodes.json, from the Open Filament Database by
 * scripts/bambu-barcodes.mjs). People collected them, so a few may be wrong: a barcode someone has named themselves
 * always goes first (scanBarcode).
 */
interface BoxSeed {
  barcodes: Record<string, [code: string, grams: number]>;
}
interface ColourSeed {
  lines: Record<string, { colours: { code: string; name: string; kind?: string }[] }>;
}

let boxes: Map<string, { code: string; grams: number }> | null = null;
let blends: Map<string, string> | null = null;

const read = <T>(name: string): T | null => {
  const path = join(resolve(process.env.SEED_DIR ?? "seed"), name);
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : null;
};

export function bambuBoxes() {
  return (boxes ??= new Map(Object.entries(read<BoxSeed>("bambu-barcodes.json")?.barcodes ?? {}).map(([text, [code, grams]]) => [text, { code, grams }])));
}

/** Gradient and multi-color filaments, by code: Bambu sells them, the shelf has no color for them (bambuColourLists). */
function blendNames() {
  return (blends ??= new Map(
    Object.entries(read<ColourSeed>("bambu-colours.json")?.lines ?? {}).flatMap(([line, l]) => l.colours.filter((c) => c.kind).map((c) => [c.code, `${line} ${c.name}`] as const)),
  ));
}

export interface BuiltInBox {
  code: string;
  grams: number;
  /** The shelf's color for it, or null for a gradient or multi-color filament. */
  colour: { name: string; hex: string; material: string } | null;
  /** What it's called when there's no color for it: "Bambu PLA Basic Arctic Whisper". */
  blend: string | null;
}

/** The built-in list's answer for a barcode (as normalizeBarcode keeps it), or null when it isn't in it. */
export async function builtInBox(sql: Sql, text: string): Promise<BuiltInBox | null> {
  const box = bambuBoxes().get(text);
  if (!box) return null;
  const [colour] = await sql<{ name: string; hex: string; material: string }[]>`select name, hex, material from filaments where code = ${box.code} and owner_id is null`;
  const blend = colour ? null : (blendNames().get(box.code) ?? null);
  return colour || blend ? { ...box, colour: colour ?? null, blend } : null;
}
