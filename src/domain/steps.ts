import type { Sql } from "../db/index.ts";
import type { PartView } from "./model.ts";
import { Forbidden, NotFound } from "./projects.ts";

/**
 * Sections, steps and stages (PARSEC-T-7.1, PARSEC-T-7.3, PARSEC-T-7.4). A project is an ordered list of sections, each
 * an ordered list of steps; each step uses some of a part's pieces (step_parts), and whatever a part has left over
 * is unassigned. The planner prints pieces in step order. A stage pipeline (Printed → … ) counts how many pieces of
 * each part in each step have reached each stage: Printed comes from finished plates, the rest are counted by hand,
 * a part at a time ("advance 12") or a whole step at once (a mark, which is also how the v1 booklet's dry-fit and
 * glued work: most booklet steps have no parts of their own).
 */

export interface StepRow {
  id: number;
  sectionId: number;
  name: string;
  bookletStep: number | null;
  page: number | null;
  x: number | null;
  y: number | null;
  note: string;
}

export interface SectionRow {
  id: number;
  name: string;
}

export interface Stage {
  id: number;
  name: string;
  kind: "print" | "manual";
}

/** Every step in build order: sections by position, then steps by position. */
export async function stepOrder(sql: Sql, projectId: number): Promise<{ sections: SectionRow[]; steps: StepRow[] }> {
  const sections = await sql<SectionRow[]>`select id, name from sections where project_id = ${projectId} order by position, id`;
  const steps = await sql<StepRow[]>`
    select b.id, b.section_id as "sectionId", b.name, b.booklet_step as "bookletStep", b.page, b.x, b.y, b.note
    from build_steps b join sections s on s.id = b.section_id
    where b.project_id = ${projectId} order by s.position, s.id, b.position, b.id`;
  return { sections, steps };
}

export async function allocations(sql: Sql, projectId: number): Promise<{ stepId: number; elem: string; qty: number }[]> {
  return sql`select step_id as "stepId", elem, qty from step_parts where project_id = ${projectId}`;
}

/**
 * Build order for the planner (PARSEC-T-7.3): each part's pieces as (rank, qty) in step order, with whatever isn't
 * in a step after the last one. `page` becomes the part's first rank, so lookahead counts steps. Returns rank -> step.
 *
 * Kit groups (PARSEC-T-10.6): a waiting group's pieces aren't planned at all; a started group's are a batch of their
 * own (numbered in the order the groups were started, after everything else), which the planner prints in turn and
 * never mixes on a plate.
 */
export async function attachNeeds(sql: Sql, projectId: number, parts: PartView[]): Promise<(number | null)[]> {
  const { steps } = await stepOrder(sql, projectId);
  const rank = new Map(steps.map((s, i) => [s.id, i + 1]));
  const groups = await sql<{ status: "waiting" | "printing"; sections: number[] }[]>`
    select status, sections from kit_prints where project_id = ${projectId} order by started_at nulls last, id`;
  const batchOf = new Map<number, number | "waiting">();
  let started = 0;
  for (const g of groups) {
    const b = g.status === "waiting" ? "waiting" : ++started;
    for (const sec of g.sections) batchOf.set(sec, b);
  }
  const stepBatch = new Map(steps.map((s) => [s.id, batchOf.get(s.sectionId) ?? 0]));
  const byElem = new Map<string, { at: number; qty: number; batch: number }[]>();
  const waiting = new Map<string, number>();
  for (const a of await allocations(sql, projectId)) {
    const at = rank.get(a.stepId);
    if (at === undefined) continue;
    const batch = stepBatch.get(a.stepId)!;
    if (batch === "waiting") {
      waiting.set(a.elem, (waiting.get(a.elem) ?? 0) + a.qty);
      continue;
    }
    const list = byElem.get(a.elem) ?? [];
    list.push({ at, qty: a.qty, batch });
    byElem.set(a.elem, list);
  }
  const last = steps.length + 1;
  for (const p of parts) {
    const list = (byElem.get(p.elem) ?? []).sort((a, b) => a.batch - b.batch || a.at - b.at);
    const qty = p.qty - (waiting.get(p.elem) ?? 0);
    let used = 0;
    const needs: { at: number; qty: number; batch?: number }[] = [];
    for (const n of list) {
      const q = Math.min(n.qty, qty - used);
      if (q > 0) needs.push(n.batch ? { at: n.at, qty: q, batch: n.batch } : { at: n.at, qty: q });
      used += q;
    }
    if (used < qty) needs.push({ at: last, qty: qty - used });
    p.needs = needs;
    p.page = needs[0]?.at ?? last;
  }
  return [null, ...steps.map((s) => s.id), null];
}

