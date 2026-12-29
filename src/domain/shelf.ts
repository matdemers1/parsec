import type { Sql } from "../db/index.ts";
import { builtInBox } from "./barcodes.ts";
import { materialMaker, materialName } from "./materials.ts";
import { stockReport, WARN_PLATES } from "./stock.ts";
import { listProjects } from "./projects.ts";
import { health, settleFinish, timelines } from "./workspace.ts";
import { BRAND } from "../brand.ts";
import { buyPlan, kindOf, lineOf, type ShelfFilament, type SpoolOrder, type SpoolStatus } from "../shared/shelf.ts";

/**
 * The filament shelf (PARSEC-P-14, PARSEC-T-14.1): one set of spools per user, shared by every project they own.
 * A spool's grams left are its last weigh-in minus what finished plates took from it since; undoing a plate deletes its
 * charges, so nothing is ever decremented in place.
 */

export type { SpoolStatus };

export interface Spool {
  id: number;
  code: string;
  name: string;
  hex: string;
  material: string;
  /** At the last weigh-in, or new. */
  grams: number;
  weighedAt: Date;
  left: number;
  status: SpoolStatus;
  note: string;
  addedAt: Date;
  emptiedAt: Date | null;
  /** Plates charged to it, ever: a spool with none can be removed outright. */
  plates: number;
}

export interface ShelfRow {
  code: string;
  name: string;
  hex: string;
  material: string;
  onHand: number;
  /** Spools not yet empty. */
  spools: number;
  /** Every project's next WARN_PLATES plates of it, and all their queued and printing plates (archived projects left out). */
  needNext: number;
  needAll: number;
  /** All the projects' next plates together need more than the shelf has: time to buy. */
  short: boolean;
  /** Grams finished plates took when the shelf had none of it left. */
  unassigned: number;
  /** `next`: grams its next WARN_PLATES plates of this filament need. */
  projects: { id: number; slug: string; name: string; needAll: number; next: number }[];
}

/** Whose shelf a project prints from: its first owner. */
export async function shelfOwner(sql: Sql, projectId: number): Promise<string | null> {
  const [r] = await sql<{ user_id: string }[]>`
    select user_id from project_members where project_id = ${projectId} and role = 'owner' order by created_at, user_id limit 1`;
  return r?.user_id ?? null;
}

export async function listSpools(sql: Sql, ownerId: string): Promise<Spool[]> {
  return sql<Spool[]>`
    select s.id, s.code, f.name, f.hex, f.material, s.grams, s.weighed_at as "weighedAt",
      s.grams - coalesce((select sum(c.grams) from spool_charges c where c.spool_id = s.id and c.at >= s.weighed_at), 0) as left,
      s.status, s.note, s.added_at as "addedAt", s.emptied_at as "emptiedAt",
      (select count(distinct c.plate_id)::int from spool_charges c where c.spool_id = s.id) as plates
    from spools s join filaments f on f.code = s.code
    where s.owner_id = ${ownerId}
    order by f.material, f.name, s.status = 'empty', s.status <> 'open', s.added_at, s.id`;
}

/**
 * A plate's filaments with the grams of each (PARSEC-T-22.5), for `cross join lateral`: its one filament on most plates;
 * on a multi-colour plate each slot, its grams split evenly until its parts are sliced.
 */
export const PLATE_USE = (sql: Sql) => sql`(
  select u.code, u.grams from unnest(
    coalesce(p.filaments, array[p.filament_code]),
    coalesce(p.filament_grams, array_fill((p.grams / coalesce(cardinality(p.filaments), 1))::float8, array[coalesce(cardinality(p.filaments), 1)]))
  ) as u(code, grams)) u`;

/**
 * Queued and printing plates of every project the user owns, front of each queue first: a row per filament. Archived
 * projects are on hold: they need nothing bought, and don't hold the shelf back from the others.
 */
