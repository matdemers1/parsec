import { baseplatePieces, binPath, type Holes } from "../../../src/domain/gridfinity.ts";
import { binVolume, type BinShape } from "./drawerMesh.ts";
import type { LibFile, LibPrinter } from "./library.ts";

/** What a bin or a grid floor will take, before it's made (PARSEC-T-44.4): the file's own numbers once there is one. */

const RATE = { grams: 0.0006, hours: 0.055 / 3600 };
/** A thin floor's plastic for each square, in mm³. */
const FLOOR = 1450;
export const CELL = 42;
/** A stacking lip adds this much, in mm. */
export const tallMm = (units: number, lip: boolean) => Math.round(units * 7 + (lip ? 4.4 : 0));

export const HOLES: { id: Holes; label: string }[] = [
  { id: "refined", label: "Refined holes, no magnets needed" },
  { id: "magnets", label: "Magnet holes, 6 × 2 mm" },
  { id: "none", label: "No holes" },
];

export interface Cost {
  grams: number;
  hours: number;
}
export const binFile = (b: BinShape, files: LibFile[]) => files.find((f) => f.path === binPath({ ...b, holes: b.holes ?? "refined" }));
export function binCost(b: BinShape, files: LibFile[]): Cost {
  const made = binFile(b, files);
  if (made?.grams) return { grams: made.grams, hours: made.hours ?? 0 };
  const v = binVolume(b);
  return { grams: v * RATE.grams, hours: v * RATE.hours };
}
export const floorCost = (w: number, d: number): Cost => ({ grams: w * d * FLOOR * RATE.grams, hours: w * d * FLOOR * RATE.hours });

/** How many pieces a floor is cut into for the biggest bed there is. */
export function floorPieces(w: number, d: number, printers: LibPrinter[]): number {
  const [bed] = [...printers].sort((a, b) => b.bed.x * b.bed.y - a.bed.x * a.bed.y);
  if (!bed) return 1;
  const { cut } = baseplatePieces({ w, d, magnets: false }, bed.bed);
  return cut[0] * cut[1];
}