// ---------- the board: sections and steps ----------

async function ensureSection(sql: Sql, projectId: number, id: number) {
  const [s] = await sql`select 1 from sections where id = ${id} and project_id = ${projectId}`;
  if (!s) throw new NotFound("no such section");
}

async function ensureStep(sql: Sql, projectId: number, id: number) {
  const [s] = await sql`select 1 from build_steps where id = ${id} and project_id = ${projectId}`;
  if (!s) throw new NotFound("no such step");
}

export async function createSection(sql: Sql, projectId: number, name: string): Promise<{ id: number; stepId: number }> {
  return sql.begin(async (tx) => {
    const [{ pos }] = await tx<{ pos: number }[]>`select coalesce(max(position), 0)::float + 1 as pos from sections where project_id = ${projectId}`;
    const [s] = await tx<{ id: number }[]>`insert into sections (project_id, name, position) values (${projectId}, ${name}, ${pos}) returning id`;
    // A section always starts with one step, so parts can be dropped into it straight away.
    const [st] = await tx<{ id: number }[]>`insert into build_steps (project_id, section_id, position, name) values (${projectId}, ${s.id}, 1, 'Step 1') returning id`;
    return { id: s.id, stepId: st.id };
  });
}

export async function renameSection(sql: Sql, projectId: number, id: number, name: string) {
  await ensureSection(sql, projectId, id);
  await sql`update sections set name = ${name} where id = ${id}`;
}

/** Its steps go with it; their pieces become unassigned. */
export async function deleteSection(sql: Sql, projectId: number, id: number) {
  await ensureSection(sql, projectId, id);
  await sql`delete from sections where id = ${id}`;
}

export async function createStep(sql: Sql, projectId: number, sectionId: number, name?: string): Promise<{ id: number }> {
  await ensureSection(sql, projectId, sectionId);
  const [{ pos, n }] = await sql<{ pos: number; n: number }[]>`
    select coalesce(max(position), 0)::float + 1 as pos, count(*)::int as n from build_steps where section_id = ${sectionId}`;
  const [st] = await sql<{ id: number }[]>`
    insert into build_steps (project_id, section_id, position, name) values (${projectId}, ${sectionId}, ${pos}, ${name ?? `Step ${n + 1}`}) returning id`;
  return st;
}

export async function renameStep(sql: Sql, projectId: number, id: number, name: string) {
  await ensureStep(sql, projectId, id);
  await sql`update build_steps set name = ${name} where id = ${id}`;
}

export async function noteStep(sql: Sql, projectId: number, id: number, note: string) {
  await ensureStep(sql, projectId, id);
  await sql`update build_steps set note = ${note} where id = ${id}`;
}

export async function deleteStep(sql: Sql, projectId: number, id: number) {
  await ensureStep(sql, projectId, id);
  await sql`delete from build_steps where id = ${id}`;
}

/**
 * The whole arrangement at once, as the board shows it after a drag: sections in order, each with its steps in order.
 * Every section and step of the project must appear exactly once, so a stale client can't lose any.
 */