async function upcoming(sql: Sql, ownerId: string) {
  return sql<{ code: string; grams: number; project_id: number; slug: string; name: string }[]>`
    select u.code, u.grams, p.project_id, pr.slug, pr.name from plates p join projects pr on pr.id = p.project_id cross join lateral ${PLATE_USE(sql)}
    where p.status in ('printing', 'queued') and pr.archived_at is null
      and p.project_id in (select project_id from project_members where user_id = ${ownerId} and role = 'owner')
    order by case p.status when 'printing' then 0 else 1 end, p.position`;
}

export async function shelfReport(sql: Sql, ownerId: string): Promise<ShelfRow[]> {
  const [spools, up, lost] = await Promise.all([
    listSpools(sql, ownerId),
    upcoming(sql, ownerId),
    sql<{ code: string; grams: number }[]>`
      select code, sum(grams)::float as grams from spool_charges where owner_id = ${ownerId} and spool_id is null group by code`,
  ]);
  const unassigned = new Map(lost.map((r) => [r.code, r.grams]));
  const codes = [...new Set([...spools.map((s) => s.code), ...up.map((u) => u.code), ...unassigned.keys()])];
  const fil = new Map(
    (await sql<{ code: string; name: string; hex: string; material: string }[]>`select code, name, hex, material from filaments where code in ${sql(codes.length ? codes : [""])}`).map((f) => [f.code, f]),
  );
  return codes
    .filter((c) => fil.has(c))
    .map((code) => {
      const f = fil.get(code)!;
      const mine = spools.filter((s) => s.code === code && s.status !== "empty");
      const onHand = mine.reduce((a, s) => a + Math.max(0, s.left), 0);
      const plates = up.filter((u) => u.code === code);
      // Each project's next few plates: the printers work through them side by side.
      const byProject = new Map<number, { id: number; slug: string; name: string; needAll: number; next: number; n: number }>();
      for (const u of plates) {
        const p = byProject.get(u.project_id) ?? { id: u.project_id, slug: u.slug, name: u.name, needAll: 0, next: 0, n: 0 };
        byProject.set(u.project_id, p);
        p.needAll += u.grams;
        if (p.n++ < WARN_PLATES) p.next += u.grams;
      }
      const needNext = [...byProject.values()].reduce((a, p) => a + p.next, 0);
      return {
        ...f,
        onHand,
        spools: mine.length,
        needNext,
        needAll: plates.reduce((a, u) => a + u.grams, 0),
        short: needNext > onHand,
        unassigned: unassigned.get(code) ?? 0,
        projects: [...byProject.values()].map(({ id, slug, name, needAll, next }) => ({ id, slug, name, needAll, next })),
      };
    })
    .sort((a, b) => a.material.localeCompare(b.material) || a.name.localeCompare(b.name));
}

/**
 * The Filament page (PARSEC-P-43): the shelf with who makes each colour and what kind it is, and when its plates need
 * it. Dates are the ones the printers are planned to, with every spool at hand; a plate no printer has a time for
 * (its project paused there, say) counts but has no date.
 */
export async function filamentShelf(sql: Sql, ownerId: string): Promise<ShelfFilament[]> {
  const rows = await shelfReport(sql, ownerId);
  if (!rows.length) return [];
  const facts = new Map(
    (await sql<{ code: string; maker: string | null; custom: boolean }[]>`select code, maker, owner_id is not null as custom from filaments where code in ${sql(rows.map((r) => r.code))}`).map((f) => [f.code, f]),
  );
  const uses = await sql<{ id: number; code: string; grams: number; status: string; project_id: number }[]>`
    select p.id, u.code, u.grams, p.status, p.project_id from plates p join projects pr on pr.id = p.project_id cross join lateral ${PLATE_USE(sql)}
    where p.status in ('printing', 'queued') and pr.archived_at is null
      and p.project_id in (select project_id from project_members where user_id = ${ownerId} and role = 'owner')`;
  const now = Date.now();
  const at = uses.length ? await plateTimes(sql, ownerId) : new Map<number, number>();
  return rows.map((r) => {
    const f = facts.get(r.code)!;
    const full = materialName(r.material);
    const maker = f.maker ?? materialMaker(r.material);
    const mine = uses.filter((u) => u.code === r.code);
    return {
      ...r,
      kind: kindOf(full),
      line: lineOf(full, materialMaker(r.material)),
      maker,
      custom: f.custom,
      plates: new Set(mine.map((u) => u.id)).size,
      projects: r.projects.map(({ id, slug, name, needAll }) => ({ id, slug, name, needAll, plates: new Set(mine.filter((u) => u.project_id === id).map((u) => u.id)).size })),
      ...buyPlan(
        mine.map((u) => ({ at: u.status === "printing" ? now : (at.get(u.id) ?? null), grams: u.grams })),
        r.onHand,
        now,
      ),
    };
  });
}

