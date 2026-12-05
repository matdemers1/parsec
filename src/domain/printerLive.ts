import type { Sql } from "../db/index.ts";
import type { PrinterLive } from "../shared/telemetry.ts";
import { familyPrefix, parseTelemetry } from "./telemetry.ts";
import { latestReports } from "./watcher.ts";

interface Row {
  id: number;
  code: string;
  name: string;
  model: string;
  serial: string | null;
  enabled: boolean | null;
  connected: boolean | null;
  error: string | null;
  report: Record<string, unknown> | null;
  report_at: Date | null;
}

/**
 * Your printers as they are right now (PARSEC-T-17.2): the watcher's newest report when it has one, the saved one
 * otherwise (after a restart, before the printer next talks). Only the printer's owner sees this.
 */
export async function printersLive(sql: Sql, userId: string, onlyId?: number): Promise<PrinterLive[]> {
  const rows = await sql<Row[]>`
    select p.id, p.code, p.name, p.model, l.serial, l.enabled, s.connected, s.error, s.report, s.report_at
    from printers p left join printer_lan l on l.printer_id = p.id left join printer_status s on s.printer_id = p.id
    where p.owner_id = ${userId} ${onlyId === undefined ? sql`` : sql`and p.id = ${onlyId}`}
    order by p.id`;
  return rows.map((r) => {
    const watched = !!r.enabled;
    const mem = latestReports.get(r.id);
    const report = watched ? (mem?.report ?? r.report) : null;
    const at = mem?.at ?? r.report_at;
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      model: r.model,
      watched,
      connected: watched && !!r.connected,
      error: watched ? r.error : null,
      updatedAt: watched && at ? at.toISOString() : null,
      telemetry: report ? parseTelemetry(report, familyPrefix(r.model, r.serial)) : null,
    };
  });
}

/** The raw merged report, for checking what a printer actually sends (owner only). */
export async function printerReport(sql: Sql, userId: string, id: number) {
  const [r] = await sql<{ report: Record<string, unknown> | null; report_at: Date | null }[]>`
    select s.report, s.report_at from printers p left join printer_status s on s.printer_id = p.id where p.id = ${id} and p.owner_id = ${userId}`;
  if (!r) return null;
  const mem = latestReports.get(id);
  return { at: (mem?.at ?? r.report_at)?.toISOString() ?? null, report: mem?.report ?? r.report };
}

/** The raw merged report and the printer's family prefix, for building commands (PARSEC-T-17.4). */
export async function printerForCommand(sql: Sql, userId: string, id: number) {
  const [r] = await sql<{ id: number; model: string; serial: string | null; enabled: boolean | null; report: Record<string, unknown> | null }[]>`
    select p.id, p.model, l.serial, l.enabled, s.report from printers p left join printer_lan l on l.printer_id = p.id left join printer_status s on s.printer_id = p.id
    where p.id = ${id} and p.owner_id = ${userId}`;
  if (!r) return null;
  const report = latestReports.get(id)?.report ?? r.report ?? {};
  const prefix = familyPrefix(r.model, r.serial);
  return { id: r.id, watched: !!r.enabled, prefix, report, telemetry: r.enabled && Object.keys(report).length ? parseTelemetry(report, prefix) : null };
}
