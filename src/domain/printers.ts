import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Sql } from "../db/index.ts";
import { encryptSecret } from "../auth/totp.ts";
import { Forbidden, NotFound } from "./projects.ts";
import { isLanHost } from "./watcher.ts";
import { printerFromRow, type Bed, type PrinterProfile, type Rect } from "./settings.ts";

/**
 * Printers as data (PARSEC-REQ-021). seed/printer-library.json is every Bambu printer Bambu Studio ships a 0.4
 * nozzle profile for (tools/profiles/flatten.py); a user adds one of those as their printer, and a project prints on
 * some of its owner's printers.
 */

export interface LibraryPrinter {
  key: string;
  model: string;
  name: string;
  bed: Bed;
  exclude: Rect[];
  nozzle: number;
  extruders: number;
  presets: { machine: string; strength: string; standard: string; filament: string };
}

let library: LibraryPrinter[] | null = null;
export function printerLibrary(seedDir: string): LibraryPrinter[] {
  library ??= (JSON.parse(readFileSync(join(seedDir, "printer-library.json"), "utf8")) as { printers: LibraryPrinter[] }).printers;
  return library;
}

export async function userPrinters(sql: Sql, userId: string): Promise<(PrinterProfile & { projects: string[] })[]> {
  const rows = await sql<(Parameters<typeof printerFromRow>[0] & { projects: string[] })[]>`
    select p.*, coalesce(array_agg(pr.name || case when pp.paused then ' (paused)' else '' end order by pr.id) filter (where pr.id is not null), '{}') as projects
    from printers p left join project_printers pp on pp.printer_id = p.id left join projects pr on pr.id = pp.project_id
    where p.owner_id = ${userId} group by p.id order by p.id`;
  return rows.map((r) => ({ ...printerFromRow(r), projects: r.projects }));
}

/** Add a printer from the library. The code defaults to the model key, numbered if the user already has one. */
export async function addPrinter(sql: Sql, seedDir: string, userId: string, input: { model: string; name?: string }): Promise<PrinterProfile> {
  const lib = printerLibrary(seedDir).find((p) => p.key === input.model);
  if (!lib) throw new NotFound(`no printer model ${input.model}`);
  const taken = new Set((await sql<{ code: string }[]>`select code from printers where owner_id = ${userId}`).map((r) => r.code));
  let code = lib.key.slice(0, 16);
  for (let i = 2; taken.has(code); i++) code = `${lib.key.slice(0, 13)}-${i}`;
  const [row] = await sql<Parameters<typeof printerFromRow>[0][]>`
    insert into printers (owner_id, code, name, model, bed_x, bed_y, bed_z, exclude, nozzle)
    values (${userId}, ${code}, ${input.name?.trim() || lib.name}, ${lib.key}, ${lib.bed.x}, ${lib.bed.y}, ${lib.bed.z}, ${sql.json(lib.exclude as never)}, ${lib.nozzle})
    returning *`;
  return printerFromRow(row);
}

export async function renamePrinter(sql: Sql, userId: string, id: number, name: string) {
  const r = await sql`update printers set name = ${name.trim()} where id = ${id} and owner_id = ${userId}`;
  if (r.count === 0) throw new NotFound("no such printer");
}

/** Remove a printer that no project prints on and no plate ever used. */
export async function removePrinter(sql: Sql, userId: string, id: number) {
  const [p] = await sql`select 1 from printers where id = ${id} and owner_id = ${userId}`;
  if (!p) throw new NotFound("no such printer");
  const [used] = await sql`select 1 from plates where printer_id = ${id} limit 1`;
  if (used) throw new Forbidden("plates have been planned on this printer; take it off its projects instead");
  await sql`delete from printers where id = ${id}`;
}

/** A printer's LAN settings for watching it (PARSEC-T-9.2), without the access code, plus what it last said. */
export async function printerLan(sql: Sql, userId: string, id: number) {
  const [p] = await sql`select 1 from printers where id = ${id} and owner_id = ${userId}`;
  if (!p) throw new NotFound("no such printer");
  const [lan] = await sql<{ host: string; serial: string; enabled: boolean; cert_sha256: string | null }[]>`select host, serial, enabled, cert_sha256 from printer_lan where printer_id = ${id}`;
  const [status] = await sql<{ connected: boolean; error: string | null; state: string | null; job: string | null; percent: number | null; updated_at: Date }[]>`
    select connected, error, state, job, percent, updated_at from printer_status where printer_id = ${id}`;
  return { lan: lan ? { host: lan.host, serial: lan.serial, enabled: lan.enabled, pinned: !!lan.cert_sha256, hasCode: true } : null, status: status ?? null };
}

/**
 * Save LAN settings. The access code is sealed before it's stored and never sent back; leave it out to keep the one
 * stored. A new host or code forgets the pinned certificate, so the next connection pins afresh.
 */
export async function savePrinterLan(sql: Sql, secretKey: string, userId: string, id: number, input: { host: string; serial: string; accessCode?: string; enabled: boolean }) {
  const [p] = await sql`select 1 from printers where id = ${id} and owner_id = ${userId}`;
  if (!p) throw new NotFound("no such printer");
  if (!isLanHost(input.host)) throw new Forbidden("the printer's address must be on your local network (e.g. 192.168.1.40 or x1c.local)");
  const [cur] = await sql<{ host: string }[]>`select host from printer_lan where printer_id = ${id}`;
  if (!cur && !input.accessCode) throw new Forbidden("the access code is needed the first time");
  const sealed = input.accessCode ? encryptSecret(input.accessCode, secretKey) : null;
  if (!cur) {
    await sql`insert into printer_lan (printer_id, host, serial, access_code, enabled) values (${id}, ${input.host}, ${input.serial}, ${sealed!}, ${input.enabled})`;
    return;
  }
  const fresh = cur.host !== input.host || sealed !== null;
  await sql`
    update printer_lan set host = ${input.host}, serial = ${input.serial}, enabled = ${input.enabled}, access_code = coalesce(${sealed}, access_code),
      cert_sha256 = ${fresh ? null : sql`cert_sha256`}, updated_at = now()
    where printer_id = ${id}`;
}

export async function deletePrinterLan(sql: Sql, userId: string, id: number) {
  const [p] = await sql`select 1 from printers where id = ${id} and owner_id = ${userId}`;
  if (!p) throw new NotFound("no such printer");
  await sql`delete from printer_lan where printer_id = ${id}`;
  await sql`delete from printer_status where printer_id = ${id}`;
}
