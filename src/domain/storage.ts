import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Sql } from "../db/index.ts";

/**
 * How much printer data costs to keep (PARSEC-T-24.5): the printer tables in Postgres, the WAL, and the raw message
 * archive on disk, per printer per day. It sizes hosted Parsec's disks (docs/saas-plan/02-hosting.md). Admins read it
 * in Diagnostics → Storage; `parsec storage` prints it.
 */

const TABLES = ["printer_samples", "printer_status", "printer_log", "printer_jobs", "printer_files", "printer_commands", "diag_events"] as const;

export interface StorageReport {
  at: string;
  database: { bytes: number };
  /** Printer-days seen in printer_samples: one per printer per UTC day it reported. */
  printerDays: number;
  tables: { name: string; bytes: number; rows: number; perPrinterDay: number | null }[];
  /** Bytes in pg_wal now, or null when the database user may not look (needs pg_monitor). */
  walBytes: number | null;
  /** The raw message archive: per printer, finished days (gzipped) and today so far (not yet gzipped). */
  raw: { printerId: number; days: number; gzBytes: number; perDay: number | null; todayBytes: number }[];
}

export async function storageReport(sql: Sql, historyDir: string): Promise<StorageReport> {
  const [db] = await sql<{ bytes: number }[]>`select pg_database_size(current_database())::bigint as bytes`;
  const [pd] = await sql<{ n: number }[]>`select count(*)::int as n from (select distinct printer_id, (at at time zone 'utc')::date from printer_samples) d`;
  const printerDays = pd.n;
  const sizes = await sql<{ name: string; bytes: number; rows: number }[]>`
    select c.relname as name, pg_total_relation_size(c.oid)::bigint as bytes, coalesce(s.n_live_tup, 0)::bigint as rows
    from pg_class c left join pg_stat_user_tables s on s.relid = c.oid
    where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace and c.relname = any(${TABLES as unknown as string[]})
    order by bytes desc`;
  let walBytes: number | null;
  try {
    const [w] = await sql<{ bytes: number | null }[]>`select sum(size)::bigint as bytes from pg_ls_waldir()`;
    walBytes = w.bytes ?? 0;
  } catch {
    walBytes = null;
  }
  return {
    at: new Date().toISOString(),
    database: { bytes: db.bytes },
    printerDays,
    tables: sizes.map((t) => ({ ...t, perPrinterDay: printerDays ? Math.round(t.bytes / printerDays) : null })),
    walBytes,
    raw: rawArchive(historyDir),
  };
}

/** Sizes of each printer's raw/ folder: <day>.ndjson.gz for finished days, <today>.ndjson while it's written. */
export function rawArchive(historyDir: string, today = new Date().toISOString().slice(0, 10)): StorageReport["raw"] {
  let printers: string[];
  try {
    printers = readdirSync(historyDir).filter((d) => /^\d+$/.test(d));
  } catch {
    return [];
  }
  return printers
    .map((id) => {
      let days = 0, gzBytes = 0, todayBytes = 0;
      let names: string[] = [];
      try {
        names = readdirSync(join(historyDir, id, "raw"));
      } catch {
        /* no raw folder yet */
      }
      // The first day is usually partial (watching started mid-day): count it in the total but not the average.
      const gz = names.filter((n) => /^\d{4}-\d{2}-\d{2}\.ndjson\.gz$/.test(n)).sort();
      for (const [i, n] of gz.entries()) {
        const size = statSync(join(historyDir, id, "raw", n)).size;
        gzBytes += size;
        if (i > 0) days++;
      }
      const firstSize = gz.length ? statSync(join(historyDir, id, "raw", gz[0])).size : 0;
      for (const n of names) if (n === `${today}.ndjson`) todayBytes = statSync(join(historyDir, id, "raw", n)).size;
      return { printerId: Number(id), days: gz.length, gzBytes, perDay: days ? Math.round((gzBytes - firstSize) / days) : null, todayBytes };
    })
    .sort((a, b) => a.printerId - b.printerId);
}
