import { jobName } from "./telemetry.ts";
import { focusCovered, IN_FOCUS } from "./focus.ts";
import type { Sql } from "../db/index.ts";
import { dispatch, type DispatchInput, type DPlate, type Lane, type Slot } from "./dispatch.ts";
import { awayFor, handsOn, nextStart } from "./handsOn.ts";
import { paces } from "./pace.ts";
import { blocksFor, cleanedFor } from "./upkeep.ts";
import { listProjects, projectFaces } from "./projects.ts";
import { userPrinters } from "./printers.ts";
import { glances, overview, pendingCheckIns } from "./service.ts";
import { projectStocks, type StockRow } from "./shelf.ts";
import { hours, plateNo, printName } from "../shared/format.ts";

/**
 * The workshop at a glance (PARSEC-T-16.3) and its shared printer queues (PARSEC-T-16.5): every project a user
 * belongs to, the printers they own, what each prints next across projects (dispatch.ts), the hands-on jobs that
 * follow from it, and a ranked list of what needs them. Built from each project's own overview and stock, so it agrees
 * with the project pages.
 */

export type ProjectStatus = "waiting" | "done" | "paused" | "blocked" | "at_risk" | "on_track";
export type Severity = "bad" | "warn" | "info";

export interface Attention {
  id: string;
  kind: "ask" | "checkin" | "idle" | "finishing" | "short" | "paused" | "late" | "too_big" | "empty";
  severity: Severity;
  title: string;
  detail: string;
  /** When it happens, for "finishing" (ISO); the page says it in local time. */
  at?: string;
  projectId: number | null;
  printerId: number | null;
  action: { label: string; to: string } | null;
}

interface PlateRow {
  id: number;
  seq: number;
  status: string;
  printerId: number;
  projectId: number;
  slug: string;
  project: string;
  filamentCode: string;
  filament: string;
  hex: string;
  pieces: number;
  grams: number;
  seconds: number;
  startedAt: Date | null;
  holdUntil: Date | null;
  downloadedAt: Date | null;
  /** A multi-colour plate's filaments in slot order (PARSEC-T-22.5); null for one colour. */
  slots: { code: string; name: string; hex: string }[] | null;
}

async function plates(sql: Sql, where: ReturnType<Sql>, order: ReturnType<Sql>, limit?: number): Promise<PlateRow[]> {
  const rows = await sql<PlateRow[]>`
    select p.id, p.seq, p.status, p.printer_id as "printerId", pj.id as "projectId", pj.slug, pj.name as project, p.filament_code as "filamentCode",
      coalesce(f.name, p.filament_code) as filament, coalesce(f.hex, '#888888') as hex, p.pieces, p.grams, p.seconds, p.started_at as "startedAt", p.hold_until as "holdUntil", p.downloaded_at as "downloadedAt",
      (select json_agg(json_build_object('code', u.c, 'name', coalesce(ff.name, u.c), 'hex', coalesce(ff.hex, '#888888')) order by u.o)
        from unnest(p.filaments) with ordinality as u(c, o) left join filaments ff on ff.code = u.c) as slots
    from plates p join projects pj on pj.id = p.project_id left join filaments f on f.code = p.filament_code
    where ${where} order by ${order} ${limit ? sql`limit ${limit}` : sql``}`;
  // What a plate really takes on its printer, going by its last prints (PARSEC-T-45.1).
  const pace = await paces(sql, [...new Set(rows.map((r) => r.printerId))]);
  return rows.map((r) => ({ ...r, seconds: Math.round(r.seconds * (pace.get(r.printerId)?.factor ?? 1)) }));
}

/** Due date (YYYY-MM-DD) vs. estimated finish (ISO): late when it finishes after the end of the due day. */
const lateFor = (due: string | null, eta: string) => due !== null && new Date(eta).getTime() > new Date(`${due}T23:59:59`).getTime();

type Listed = Awaited<ReturnType<typeof listProjects>>[number];

/** Each active project with its overview, stock and whether it will miss its due date. */
export async function health(sql: Sql, projects: Listed[]) {
  const ids = projects.map((p) => p.id);
  const [seen, stocks] = ids.length ? await Promise.all([glances(sql, ids), projectStocks(sql, ids)]) : [new Map() as Awaited<ReturnType<typeof glances>>, new Map() as Awaited<ReturnType<typeof projectStocks>>];
  const out = new Map<number, { p: Listed; o: Glance; short: StockRow[]; late: boolean; done: boolean }>();
  for (const p of projects) {
    const o = seen.get(p.id);
    // Deleted since the list was read.
    if (!o) continue;
    const short = stocks.get(p.id)!.filter((s) => s.short);
    const done = o.progress.of > 0 && o.progress.pieces >= o.progress.of;
    out.set(p.id, { p, o, short, late: !done && lateFor(p.dueDate, o.eta.date), done });
  }
  return out;
}

