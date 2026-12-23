import type { Sql } from "../db/index.ts";
import type { DraftPlan } from "../shared/draft.ts";
import { registerWork, runWork } from "../work/jobs.ts";
import { footprints } from "./plates.ts";
import { projectById, type Project } from "./projects.ts";
import { colourMap, ensureColourMap, filamentMap, projectModel, writePlan } from "./service.ts";
import { shelfOwner, shelfReport } from "./shelf.ts";
import { placeImported } from "./steps.ts";
import { overviewWithFinish } from "./workspace.ts";

/**
 * What a draft would become if it went in now (PARSEC-T-6.7, PARSEC-T-42.1): its plates, and when the project would be
 * done. The draft really goes in, inside a transaction that is always rolled back: onto the board, out of draft, out
 * of set-up and planned, then the finish worked out from the shared queues as every other page does. So the date shown
 * before is the date shown after, and nobody else's plates move.
 */
export function draftPlan(sql: Sql, project: Project, importId: number, opts: { outlines?: boolean } = {}): Promise<DraftPlan> {
  return runWork<DraftPlan>(sql, "draft", { importId, outlines: opts.outlines === true }, { projectId: project.id });
}
registerWork("draft", (sql, job) => draftPlanNow(sql, job.projectId!, Number(job.input.importId), job.input.outlines === true));

class Rollback<T> extends Error {
  constructor(readonly value: T) {
    super("preview");
  }
}

/** Runs something and takes back everything it wrote. */
async function tryOut<T>(sql: Sql, inside: (t: Sql) => Promise<T>): Promise<T> {
  try {
    await sql.begin(async (tx) => {
      throw new Rollback(await inside(tx as unknown as Sql));
    });
  } catch (e) {
    if (e instanceof Rollback) return e.value as T;
    throw e;
  }
  throw new Error("unreachable");
}

const left = async (t: Sql, projectId: number) => (await t<{ n: number }[]>`select count(*)::int as n from plates where project_id = ${projectId} and status in ('queued', 'printing')`)[0].n;

async function draftPlanNow(sql: Sql, projectId: number, importId: number, outlines: boolean): Promise<DraftPlan> {
  const project = (await projectById(sql, projectId))!;
  const mine = new Set((await sql<{ elem: string }[]>`select elem from parts where project_id = ${projectId} and import_id = ${importId}`).map((r) => r.elem));
  const platesNow = project.setup ? 0 : await left(sql, projectId);
  const eta = platesNow ? (await overviewWithFinish(sql, projectId)).eta : null;

  const { s, printers, parts, result, after, platesLeft, shelf } = await tryOut(sql, async (t) => {
    await t`select pg_advisory_xact_lock(4242, ${projectId})`;
    await placeImported(t, projectId, importId);
    await t`update parts set import_id = null where project_id = ${projectId} and import_id = ${importId}`;
    // It would join the list at the bottom, behind everything already on the printers.
    await t`update projects set setup = false, rank = (select coalesce(max(rank), 0) + 1 from projects) where id = ${projectId} and setup`;
    const model = await projectModel(t, projectId);
    await ensureColourMap(t, projectId, model.parts);
    const { result } = await writePlan(t, projectId, model, await colourMap(t, projectId), null, "preview");
    const owner = await shelfOwner(t, projectId);
    return {
      ...model,
      result,
      platesLeft: await left(t, projectId),
      after: (await overviewWithFinish(t, projectId)).eta,
      shelf: owner ? { rows: await shelfReport(t, owner), tracked: new Set((await t<{ code: string }[]>`select distinct code from spools where owner_id = ${owner}`).map((r) => r.code)) } : { rows: [], tracked: new Set<string>() },
    };
  });

  const fil = await filamentMap(sql);
  const named = (code: string) => ({ code, ...(fil.get(code) ?? { name: code, hex: "#888888" }) });
  const byElem = new Map(parts.map((p) => [p.elem, p]));
  // What the draft's own pieces take, each colour of a piece with several its share.
  const grams = new Map<string, number>();
  for (const p of parts) {
    if (!mine.has(p.elem)) continue;
    const codes = p.palette ?? (p.filament ? [p.filament] : []);
    const each = p.shares ?? codes.map(() => 1 / codes.length);
    codes.forEach((c, i) => grams.set(c, (grams.get(c) ?? 0) + p.est.grams * p.qty * (each[i] ?? 0)));
  }
  const onHand = new Map(shelf.rows.map((r) => [r.code, r.onHand]));
  const pending = mine.size
    ? await sql<{ n: number }[]>`select count(distinct elem)::int as n from slice_jobs where project_id = ${projectId} and status in ('queued', 'running') and elem in ${sql([...mine])}`
    : [{ n: 0 }];
  const brief = (p: { elem: string; name: string; qty: number }) => ({ elem: p.elem, name: p.name, qty: p.qty });
  return {
    scale: s.scale,
    spacing: s.spacingMm,
    slicing: pending[0].n,
    printers: printers.map((p) => ({ id: p.id, code: p.code, name: p.name, bed: p.bed, exclude: p.exclude, paused: !!p.paused })),
    plates: result.plates.map((p) => ({
      printerId: p.printerId,
      added: [...p.items.keys()].some((e) => mine.has(e)),
      filament: named(p.filamentCode),
      filaments: p.filaments?.map(named) ?? null,
      preset: p.preset,
      grams: p.grams,
      hours: p.seconds / 3600,
      pieces: p.layout.length,
      items: [...p.items].map(([elem, count]) => ({ elem, name: byElem.get(elem)?.name ?? elem, count, section: byElem.get(elem)?.steps ?? "" })),
      layout: p.layout,
    })),
    finish: result.plates.length || platesLeft ? after.date : null,
    needsFilament: !!after.needsFilament,
    now: eta ? { finish: eta.date, plates: platesNow } : null,
    platesLeft,
    filaments: [...grams].map(([code, g]) => ({ ...named(code), grams: g, onHand: onHand.get(code) ?? 0, tracked: shelf.tracked.has(code) })).sort((a, b) => b.grams - a.grams),
    shelf: shelf.rows.filter((r) => r.material === project.material && r.onHand > 0).map((r) => ({ code: r.code, onHand: r.onHand })),
    tooBig: result.needsSplit.filter((p) => mine.has(p.elem)).map((p) => ({ ...brief(p), longest: Math.round(Math.max(...p.size) * s.scale) })),
    waiting: result.waiting.filter((p) => mine.has(p.elem)).map(brief),
    ...(outlines ? { footprints: Object.fromEntries(await footprints(sql, project, result.plates.flatMap((p) => p.layout)).catch(() => new Map())) } : {}),
  };
}
