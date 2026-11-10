import type { Sql } from "../db/index.ts";

/** Project settings (PARSEC-REQ-001). Saved keys beat these defaults; changing one recomputes everything derived. */
export interface Settings {
  scale: number;
  nozzle: number;
  beds: Record<Printer, Bed>;
  /** Planner: how many booklet pages ahead a plate may pull same-colour pieces from. */
  lookaheadPages: number;
  /** Planner: stop filling a plate once its pieces add up to this many hours. */
  targetPlateHours: number;
  /** Planner: gap between pieces and from the bed edge, in mm. */
  spacingMm: number;
  /** ETA: share of wall-clock time a printer is actually printing, until done timestamps say otherwise. */
  utilisation: number;
}

export type Printer = "x1c" | "h2s";
export type Preset = "strength" | "standard";
export const PRINTERS: Printer[] = ["x1c", "h2s"];

export interface Bed {
  name: string;
  x: number;
  y: number;
  z: number;
}

export const DEFAULT_SETTINGS: Settings = {
  scale: 2.5,
  nozzle: 0.4,
  beds: {
    x1c: { name: "X1 Carbon", x: 256, y: 256, z: 250 }, // 250: the X1C profile's printable_height
    h2s: { name: "H2S", x: 340, y: 320, z: 340 },
  },
  lookaheadPages: 40,
  targetPlateHours: 14,
  spacingMm: 4,
  utilisation: 0.6,
};

export async function getSettings(sql: Sql): Promise<Settings> {
  const rows = await sql<{ key: string; value: unknown }[]>`select key, value from settings`;
  const s: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of rows) if (r.key in DEFAULT_SETTINGS) s[r.key] = r.value;
  return s as unknown as Settings;
}

export async function saveSettings(sql: Sql, patch: Partial<Settings>) {
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in DEFAULT_SETTINGS) || value === undefined) continue;
    await sql`insert into settings (key, value) values (${key}, ${sql.json(value as never)})
      on conflict (key) do update set value = excluded.value, updated_at = now()`;
  }
}