export async function arrange(sql: Sql, projectId: number, layout: { id: number; steps: number[] }[]) {
  return sql.begin(async (tx) => {
    const sections = (await tx<{ id: number }[]>`select id from sections where project_id = ${projectId}`).map((r) => r.id);
    const steps = (await tx<{ id: number }[]>`select id from build_steps where project_id = ${projectId}`).map((r) => r.id);
    const gotSections = layout.map((s) => s.id);
    const gotSteps = layout.flatMap((s) => s.steps);
    const same = (a: number[], b: number[]) => a.length === b.length && new Set(a).size === a.length && a.every((x) => b.includes(x));
    if (!same(gotSections, sections) || !same(gotSteps, steps)) throw new Forbidden("the board changed since you loaded it; reload and try again");
    for (const [i, s] of layout.entries()) {
      await tx`update sections set position = ${i + 1} where id = ${s.id}`;
      for (const [k, st] of s.steps.entries()) await tx`update build_steps set section_id = ${s.id}, position = ${k + 1} where id = ${st}`;
    }
  });
}

export interface Move {
  elem: string;
  /** null: from the unassigned pieces. */
  from: number | null;
  /** null: back to unassigned. */
  to: number | null;
  /** Default: all of them. */
  qty?: number;
}

/** Move pieces of parts between steps (PARSEC-T-7.2). Several at once, all or nothing. */
export async function moveParts(sql: Sql, projectId: number, moves: Move[]) {
  return sql.begin(async (tx) => {
    for (const m of moves) {
      if (m.from === m.to) continue;
      const [part] = await tx<{ qty: number }[]>`select qty from parts where project_id = ${projectId} and elem = ${m.elem} and import_id is null`;
      if (!part) throw new NotFound(`no part ${m.elem}`);
      for (const s of [m.from, m.to]) if (s !== null) await ensureStep(tx as unknown as Sql, projectId, s);
      const [{ assigned }] = await tx<{ assigned: number }[]>`select coalesce(sum(qty), 0)::int as assigned from step_parts where project_id = ${projectId} and elem = ${m.elem}`;
      const [here] = m.from === null ? [{ qty: part.qty - assigned }] : await tx<{ qty: number }[]>`select qty from step_parts where step_id = ${m.from} and elem = ${m.elem}`;
      const have = here?.qty ?? 0;
      const qty = m.qty ?? have;
      if (qty < 1 || qty > have) throw new Forbidden(`only ${have} of ${m.elem} ${m.from === null ? "unassigned" : "in that step"}`);
      if (m.from !== null) {
        if (qty === have) await tx`delete from step_parts where step_id = ${m.from} and elem = ${m.elem}`;
        else await tx`update step_parts set qty = qty - ${qty} where step_id = ${m.from} and elem = ${m.elem}`;
      }
      if (m.to !== null)
        await tx`insert into step_parts (step_id, project_id, elem, qty) values (${m.to}, ${projectId}, ${m.elem}, ${qty})
          on conflict (step_id, elem) do update set qty = step_parts.qty + excluded.qty`;
    }
  });
}

/**
 * Take a part's unassigned pieces out of the project: what's left over after its steps were deleted, say. Pieces
 * already printing or printed stay, as do any steps use. Returns how many came out.
 */
