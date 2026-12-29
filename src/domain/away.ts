import type { Sql } from "../db/index.ts";
import { cannotPrint } from "./bambuProfiles.ts";
import { listProjects } from "./projects.ts";
import { projectModel, replan } from "./service.ts";
import { sliceSeedDir } from "./slicing.ts";
import { addBlocks, removeBlock } from "./upkeep.ts";
import { health, timelines } from "./workspace.ts";

/**
 * A printer that's down for maintenance, for hours or until someone says it's back. Its time is blocked out
 * (upkeep.ts), and its owner says each time what its waiting plates do: wait for it, or go to the other printers.
 *
 * Moving is a re-plan of each project with the printer sitting out (service.ts planKept). Some plates stay on it: what
 * it still prints before it goes, what no other printer can take, and plates of projects its owner can't change.
 */

/** The projects this person can change that print on any of these printers and have plates waiting. */
const projectsOn = (sql: Sql, userId: string, printerIds: number[]) => sql<{ id: number; name: string; material: string }[]>`
  select pj.id, pj.name, pj.material from projects pj join project_access a on a.project_id = pj.id and a.user_id = ${userId} and a.role in ('owner', 'edit')
  where pj.archived_at is null and not pj.setup
    and exists (select 1 from project_printers pp where pp.project_id = pj.id and pp.printer_id = any(${printerIds}::int[]) and not pp.paused)
    and exists (select 1 from plates p where p.project_id = pj.id and p.status = 'queued')
  order by pj.id`;

const waitingOn = async (sql: Sql, printerIds: number[]) => (await sql<{ id: number }[]>`select id from plates where status = 'queued' and printer_id = any(${printerIds}::int[])`).map((r) => r.id);

/** Re-plan them one at a time; the names of the ones that couldn't be. */
async function replanAll(sql: Sql, projects: { id: number; name: string }[], userId: string | null, reason: string): Promise<string[]> {
  const failed: string[] = [];
  for (const p of projects)
    try {
      await replan(sql, p.id, userId, reason);
    } catch (e) {
      console.warn(`[away] project ${p.id}: ${(e as Error).message}`);
      failed.push(p.name);
    }
  return failed;
}

export interface Down {
  blocks: { id: number; printerId: number; from: Date; to: Date | null; note: string }[];
  /** Plates that went to other printers, and that stayed; null when they were all left where they are. */
  moved: { plates: number; stayed: number; failed: string[] } | null;
}

/** Take printers out from a time to another (or until they're back). Null when one isn't yours. */
export async function takeDown(sql: Sql, userId: string, b: { printerIds: number[]; from: Date; to: Date | null; note: string; plates: "keep" | "move" }): Promise<Down | null> {
  const blocks = await addBlocks(sql, userId, b);
  if (!blocks || b.plates === "keep") return blocks && { blocks, moved: null };
  const ids = blocks.map((x) => x.printerId);
  const before = await waitingOn(sql, ids);
  const projects = await projectsOn(sql, userId, ids);

  const stay = new Set<number>();
  const mine = new Set(projects.map((p) => p.id));
  const waiting = await sql<{ id: number; project_id: number; elems: string[] }[]>`
    select p.id, p.project_id, coalesce((select array_agg(i.elem) from plate_items i where i.plate_id = p.id), '{}') as elems from plates p where p.id = any(${before}::int[])`;
  for (const p of waiting) if (!mine.has(p.project_id)) stay.add(p.id);
  // What it still prints before it goes, by the plan as it is now.
  const active = (await listProjects(sql, userId, { runout: true })).filter((p) => p.role && !p.archivedAt);
  const hours = Math.max(1, (b.from.getTime() - Date.now()) / 3600_000 + 1);
  for (const t of await timelines(sql, userId, await health(sql, active), { horizonHours: hours, maxPlates: 400 }))
    if (ids.includes(t.printer.id)) for (const s of t.slots) if (Date.parse(s.end) <= b.from.getTime()) stay.add(s.id);
  // What nothing else can take.
  for (const pj of projects) {
    const { printers, parts } = await projectModel(sql, pj.id, undefined, { outlines: false });
    const others = printers.filter((p) => !ids.includes(p.id) && !p.paused && !cannotPrint(sliceSeedDir(), p, pj.material as never));
    const fits = new Map(parts.map((p) => [p.elem, others.some((o) => p.fit.on[o.id])]));
    for (const p of waiting) if (p.project_id === pj.id && p.elems.some((e) => !fits.get(e))) stay.add(p.id);
  }
  await sql`update printer_blocks set stays = ${[...stay]} where id = any(${blocks.map((x) => x.id)}::int[])`;
  const failed = await replanAll(sql, projects, userId, "printer down");
  const left = new Set(await waitingOn(sql, ids));
  const stayed = before.filter((id) => left.has(id)).length;
  return { blocks, moved: { plates: before.length - stayed, stayed, failed } };
}

/** A printer is back, or the time isn't needed after all: its plates are shared out again if they had moved. */
export async function bringBack(sql: Sql, userId: string, printerId: number, blockId: number): Promise<{ failed: string[] } | null> {
  const r = await removeBlock(sql, userId, printerId, blockId);
  if (!r) return null;
  return { failed: r.moved ? await replanAll(sql, await projectsOn(sql, userId, [printerId]), userId, "printer back") : [] };
}

/** Printers whose time out has run its course get plates again. */
export async function settleReturns(sql: Sql) {
  const over = await sql<{ id: number; printer_id: number; owner_id: string }[]>`
    update printer_blocks b set stays = null from printers p where p.id = b.printer_id and b.stays is not null and b.to_at <= now() returning b.id, b.printer_id, p.owner_id`;
  for (const b of over) await replanAll(sql, await projectsOn(sql, b.owner_id, [b.printer_id]), null, "printer back");
  return over.length;
}

export function startReturns(sql: Sql) {
  return setInterval(() => void settleReturns(sql).catch((e) => console.warn("[away]", (e as Error).message)), 5 * 60_000).unref();
}