/** When each queued plate starts on this person's printers if no spool is ever missing. */
async function plateTimes(sql: Sql, ownerId: string): Promise<Map<number, number>> {
  const active = (await listProjects(sql, ownerId, { runout: true })).filter((p) => p.role && !p.archivedAt);
  const h = await health(sql, active);
  await settleFinish(sql, ownerId, h);
  const tl = await timelines(sql, ownerId, h, { horizonHours: 24 * 730, maxPlates: 5000, ignoreShort: true });
  return new Map(tl.flatMap((t) => t.slots.map((s) => [s.id, Date.parse(s.start)] as const)));
}

// ---------- spools on the way (PARSEC-T-43.2) ----------

export async function listOrders(sql: Sql, ownerId: string): Promise<SpoolOrder[]> {
  return sql<SpoolOrder[]>`
    select id, code, grams, to_char(ordered_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "orderedAt" from spool_orders where owner_id = ${ownerId} order by ordered_at, id`;
}

export async function orderSpools(sql: Sql, ownerId: string, items: { code: string; count: number; grams?: number }[]) {
  await sql.begin(async (tx) => {
    for (const i of items) for (let n = 0; n < i.count; n++) await tx`insert into spool_orders (owner_id, code, grams) values (${ownerId}, ${i.code}, ${i.grams ?? 1000})`;
  });
}

/** Change how many of a filament are on the way; 0 calls the order off. */
export async function setOrdered(sql: Sql, ownerId: string, code: string, count: number) {
  await sql.begin(async (tx) => {
    await tx`select 1 from users where id = ${ownerId} for update`;
    const have = await tx<{ id: number }[]>`select id from spool_orders where owner_id = ${ownerId} and code = ${code} order by ordered_at desc, id desc`;
    for (const o of have.slice(0, Math.max(0, have.length - count))) await tx`delete from spool_orders where id = ${o.id}`;
    for (let n = have.length; n < count; n++) await tx`insert into spool_orders (owner_id, code) values (${ownerId}, ${code})`;
  });
}

/** What's on the way is here: a sealed spool for each, of one filament or of all of them. */
export async function ordersArrived(sql: Sql, ownerId: string, codes?: string[]): Promise<number> {
  return sql.begin(async (tx) => {
    const got = await tx<{ code: string; grams: number; ordered_at: Date }[]>`
      delete from spool_orders where owner_id = ${ownerId} and ${codes ? tx`code = any(${codes})` : tx`true`} returning code, grams, ordered_at`;
    for (const o of got) await tx`insert into spools (owner_id, code, grams, ordered_at) values (${ownerId}, ${o.code}, ${o.grams}, ${o.ordered_at})`;
    if (got.length) await tx`update users set shelf_started_at = coalesce(shelf_started_at, now()) where id = ${ownerId}`;
    return got.length;
  });
}

/** A project's Filament page: its own need, against its owner's shelf, which every project of theirs draws on. */
export interface StockRow {
  code: string;
  name: string;
  hex: string;
  tracked: boolean;
  onHand: number;
  needNext: number;
  nextPlates: number;
  needAll: number;
  /** What all the owner's projects need of it, this one included (other archived ones left out). */
  needAllProjects: number;
  /** What the next plates of projects above this one on the owner's list need of it: they get the shelf first. */
  needAhead: number;
  /**
   * Its next plates wait for this filament: it needs some, and the shelf can't cover them after the projects above it
   * on the list take theirs. The list order is the priority, so a project lower down never holds one above it back.
   */
  short: boolean;
  /**
   * The shelf can't cover its next plates, counting a filament with no spools logged as none on hand. Shown to people;
   * only `short` holds plates back, so queues keep moving for someone who doesn't log their spools.
   */
  low: boolean;
}

