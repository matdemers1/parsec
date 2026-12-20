/**
 * What to buy (PARSEC-T-16.7): the filaments queued plates need more of than the shelf has, in whole 1 kg spools. A
 * filament with no spools logged counts as none on hand, so one that was never on the shelf is on the list too
 * (PARSEC-T-33.7).
 */
export interface ShoppingInput {
  onHand: number;
  spools: number;
  /** Grams the next few plates of each project need. */
  needNext: number;
  /** Grams everything queued needs. */
  needAll: number;
}

export interface ShoppingRow<T extends ShoppingInput> {
  f: T;
  need: number;
  missing: number;
  spools: number;
  /** No spools of it are logged: it may be on the shelf all the same, so offer to add it as well as to buy it. */
  unlogged: boolean;
}

export function shoppingList<T extends ShoppingInput>(filaments: T[], scope: "next" | "all"): ShoppingRow<T>[] {
  return filaments
    .map((f) => {
      const need = scope === "next" ? f.needNext : f.needAll;
      const missing = Math.max(0, need - Math.max(0, f.onHand));
      return { f, need, missing, spools: Math.ceil(missing / 1000), unlogged: f.spools === 0 };
    })
    .filter((r) => r.spools > 0)
    .sort((a, b) => Number(b.f.needNext > b.f.onHand) - Number(a.f.needNext > a.f.onHand) || b.missing - a.missing);
}
