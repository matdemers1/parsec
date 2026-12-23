import { Hono, type Context, type Next } from "hono";
import { z } from "zod";
import { sql } from "../db/index.ts";
import { dropEmptyParts } from "../domain/kitprint.ts";
import { replan } from "../domain/service.ts";
import {
  advance,
  arrange,
  createSection,
  createStep,
  deleteSection,
  deleteStep,
  markStep,
  moveParts,
  NeedsConfirm,
  noteStep,
  removeUnassigned,
  renameSection,
  renameStep,
  saveStages,
  setCount,
  stageReport,
  stages,
  stepOrder,
} from "../domain/steps.ts";
import { bad, body, edit, owner, param, pid, pub, uid } from "./access.ts";
import type { Env } from "./auth.ts";

/** The steps board and stage pipeline (PARSEC-T-7.1..7.4), mounted inside each project's routes. */
export function boardRoutes() {
  const r = new Hono<Env>();
  // The booklet fixes the v1 build's steps; its board is read-only, and only its stages move.
  const generic = async (c: Context<Env>, next: Next) => {
    if (c.get("project").kind === "falcon") return c.json({ error: "the v1 build follows its instruction booklet; its steps can't be rearranged" }, 400);
    await next();
  };
  const plan = (c: Context<Env>, why: string) => replan(sql, pid(c), uid(c), why);
  const name = z.string().trim().min(1).max(80);

  /** Everything the board shows: sections, steps, which pieces each step uses, and how far along they are. */
  r.get("/board", pub, async (c) => {
    const { sections, steps } = await stepOrder(sql, pid(c));
    const report = await stageReport(sql, pid(c), steps);
    const parts = await sql<{ elem: string; name: string; colour: string; qty: number; hex: string | null; assigned: number }[]>`
      select p.elem, p.name, p.colour, p.qty, coalesce(m.lego_hex, f.hex) as hex, coalesce(a.n, 0)::int as assigned
      from parts p
      left join colour_map m on m.project_id = p.project_id and m.lego = p.colour
      left join filaments f on f.code = p.filament_code
      left join (select elem, sum(qty) as n from step_parts where project_id = ${pid(c)} group by elem) a on a.elem = p.elem
      where p.project_id = ${pid(c)} and p.import_id is null order by p.n`;
    const bySection = new Map(sections.map((s) => [s.id, [] as unknown[]]));
    for (const st of steps) {
      const p = report.byStep.get(st.id)!;
      bySection.get(st.sectionId)!.push({ id: st.id, name: st.name, bookletStep: st.bookletStep, page: st.page, note: c.get("role") ? st.note : "", parts: p.parts, complete: p.complete, marks: p.marks });
    }
    return c.json({
      editable: c.get("project").kind !== "falcon",
      stages: report.stages,
      pieces: report.pieces,
      steps: report.steps,
      sections: sections.map((s) => ({ ...s, steps: bySection.get(s.id) })),
      parts: parts.map((p) => ({ elem: p.elem, name: p.name || p.elem, colour: p.colour, hex: p.hex ?? "#888888", qty: p.qty })),
      unassigned: parts.filter((p) => p.assigned < p.qty).map((p) => ({ elem: p.elem, qty: p.qty - p.assigned })),
    });
  });

  r.post("/board/sections", edit, generic, async (c) => {
    const b = z.object({ name }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await createSection(sql, pid(c), b.data.name));
  });

  r.patch("/board/sections/:id", edit, generic, async (c) => {
    const b = z.object({ name }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await renameSection(sql, pid(c), Number(param(c, "id")), b.data.name);
    return c.json({ ok: true });
  });

  r.delete("/board/sections/:id", edit, generic, async (c) => {
    await deleteSection(sql, pid(c), Number(param(c, "id")));
    return c.json(await plan(c, "section removed"));
  });

  r.post("/board/sections/:id/steps", edit, generic, async (c) => {
    const b = z.object({ name: name.optional() }).safeParse((await body(c)) ?? {});
    if (!b.success) return bad(c, b.error);
    return c.json(await createStep(sql, pid(c), Number(param(c, "id")), b.data.name));
  });

  r.patch("/board/steps/:id", edit, generic, async (c) => {
    const b = z.object({ name: name.optional(), note: z.string().trim().max(1000).optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    if (b.data.name !== undefined) await renameStep(sql, pid(c), Number(param(c, "id")), b.data.name);
    if (b.data.note !== undefined) await noteStep(sql, pid(c), Number(param(c, "id")), b.data.note);
    return c.json({ ok: true });
  });

  r.delete("/board/steps/:id", edit, generic, async (c) => {
    await deleteStep(sql, pid(c), Number(param(c, "id")));
    return c.json(await plan(c, "step removed"));
  });

  /** The arrangement after a drag: every section in order with its steps in order. Re-plans. */
  r.put("/board/arrange", edit, generic, async (c) => {
    const b = z.object({ sections: z.array(z.object({ id: z.number().int(), steps: z.array(z.number().int()).max(5000) })).max(1000) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await arrange(sql, pid(c), b.data.sections);
    return c.json(await plan(c, "steps reordered"));
  });

  /** Move pieces between steps (null: unassigned). Re-plans. */
  r.post("/board/move", edit, generic, async (c) => {
    const b = z
      .object({ moves: z.array(z.object({ elem: z.string().min(1), from: z.number().int().nullable(), to: z.number().int().nullable(), qty: z.number().int().positive().optional() })).min(1).max(5000) })
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await moveParts(sql, pid(c), b.data.moves);
    return c.json(await plan(c, `moved ${b.data.moves.length} part${b.data.moves.length === 1 ? "" : "s"}`));
  });

  /** Take a part's unassigned pieces out of the project (none printing or printed). Re-plans; a part left with none goes. */
  r.delete("/board/unassigned/:elem", edit, generic, async (c) => {
    const elem = param(c, "elem");
    const n = await removeUnassigned(sql, pid(c), elem);
    await sql`insert into events (user_id, project_id, action, after) values (${uid(c)}, ${pid(c)}, 'part_remove', ${sql.json({ elem, qty: n })})`;
    const r = await plan(c, `removed ${n} × ${elem}`);
    await dropEmptyParts(sql, pid(c));
    return c.json({ ...r, removed: n });
  });

  // ---------- stages ----------

  r.get("/stages", pub, async (c) => c.json(await stages(sql, pid(c))));

  r.put("/stages", owner, async (c) => {
    const b = z.object({ stages: z.array(z.object({ id: z.number().int().optional(), name })).min(1).max(20) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await saveStages(sql, pid(c), b.data.stages);
    await sql`insert into events (user_id, project_id, action, after) values (${uid(c)}, ${pid(c)}, 'stages', ${sql.json(b.data.stages.map((s) => s.name))})`;
    return c.json(await stages(sql, pid(c)));
  });

  /** Bulk "advance N pieces" to a stage; n left out moves every piece that can. */
  r.post("/progress/advance", edit, async (c) => {
    const b = z
      .object({ stageId: z.number().int(), items: z.array(z.object({ stepId: z.number().int(), elem: z.string().min(1), n: z.number().int().positive().optional() })).min(1).max(5000) })
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await advance(sql, pid(c), b.data.stageId, b.data.items, uid(c)));
  });

  r.put("/progress", edit, async (c) => {
    const b = z.object({ stageId: z.number().int(), stepId: z.number().int(), elem: z.string().min(1), n: z.number().int().min(0) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await setCount(sql, pid(c), b.data.stageId, b.data.stepId, b.data.elem, b.data.n, uid(c)));
  });

  /** A whole step at a stage, or off it (and every stage after). Skipping a stage needs `confirm`. */
  r.post("/board/steps/:id/mark", edit, async (c) => {
    const b = z.object({ stageId: z.number().int(), on: z.boolean(), confirm: z.boolean().optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    try {
      await markStep(sql, pid(c), Number(param(c, "id")), b.data.stageId, b.data.on, b.data.confirm ?? false, uid(c));
    } catch (e) {
      if (e instanceof NeedsConfirm) return c.json({ error: e.message, needsConfirm: true }, 409);
      throw e;
    }
    return c.json({ ok: true });
  });

  return r;
}