export async function projectStock(sql: Sql, projectId: number): Promise<StockRow[]> {
  return (await projectStocks(sql, [projectId])).get(projectId)!;
}

/** Several projects' filament at once: a shelf they share is counted once, not once for each of them. */
export async function projectStocks(sql: Sql, projectIds: number[]): Promise<Map<number, StockRow[]>> {
  const ownerOf = new Map(
    (await sql<{ project_id: number; user_id: string }[]>`
      select distinct on (project_id) project_id, user_id from project_members where project_id = any(${projectIds}::int[]) and role = 'owner'
      order by project_id, created_at, user_id`).map((r) => [r.project_id, r.user_id]),
  );
  const owners = [...new Set(ownerOf.values())];
  const [shelves, spools, fils, ups, ranks] = await Promise.all([
    Promise.all(owners.map(async (o) => [o, new Map((await shelfReport(sql, o)).map((r) => [r.code, r]))] as const)).then((l) => new Map(l)),
    sql<{ owner_id: string; code: string }[]>`select distinct owner_id, code from spools where owner_id = any(${owners}::uuid[])`,
    sql<{ project_id: number; code: string; name: string; hex: string }[]>`
      select distinct u.project_id, f.code, f.name, f.hex from filaments f join (
        select project_id, code from colour_map where project_id = any(${projectIds}::int[])
        union select project_id, filament_code from plates where project_id = any(${projectIds}::int[])
        union select project_id, unnest(filaments) from plates where project_id = any(${projectIds}::int[])) u on u.code = f.code
      order by f.name, f.code`,
    sql<{ project_id: number; code: string; grams: number }[]>`
      select p.project_id, u.code, u.grams from plates p cross join lateral ${PLATE_USE(sql)} where p.project_id = any(${projectIds}::int[]) and p.status in ('printing', 'queued')
      order by case p.status when 'printing' then 0 else 1 end, p.position`,
    sql<{ id: number; rank: number }[]>`select id, rank from projects`,
  ]);
  const rank = new Map(ranks.map((r) => [r.id, r.rank]));
  const filsOf = Map.groupBy(fils, (f) => f.project_id), upOf = Map.groupBy(ups, (u) => u.project_id);
  return new Map(
    projectIds.map((projectId) => {
      const owner = ownerOf.get(projectId);
      const shelf = (owner && shelves.get(owner)) || new Map<string, ShelfRow>();
      const tracked = new Set(spools.filter((s) => s.owner_id === owner).map((s) => s.code));
      // The owner's list order decides who gets the shelf first (ties: the older project).
      const above = (id: number) => (rank.get(id) ?? 0) < (rank.get(projectId) ?? 0) || ((rank.get(id) ?? 0) === (rank.get(projectId) ?? 0) && id < projectId);
      const up = upOf.get(projectId) ?? [];
      const rows = (filsOf.get(projectId) ?? []).map((f): StockRow => {
        const mine = up.filter((u) => u.code === f.code);
        const next = mine.slice(0, WARN_PLATES);
        const s = shelf.get(f.code);
        const onHand = s?.onHand ?? 0;
        const needNext = next.reduce((a, u) => a + u.grams, 0);
        const needAhead = (s?.projects ?? []).filter((p) => p.id !== projectId && above(p.id)).reduce((a, p) => a + p.next, 0);
        const low = needNext > 0 && needAhead + needNext > onHand;
        const needAll = mine.reduce((a, u) => a + u.grams, 0);
        // An archived project isn't in the shelf's totals; its own page still counts it.
        const counted = (s?.projects ?? []).some((p) => p.id === projectId);
        return {
          code: f.code,
          name: f.name,
          hex: f.hex,
          tracked: tracked.has(f.code),
          onHand,
          needNext,
          nextPlates: next.length,
          needAll,
          needAllProjects: (s?.needAll ?? 0) + (counted ? 0 : needAll),
          needAhead,
          short: tracked.has(f.code) && low,
          low,
        };
      });
      return [projectId, rows] as const;
    }),
  );
}

