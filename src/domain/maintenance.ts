import type { Sql } from "../db/index.ts";

/**
 * Maintenance mode (PARSEC-T-36.4): everyone can look, only people with admin.system change anything. Read on every
 * change, so it's kept for a few seconds; turning it on or off clears that.
 */
export interface MaintenanceState {
  on: boolean;
  message: string;
  since: Date | null;
}

let cached: { at: number; state: MaintenanceState } | null = null;

export async function maintenanceState(sql: Sql): Promise<MaintenanceState> {
  if (cached && Date.now() - cached.at < 5_000) return cached.state;
  const [r] = await sql<MaintenanceState[]>`select maintenance_on as on, maintenance_message as message, maintenance_since as since from site_settings limit 1`;
  const state = r ?? { on: false, message: "", since: null };
  cached = { at: Date.now(), state };
  return state;
}

export async function setMaintenance(sql: Sql, on: boolean, message: string) {
  await sql`update site_settings set maintenance_on = ${on}, maintenance_message = ${message.trim()}, maintenance_since = case when ${on} then coalesce(case when maintenance_on then maintenance_since end, now()) end`;
  cached = null;
  return maintenanceState(sql);
}
