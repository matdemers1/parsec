import type { Sql } from "../db/index.ts";

/** Project settings (PARSEC-REQ-001), per project. Saved keys beat these defaults; changing one recomputes everything derived. */
export interface Settings {
  scale: number;
  nozzle: number;
  /** Planner: how many booklet pages (or steps) ahead a plate may pull same-colour pieces from. */
  lookaheadPages: number;
  /** Planner: stop filling a plate once its pieces add up to this many hours. */
  targetPlateHours: number;
  /** Planner: gap between pieces and from the bed edge, in mm. */
  spacingMm: number;
  /** ETA: share of wall-clock time a printer is actually printing, until done timestamps say otherwise. */
  utilisation: number;
  /** Planner: pack plates by bounding boxes, or nest parts by their outlines (PARSEC-T-8.4). */
  nesting: "box" | "outline";
  /**
   * Planner: print in colour runs (PARSEC-T-7.5). A printer keeps the filament it has loaded until about a spool has gone
   * through it, taking that colour's pieces from anywhere in the build; off, plates follow build order.
   */
  colourRuns: boolean;
  /** Planner: grams on a spool, the length of a colour run. */
  spoolGrams: number;
  /**
   * Planner: print like parts together. A part's pieces print all at once, wherever the build needs them, starting when
   * the build first needs that part; a plate's spare room takes the next parts of its filament from anywhere in the
   * build (the look-ahead doesn't apply). Off, plates mix whatever the next pages need.
   */
  likeParts: boolean;
  /**
   * Planner, with like parts together: a part with at least this many pieces to print gets plates to itself; smaller
   * parts share plates. 1: one part per plate, always. 0: off (every part may share its last plate).
   */
  soloMin: number;
  /** After a plate comes off the bed, ask how it went and offer to print failed pieces again (PARSEC: print check-in). */
  checkIn: boolean;
  /** The owner's first name at the top of the public page. */
  showName: boolean;
}

/** Settings that change nothing the planner reads: saving only these doesn't re-plan. */
export const UNPLANNED_SETTINGS: (keyof Settings)[] = ["checkIn", "showName"];

export type Preset = "strength" | "standard";

export interface Bed {
  x: number;
  y: number;
  z: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A printer a project prints on (PARSEC-REQ-021): a row in `printers`, made from a Bambu Studio profile. */
export interface PrinterProfile {
  id: number;
  /** Short label for plate names and filenames: 'x1c' -> parsec-X1C-0042-black.3mf. */
  code: string;
  name: string;
  /** Key in seed/printer-library.json; picks the 3MF template. */
  model: string;
  bed: Bed;
  /** Areas Bambu Studio won't print on (e.g. the X1C's front-left purge corner). */
  exclude: Rect[];
  nozzle: number;
  /** What the nozzle is made of (PARSEC-T-22.3): stainless_steel, hardened_steel, tungsten_carbide; null if not known. */
  nozzleType?: string | null;
  /** Paused for this project (PARSEC-T-13.2): it keeps its plates, but new ones are planned onto the others. */
  paused?: boolean;
  /** The filament it sticks to for this project until that colour is finished (focus.ts); null for none. */
  focus?: string | null;
}

/** A stretch of the bed from left to right, x from-to in mm. */
export type Span = [number, number];

/**
 * On two-nozzle printers each nozzle misses a strip at one side of the bed: what the left and the right one reach, from
 * Bambu Studio 02.09's extruder_printable_area (PARSEC-T-22.6). One-nozzle printers reach the whole bed.
 */
const NOZZLE_REACH: Record<string, [Span, Span]> = {
  h2d: [[0, 325], [25, 350]],
  "h2d-pro": [[0, 325], [25, 350]],
  h2c: [[0, 325], [25, 330]],
  x2d: [[0, 256], [20.5, 256]],
};

type Reaches = { model: string; bed: { x: number; y: number } };

/** Where every nozzle reaches. */
function bothReach(p: Reaches): Span {
  const [l, r] = NOZZLE_REACH[p.model] ?? [[0, p.bed.x], [0, p.bed.x]];
  return [Math.max(l[0], r[0]), Math.min(l[1], r[1])];
}

/**
 * Where a plate's pieces may go, left to right: all of them inside any one of these. One filament prints from one nozzle,
 * and Bambu Studio picks one that reaches every piece ("Auto For Flush"), or refuses the plate when neither does.
 * Several filaments may each print from either nozzle, so their pieces stay where both reach. The widest comes first.
 */
export function reachOf(p: Reaches, filaments = 1): Span[] {
  if (filaments > 1) return [bothReach(p)];
  return NOZZLE_REACH[p.model] ?? [[0, p.bed.x]];
}

/** Whether this model has two nozzles, each with its own reach. */
export const twoNozzles = (model: string): boolean => model in NOZZLE_REACH;

/** What the left (1) or right (2) nozzle reaches; the whole bed on a one-nozzle printer. */
export const nozzleReach = (p: Reaches, nozzle: 1 | 2): Span => NOZZLE_REACH[p.model]?.[nozzle - 1] ?? [0, p.bed.x];

/** The bed as far as one piece of this many filaments can use it: what decides whether it fits. */
export function fitBed<B extends { x: number; y: number }>(p: { model: string; bed: B }, filaments = 1): B {
  const [[from, to]] = reachOf(p, filaments);
  return { ...p.bed, x: to - from };
}

/** The parts of the bed outside a span, to keep free while packing into it. */
export function outside([from, to]: Span, bed: { x: number; y: number }): Rect[] {
  return [
    ...(from > 0 ? [{ x: 0, y: 0, w: from, h: bed.y }] : []),
    ...(to < bed.x ? [{ x: to, y: 0, w: bed.x - to, h: bed.y }] : []),
  ];
}

/**
 * Where to centre something, best first, and the span it must stay in there: the middle of the bed or of what every
 * nozzle reaches, so it prints from either, then the middle of what one of them reaches.
 */
export function centres(reach: Span[], bed: { x: number }): { x: number; span: Span }[] {
  const all: Span = [Math.max(...reach.map((r) => r[0])), Math.min(...reach.map((r) => r[1]))];
  const mid = (s: Span) => (s[0] + s[1]) / 2;
  return [{ x: bed.x / 2, span: all }, ...[all, ...reach].map((span) => ({ x: mid(span), span }))];
}

/** Where the centre of a lone piece `w` mm wide goes, left to right, with a little room at its sides if there is any. */
export function centreX(reach: Span[], bed: { x: number }, w: number): number {
  const at = centres(reach, bed);
  const fits = (room: number) => at.find(({ x, span }) => x - w / 2 >= span[0] + room && x + w / 2 <= span[1] - room);
  return (fits(5) ?? fits(0) ?? at[at.length - 1]).x;
}

/** Room kept for the prime tower on a multi-colour plate: Bambu's tower is 60 mm wide, plus its brim and some depth. */
export const TOWER_ROOM = 70;

/**
 * Where a multi-colour plate's prime tower goes (PARSEC-T-22.6): the back-left corner, inside what every nozzle reaches.
 * The planner keeps this square free of pieces and the plate 3MF puts the tower in it (wipe_tower_x/y, its front-left
 * corner, 5 mm in). Bambu's own default (15, 220) is out of the right nozzle's reach on an H2D.
 */
export function towerSpot(p: { model: string; bed: { x: number; y: number } }): Rect {
  const [x0] = bothReach(p);
  return { x: x0 + 5, y: Math.max(0, p.bed.y - TOWER_ROOM - 5), w: TOWER_ROOM, h: TOWER_ROOM };
}

/**
 * The key a part's slices are kept under for a printer (part_slices.model): its model for a 0.4 nozzle, as every slice
 * before PARSEC-T-22.3 was, else model@nozzle ('x1c@0.6'). Printers of one model and nozzle share their slices.
 */
export const sliceKey = (p: { model: string; nozzle: number }) => (p.nozzle === 0.4 ? p.model : `${p.model}@${p.nozzle}`);
export function parseSliceKey(key: string): { model: string; nozzle: number } {
  const [model, n] = key.split("@");
  return { model, nozzle: n ? Number(n) : 0.4 };
}

export const DEFAULT_SETTINGS: Settings = {
  scale: 2.5,
  nozzle: 0.4,
  lookaheadPages: 40,
  targetPlateHours: 14,
  spacingMm: 4,
  utilisation: 0.6,
  nesting: "box",
  // The v1 build follows its booklet; new projects turn colour runs on (projects.ts).
  colourRuns: false,
  spoolGrams: 1000,
  likeParts: false,
  soloMin: 0,
  checkIn: true,
  showName: false,
};

export function withDefaults(saved: Record<string, unknown>): Settings {
  const s: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const [k, v] of Object.entries(saved)) if (k in DEFAULT_SETTINGS) s[k] = v;
  return s as unknown as Settings;
}