/**
 * Where to start a shelf from: each filament's on-hand count in the user's projects' old per-project stock. Two
 * projects may have counted the same spools, so it's the largest, not the sum; the owner confirms it.
 */
export async function startingCounts(sql: Sql, ownerId: string) {
  const projects = await sql<{ id: number; name: string }[]>`
    select p.id, p.name from projects p join project_members m on m.project_id = p.id and m.user_id = ${ownerId} and m.role = 'owner'
    where exists (select 1 from stock_moves s where s.project_id = p.id) order by p.id`;
  const best = new Map<string, { code: string; name: string; hex: string; grams: number; from: string[] }>();
  for (const p of projects)
    for (const r of await stockReport(sql, p.id)) {
      if (!r.tracked) continue;
      const g = Math.max(0, Math.round(r.onHand));
      const b = best.get(r.code);
      if (!b) best.set(r.code, { code: r.code, name: r.name, hex: r.hex, grams: g, from: [`${p.name}: ${g} g`] });
      else {
        b.from.push(`${p.name}: ${g} g`);
        b.grams = Math.max(b.grams, g);
      }
    }
  return [...best.values()];
}

export async function shelfStarted(sql: Sql, ownerId: string): Promise<boolean> {
  const [u] = await sql<{ at: Date | null }[]>`select shelf_started_at as at from users where id = ${ownerId}`;
  return !!u?.at;
}

/** Set up the shelf: a spool per confirmed starting count (none to start empty). */
export async function startShelf(sql: Sql, ownerId: string, counts: { code: string; grams: number }[]) {
  await sql.begin(async (tx) => {
    const [u] = await tx<{ at: Date | null }[]>`select shelf_started_at as at from users where id = ${ownerId} for update`;
    if (u?.at) throw new ShelfError("your shelf is already set up");
    for (const c of counts) {
      if (c.grams <= 0) continue;
      await tx`insert into spools (owner_id, code, grams, status, note) values (${ownerId}, ${c.code}, ${c.grams}, 'open', 'Starting count')`;
    }
    await tx`update users set shelf_started_at = now() where id = ${ownerId}`;
  });
}

export class ShelfError extends Error {}

export async function addSpools(sql: Sql, ownerId: string, input: { code: string; grams: number; count: number; note?: string; barcode?: string }) {
  return sql.begin(async (tx) => {
    const ids: number[] = [];
    for (let i = 0; i < input.count; i++) {
      // One that was on the way is ticked off, the oldest order first.
      const [order] = await tx<{ ordered_at: Date }[]>`
        delete from spool_orders where id = (select id from spool_orders where owner_id = ${ownerId} and code = ${input.code} order by ordered_at, id limit 1 for update) returning ordered_at`;
      const [r] = await tx<{ id: number }[]>`
        insert into spools (owner_id, code, grams, note, barcode, ordered_at)
        values (${ownerId}, ${input.code}, ${input.grams}, ${input.note ?? ""}, ${input.barcode ?? null}, ${order?.ordered_at ?? null}) returning id`;
      ids.push(r.id);
    }
    // Adding a spool sets the shelf up too: from now on finished plates are charged to it.
    await tx`update users set shelf_started_at = coalesce(shelf_started_at, now()) where id = ${ownerId}`;
    return ids;
  });
}