export async function removeUnassigned(sql: Sql, projectId: number, elem: string): Promise<number> {
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(4242, ${projectId})`;
    const [part] = await tx<{ qty: number; assigned: number; started: number }[]>`
      select p.qty,
        (select coalesce(sum(qty), 0)::int from step_parts where project_id = ${projectId} and elem = ${elem}) as assigned,
        (select coalesce(sum(i.count), 0)::int from plate_items i join plates pl on pl.id = i.plate_id where i.project_id = ${projectId} and i.elem = ${elem} and pl.status <> 'queued') as started
      from parts p where p.project_id = ${projectId} and p.elem = ${elem} and p.import_id is null`;
    if (!part) throw new NotFound(`no part ${elem}`);
    const keep = Math.max(part.assigned, part.started);
    if (part.qty <= keep) throw new Forbidden(part.qty > part.assigned ? `the unassigned ${elem} are already printing or printed` : `${elem} has no unassigned pieces`);
    await tx`update parts set qty = ${keep} where project_id = ${projectId} and elem = ${elem}`;
    return part.qty - keep;
  });
}

/**
 * How many of a part to print (PARSEC-T-41.3). More go to the last step that uses it, or stay unassigned if none does.
 * Fewer come out of the unassigned first, then the last steps, and never below what's printing or printed; queued
 * plates holding it stop being kept, so the caller's re-plan takes the pieces out. The v1 booklet says how many its
 * build needs, so that project only goes up, and back down to the booklet's count.
 */
/** More of a part than was asked for: `n` on top of what it is now, on its last step. */
export async function addQuantity(tx: Sql, projectId: number, elem: string, n: number, userId: string | null = null) {
  const [part] = await tx<{ qty: number }[]>`update parts set qty = qty + ${n} where project_id = ${projectId} and elem = ${elem} returning qty`;
  if (!part) return;
  await tx`update step_parts set qty = qty + ${n} where project_id = ${projectId} and elem = ${elem} and step_id = (
    select sp.step_id from step_parts sp join build_steps b on b.id = sp.step_id join sections s on s.id = b.section_id
    where sp.project_id = ${projectId} and sp.elem = ${elem} order by s.position desc, b.position desc, b.id desc limit 1)`;
  await tx`insert into events (user_id, project_id, action, before, after) values (${userId}, ${projectId}, 'part_qty', ${tx.json({ qty: part.qty - n })}, ${tx.json({ elem, qty: part.qty })})`;
}

export async function setQuantity(sql: Sql, projectId: number, elem: string, qty: number, falcon: boolean): Promise<{ from: number }> {
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(4242, ${projectId})`;
    const [part] = await tx<{ qty: number; started: number; first: number | null }[]>`
      select p.qty,
        (select coalesce(sum(i.count - i.scrapped), 0)::int from plate_items i join plates pl on pl.id = i.plate_id
          where i.project_id = ${projectId} and i.elem = ${elem} and pl.status <> 'queued') as started,
        (select (e.before->>'qty')::int from events e where e.project_id = ${projectId} and e.action = 'part_qty' and e.after->>'elem' = ${elem} order by e.id limit 1) as first
      from parts p where p.project_id = ${projectId} and p.elem = ${elem} and p.import_id is null`;
    if (!part) throw new NotFound(`no part ${elem}`);
    if (qty === part.qty) return { from: part.qty };
    if (qty < part.started) throw new Forbidden(`${part.started} are already printing or printed`);
    if (falcon && qty < (part.first ?? part.qty)) throw new Forbidden(`the booklet needs ${part.first ?? part.qty}`);
    const steps = await tx<{ step_id: number; qty: number }[]>`
      select sp.step_id, sp.qty from step_parts sp join build_steps b on b.id = sp.step_id join sections s on s.id = b.section_id
      where sp.project_id = ${projectId} and sp.elem = ${elem} order by s.position desc, b.position desc, b.id desc`;
    if (qty > part.qty) {
      if (steps.length) await tx`update step_parts set qty = qty + ${qty - part.qty} where step_id = ${steps[0].step_id} and elem = ${elem}`;
    } else {
      let out = steps.reduce((a, s) => a + s.qty, 0) - qty;
      for (const s of steps) {
        if (out <= 0) break;
        const n = Math.min(s.qty, out);
        out -= n;
        if (n === s.qty) await tx`delete from step_parts where step_id = ${s.step_id} and elem = ${elem}`;
        else await tx`update step_parts set qty = qty - ${n} where step_id = ${s.step_id} and elem = ${elem}`;
      }
      await tx`update parts set pinned = false where project_id = ${projectId} and elem = ${elem}`;
      await tx`update plates pl set pinned = false, downloaded_at = null, hold_until = null where pl.project_id = ${projectId} and pl.status = 'queued'
        and exists (select 1 from plate_items i where i.plate_id = pl.id and i.elem = ${elem})`;
    }
    await tx`update parts set qty = ${qty} where project_id = ${projectId} and elem = ${elem}`;
    return { from: part.qty };
  });
}

/**
 * Delete a part from the project: every piece that isn't printing or printed comes out, from its steps and from the
 * queued plates holding it (the caller re-plans). A part with nothing started goes entirely, with its slices and stage
 * counts. Pieces already printing or printed stay, as history: the part keeps just those, taken from its last steps
 * first. Returns how many pieces came out and how many stayed.
 */
