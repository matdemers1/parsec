import type { Parsed } from "./library.ts";

/**
 * Gridfinity (PARSEC-P-11): bins and baseplates made by gridfinity-rebuilt-openscad (MIT, Kenneth Hodson) through the
 * scad service. A generated file's name says everything it was made from, so the name alone gives back its title and
 * filters (for the indexer, like VAULT's names) and the exact parameters to make it again. Gridfinity's grid is 42 mm;
 * heights are in 7 mm units, not counting the 4.4 mm stacking lip.
 */

export const GRIDFINITY_SOURCE = "Made by gridfinity-rebuilt-openscad (MIT, Kenneth Hodson), after Zack Freedman's Gridfinity (MIT)";

export const CELL = 42;
export const UNIT = 7;
export const LIP = 4.4;

export type Holes = "refined" | "magnets" | "none";

export interface BinOptions {
  /** Cells across and front to back. */
  w: number;
  d: number;
  /** Height in 7 mm units. */
  h: number;
  /** Compartments across and front to back; 0 × 0 is a solid block. */
  divx?: number;
  divy?: number;
  scoop?: boolean;
  tabs?: boolean;
  lip?: boolean;
  holes?: Holes;
}

export type PlateStyle = "thin" | "weighted" | "skeletonized";

export interface PlateOptions {
  w: number;
  d: number;
  style?: PlateStyle;
  magnets?: boolean;
  /** Fill this many millimetres (a drawer's floor): the grid is centred and the plate grows to the edges. */
  fit?: [number, number];
}

const STYLE_NUM: Record<PlateStyle, number> = { thin: 0, weighted: 1, skeletonized: 2 };

/** Same bin, one name: the shorter side across (a bin turns on the bed), compartments turned with it. */
export function normBin(o: BinOptions): Required<BinOptions> {
  const b = { divx: 1, divy: 1, scoop: true, tabs: true, lip: true, holes: "refined" as Holes, ...o };
  return b.w <= b.d ? b : { ...b, w: b.d, d: b.w, divx: b.divy, divy: b.divx };
}

const fmt = (n: number) => String(Math.round(n * 10) / 10);

export function binPath(o: BinOptions): string {
  const b = normBin(o);
  const opts: string[] = [];
  if (b.divx === 0 || b.divy === 0) opts.push("solid");
  else if (b.divx !== 1 || b.divy !== 1) opts.push(`${b.divx}x${b.divy} compartments`);
  if (!b.scoop) opts.push("no scoop");
  if (!b.tabs) opts.push("no tabs");
  if (!b.lip) opts.push("no lip");
  if (b.holes === "magnets") opts.push("magnet holes");
  if (b.holes === "none") opts.push("no holes");
  return `Bins/${b.w}x${b.d}/Bin ${b.w}x${b.d}x${fmt(b.h)}${opts.length ? ` - ${opts.join(", ")}` : ""}.stl`;
}

export function platePath(o: PlateOptions): string {
  const w = Math.min(o.w, o.d), d = Math.max(o.w, o.d);
  const fit = o.fit && (o.w <= o.d ? o.fit : ([o.fit[1], o.fit[0]] as [number, number]));
  const opts: string[] = [];
  if ((o.style ?? "thin") !== "thin") opts.push(o.style!);
  if (o.magnets) opts.push("magnets");
  if (fit) opts.push(`fits ${fmt(fit[0])}x${fmt(fit[1])}mm`);
  return `Baseplates/Baseplate ${w}x${d}${opts.length ? ` - ${opts.join(", ")}` : ""}.stl`;
}

const BIN_RE = /^Bins\/\d+x\d+\/Bin (\d+)x(\d+)x([\d.]+)(?: - (.+))?\.stl$/;
const PLATE_RE = /^Baseplates\/Baseplate (\d+)x(\d+)(?: - (.+))?\.stl$/;