type Glance = Awaited<ReturnType<typeof glances>> extends Map<number, infer G> ? G : never;
export type Health = Awaited<ReturnType<typeof health>>;

const brief = (p: PlateRow) => ({ id: p.id, seq: p.seq, projectId: p.projectId, slug: p.slug, project: p.project, filamentCode: p.filamentCode, filament: p.filament, hex: p.hex, slots: p.slots, pieces: p.pieces, grams: p.grams, hours: p.seconds / 3600 });
/** gcode_state while something is on the bed being made. */
const RUNNING = ["PREPARE", "SLICING", "RUNNING", "PAUSE"];
/** A print that hasn't said how long it takes. */
const NO_IDEA_MS = 60 * 60_000;

const slotView = (s: Slot) => ({
  id: s.plate.id,
  seq: s.plate.seq,
  projectId: s.projectId,
  slug: s.slug,
  project: s.project,
  filamentCode: s.plate.filamentCode,
  filament: s.plate.filament,
  hex: s.plate.hex,
  slots: s.plate.slots ?? null,
  pieces: s.plate.pieces,
  grams: s.plate.grams,
  hours: s.plate.seconds / 3600,
  start: new Date(s.start).toISOString(),
  end: new Date(s.end).toISOString(),
  swap: s.swap,
  materialChange: s.materialChange,
  material: s.material,
  why: s.why,
  downloadedAt: s.plate.downloadedAt ?? null,
  ...(s.waits ? { waits: true } : {}),
});

/** What planning a user's printers reads from the database. */
async function readQueues(sql: Sql, userId: string, h: Health) {
  const printers = await userPrinters(sql, userId);
  const ids = printers.map((p) => p.id);
  const owned = [...new Set(printers.map((p) => p.ownerId))];
  const [blocks, away, hands, others] = await Promise.all([
    blocksFor(sql, ids),
    awayFor(sql, owned),
    // Plates start in the hands-on hours of whoever owns the printer (PARSEC-T-16.8, P-19).
    Promise.all(owned.map(async (o) => [o, await handsOn(sql, o)] as const)),
    // Every printer's queue is the same for everyone who sees it (PARSEC-P-19): add the other active projects on these
    // printers, ones this user isn't in (theirs on a shared printer, or a guest's on one of theirs).
    sql<{ id: number }[]>`
      select distinct pj.id from project_printers pp join projects pj on pj.id = pp.project_id
      where pp.printer_id = any(${ids}::int[]) and pj.archived_at is null and not pj.setup and not (pj.id = any(${[...h.keys()]}::int[]))`,
  ]);
  const guests: Health = others.length ? await health(sql, await listProjects(sql, userId, { runout: true, ids: others.map((r) => r.id) })) : new Map();
  const projectIds = [...h.keys(), ...guests.keys()];
  const [owners, rows, live, lasts] = await Promise.all([
    sql<{ project_id: number; user_id: string }[]>`select project_id, user_id from project_members where role = 'owner' and project_id = any(${projectIds}::int[])`,
    // What's on each bed, and every active project's queue on each printer, unless it's paused there.
    plates(
      sql,
      sql`p.printer_id = any(${ids}::int[]) and (p.status = 'printing' or (p.status = 'queued' and pj.id = any(${projectIds}::int[])
        and not exists (select 1 from project_printers pp where pp.project_id = p.project_id and pp.printer_id = p.printer_id and pp.paused))
        -- A finished plate whose file is on the printer again.
        or (p.status = 'done' and exists (select 1 from printer_status s where s.printer_id = p.printer_id and s.plate_id = p.id and s.state = any(${RUNNING}))))`,
      sql`p.printer_id, p.project_id, p.position`,
    ),
    sql<{ printer_id: number; connected: boolean; percent: number | null; remaining_min: number | null; prompt: string | null; prompt_plate_id: number | null; state: string | null; job: string | null; plate_id: number | null; updated_at: Date }[]>`
      select s.printer_id, s.connected, s.percent, s.remaining_min, s.prompt, s.prompt_plate_id, s.state, s.job, s.plate_id, s.updated_at from printer_status s
      where s.printer_id = any(${ids}::int[]) and exists (select 1 from printers w where w.id = s.printer_id and w.connection <> 'none')`,
    // What's loaded: the plate on the bed, else the last one printed here, from any project.
    sql<{ printer_id: number; filament_code: string; project_id: number; material: string; name: string; hex: string }[]>`
      select distinct on (p.printer_id) p.printer_id, p.filament_code, p.project_id, pj.material, coalesce(f.name, p.filament_code) as name, coalesce(f.hex, '#888888') as hex
      from plates p join projects pj on pj.id = p.project_id left join filaments f on f.code = p.filament_code
      where p.printer_id = any(${ids}::int[]) and p.status in ('printing', 'done')
      order by p.printer_id, (p.status = 'printing') desc, coalesce(p.done_at, p.started_at) desc nulls last`,
  ]);
  const covered = new Map<string, Promise<Set<number>>>();
  return {
    printers,
    blocks,
    away,
    startableBy: new Map<string, (t: number) => number>(hands.map(([o, h]) => [o, nextStart(h, away.get(o))])),
    guests,
    owners: new Set(owners.map((r) => `${r.project_id}:${r.user_id}`)),
    printing: rows.filter((r) => r.status === "printing"),
    again: rows.filter((r) => r.status === "done"),
    queued: Map.groupBy(rows.filter((r) => r.status === "queued"), (r) => r.printerId),
    liveBy: new Map(live.map((l) => [l.printer_id, l])),
    lastBy: new Map(lasts.map((l) => [l.printer_id, l])),
    /** focus.ts's plates the shelf covers: read once for each project's colour. */
    covered(owner: string, projectId: number, code: string, grams: number) {
      const key = `${owner}|${projectId}|${code}|${grams}`;
      return covered.get(key) ?? covered.set(key, focusCovered(sql, owner, projectId, code, grams)).get(key)!;
    },
  };
}