export async function deletePart(sql: Sql, projectId: number, elem: string): Promise<{ removed: number; kept: number }> {
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(4242, ${projectId})`;
    const [part] = await tx<{ qty: number; started: number }[]>`
      select p.qty,
        (select coalesce(sum(i.count - i.scrapped), 0)::int from plate_items i join plates pl on pl.id = i.plate_id
          where i.project_id = ${projectId} and i.elem = ${elem} and pl.status <> 'queued') as started
      from parts p where p.project_id = ${projectId} and p.elem = ${elem} and p.import_id is null`;
    if (!part) throw new NotFound(`no part ${elem}`);
    const kept = Math.min(part.started, part.qty);
    if (part.qty <= kept) throw new Forbidden(`every ${elem} is already printing or printed`);
    const [sending] = await tx`select 1 from printer_sends s join plate_items i on i.plate_id = s.plate_id
      where i.project_id = ${projectId} and i.elem = ${elem} and s.status in ('slicing', 'uploading', 'starting') limit 1`;
    if (sending) throw new Forbidden(`a plate with ${elem} on it is being sent to a printer; try again once it has started`);
    // Queued plates holding it go whole (pinned ones too); the re-plan lays the other pieces out again.
    await tx`delete from plates pl where pl.project_id = ${projectId} and pl.status = 'queued'
      and exists (select 1 from plate_items i where i.plate_id = pl.id and i.elem = ${elem})`;
    if (kept === 0) {
      // Started plates that list it (every piece on them sent back for a reprint, say) keep their history: the part
      // stays as a row with no pieces, which nothing plans or shows. Otherwise it goes entirely.
      const [history] = await tx`select 1 from plate_items where project_id = ${projectId} and elem = ${elem} limit 1`;
      if (history) {
        await tx`delete from step_parts where project_id = ${projectId} and elem = ${elem}`;
        await tx`update parts set qty = 0, pinned = false where project_id = ${projectId} and elem = ${elem}`;
      } else {
        await tx`delete from stage_progress where project_id = ${projectId} and elem = ${elem}`;
        await tx`delete from parts where project_id = ${projectId} and elem = ${elem}`;
      }
      return { removed: part.qty, kept: 0 };
    }
    // Keep `kept` pieces in the steps, dropping from the last steps first.
    let left = kept;
    for (const sp of await tx<{ step_id: number; qty: number }[]>`
      select sp.step_id, sp.qty from step_parts sp join build_steps b on b.id = sp.step_id join sections s on s.id = b.section_id
      where sp.project_id = ${projectId} and sp.elem = ${elem} order by s.position, b.position, b.id`) {
      const keep = Math.min(sp.qty, left);
      left -= keep;
      if (keep === 0) await tx`delete from step_parts where step_id = ${sp.step_id} and elem = ${elem}`;
      else if (keep < sp.qty) await tx`update step_parts set qty = ${keep} where step_id = ${sp.step_id} and elem = ${elem}`;
    }
    await tx`update parts set qty = ${kept}, pinned = false where project_id = ${projectId} and elem = ${elem}`;
    return { removed: part.qty - kept, kept };
  });
}

/**
 * After an import is committed: each of its sections lands on the board. A section that already exists by name gets
 * the pieces in its last step; a new one is added at the end with one step.
 */
export async function placeImported(sql: Sql, projectId: number, importId: number) {
  const groups = await sql<{ section: string; elems: string[]; qtys: number[] }[]>`
    select steps as section, array_agg(elem order by n) as elems, array_agg(qty order by n) as qtys
    from parts where project_id = ${projectId} and import_id = ${importId} group by steps order by min(n)`;
  for (const g of groups) {
    const [existing] = await sql<{ id: number }[]>`
      select b.id from sections s join build_steps b on b.section_id = s.id
      where s.project_id = ${projectId} and s.name = ${g.section} order by b.position desc limit 1`;
    const stepId = existing?.id ?? (await createSection(sql, projectId, g.section)).stepId;
    for (const [i, elem] of g.elems.entries())
      await sql`insert into step_parts (step_id, project_id, elem, qty) values (${stepId}, ${projectId}, ${elem}, ${g.qtys[i]}) on conflict do nothing`;
  }
}

// ---------- stages ----------

export async function stages(sql: Sql, projectId: number): Promise<Stage[]> {
  return sql<Stage[]>`select id, name, kind from stages where project_id = ${projectId} order by position, id`;
}

export const DEFAULT_STAGES = ["Assembled"];

/** A new project's pipeline: Printed, then whatever comes after. */
export async function createStages(sql: Sql, projectId: number, after = DEFAULT_STAGES) {
  await sql`insert into stages (project_id, name, position, kind) values (${projectId}, 'Printed', 1, 'print')`;
  for (const [i, name] of after.entries()) await sql`insert into stages (project_id, name, position) values (${projectId}, ${name}, ${i + 2})`;
}

/**
 * Replace the pipeline (PARSEC-T-7.4). Printed stays first whatever is sent; stages are matched by id so renaming
 * keeps their counts; a stage left out is deleted with its counts.
 */
export async function saveStages(sql: Sql, projectId: number, list: { id?: number; name: string }[]) {
  return sql.begin(async (tx) => {
    const current = await tx<Stage[]>`select id, name, kind from stages where project_id = ${projectId}`;
    const print = current.find((s) => s.kind === "print")!;
    const manual = list.filter((s) => s.id !== print.id);
    const head = list.find((s) => s.id === print.id);
    if (head) await tx`update stages set name = ${head.name} where id = ${print.id}`;
    for (const s of manual) if (s.id !== undefined && !current.some((c) => c.id === s.id)) throw new NotFound(`no stage ${s.id}`);
    const keep = manual.flatMap((s) => (s.id !== undefined ? [s.id] : []));
    await tx`delete from stages where project_id = ${projectId} and kind = 'manual' and id not in ${tx(keep.length ? keep : [0])}`;
    for (const [i, s] of manual.entries()) {
      if (s.id !== undefined) await tx`update stages set name = ${s.name}, position = ${i + 2} where id = ${s.id}`;
      else await tx`insert into stages (project_id, name, position) values (${projectId}, ${s.name}, ${i + 2})`;
    }
  });
}

export interface StepProgress {
  stepId: number;
  /** Per part in the step: pieces in the step, and how many have reached each stage (cumulative, by stage index). */
  parts: { elem: string; qty: number; reached: number[] }[];
  /** Has the whole step reached each stage? */
  complete: boolean[];
  /** Stage ids the step is marked at, with when. */
  marks: Record<number, string>;
}

export interface StageReport {
  stages: (Stage & { pieces: number; steps: number })[];
  pieces: number;
  steps: number;
  byStep: Map<number, StepProgress>;
}

/** Pieces and steps at every stage, derived from finished plates, counts and marks (PARSEC-T-7.4). */
export async function stageReport(sql: Sql, projectId: number, order?: StepRow[]): Promise<StageReport> {
  const [st, steps, alloc, [{ total }], printedRows, countRows, markRows] = await Promise.all([
    stages(sql, projectId),
    order ?? stepOrder(sql, projectId).then((o) => o.steps),
    allocations(sql, projectId),
    sql<{ total: number }[]>`select coalesce(sum(qty), 0)::int as total from parts where project_id = ${projectId} and import_id is null`,
    sql<{ elem: string; n: number; qty: number }[]>`
      select i.elem, sum(i.count - i.scrapped)::int as n, max(p.qty)::int as qty from plate_items i join plates pl on pl.id = i.plate_id
      join parts p on p.project_id = pl.project_id and p.elem = i.elem
      where pl.project_id = ${projectId} and pl.status = 'done' group by i.elem`,
    sql<{ step_id: number; elem: string; stage_id: number; n: number }[]>`select step_id, elem, stage_id, n from stage_progress where project_id = ${projectId}`,
    sql<{ step_id: number; stage_id: number; at: Date }[]>`select step_id, stage_id, at from step_marks where project_id = ${projectId}`,
  ]);
  const printed = new Map(printedRows.map((r) => [r.elem, Math.min(r.n, r.qty)]));
  const counts = new Map(countRows.map((r) => [`${r.step_id}|${r.elem}|${r.stage_id}`, r.n]));
  const marks = new Map<number, Record<number, string>>();
  for (const m of markRows) {
    const r = marks.get(m.step_id) ?? {};
    r[m.stage_id] = new Date(m.at).toISOString();
    marks.set(m.step_id, r);
  }
  const inStep = new Map<number, { elem: string; qty: number }[]>();
  for (const a of alloc) {
    const l = inStep.get(a.stepId) ?? [];
    l.push({ elem: a.elem, qty: a.qty });
    inStep.set(a.stepId, l);
  }

  // Finished pieces go to the earliest steps that use them.
  const printLeft = new Map(printed);
  const byStep = new Map<number, StepProgress>();
  const out = st.map((s) => ({ ...s, pieces: 0, steps: 0 }));
  for (const step of steps) {
    const m = marks.get(step.id) ?? {};
    // A mark at a stage counts for every stage before it too (glued means it was dry-fit).
    const markedFrom = st.reduce((acc, s, i) => (m[s.id] ? i : acc), -1);
    const parts = (inStep.get(step.id) ?? []).sort((a, b) => a.elem.localeCompare(b.elem)).map((p) => {
      const reached: number[] = [];
      for (const [i, s] of st.entries()) {
        if (s.kind === "print") {
          const n = Math.min(p.qty, printLeft.get(p.elem) ?? 0);
          printLeft.set(p.elem, (printLeft.get(p.elem) ?? 0) - n);
          reached.push(n);
        } else if (i <= markedFrom) reached.push(p.qty);
        else reached.push(Math.min(counts.get(`${step.id}|${p.elem}|${s.id}`) ?? 0, reached[i - 1] ?? p.qty));
      }
      return { elem: p.elem, qty: p.qty, reached };
    });
    const complete = st.map((s, i) => i <= markedFrom || (s.kind === "print" ? parts.every((p) => p.reached[i] >= p.qty) : parts.length > 0 && parts.every((p) => p.reached[i] >= p.qty)));
    for (const [i] of st.entries()) {
      if (complete[i]) out[i].steps++;
      if (st[i].kind !== "print") for (const p of parts) out[i].pieces += p.reached[i];
    }
    byStep.set(step.id, { stepId: step.id, parts, complete, marks: m });
  }
  // Printed counts every finished piece, in a step or not.
  const pi = st.findIndex((s) => s.kind === "print");
  if (pi >= 0) out[pi].pieces = [...printed.values()].reduce((a, b) => a + b, 0);
  return { stages: out, pieces: total, steps: steps.length, byStep };
}

async function stageIndex(sql: Sql, projectId: number, stageId: number) {
  const st = await stages(sql, projectId);
  const i = st.findIndex((s) => s.id === stageId);
  if (i < 0) throw new NotFound("no such stage");
  if (st[i].kind === "print") throw new Forbidden("pieces reach Printed when their plate is marked done");
  return { st, i };
}

/**
 * Move pieces on to a stage (PARSEC-T-7.4): for each (step, part), up to `n` more pieces (default: all that can),
 * never more than have reached the stage before. Returns how many moved.
 */
export async function advance(sql: Sql, projectId: number, stageId: number, items: { stepId: number; elem: string; n?: number }[], userId: string | null) {
  const { st, i } = await stageIndex(sql, projectId, stageId);
  const report = await stageReport(sql, projectId);
  let moved = 0;
  await sql.begin(async (tx) => {
    for (const it of items) {
      const p = report.byStep.get(it.stepId)?.parts.find((x) => x.elem === it.elem);
      if (!p) throw new NotFound(`${it.elem} isn't in that step`);
      const next = Math.min(p.reached[i - 1], p.reached[i] + (it.n ?? Infinity));
      if (next <= p.reached[i]) continue;
      moved += next - p.reached[i];
      await tx`insert into stage_progress (step_id, elem, stage_id, project_id, n) values (${it.stepId}, ${it.elem}, ${stageId}, ${projectId}, ${next})
        on conflict (step_id, elem, stage_id) do update set n = excluded.n, updated_at = now()`;
    }
    await tx`insert into events (user_id, project_id, action, after) values (${userId}, ${projectId}, 'stage_advance', ${tx.json({ stage: st[i].name, items, moved } as never)})`;
  });
  return { moved };
}