/** A generated file's options, from its name; null if it isn't one. */
export function readName(path: string): { model: "bin"; o: Required<BinOptions> } | { model: "baseplate"; o: PlateOptions } | null {
  let m = BIN_RE.exec(path);
  if (m) {
    const opts = (m[4] ?? "").split(", ").filter(Boolean);
    const comp = opts.map((s) => /^(\d+)x(\d+) compartments$/.exec(s)).find(Boolean);
    const solid = opts.includes("solid");
    return {
      model: "bin",
      o: {
        w: Number(m[1]),
        d: Number(m[2]),
        h: Number(m[3]),
        divx: solid ? 0 : comp ? Number(comp[1]) : 1,
        divy: solid ? 0 : comp ? Number(comp[2]) : 1,
        scoop: !opts.includes("no scoop"),
        tabs: !opts.includes("no tabs"),
        lip: !opts.includes("no lip"),
        holes: opts.includes("magnet holes") ? "magnets" : opts.includes("no holes") ? "none" : "refined",
      },
    };
  }
  m = PLATE_RE.exec(path);
  if (m) {
    const opts = (m[3] ?? "").split(", ").filter(Boolean);
    const fit = opts.map((s) => /^fits ([\d.]+)x([\d.]+)mm$/.exec(s)).find(Boolean);
    const style = (["weighted", "skeletonized"] as const).find((s) => opts.includes(s)) ?? "thin";
    return { model: "baseplate", o: { w: Number(m[1]), d: Number(m[2]), style, magnets: opts.includes("magnets"), ...(fit ? { fit: [Number(fit[1]), Number(fit[2])] } : {}) } };
  }
  return null;
}

/** What the scad service is asked for: the generator's own parameter names. */
export function scadRequest(path: string): { model: "bin" | "baseplate"; params: Record<string, number | boolean> } {
  const r = readName(path);
  if (!r) throw new Error(`not a generated Gridfinity file: ${path}`);
  if (r.model === "bin") {
    const b = r.o;
    return {
      model: "bin",
      params: {
        gridx: b.w, gridy: b.d, gridz: b.h, divx: b.divx, divy: b.divy, scoop: b.scoop ? 1 : 0, style_tab: b.tabs ? 1 : 5, include_lip: b.lip,
        refined_holes: b.holes === "refined", magnet_holes: b.holes === "magnets", screw_holes: false,
      },
    };
  }
  const p = r.o;
  return {
    model: "baseplate",
    params: {
      gridx: p.w, gridy: p.d, style_plate: STYLE_NUM[p.style ?? "thin"], enable_magnet: !!p.magnets, style_hole: 0,
      ...(p.fit ? { distancex: p.fit[0], distancey: p.fit[1], fitx: 0, fity: 0 } : {}),
    },
  };
}

/** Bin height, mm, including the lip: what has to fit under a drawer's roof. */
export const binHeight = (h: number, lip = true) => h * UNIT + (lip ? LIP : 0);