/**
 * One request plans the same queues several times over: settling who's late takes up to two passes, and the page's own
 * plan is another. They share what they read, kept with the Health they're for, so it goes when the request does.
 */
const queuesRead = new WeakMap<Health, Map<string, ReturnType<typeof readQueues>>>();
function queuesFor(sql: Sql, userId: string, h: Health) {
  const mine = queuesRead.get(h) ?? queuesRead.set(h, new Map()).get(h)!;
  return mine.get(userId) ?? mine.set(userId, readQueues(sql, userId, h)).get(userId)!;
}

/**
 * Each of the user's printers: what's on it, when it's free, and what it prints after that across projects, by the
 * agreed rules (dispatch.ts), out to `horizonHours`. `h` is from this request's own `health()`: the queues are read
 * once for each, so don't change plates between two calls with the same one.
 */
export async function timelines(sql: Sql, userId: string, h: Health, opts: { horizonHours: number; maxPlates: number; countWaiting?: boolean; ignoreShort?: boolean }) {
  const { printers, blocks, away, startableBy, guests, owners, printing, again, queued: queues, liveBy, lastBy, covered: coveredBy } = await queuesFor(sql, userId, h);
  const now = Date.now();
  const all: Health = guests.size ? new Map([...h, ...guests]) : h;
  const ownedBy = (projectId: number, userId: string) => owners.has(`${projectId}:${userId}`);
  const material = new Map([...all.values()].map((x) => [x.p.id, x.p.material as string]));
  const shortCodes = new Map([...all.values()].map((x) => [x.p.id, new Set(x.short.map((s) => s.code))]));
  const out = [];
  for (const pr of printers) {
    const now_ = printing.find((p) => p.printerId === pr.id) ?? null;
    const l = liveBy.get(pr.id);
    let finishAt: number | null = null;
    if (now_) finishAt = l?.connected && l.remaining_min !== null ? l.updated_at.getTime() + l.remaining_min * 60_000 : now_.startedAt ? now_.startedAt.getTime() + now_.seconds * 1000 : null;
    const overdue = !!now_ && finishAt !== null && finishAt < now - 10 * 60_000 && !l?.connected;
    const mayName = (projectId: number) => all.has(projectId) && (!!all.get(projectId)!.p.role || all.get(projectId)!.p.public || pr.access === "owner");
    const unnamed = { slug: "", project: "Someone else's project" };
    // Something no plate stands for: a print started elsewhere, or a finished plate's file once more. It has the bed until
    // it's done. From a printer that dropped off mid-print, until it said it would be.
    const copy = again.find((p) => p.printerId === pr.id && p.id === l?.plate_id) ?? null;
    const left = l?.remaining_min ? l.remaining_min * 60_000 : l?.connected ? NO_IDEA_MS : 0;
    const outsideEnd = !now_ && l?.state && RUNNING.includes(l.state) ? Math.max(l.updated_at.getTime() + left, l.connected ? now + 60_000 : 0) : null;
    const outside = outsideEnd !== null && outsideEnd > now
      ? { name: !l!.plate_id && l!.job ? printName(jobName(l!.job)!) : null, plate: copy ? { ...brief(copy), ...(mayName(copy.projectId) ? {} : unnamed) } : null, finishAt: new Date(outsideEnd).toISOString(), percent: l!.percent }
      : null;
    const startAt = Math.max(now, finishAt ?? outsideEnd ?? now);
    const last = lastBy.get(pr.id);
    const queued = queues.get(pr.id) ?? [];
    const lanes: Lane[] = [];
    for (const x of all.values()) {
      const mine = queued.filter((q) => q.projectId === x.p.id);
      if (!mine.length) continue;
      const short = shortCodes.get(x.p.id)!;
      // A project this user can't see shows as someone's, not by name; the printer's owner sees its guests' (P-19).
      const hidden = !x.p.role && !x.p.public && pr.access !== "owner";
      lanes.push({
        projectId: x.p.id,
        slug: hidden ? "" : x.p.slug,
        project: hidden ? "Someone else's project" : x.p.name,
        guest: !ownedBy(x.p.id, pr.ownerId),
        late: x.late,
        rank: x.p.rank,
        first: x.p.runout,
        focus: x.o.printers.find((p) => p.id === pr.id)?.focus ?? null,
        material: x.p.material,
        // A run-out plate finishes the spool that's in the AMS, whatever the shelf says.
        plates: mine.map((q): DPlate => ({ id: q.id, seq: q.seq, filamentCode: q.filamentCode, filament: q.filament, hex: q.hex, slots: q.slots, seconds: q.seconds, grams: q.grams, pieces: q.pieces, short: !opts.ignoreShort && !x.p.runout && short.has(q.filamentCode), notBefore: q.holdUntil?.getTime() ?? null, downloadedAt: q.downloadedAt?.toISOString() ?? null })),
      });
    }
    // A colour being finished keeps going while the shelf covers the next plate, so part-used rolls get used up (focus.ts).
    for (const l of lanes) {
      if (!l.focus || l.guest || l.first) continue;
      const stock = all.get(l.projectId)!.short.find((s) => s.code === l.focus);
      if (!stock) continue;
      const covered = await coveredBy(pr.ownerId, l.projectId, l.focus, stock.onHand - stock.needAhead);
      for (const p of l.plates) if (covered.has(p.id)) p.short = false;
    }
    const spoolGrams = Math.max(1000, ...[...all.values()].map((x) => x.o.settings.spoolGrams ?? 1000));
    const input: DispatchInput = {
      startAt,
      loadedFilament: last?.filament_code ?? null,
      loadedMaterial: last ? (material.get(last.project_id) ?? last.material) : null,
      lanes,
      horizonHours: opts.horizonHours,
      maxPlates: opts.maxPlates,
      spoolGrams,
      startable: startableBy.get(pr.ownerId),
      away: away.get(pr.ownerId)?.map((a) => ({ from: a.from.getTime(), to: a.to.getTime() })),
      blocked: blocks.get(pr.id)?.map((b) => ({ from: b.from.getTime(), to: b.to?.getTime() ?? Infinity })),
      countWaiting: opts.countWaiting,
    };
    const d = dispatch(input);
    const down = blocks.get(pr.id)?.find((b) => b.from.getTime() <= now);
    const started = now_?.startedAt ? now_.startedAt.getTime() : null;
    const progress = l?.connected && l.percent !== null ? l.percent / 100 : started && finishAt ? Math.min(0.99, Math.max(0, (now - started) / (finishAt - started))) : null;
    out.push({
      printer: pr,
      input,
      live: l ?? null,
      blocks: (blocks.get(pr.id) ?? []).map((b) => ({ id: b.id, from: b.from.toISOString(), to: b.to?.toISOString() ?? null, note: b.note, moved: b.stays !== null })),
      /** Down for maintenance now. */
      down: down ? { id: down.id, to: down.to?.toISOString() ?? null, note: down.note } : null,
      /** When its owner is away. */
      away: (away.get(pr.ownerId) ?? []).map((a) => ({ from: a.from.toISOString(), to: a.to.toISOString() })),
      /** Plates wait for it with nobody knowing when it's back. */
      noReturn: !!blocks.get(pr.id)?.some((b) => !b.to),
      /** What the plan takes to be loaded: what printed here last. */
      loaded: last ? { name: last.name, hex: last.hex } : null,
      printing: now_ ? { ...brief(now_), ...(mayName(now_.projectId) ? {} : unnamed), startedAt: now_.startedAt, finishAt: finishAt ? new Date(finishAt).toISOString() : null, progress, overdue } : null,
      outside,
      freeAt: new Date(startAt).toISOString(),
      slots: d.slots.map(slotView),
      waiting: d.waiting.map((w) => ({ id: w.plate.id, seq: w.plate.seq, projectId: w.projectId, slug: w.slug, project: w.project, filament: w.plate.filament, hex: w.plate.hex, hours: w.plate.seconds / 3600 })),
      queued: queued.length,
    });
  }
  return out;
}

