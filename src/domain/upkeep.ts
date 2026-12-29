import type { Sql } from "../db/index.ts";

/**
 * Looking after printers (PARSEC-T-40.3): times blocked out for maintenance, which the plan keeps clear (dispatch rule
 * 12), and cleans, with the hours printed since the last one. Only a printer's owner changes them. (Not to be confused
 * with maintenance.ts, which is the whole server's maintenance mode.)
 */
export interface Block {
  id: number;
  printerId: number;
  from: Date;
  /** Null: until someone says it's back. */
  to: Date | null;
  note: string;
  /** The plates that stayed when the rest moved to other printers; null when they all wait for it. */
  stays: number[] | null;
}

/** Blocked-out times that aren't over, by printer. */
export async function blocksFor(sql: Sql, printerIds: number[]): Promise<Map<number, Block[]>> {
  const out = new Map<number, Block[]>();
  if (!printerIds.length) return out;
  const rows = await sql<Block[]>`
    select id, printer_id as "printerId", from_at as "from", to_at as "to", note, stays from printer_blocks
    where printer_id = any(${printerIds}::int[]) and (to_at is null or to_at > now()) order by from_at`;
  for (const r of rows) out.set(r.printerId, [...(out.get(r.printerId) ?? []), r]);
  return out;
}

/** Block a time out on some of your printers. Null when one isn't yours. */
export async function addBlocks(sql: Sql, userId: string, b: { printerIds: number[]; from: Date; to: Date | null; note: string }): Promise<Block[] | null> {
  const ids = [...new Set(b.printerIds)];
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from printers where id = any(${ids}::int[]) and owner_id = ${userId}`;
  if (n !== ids.length) return null;
  return await sql<Block[]>`
    insert into printer_blocks ${sql(ids.map((id) => ({ printer_id: id, from_at: b.from, to_at: b.to, note: b.note, created_by: userId })))}
    returning id, printer_id as "printerId", from_at as "from", to_at as "to", note, stays`;
}

/** Free a time again. Null when there's no such time; `moved` when its plates had gone to other printers. */
export async function removeBlock(sql: Sql, userId: string, printerId: number, id: number): Promise<{ moved: boolean } | null> {
  const [r] = await sql<{ moved: boolean }[]>`
    delete from printer_blocks b using printers p where b.id = ${id} and b.printer_id = ${printerId} and p.id = b.printer_id and p.owner_id = ${userId} returning b.stays is not null as moved`;
  return r ?? null;
}

export async function addClean(sql: Sql, userId: string, printerId: number, note = ""): Promise<number | null> {
  const [r] = await sql<{ id: number }[]>`
    insert into printer_cleans (printer_id, note, by_user) select id, ${note}, ${userId} from printers where id = ${printerId} and owner_id = ${userId} returning id`;
  return r?.id ?? null;
}

export async function removeClean(sql: Sql, userId: string, printerId: number, id: number): Promise<boolean> {
  const r = await sql`delete from printer_cleans c using printers p where c.id = ${id} and c.printer_id = ${printerId} and p.id = c.printer_id and p.owner_id = ${userId}`;
  return r.count > 0;
}

export interface Cleaned {
  at: Date;
  /** Hours printed since. */
  hours: number;
}

/**
 * The last clean of each printer and the hours printed since: every job the watcher saw, and every plate checked off
 * that no job stands for (a printer that isn't watched). A printer nobody has marked cleaned isn't in it.
 */
export async function cleanedFor(sql: Sql, printerIds: number[]): Promise<Map<number, Cleaned>> {
  if (!printerIds.length) return new Map();
  const rows = await sql<{ id: number; at: Date; hours: number }[]>`
    with last as (select printer_id, max(at) as at from printer_cleans where printer_id = any(${printerIds}::int[]) group by printer_id)
    select l.printer_id as id, l.at,
      ((select coalesce(sum(extract(epoch from coalesce(j.ended_at, now()) - greatest(j.started_at, l.at))), 0) from printer_jobs j
          where j.printer_id = l.printer_id and coalesce(j.ended_at, now()) > l.at)
        + (select coalesce(sum(p.seconds), 0) from plates p where p.printer_id = l.printer_id and p.status = 'done' and p.done_at > l.at
            and not exists (select 1 from printer_jobs j where j.plate_id = p.id)))::float / 3600 as hours
    from last l`;
  return new Map(rows.map((r) => [r.id, { at: r.at, hours: r.hours }]));
}
