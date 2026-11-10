import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Sql } from "../db/index.ts";
import { Forbidden, NotFound } from "./projects.ts";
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
    select p.*, coalesce(array_agg(pr.name order by pr.id) filter (where pr.id is not null), '{}') as projects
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