export type Timeline = Awaited<ReturnType<typeof timelines>>[number];

/** A printer's place in /printers/<ref>: its code, and for one shared with you its id too, as codes are only unique per owner. */
export const printerRef = (p: { id: number; code: string; access: string }) => (p.access === "owner" ? p.code : `${p.code}-${p.id}`);

/**
 * Finish dates from the shared queues (PARSEC-T-16.8): each project finishes when its last plate does on the user's
 * printers, every project's plates in dispatch order and each started only in hands-on hours. Replaces the estimate in
 * each overview (printing hours over a busy share) where the project has plates on these printers. Being late moves a
 * project up the queues (dispatch rule 6), which moves dates, so a change in who's late is settled with one more pass.
 *
 * Plates waiting for filament count too (PARSEC-T-38.4), after everything that can print now, as if the filament had
 * arrived by then; `needsFilament` says the date depends on it.
 */
export async function settleFinish(sql: Sql, userId: string, h: Health) {
  for (let pass = 0; pass < 2; pass++) {
    const tl = await timelines(sql, userId, h, { horizonHours: 24 * 730, maxPlates: 5000, countWaiting: true });
    const ends = new Map<number, number>();
    const waiting = new Set<number>();
    const without = new Map<number, string>();
    const last = (id: number, at: number) => ends.set(id, Math.max(ends.get(id) ?? 0, at));
    for (const t of tl) {
      if (t.printing?.finishAt) last(t.printing.projectId, Date.parse(t.printing.finishAt));
      for (const s of t.slots) {
        last(s.projectId, Date.parse(s.end));
        if (s.waits) waiting.add(s.projectId);
      }
      // A printer nobody knows the return of holds plates no date can count.
      if (t.noReturn) {
        const planned = new Set(t.slots.map((s) => s.id));
        for (const l of t.input.lanes) if (l.plates.some((p) => !planned.has(p.id))) without.set(l.projectId, t.printer.name);
      }
    }
    let changed = false;
    for (const x of h.values()) {
      const end = ends.get(x.p.id);
      if (end === undefined || x.done) continue;
      x.o.eta = { ...x.o.eta, date: new Date(end).toISOString(), days: Math.max(0, (end - Date.now()) / 86400_000), handsOn: true, needsFilament: waiting.has(x.p.id), needsPrinter: without.get(x.p.id) ?? null };
      const late = lateFor(x.p.dueDate, x.o.eta.date);
      if (late !== x.late) changed = true;
      x.late = late;
    }
    if (!changed) return;
  }
}