/** Set one count exactly (to correct a mistake). Lowering it below a mark takes the step's mark off from there on. */
export async function setCount(sql: Sql, projectId: number, stageId: number, stepId: number, elem: string, n: number, userId: string | null) {
  const { st, i } = await stageIndex(sql, projectId, stageId);
  const report = await stageReport(sql, projectId);
  const p = report.byStep.get(stepId)?.parts.find((x) => x.elem === elem);
  if (!p) throw new NotFound(`${elem} isn't in that step`);
  const value = Math.max(0, Math.min(n, p.reached[i - 1]));
  await sql.begin(async (tx) => {
    if (value < p.qty) await tx`delete from step_marks where step_id = ${stepId} and stage_id in ${tx(st.slice(i).map((s) => s.id))}`;
    await tx`insert into stage_progress (step_id, elem, stage_id, project_id, n) values (${stepId}, ${elem}, ${stageId}, ${projectId}, ${value})
      on conflict (step_id, elem, stage_id) do update set n = excluded.n, updated_at = now()`;
    await tx`insert into events (user_id, project_id, action, after) values (${userId}, ${projectId}, 'stage_count', ${tx.json({ stage: st[i].name, stepId, elem, n: value })})`;
  });
  return { n: value };
}

export class NeedsConfirm extends Error {}

