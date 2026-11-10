export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers: { ...(init?.json !== undefined ? { "Content-Type": "application/json" } : {}), ...init?.headers },
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (body as { error?: string }).error ?? res.statusText);
  return body as T;
}

export type Printer = "x1c" | "h2s";
export type Preset = "strength" | "standard";

export interface Filament {
  code: string;
  name: string;
  hex: string;
}

export interface Plate {
  id: number;
  printer: Printer;
  seq: number;
  status: "queued" | "printing" | "done";
  preset: Preset;
  filament: Filament;
  legoColours: string[];
  grams: number;
  hours: number;
  minPage: number;
  pieces: number;
  failCount: number;
  startedAt: string | null;
  doneAt: string | null;
  items: { elem: string; count: number }[];
  layout?: { elem: string; x: number; y: number; w: number; d: number; h: number; rot: 0 | 90 }[];
}

export interface Queue {
  printing: Plate[];
  queued: Plate[];
  recent: Plate[];
}

export interface Bed {
  name: string;
  x: number;
  y: number;
  z: number;
}

export interface Settings {
  scale: number;
  nozzle: number;
  beds: Record<Printer, Bed>;
  lookaheadPages: number;
  targetPlateHours: number;
  spacingMm: number;
  utilisation: number;
}

export interface Overview {
  settings: Settings;
  totals: {
    parts: number;
    pieces: number;
    printablePieces: number;
    grams: Record<Preset | "mix", number>;
    seconds: Record<Preset | "mix", number>;
    split: { parts: number; pieces: number };
    h2sOnly: { parts: number; pieces: number };
  };
  progress: { pieces: number; of: number; printable: number; percent: number; gramsDone: number; gramsTotal: number };
  eta: { days: number; date: string; utilisation: number; learned: boolean; remainingPrinterHours: number };
  printers: Record<Printer, { name: string; queued: Agg; printing: Agg; done: Agg }>;
  swaps: Record<Printer, number>;
  byColour: { colour: string; hex: string; pieces: number; done: number; grams: number; gramsDone: number; filament: Filament | null }[];
  needsSplit: { elem: string; colour: string; qty: number; size: number[] }[];
}
interface Agg {
  n: number;
  seconds: number;
  grams: number;
}

export interface Part {
  elem: string;
  n: number;
  colour: string;
  hex: string;
  qty: number;
  page: number;
  steps: string;
  confidence: string;
  size: number[];
  preset: Preset;
  presetAuto: Preset;
  presetRule: string;
  presetOverridden: boolean;
  printers: Printer[];
  needsSplit: boolean;
  grams: number;
  hours: number;
  estSource: string;
  printed: number;
  planned: number;
}

export interface Session {
  authenticated: boolean;
  user?: { email: string; displayName: string };
  totpEnrolled?: boolean;
  d3AuthLinked?: boolean;
  oidcAvailable: boolean;
}

export interface ColourReport {
  mapping: { lego: string; legoHex: string; autoCode: string; code: string; confirmed: boolean; kg: number; pieces: number }[];
  filaments: Filament[];
  used: { code: string; kg: number; colours: string[]; spools: number }[];
  confirmed: boolean;
}

export interface StockRow {
  code: string;
  name: string;
  hex: string;
  tracked: boolean;
  onHand: number;
  usedSinceCount: number;
  needNext: number;
  nextPlates: number;
  needAll: number;
  short: boolean;
}

export interface Post {
  id: number;
  at: string;
  title: string;
  body: string;
  photos: { file: string; thumb: string; w: number; h: number }[];
}

export interface StepsReport {
  total: number;
  glued: number;
  dryfit: number;
  buildableTo: number;
  blockedAtPage: number | null;
  steps: { step: number; page: number; x: number | null; y: number | null; dryfitAt: string | null; gluedAt: string | null }[];
}