/** Weigh a spool (net grams on it now), open it, mark it empty, or note something. */
export async function updateSpool(sql: Sql, ownerId: string, id: number, patch: { grams?: number; status?: SpoolStatus; note?: string }) {
  const [s] = await sql<{ status: SpoolStatus }[]>`select status from spools where id = ${id} and owner_id = ${ownerId}`;
  if (!s) throw new ShelfError("no such spool");
  if (patch.grams !== undefined) await sql`update spools set grams = ${patch.grams}, weighed_at = now() where id = ${id}`;
  if (patch.status !== undefined && patch.status !== s.status)
    await sql`update spools set status = ${patch.status}, emptied_at = ${patch.status === "empty" ? sql`now()` : null} where id = ${id}`;
  if (patch.note !== undefined) await sql`update spools set note = ${patch.note} where id = ${id}`;
}

/** Remove a spool added by mistake: one that was on the way is on the way again. One that plates were charged to is marked empty instead. */
export async function removeSpool(sql: Sql, ownerId: string, id: number) {
  const [used] = await sql`select 1 from spool_charges where spool_id = ${id}`;
  if (used) throw new ShelfError("plates have printed from this spool; mark it empty instead");
  await sql.begin(async (tx) => {
    const [gone] = await tx<{ code: string; grams: number; ordered_at: Date | null }[]>`delete from spools where id = ${id} and owner_id = ${ownerId} returning code, grams, ordered_at`;
    if (!gone) throw new ShelfError("no such spool");
    if (gone.ordered_at) await tx`insert into spool_orders (owner_id, code, grams, ordered_at) values (${ownerId}, ${gone.code}, ${gone.grams}, ${gone.ordered_at})`;
  });
}

/**
 * A plate is done: take its grams from its owner's shelf. Open spools go first, the one with least left first, then
 * sealed ones oldest first (which opens them). Whatever the shelf can't cover is charged to no spool. Nothing happens
 * until the owner has set up a shelf.
 */
export async function chargePlate(tx: Sql, plateId: number) {
  const [plate] = await tx<{ project_id: number }[]>`select project_id from plates where id = ${plateId}`;
  if (!plate) return;
  const owner = await shelfOwner(tx, plate.project_id);
  if (!owner || !(await shelfStarted(tx, owner))) return;
  await unchargePlate(tx, plateId);
  await chargeUse(tx, plateId, owner, null);
}

/** A finished plate's file was printed again: its grams once more, kept apart from the plate's own charge by the job. */
export async function chargeRun(tx: Sql, plateId: number, jobId: number) {
  const [plate] = await tx<{ project_id: number }[]>`select project_id from plates where id = ${plateId}`;
  if (!plate) return;
  const owner = await shelfOwner(tx, plate.project_id);
  if (!owner || !(await shelfStarted(tx, owner))) return;
  await tx`delete from spool_charges where job_id = ${jobId}`;
  await chargeUse(tx, plateId, owner, jobId);
}

/** Each filament of the plate from its own spools (PARSEC-T-22.5). */
async function chargeUse(tx: Sql, plateId: number, owner: string, jobId: number | null) {
  for (const use of await tx<{ code: string; grams: number }[]>`select u.code, u.grams from plates p cross join lateral ${PLATE_USE(tx)} where p.id = ${plateId}`)
    await chargeFilament(tx, plateId, owner, use, jobId);
}

async function chargeFilament(tx: Sql, plateId: number, owner: string, p: { code: string; grams: number }, jobId: number | null) {
  const spools = await tx<{ id: number; status: SpoolStatus; left: number }[]>`
    select s.id, s.status, s.grams - coalesce((select sum(c.grams) from spool_charges c where c.spool_id = s.id and c.at >= s.weighed_at), 0) as left
    from spools s where s.owner_id = ${owner} and s.code = ${p.code} and s.status <> 'empty'
    for update`;
  const open = spools.filter((s) => s.status === "open").sort((a, b) => a.left - b.left || a.id - b.id);
  const sealed = spools.filter((s) => s.status === "sealed").sort((a, b) => a.id - b.id);
  let need = p.grams;
  for (const s of [...open, ...sealed]) {
    if (need <= 0) break;
    const take = Math.min(need, Math.max(0, s.left));
    if (take <= 0) continue;
    await tx`insert into spool_charges (plate_id, owner_id, code, spool_id, grams, job_id) values (${plateId}, ${owner}, ${p.code}, ${s.id}, ${take}, ${jobId})`;
    if (s.status === "sealed") await tx`update spools set status = 'open' where id = ${s.id}`;
    need -= take;
  }
  if (need > 1e-6) await tx`insert into spool_charges (plate_id, owner_id, code, spool_id, grams, job_id) values (${plateId}, ${owner}, ${p.code}, ${null}, ${need}, ${jobId})`;
}

