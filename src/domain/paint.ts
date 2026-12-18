/**
 * Painted colours on a mesh (PARSEC-T-22.4). Bambu Studio (and PrusaSlicer, whose format it kept) stores the colour
 * painted on a triangle as a 3MF attribute, paint_color="…": a bit stream, written as hex digits in reverse, of the
 * triangle's subdivision tree. Each node is 2 bits of how many sides were split; a split node then has 2 bits of its
 * special side and its children (split sides + 1 of them), a leaf its state: 2 bits when under 3, else 0b11 and 4 more
 * bits of state - 3. Bits go into each hex digit lowest first. A state is a filament slot (1-based), 0 meaning "the
 * object's own filament".
 *
 * Parsec only renumbers states: a part's slots are its own, and a plate puts them in the plate's order. A whole
 * triangle in one slot is the short string "4" (slot 1), "8" (2), "0C" (3), "1C" (4)…
 */

export type Tree = { state: number } | { special: number; children: Tree[] };

function bitsOf(hex: string): number[] {
  const bits: number[] = [];
  for (let i = hex.length - 1; i >= 0; i--) {
    const n = parseInt(hex[i], 16);
    if (Number.isNaN(n)) throw new Error(`bad paint data: ${hex}`);
    for (let b = 0; b < 4; b++) bits.push((n >> b) & 1);
  }
  return bits;
}

/** Parse one triangle's paint_color. */
export function decodePaint(hex: string): Tree {
  const bits = bitsOf(hex.trim());
  let at = 0;
  const read = (n: number) => {
    let v = 0;
    for (let b = 0; b < n; b++) {
      if (at >= bits.length) throw new Error(`paint data ends early: ${hex}`);
      v |= bits[at++] << b;
    }
    return v;
  };
  const node = (depth: number): Tree => {
    if (depth > 24) throw new Error("paint data nests too deep");
    const split = read(2);
    if (split === 0) {
      const s = read(2);
      return { state: s === 3 ? 3 + read(4) : s };
    }
    const special = read(2);
    return { special, children: Array.from({ length: split + 1 }, () => node(depth + 1)) };
  };
  return node(0);
}

/** Write a tree back as paint_color. */
export function encodePaint(tree: Tree): string {
  const bits: number[] = [];
  const put = (v: number, n: number) => {
    for (let b = 0; b < n; b++) bits.push((v >> b) & 1);
  };
  const node = (t: Tree) => {
    if ("state" in t) {
      put(0, 2);
      if (t.state < 3) put(t.state, 2);
      else {
        if (t.state > 18) throw new Error(`filament slot ${t.state} is past what paint can hold`);
        put(3, 2);
        put(t.state - 3, 4);
      }
      return;
    }
    put(t.children.length - 1, 2);
    put(t.special, 2);
    for (const c of t.children) node(c);
  };
  node(tree);
  while (bits.length % 4) bits.push(0);
  let hex = "";
  // Every digit is written, a leading 0 included: slot 3 is "0C", as Bambu Studio writes it.
  for (let i = 0; i < bits.length; i += 4) hex = (bits[i] | (bits[i + 1] << 1) | (bits[i + 2] << 2) | (bits[i + 3] << 3)).toString(16).toUpperCase() + hex;
  return hex;
}

/** Every state a tree uses. */
export function paintStates(tree: Tree, out = new Set<number>()): Set<number> {
  if ("state" in tree) out.add(tree.state);
  else for (const c of tree.children) paintStates(c, out);
  return out;
}

/** The tree with each state put through `map` (0, the object's own filament, stays 0 unless mapped). */
export function mapStates(tree: Tree, map: (s: number) => number): Tree {
  if ("state" in tree) return { state: tree.state === 0 ? map(0) : map(tree.state) };
  return { special: tree.special, children: tree.children.map((c) => mapStates(c, map)) };
}

/** A whole triangle in one slot: what a multi-part object's parts become once joined into one mesh. */
export const wholeTriangle = (slot: number) => encodePaint({ state: slot });

/**
 * Renumber a paint string's slots; the string comes back unchanged when nothing moves (most triangles), so a
 * plate in the part's own order writes exactly what was imported.
 */
export function remapPaint(hex: string, map: (s: number) => number): string {
  const tree = decodePaint(hex);
  let moved = false;
  const next = mapStates(tree, (s) => {
    const n = map(s);
    if (n !== s) moved = true;
    return n;
  });
  return moved ? encodePaint(next) : hex;
}

/**
 * A part's painted triangles, as kept beside its STL (`<stl>.paint.json`): triangle index -> paint string, in the
 * part's own slots. `base` is the slot unpainted triangles print in.
 */
export interface PartPaint {
  v: 1;
  base: number;
  slots: number;
  tris: [number, string][];
}
