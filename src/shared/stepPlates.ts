/**
 * Which plates a build step waits for (PARSEC-T-41.4). A piece can be used in several steps, and its pieces are
 * interchangeable: the printed ones go to the first steps, and so do the plates that come off first.
 */
export interface StepNeed {
  id: number;
  /** Each kind of piece it uses: how many, and how many of those are printed. */
  parts: { elem: string; qty: number; printed: number }[];
}
export interface ComingPlate {
  id: number;
  items: { elem: string; count: number }[];
}

/** `steps` in build order, `plates` in the order they'll be done. What each step takes from each plate, soonest first. */
export function stepPlates(steps: StepNeed[], plates: ComingPlate[]): Map<number, { id: number; items: { elem: string; count: number }[] }[]> {
  const left = new Map<string, { id: number; n: number }[]>();
  for (const p of plates) for (const i of p.items) left.set(i.elem, [...(left.get(i.elem) ?? []), { id: p.id, n: i.count }]);
  const out = new Map<number, { id: number; items: { elem: string; count: number }[] }[]>();
  for (const s of steps) {
    const takes = new Map<number, { elem: string; count: number }[]>();
    for (const part of s.parts) {
      let need = part.qty - part.printed;
      for (const x of left.get(part.elem) ?? []) {
        if (need <= 0) break;
        const n = Math.min(need, x.n);
        if (n <= 0) continue;
        x.n -= n;
        need -= n;
        takes.set(x.id, [...(takes.get(x.id) ?? []), { elem: part.elem, count: n }]);
      }
    }
    out.set(s.id, plates.filter((p) => takes.has(p.id)).map((p) => ({ id: p.id, items: takes.get(p.id)! })));
  }
  return out;
}
