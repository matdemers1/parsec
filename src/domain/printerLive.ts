import type { Sql } from "../db/index.ts";
import type { PrinterLive } from "../shared/telemetry.ts";
import { familyPrefix, parseTelemetry } from "./telemetry.ts";
import { latestReports } from "./watcher.ts";
import { reachablePrinters, type PrinterAccess } from "./sharing.ts";
import type { ConnectionKind } from "./printers.ts";

interface Row {
  id: number;
  code: string;
  name: string;
  model: string;
  serial: string | null;
  connection: ConnectionKind;
  connected: boolean | null;
  error: string | null;
  report: Record<string, unknown> | null;
  report_at: Date | null;
  access: PrinterAccess;
  owner: string;
  /** What it prints is from a project this person can't see. */
  hidden: boolean;
}

/**
 * Your printers as they are right now (PARSEC-T-17.2): the watcher's newest report when it has one, the saved one
 * otherwise (after a restart, before the printer next talks). Only the printer's owner sees this.
 */
export async function printersLive(sql: Sql, userId: string, onlyId?: number): Promise<PrinterLive[]> {
  const rows = await sql<Row[]>`
    select p.id, p.code, p.name, p.model, p.connection, coalesce(l.serial, pc.serial, pr.serial) as serial, s.connected, s.error, s.report, s.report_at,
      case when p.owner_id = ${userId} then 'owner' else sh.access end as access,
      coalesce(nullif(o.display_name, ''), o.email) as owner,
      -- Someone else's project on a shared printer isn't named (PARSEC-P-19), and the job's file name would name it.
      p.owner_id <> ${userId} and exists (
        select 1 from plates pl join projects pj on pj.id = pl.project_id
        where pl.id = s.plate_id and not pj.public and not exists (select 1 from project_access m where m.project_id = pj.id and m.user_id = ${userId})
      ) as hidden
    from printers p left join printer_lan l on l.printer_id = p.id left join printer_cloud pc on pc.printer_id = p.id left join printer_relay pr on pr.printer_id = p.id left join printer_status s on s.printer_id = p.id
    join users o on o.id = p.owner_id join users me on me.id = ${userId}
    left join printer_access sh on sh.printer_id = p.id and sh.user_id = ${userId}
    where p.id in ${reachablePrinters(sql, userId)} ${onlyId === undefined ? sql`` : sql`and p.id = ${onlyId}`}
    order by (p.owner_id = ${userId}) desc, p.id`;
  return rows.map((r) => {
    const watched = r.connection !== "none";
    const mem = latestReports.get(r.id);
    const report = watched ? (mem?.report ?? r.report) : null;
    const at = mem?.at ?? r.report_at;
    const telemetry = report ? parseTelemetry(report, familyPrefix(r.model, r.serial)) : null;
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      model: r.model,
      watched,
      connection: r.connection,
      connected: watched && !!r.connected,
      error: watched ? r.error : null,
      updatedAt: watched && at ? at.toISOString() : null,
      telemetry: telemetry && r.hidden ? { ...telemetry, job: { ...telemetry.job, name: null } } : telemetry,
      // Shared printers (PARSEC-P-19): your access, and whose it is.
      access: r.access,
      owner: r.owner,
    };
  });
}

/** The raw merged report, for checking what a printer actually sends (owner only). */
export async function printerReport(sql: Sql, userId: string, id: number) {
  const [r] = await sql<{ report: Record<string, unknown> | null; report_at: Date | null }[]>`
    select s.report, s.report_at from printers p left join printer_status s on s.printer_id = p.id where p.id = ${id} and p.id in ${reachablePrinters(sql, userId, "control")}`;
  if (!r) return null;
  const mem = latestReports.get(id);
  return { at: (mem?.at ?? r.report_at)?.toISOString() ?? null, report: mem?.report ?? r.report };
}

/** The raw merged report and the printer's family prefix, for building commands (PARSEC-T-17.4). */
export async function printerForCommand(sql: Sql, userId: string, id: number) {
  const [r] = await sql<{ id: number; model: string; connection: ConnectionKind; serial: string | null; enabled: boolean | null; report: Record<string, unknown> | null }[]>`
    select p.id, p.model, p.connection, coalesce(l.serial, pr.serial) as serial, (l.enabled or (p.connection = 'relay' and pr.printer_id is not null)) as enabled, s.report
    from printers p left join printer_lan l on l.printer_id = p.id left join printer_relay pr on pr.printer_id = p.id left join printer_status s on s.printer_id = p.id
    where p.id = ${id} and p.id in ${reachablePrinters(sql, userId, "control")}`;
  if (!r) return null;
  const report = latestReports.get(id)?.report ?? r.report ?? {};
  const prefix = familyPrefix(r.model, r.serial);
  // `watched` here means a way commands and sends reach the printer: over the LAN, or through its relay (PARSEC-T-23.4).
  const watched = !!r.enabled && (r.connection === "lan" || r.connection === "relay");
  return { id: r.id, connection: r.connection, watched, prefix, report, telemetry: watched && Object.keys(report).length ? parseTelemetry(report, prefix) : null };
}