/** A project's overview with its finish date from its owner's shared queues (PARSEC-T-16.8). */
export async function overviewWithFinish(sql: Sql, projectId: number) {
  const [owner] = await sql<{ user_id: string }[]>`select user_id from project_members where project_id = ${projectId} and role = 'owner' limit 1`;
  if (owner) {
    const active = (await listProjects(sql, owner.user_id, { runout: true })).filter((p) => p.role && !p.archivedAt);
    if (active.some((p) => p.id === projectId)) {
      const h = await health(sql, active);
      await settleFinish(sql, owner.user_id, h);
      const mine = h.get(projectId);
      if (mine) return { ...(await overview(sql, projectId)), eta: mine.o.eta };
    }
  }
  return overview(sql, projectId);
}

/**
 * The hands-on jobs that follow from the timelines: clear a bed, load a spool, switch material (PARSEC-T-16.5). Each is
 * for when its plate is planned to start (in hands-on hours), so the list and the timeline give the same time.
 */
function jobs(tl: Timeline[], withinHours: number) {
  const until = Date.now() + withinHours * 3600_000;
  const out: { at: string; printerId: number; printer: string; kind: "start" | "clear" | "swap" | "material"; title: string; detail: string; overdue: boolean; plate: { id: number; slug: string } | null }[] = [];
  for (const t of tl) {
    // The hands-on work on a shared printer is its owner's (PARSEC-P-19).
    if (t.printer.access !== "owner") continue;
    const name = t.printer.name;
    let first = true;
    for (const s of t.slots) {
      const at = s.start;
      if (new Date(at).getTime() > until) break;
      const onBed = first ? !!(t.printing ?? t.outside) : true;
      const kind = s.materialChange ? "material" : s.swap ? "swap" : onBed ? "clear" : "start";
      const what = `${s.project} ${plateNo(s.seq)}`;
      const title =
        kind === "material"
          ? `Switch to ${s.material === "petg-hf" ? "PETG HF" : "PLA"}: clean the plate, load ${s.filament}`
          : kind === "swap"
            ? `${onBed ? "Clear the bed, then load" : "Load"} ${s.filament}`
            : kind === "clear"
              ? "Clear the bed"
              : `Start ${what}`;
      out.push({ at, printerId: t.printer.id, printer: name, kind, title, detail: kind === "start" ? `${s.filament}, ${hours(s.hours)}` : `Then ${what} in ${s.filament}`, overdue: first && !!t.printing?.overdue, plate: { id: s.id, slug: s.slug } });
      first = false;
    }
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

export async function workspace(sql: Sql, userId: string) {
  const all = (await listProjects(sql, userId, { runout: true })).filter((p) => p.role);
  const active = all.filter((p) => !p.archivedAt);
  const h = await health(sql, active);
  await settleFinish(sql, userId, h);
  const tl = await timelines(sql, userId, h, { horizonHours: 48, maxPlates: 4 });

  // ---------- projects ----------
  const faces = await projectFaces(sql, userId, all.filter((p) => !p.runout).map((p) => p.id));
  const cards = [];
  const shortByCode = new Map<string, { code: string; name: string; hex: string; need: number; onHand: number; projects: { id: number; slug: string; name: string }[] }>();
  for (const { p, o, short, late, done } of h.values()) {
    // Run-out prints are on the printers' queues, not a project of their own (PARSEC-T-14.3).
    if (p.runout) continue;
    for (const s of short) {
      const e = shortByCode.get(s.code) ?? { code: s.code, name: s.name, hex: s.hex, need: 0, onHand: s.onHand, projects: [] };
      // Everything claimed up to the lowest blocked project on the list: what the shelf has to cover.
      e.need = Math.max(e.need, s.needAhead + s.needNext);
      e.projects.push({ id: p.id, slug: p.slug, name: p.name });
      shortByCode.set(s.code, e);
    }
    const pausedOn = o.printers.filter((pr) => pr.paused).map((pr) => ({ id: pr.id, name: pr.name }));
    const allPaused = o.printers.length > 0 && pausedOn.length === o.printers.length;
    const status: ProjectStatus = o.progress.of === 0 ? "waiting" : done ? "done" : allPaused ? "paused" : short.length ? "blocked" : late ? "at_risk" : "on_track";
    cards.push({
      id: p.id,
      slug: p.slug,
      name: p.name,
      kind: p.kind,
      public: p.public,
      material: p.material,
      role: p.role,
      rank: p.rank,
      dueDate: p.dueDate,
      status,
      late,
      progress: { pieces: o.progress.pieces, of: o.progress.of, percent: o.progress.percent },
      eta: o.progress.of > 0 && !done ? o.eta.date : null,
      needsFilament: !done && !!o.eta.needsFilament,
      printerHoursLeft: o.eta.remainingPrinterHours,
      printers: o.printers.map((pr) => ({ id: pr.id, name: pr.name, paused: pr.paused, queued: pr.queued.n, printing: pr.printing.n, hours: (pr.queued.seconds + pr.printing.seconds) / 3600 })),
      pausedOn,
      short: short.map((s) => ({ code: s.code, name: s.name, hex: s.hex, need: s.needNext, ahead: s.needAhead, onHand: s.onHand })),
      tooBig: o.needsSplit.length,
      ...faces.get(p.id)!,
    });
  }

  // ---------- printers ----------
  const printerCards = tl.map((t) => ({
    id: t.printer.id,
    code: t.printer.code,
    ref: printerRef(t.printer),
    access: t.printer.access,
    owner: t.printer.access === "owner" ? null : t.printer.owner,
    name: t.printer.name,
    model: t.printer.model,
    bed: t.printer.bed,
    watched: !!t.live,
    connected: t.live?.connected ?? false,
    printing: t.printing,
    outside: t.outside,
    down: t.down,
    next: t.slots.slice(0, 3),
    focus: [] as { slug: string; project: string; name: string; hex: string; plates: number; grams: number }[],
    pausedFor: [] as { id: number; slug: string; name: string }[],
  }));
  // Where each printer is paused, and the colour it sticks to, project by project (focus.ts).
  const links = tl.length
    ? await sql<{ printer_id: number; project_id: number; slug: string; name: string; paused: boolean; colour: string | null; hex: string | null; plates: number; grams: number }[]>`
        select pp.printer_id, pj.id as project_id, pj.slug, pj.name, pp.paused, f.name as colour, f.hex, coalesce(n.plates, 0) as plates, coalesce(n.grams, 0) as grams
        from project_printers pp join projects pj on pj.id = pp.project_id left join filaments f on f.code = pp.focus_filament
          left join lateral (
            select count(*)::int as plates, sum(p.grams)::float as grams from plates p
            where f.code is not null and p.project_id = pp.project_id and p.printer_id = pp.printer_id and p.status in ('queued', 'printing') and ${IN_FOCUS(sql)}) n on true
        where (pp.paused or f.code is not null) and pp.printer_id = any(${tl.map((t) => t.printer.id)}::int[]) and pj.archived_at is null order by pj.rank`
    : [];
  const pausedRows = links.filter((r) => r.paused);
  for (const c of printerCards) {
    c.pausedFor = pausedRows.filter((r) => r.printer_id === c.id).map((r) => ({ id: r.project_id, slug: r.slug, name: r.name }));
    // Only projects this person is in: the rest aren't named.
    c.focus = links.filter((r) => r.printer_id === c.id && !r.paused && r.colour && h.has(r.project_id)).map((r) => ({ slug: r.slug, project: r.name, name: r.colour!, hex: r.hex!, plates: r.plates, grams: r.grams }));
  }

  // ---------- what needs you, worst first ----------
  const attention: Attention[] = [];
  for (const t of tl) {
    const name = t.printer.name;
    const l = t.live;
    if (l?.prompt === "failed" && l.prompt_plate_id) {
      const [pl] = await plates(sql, sql`p.id = ${l.prompt_plate_id}`, sql`p.id`);
      if (pl) attention.push({ id: `ask-${t.printer.id}`, kind: "ask", severity: "bad", title: `${name} stopped early`, detail: `Did ${pl.project} ${plateNo(pl.seq)} fail?`, projectId: pl.projectId, printerId: t.printer.id, action: { label: "Answer", to: `/p/${pl.slug}/plates/${pl.id}` } });
    }
    const up = t.slots[0];
    const p = t.printing;
    if (!p && up && !t.down && !t.away.some((a) => Date.parse(a.from) <= Date.now())) {
      attention.push({ id: `idle-${t.printer.id}`, kind: "idle", severity: "warn", title: `${name} is free`, detail: `Next: ${up.project} ${plateNo(up.seq)} in ${up.filament}`, projectId: up.projectId, printerId: t.printer.id, action: { label: "Start it", to: `/p/${up.slug}/plates/${up.id}` } });
    } else if (p?.overdue) {
      attention.push({
        id: `overdue-${t.printer.id}`,
        kind: "finishing",
        severity: "warn",
        title: `${name} should be done`,
        detail: `${p.project} ${plateNo(p.seq)} was due off the bed${up ? `; next is ${up.project} ${plateNo(up.seq)}` : ""}. Mark it done or failed`,
        at: p.finishAt ?? undefined,
        projectId: p.projectId,
        printerId: t.printer.id,
        action: { label: "Mark it", to: `/p/${p.slug}/plates/${p.id}` },
      });
    } else if (p?.finishAt && new Date(p.finishAt).getTime() - Date.now() < 12 * 3600_000) {
      attention.push({
        id: `finishing-${t.printer.id}`,
        kind: "finishing",
        severity: "info",
        title: `${name} frees up`,
        detail: up ? `Next: ${up.project} ${plateNo(up.seq)}${up.materialChange ? `; switch to ${up.material === "petg-hf" ? "PETG HF" : "PLA"} and load ${up.filament}` : up.swap ? `; swap ${p.filament} for ${up.filament}` : ` in ${up.filament}`}` : "Nothing queued after this plate",
        at: p.finishAt,
        projectId: p.projectId,
        printerId: t.printer.id,
        action: up ? { label: up.swap ? "Plan swap" : "See plate", to: `/p/${up.slug}/plates/${up.id}` } : null,
      });
    }
  }
  // Plates off the bed that nobody has said how they went (PARSEC: print check-in), in projects that ask, newest first.
  const unchecked = (await pendingCheckIns(sql, userId)).slice(0, 6);
  for (const u of unchecked)
    attention.push({
      id: `checkin-${u.id}`,
      kind: "checkin",
      severity: "warn",
      title: `${u.printerName} finished ${u.project} ${plateNo(u.seq)}`,
      detail: `How did ${u.pieces === 1 ? "it" : `the ${u.pieces} pieces`} come out?`,
      projectId: u.projectId,
      printerId: u.printerId,
      action: { label: "Check it", to: `/p/${u.slug}/plates/${u.id}` },
    });
  for (const s of shortByCode.values()) {
    const missing = Math.max(0, s.need - s.onHand);
    attention.push({
      id: `short-${s.code}`,
      kind: "short",
      severity: "bad",
      title: `${s.name}: ${kgText(missing)} short`,
      detail: `${s.projects.map((p) => p.name).join(", ")} ${s.projects.length > 1 ? "need" : "needs"} ${kgText(s.need)} soon; the shelf has ${kgText(s.onHand)}`,
      projectId: s.projects[0]?.id ?? null,
      printerId: null,
      action: { label: "Open shelf", to: "/filament" },
    });
  }
  for (const r of pausedRows) {
    if (!h.has(r.project_id)) continue;
    const pname = tl.find((t) => t.printer.id === r.printer_id)?.printer.name;
    attention.push({ id: `paused-${r.printer_id}-${r.project_id}`, kind: "paused", severity: "warn", title: `${pname} is paused for ${r.name}`, detail: `${r.name}'s plates skip it until you resume`, projectId: r.project_id, printerId: r.printer_id, action: { label: "Resume", to: `/p/${r.slug}/queues` } });
  }
  for (const c of cards) {
    if (c.late && c.eta && c.dueDate)
      attention.push({ id: `late-${c.id}`, kind: "late", severity: "warn", title: `${c.name} finishes after it's due`, detail: `Due ${c.dueDate}; at this pace it finishes ${c.eta.slice(0, 10)}. It goes first on the printers until it's back on track`, projectId: c.id, printerId: null, action: { label: "See schedule", to: "/schedule" } });
    if (c.tooBig > 0 && c.status !== "done")
      attention.push({ id: `too-big-${c.id}`, kind: "too_big", severity: "warn", title: `${c.tooBig} ${c.tooBig === 1 ? "part is" : "parts are"} too big for any printer`, detail: `${c.name}: split them or mark them bought`, projectId: c.id, printerId: null, action: { label: "Open parts", to: `/p/${c.slug}/parts` } });
    if (c.status === "waiting" && c.role !== "view")
      attention.push({ id: `empty-${c.id}`, kind: "empty", severity: "info", title: `${c.name} has no parts yet`, detail: "Import files or share a drop-off link", projectId: c.id, printerId: null, action: { label: "Import files", to: `/p/${c.slug}/import` } });
  }
  const rank: Record<Severity, number> = { bad: 0, warn: 1, info: 2 };
  const kindRank: Attention["kind"][] = ["ask", "checkin", "short", "idle", "paused", "late", "finishing", "too_big", "empty"];
  attention.sort((a, b) => rank[a.severity] - rank[b.severity] || kindRank.indexOf(a.kind) - kindRank.indexOf(b.kind));

  return { projects: cards, archived: all.filter((p) => p.archivedAt && !p.runout).map((p) => ({ id: p.id, slug: p.slug, name: p.name, role: p.role, material: p.material, dueDate: p.dueDate, pieces: p.pieces, archivedAt: p.archivedAt, ...faces.get(p.id)! })), printers: printerCards, attention };
}

function kgText(g: number) {
  return g >= 1000 ? `${(g / 1000).toFixed(1)} kg` : `${Math.round(g)} g`;
}

/**
 * The shared printer queues (PARSEC-T-16.5): for each of the user's printers, what's on it and the plates it prints
 * next across projects for `days` days, with spool swaps and material changes marked, plates held back for filament,
 * and the hands-on jobs for the next day. `countWaiting` plans the plates waiting for filament too, after the rest.
 */
export async function schedule(sql: Sql, userId: string, days = 7, countWaiting = false) {
  const active = (await listProjects(sql, userId, { runout: true })).filter((p) => p.role && !p.archivedAt);
  const h = await health(sql, active);
  await settleFinish(sql, userId, h);
  const tl = await timelines(sql, userId, h, { horizonHours: days * 24, maxPlates: 400, countWaiting });
  const cleaned = await cleanedFor(sql, tl.map((t) => t.printer.id));
  return {
    from: new Date().toISOString(),
    days,
    away: (await awayFor(sql, [userId])).get(userId) ?? [],
    projects: [...h.values()].map(({ p, late }) => ({ id: p.id, slug: p.slug, name: p.name, rank: p.rank, material: p.material, late, runout: p.runout })),
    printers: tl.map((t) => ({
      id: t.printer.id,
      code: t.printer.code,
      ref: printerRef(t.printer),
      access: t.printer.access,
      name: t.printer.name,
      watched: !!t.live,
      printing: t.printing,
      outside: t.outside,
      freeAt: t.freeAt,
      queued: t.queued,
      slots: t.slots,
      waiting: t.waiting,
      loaded: t.loaded,
      blocks: t.blocks,
      away: t.away,
      cleaned: cleaned.get(t.printer.id) ?? null,
    })),
    jobs: jobs(tl, 24),
  };
}