/**
 * Mark a whole step as having reached a stage, or take the mark off (from that stage on). Skipping a hand-counted
 * stage before it needs `confirm`: for the v1 build that's gluing a step that was never dry-fit (PLAN.md D15).
 */
export async function markStep(sql: Sql, projectId: number, stepId: number, stageId: number, on: boolean, confirm: boolean, userId: string | null) {
  const { st, i } = await stageIndex(sql, projectId, stageId);
  await ensureStep(sql, projectId, stepId);
  const report = await stageReport(sql, projectId);
  const sp = report.byStep.get(stepId)!;
  await sql.begin(async (tx) => {
    if (on) {
      const prev = st[i - 1];
      if (prev.kind === "manual" && !sp.complete[i - 1] && !confirm) throw new NeedsConfirm(`this step never reached ${prev.name}`);
      await tx`insert into step_marks (step_id, stage_id, project_id, user_id) values (${stepId}, ${stageId}, ${projectId}, ${userId}) on conflict do nothing`;
      // Earlier hand-counted stages are reached too; record them so taking a later mark off keeps them.
      for (const s of st.slice(1, i)) await tx`insert into step_marks (step_id, stage_id, project_id, user_id) values (${stepId}, ${s.id}, ${projectId}, ${userId}) on conflict do nothing`;
      for (const p of sp.parts)
        for (const s of st.slice(1, i + 1))
          await tx`insert into stage_progress (step_id, elem, stage_id, project_id, n) values (${stepId}, ${p.elem}, ${s.id}, ${projectId}, ${p.qty})
            on conflict (step_id, elem, stage_id) do update set n = excluded.n, updated_at = now()`;
    } else {
      const later = st.slice(i).map((s) => s.id);
      await tx`delete from step_marks where step_id = ${stepId} and stage_id in ${tx(later)}`;
      await tx`delete from stage_progress where step_id = ${stepId} and stage_id in ${tx(later)}`;
    }
    await tx`insert into events (user_id, project_id, action, after) values (${userId}, ${projectId}, ${on ? "step_mark" : "step_unmark"}, ${tx.json({ stepId, stage: st[i].name })})`;
  });
}