export async function getSettings(sql: Sql, projectId: number): Promise<Settings> {
  const [row] = await sql<{ settings: Record<string, unknown> }[]>`select settings from projects where id = ${projectId}`;
  return withDefaults(row?.settings ?? {});
}

export async function saveSettings(sql: Sql, projectId: number, patch: Partial<Settings>) {
  const clean = Object.fromEntries(Object.entries(patch).filter(([k, v]) => k in DEFAULT_SETTINGS && v !== undefined));
  await sql`update projects set settings = settings || ${sql.json(clean as never)} where id = ${projectId}`;
}

interface PrinterRow {
  id: number;
  code: string;
  name: string;
  model: string;
  bed_x: number;
  bed_y: number;
  bed_z: number;
  exclude: Rect[];
  nozzle: number;
  nozzle_type?: string | null;
  paused?: boolean;
  /** From project_printers: the colour it sticks to for that project. */
  focus?: string | null;
}

export const printerFromRow = (r: PrinterRow): PrinterProfile => ({
  id: r.id,
  code: r.code,
  name: r.name,
  model: r.model,
  bed: { x: r.bed_x, y: r.bed_y, z: r.bed_z },
  exclude: r.exclude,
  nozzle: r.nozzle,
  nozzleType: r.nozzle_type ?? null,
  focus: r.focus ?? null,
  ...(r.paused === undefined ? {} : { paused: r.paused }),
});

/** The printers a project prints on, in queue order, paused ones included (`paused` says which). */
export async function projectPrinters(sql: Sql, projectId: number): Promise<PrinterProfile[]> {
  return (await printersOf(sql, [projectId])).get(projectId) ?? [];
}

/** The same for several projects at once. */
export async function printersOf(sql: Sql, projectIds: number[]): Promise<Map<number, PrinterProfile[]>> {
  const rows = await sql<(PrinterRow & { for_project: number })[]>`
    select p.*, pp.paused, pp.focus_filament as focus, pp.project_id as for_project from printers p join project_printers pp on pp.printer_id = p.id
    where pp.project_id = any(${projectIds}::int[]) order by pp.position, p.id`;
  return new Map([...Map.groupBy(rows, (r) => r.for_project)].map(([id, l]) => [id, l.map(printerFromRow)]));
}