/** The 'gridfinity' profile: titles and filters from generated names (the indexer's side of readName). */
export function parseGridfinity(path: string): Parsed {
  const title = path.replace(/^.*\//, "").replace(/\.stl$/i, "");
  const r = readName(path);
  const base: Parsed = { title, kind: null, family: null, depth: null, height: null, part: null, variant: null, supports: false, tpu: false };
  // Uploaded add-ons (PARSEC-T-11.6): the folder is the footprint, Custom/Other when it isn't on the grid.
  const addon = /^Custom\/(?:(\d+)x(\d+)|Other)\//.exec(path);
  if (addon) return { ...base, kind: "addon", family: addon[1] ? `${addon[1]}x${addon[2]}` : null, part: "Add-on" };
  if (!r) return base;
  const variant = title.split(" - ")[1] ?? null;
  if (r.model === "bin") return { ...base, kind: "bin", family: `${r.o.w}x${r.o.d}`, height: `${fmt(r.o.h)}u`, part: r.o.divx === 0 ? "Solid bin" : "Bin", variant };
  return { ...base, kind: "baseplate", family: `${r.o.w}x${r.o.d}`, part: "Baseplate", variant };
}

/**
 * The standard catalog (PARSEC-T-11.2): plain bins 1×1 to 4×4 at 3, 6 and 9 units, with a two- and a three-way split
 * of each that has room for it, and thin baseplates 1×1 to 6×6.
 */
export function standardCatalog(): string[] {
  const out: string[] = [];
  for (let w = 1; w <= 4; w++)
    for (let d = w; d <= 4; d++)
      for (const h of [3, 6, 9]) {
        out.push(binPath({ w, d, h }));
        if (d >= 2) out.push(binPath({ w, d, h, divx: 1, divy: 2 }));
        if (d >= 3) out.push(binPath({ w, d, h, divx: 1, divy: 3 }));
        if (w >= 2 && d >= 2) out.push(binPath({ w, d, h, divx: 2, divy: 2 }));
      }
  for (let w = 1; w <= 6; w++) for (let d = w; d <= 6; d++) out.push(platePath({ w, d }));
  return out;
}

// ---------- filling a VAULT drawer (PARSEC-T-11.4) ----------

export type FillLayout = "cells" | "rows" | "columns" | "pairs" | "one";
export const FILL_LAYOUTS: Record<FillLayout, string> = {
  cells: "A 1×1 bin in every cell",
  rows: "Rows across the drawer",
  columns: "Columns front to back",
  pairs: "2×2 bins, the rest in strips",
  one: "One bin, the whole drawer",
};

/** Cells that fit a baseplate this long: a whole number of 42 mm cells, allowing for a printed plate's tolerance. */
export const cellsIn = (mm: number) => (Math.abs(mm - Math.round(mm / CELL) * CELL) <= 2 ? Math.round(mm / CELL) : Math.floor(mm / CELL));

/**
 * The tallest bin (whole units, with the lip unless it's left off) that stands in a drawer box this tall: on the box's
 * floor (about 2 mm) and baseplate, with a millimetre spare under the drawer above.
 */
export const unitsUnder = (boxHeight: number, lip = true) => Math.max(1, Math.floor((boxHeight - 3 - (lip ? LIP : 0)) / UNIT));

/** Bins covering a W × D grid in this layout, as footprints with counts (W across the drawer, D front to back). */
export function fillLayout(W: number, D: number, layout: FillLayout): { w: number; d: number; qty: number }[] {
  const out = new Map<string, number>();
  const add = (w: number, d: number, n = 1) => {
    if (w > 0 && d > 0 && n > 0) out.set(`${w}x${d}`, (out.get(`${w}x${d}`) ?? 0) + n);
  };
  if (layout === "cells") add(1, 1, W * D);
  else if (layout === "rows") add(W, 1, D);
  else if (layout === "columns") add(1, D, W);
  else if (layout === "one") add(W, D);
  else {
    const pw = Math.floor(W / 2), pd = Math.floor(D / 2);
    add(2, 2, pw * pd);
    // An odd column on the right, front to back; an odd row at the back, across the pairs.
    if (W % 2) add(1, D);
    if (D % 2) add(pw * 2, 1);
  }
  return [...out].map(([k, qty]) => {
    const [w, d] = k.split("x").map(Number);
    return { w, d, qty };
  });
}

// ---------- the grid planner (PARSEC-T-11.5) ----------

/**
 * Baseplate pieces for an area (PARSEC-T-11.3): cells across and front to back, cut into pieces that fit the biggest
 * bed. A single piece can also fill a drawer's floor exactly (`fit`); cut into pieces, the leftover is reported instead.
 */
export function baseplatePieces(o: { w: number; d: number; fit?: [number, number]; style?: PlateOptions["style"]; magnets?: boolean }, bed: { x: number; y: number }) {
  const maxX = Math.floor(Math.max(bed.x, bed.y) / CELL), maxY = Math.floor(Math.min(bed.x, bed.y) / CELL);
  // Lay the long side of the area along the bed's long side.
  const [W, D] = o.w >= o.d ? [o.w, o.d] : [o.d, o.w];
  const nx = Math.ceil(W / maxX), ny = Math.ceil(D / maxY);
  const split = (n: number, parts: number) => Array.from({ length: parts }, (_, i) => Math.floor(n / parts) + (i < n % parts ? 1 : 0));
  const xs = split(W, nx), ys = split(D, ny);
  const pieces = new Map<string, number>();
  for (const x of xs) for (const y of ys) {
    const fit = nx * ny === 1 && o.fit ? o.fit : undefined;
    const p = platePath({ w: x, d: y, style: o.style, magnets: o.magnets, ...(fit ? { fit: o.w >= o.d ? fit : [fit[1], fit[0]] } : {}) });
    pieces.set(p, (pieces.get(p) ?? 0) + 1);
  }
  const leftover = o.fit && nx * ny > 1 ? [Math.max(0, o.fit[0] - o.w * CELL), Math.max(0, o.fit[1] - o.d * CELL)] : null;
  return { pieces: [...pieces].map(([path, qty]) => ({ path, qty })), cut: [nx, ny] as [number, number], leftover };
}

/** A bin placed on a plan: its front-left cell (x across, y from the back) and its size in cells. */
export interface PlanBin {
  x: number;
  y: number;
  w: number;
  d: number;
  divx?: number;
  divy?: number;
  /** An uploaded add-on's file (PARSEC-T-11.6) instead of a generated bin; w × d is its footprint, maybe turned. */
  file?: number;
  /** Which of the model set's colours it prints in; the main one unless said. */
  role?: "body" | "dark" | "accent";
}

/** A freeform layout: a baseplate W × D cells, every bin the same height, placed by hand. Saved as a kit's options. */
export interface GridPlan {
  w: number;
  d: number;
  h: number;
  lip?: boolean;
  tabs?: boolean;
  scoop?: boolean;
  holes?: Holes;
  baseplate?: boolean;
  magnets?: boolean;
  bins: PlanBin[];
}

/** What's wrong with a plan (a bin off the grid, two on one cell), or null. */
export function planProblem(p: GridPlan): string | null {
  const taken = new Map<number, number>();
  for (const [i, b] of p.bins.entries()) {
    if (b.x < 0 || b.y < 0 || b.x + b.w > p.w || b.y + b.d > p.d) return `bin ${i + 1} (${b.w}×${b.d}) runs off the ${p.w}×${p.d} grid`;
    for (let x = b.x; x < b.x + b.w; x++)
      for (let y = b.y; y < b.y + b.d; y++) {
        const other = taken.get(y * p.w + x);
        if (other !== undefined) return `bins ${other + 1} and ${i + 1} overlap`;
        taken.set(y * p.w + x, i);
      }
  }
  return null;
}

/** A plan's generated bins as files with counts, in the order first placed (add-ons are their own files). */
export function planBins(p: GridPlan): { path: string; qty: number; role: NonNullable<PlanBin["role"]> }[] {
  const out = new Map<string, { path: string; qty: number; role: NonNullable<PlanBin["role"]> }>();
  for (const b of p.bins) {
    if (b.file) continue;
    const path = binPath({ w: b.w, d: b.d, h: p.h, divx: b.divx ?? 1, divy: b.divy ?? 1, scoop: p.scoop ?? true, tabs: p.tabs ?? true, lip: p.lip ?? true, holes: p.holes ?? "refined" });
    const role = b.role ?? "body", k = `${role} ${path}`;
    const was = out.get(k);
    if (was) was.qty++;
    else out.set(k, { path, qty: 1, role });
  }
  return [...out.values()];
}

/** Cells no bin covers. */
export const planEmpty = (p: GridPlan) => p.w * p.d - p.bins.reduce((a, b) => a + b.w * b.d, 0);
