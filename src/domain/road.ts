import type { Sql } from "../db/index.ts";
import { runsOut, type Road, type RoadPlate } from "../shared/road.ts";
import { listProjects } from "./projects.ts";
import { shelfOwner, shelfReport, PLATE_USE } from "./shelf.ts";
import { health, settleFinish, timelines } from "./workspace.ts";

/**
 * The bar at the top of a project (PARSEC-T-41.1): every plate it has left and when it's planned, from the queues of
 * its owner's printers, and which filaments run out on the way.
 */
export async function projectRoad(sql: Sql, projectId: number): Promise<Road> {
  const now = new Date().toISOString();
  const owner = await shelfOwner(sql, projectId);
  const [counts] = await sql<{ done: number }[]>`select count(*)::int as done from plates where project_id = ${projectId} and status = 'done'`;
  const mine = await sql<{ id: number; seq: number; printer_id: number; status: "printing" | "queued"; pieces: number; filaments: string[]; parts: string[] }[]>`
    select p.id, p.seq, p.printer_id, p.status, p.pieces, coalesce(p.filaments, array[p.filament_code]) as filaments,
      coalesce((select array_agg(i.elem) from plate_items i where i.plate_id = p.id), '{}') as parts
    from plates p where p.project_id = ${projectId} and p.status in ('printing', 'queued') order by p.status = 'queued', p.position`;
  const active = owner ? (await listProjects(sql, owner, { runout: true })).filter((p) => p.role && !p.archivedAt) : [];
  const h = await health(sql, active);
  const me = h.get(projectId);
  const base = { now, done: counts.done, pieces: me?.o.progress.pieces ?? 0, of: me?.o.progress.of ?? 0 };
  const bare = (p: (typeof mine)[number]): RoadPlate => ({ id: p.id, seq: p.seq, printerId: p.printer_id, status: p.status, start: null, end: null, waits: false, pieces: p.pieces, filaments: p.filaments, parts: p.parts });
  // Archived (or nobody's): nothing plans it.
  if (!owner || !me) return { ...base, finish: null, needsFilament: false, plates: mine.map(bare), runsOut: [] };

  await settleFinish(sql, owner, h);
  const all = { horizonHours: 24 * 730, maxPlates: 5000 };
  const tl = await timelines(sql, owner, h, { ...all, countWaiting: true });
  const when = new Map<number, { start: string; end: string | null; waits: boolean }>();
  for (const t of tl) {
    if (t.printing?.projectId === projectId) when.set(t.printing.id, { start: t.printing.startedAt?.toISOString() ?? now, end: t.printing.overdue ? now : t.printing.finishAt, waits: false });
    for (const s of t.slots) if (s.projectId === projectId) when.set(s.id, { start: s.start, end: s.end, waits: "waits" in s });
  }
  const plates = mine.map((p) => ({ ...bare(p), ...when.get(p.id) }));
  const ends = plates.flatMap((p) => (p.end ? [Date.parse(p.end)] : []));
  const finish = ends.length ? new Date(Math.max(Date.now(), ...ends)).toISOString() : null;

  // When each filament runs out: the plan as if it were all here, taking from the shelf as it goes.
  const shelf = await shelfReport(sql, owner);
  const tracked = new Set((await sql<{ code: string }[]>`select distinct code from spools where owner_id = ${owner}`).map((r) => r.code));
  const have = new Map(shelf.filter((s) => tracked.has(s.code)).map((s) => [s.code, s.onHand]));
  const uses = new Map<number, { code: string; grams: number }[]>();
  for (const u of await sql<{ id: number; code: string; grams: number }[]>`
    select p.id, u.code, u.grams from plates p cross join lateral ${PLATE_USE(sql)} where p.status in ('printing', 'queued') and p.project_id = any(${[...h.keys()]}::int[])`)
    uses.set(u.id, [...(uses.get(u.id) ?? []), { code: u.code, grams: u.grams }]);
  const stocked = await timelines(sql, owner, h, { ...all, ignoreShort: true });
  const out = runsOut(
    stocked.flatMap((t) => [...(t.printing ? [{ id: t.printing.id, projectId: t.printing.projectId, start: now }] : []), ...t.slots].map((s) => ({ at: s.start, mine: s.projectId === projectId, uses: uses.get(s.id) ?? [] }))),
    have,
  );
  const names = new Map(shelf.map((s) => [s.code, s]));
  const need = (code: string) => mine.reduce((a, p) => a + (uses.get(p.id) ?? []).filter((u) => u.code === code).reduce((b, u) => b + u.grams, 0), 0);
  return {
    ...base,
    finish,
    needsFilament: plates.some((p) => p.waits),
    plates,
    runsOut: [...out].map(([code, r]) => ({ code, name: names.get(code)!.name, hex: names.get(code)!.hex, at: r.at, need: need(code), onHand: have.get(code)!, short: r.short })).sort((a, b) => a.at.localeCompare(b.at)),
  };
}
