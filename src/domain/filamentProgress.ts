import type { PartView } from "./model.ts";

export interface FilamentProgress {
  code: string;
  name: string;
  hex: string;
  /** Pieces with this filament in them; one in several colors counts in each. */
  pieces: number;
  done: number;
  grams: number;
  gramsDone: number;
}

/**
 * How much of a project is printed in each filament it prints in: LEGO colors that share one count together, and a
 * multi-color piece's grams go to its filaments by its slice's shares (evenly until it's sliced).
 */
export function filamentProgress(
  parts: Pick<PartView, "elem" | "colour" | "filament" | "palette" | "shares" | "qty" | "est">[],
  printed: Map<string, number>,
  codeOf: (lego: string) => string | undefined,
  filaments: Map<string, { name: string; hex: string }>,
): FilamentProgress[] {
  const by = new Map<string, FilamentProgress>();
  for (const p of parts) {
    if (!p.qty) continue;
    const done = Math.min(printed.get(p.elem) ?? 0, p.qty);
    const one = p.filament ?? codeOf(p.colour);
    const split = new Map<string, number>();
    if (p.palette) p.palette.forEach((code, i) => split.set(code, (split.get(code) ?? 0) + (p.shares?.[i] ?? 1 / p.palette!.length)));
    else if (one) split.set(one, 1);
    for (const [code, share] of split) {
      const f = filaments.get(code);
      const row = by.get(code) ?? { code, name: f?.name ?? code, hex: f?.hex ?? "#888888", pieces: 0, done: 0, grams: 0, gramsDone: 0 };
      row.pieces += p.qty;
      row.done += done;
      row.grams += p.qty * p.est.grams * share;
      row.gramsDone += done * p.est.grams * share;
      by.set(code, row);
    }
  }
  return [...by.values()].sort((a, b) => b.grams - a.grams);
}