/** A done plate isn't done any more (undo): its grams go back on the shelf. */
export async function unchargePlate(tx: Sql, plateId: number) {
  await tx`delete from spool_charges where plate_id = ${plateId} and job_id is null`;
}

// ---------- scanning (PARSEC-T-14.2) ----------

/** A barcode as Parsec keeps it: trimmed, control characters gone, and a 12-digit UPC-A as its 13-digit EAN. */
export function normalizeBarcode(text: string): string {
  // eslint-disable-next-line no-control-regex
  const t = text.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return /^\d{12}$/.test(t) ? `0${t}` : t;
}

export interface KnownBarcode {
  text: string;
  format: string;
  code: string;
  name: string;
  hex: string;
  material: string;
  grams: number;
  /** Spools added by scanning it. */
  spools: number;
  /** From the list Parsec comes with, not named by you. */
  builtIn?: true;
}

export async function listBarcodes(sql: Sql, ownerId: string): Promise<KnownBarcode[]> {
  return sql<KnownBarcode[]>`
    select b.text, b.format, b.code, f.name, f.hex, f.material, b.grams,
      (select count(*)::int from spools s where s.owner_id = b.owner_id and s.barcode = b.text) as spools
    from barcodes b join filaments f on f.code = b.code where b.owner_id = ${ownerId} order by f.material, f.name, b.text`;
}

/**
 * A scanned barcode. One the owner has named, or else one on the built-in list of Bambu's boxes, adds a spool of what it
 * stands for at once; an unknown one comes back as is, for the owner to say what it is (learnBarcode), which from then
 * on goes before the list. A gradient or multi-color filament on the list is asked about too, with its name (`blend`).
 */
export async function scanBarcode(sql: Sql, ownerId: string, raw: string) {
  const text = normalizeBarcode(raw);
  if (!text) throw new ShelfError("that scan was empty");
  let [known] = (await listBarcodes(sql, ownerId)).filter((b) => b.text === text);
  if (!known) {
    const box = await builtInBox(sql, text);
    if (!box?.colour) return { text, known: null, spoolId: null, ...(box?.blend && { blend: box.blend, grams: box.grams }) };
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from spools where owner_id = ${ownerId} and barcode = ${text}`;
    known = { text, format: "", code: box.code, ...box.colour, grams: box.grams, spools: n, builtIn: true };
  }
  const [spoolId] = await addSpools(sql, ownerId, { code: known.code, grams: known.grams, count: 1, barcode: text });
  return { text, known, spoolId };
}

/** Remember what a barcode stands for, and add the spool it was scanned for. */
export async function learnBarcode(sql: Sql, ownerId: string, input: { text: string; format?: string; code: string; grams: number }) {
  const text = normalizeBarcode(input.text);
  if (!text) throw new ShelfError("that scan was empty");
  await sql`
    insert into barcodes (owner_id, text, format, code, grams) values (${ownerId}, ${text}, ${input.format ?? ""}, ${input.code}, ${input.grams})
    on conflict (owner_id, text) do update set format = excluded.format, code = excluded.code, grams = excluded.grams`;
  const [spoolId] = await addSpools(sql, ownerId, { code: input.code, grams: input.grams, count: 1, barcode: text });
  return { text, spoolId };
}

export async function forgetBarcode(sql: Sql, ownerId: string, raw: string) {
  const r = await sql`delete from barcodes where owner_id = ${ownerId} and text = ${normalizeBarcode(raw)}`;
  if (r.count === 0) throw new ShelfError(`${BRAND.name} doesn't know that barcode`);
}
