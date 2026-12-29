import { printName } from "../shared/format.ts";
import { jobName } from "./telemetry.ts";
import type { Sql } from "../db/index.ts";
import { dispatch, type DispatchInput, type Slot } from "./dispatch.ts";
import { awayFor, DEFAULT_HANDS_ON, handsOn, type HandsOn } from "./handsOn.ts";
import { listProjects } from "./projects.ts";
import { pendingCheckIns, pendingRuns } from "./service.ts";
import { listOrders } from "./shelf.ts";
import type { PlanDay, PlanEvent, PlanJob, PlanPlate, PlanVisit, Today, TodayTask, Trip } from "../shared/today.ts";
import { health, printerRef, settleFinish, timelines, type Health, type Timeline } from "./workspace.ts";

/**
 * The day planner behind Today (PARSEC-T-39.1). The shared queues say when each printer starts each plate; this turns
 * that into what a person does: the jobs waiting now, then the visits to the printers day by day (jobs close together
 * are one visit), what happens on its own in between, the free time, what to have on the shelf and by when, and a
 * plate worth putting off to save a trip.
 *
 * Everything but `today()` is pure, so the grouping is tested without a database.
 */

const MIN = 60_000, HOUR = 60 * MIN;
/** Jobs this close together are one visit to the printers. */
export const TOGETHER = 20 * MIN;
/** A plate this short is waited for: you stay by the printers. */
const STAY = 30 * MIN;
/** Hands-on minutes: lift off and check, start the next, and what a spool or a material change adds. */
const MINUTES = { clear: 3, start: 2, swap: 3, material: 8 };

const iso = (ms: number) => new Date(ms).toISOString();

/** The date (YYYY-MM-DD) and the minutes after midnight at a moment, where the person is. */
export function localDay(tz: string): (ms: number) => { date: string; minute: number } {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  return (ms) => {
    const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, minute: Number(p.hour) * 60 + Number(p.minute) };
  };
}

export const jobMinutes = (j: { clear: boolean; plate: { swap: boolean; materialChange: boolean } }) =>
  (j.clear ? MINUTES.clear : 0) + MINUTES.start + (j.plate.materialChange ? MINUTES.material : j.plate.swap ? MINUTES.swap : 0);

/**
 * Jobs into visits. A job joins the visit before it when it starts within TOGETHER of that visit's last job, or when it
 * follows a short plate on the same printer: you'd wait for it.
 */
export function visits(jobs: PlanJob[]): PlanVisit[] {
  const out: PlanJob[][] = [];
  for (const j of [...jobs].sort((a, b) => a.at.localeCompare(b.at) || a.printerId - b.printerId)) {
    const last = out.at(-1);
    const prev = last?.at(-1);
    const at = Date.parse(j.at);
    const waited = last?.some((x) => x.printerId === j.printerId && Date.parse(x.plate.end) === at && at - Date.parse(x.at) <= STAY);
    if (last && prev && (at - Date.parse(prev.at) <= TOGETHER || waited)) last.push(j);
    else out.push([j]);
  }
  return out.map((js) => {
    const stay = Math.round((Date.parse(js.at(-1)!.at) - Date.parse(js[0].at)) / MIN);
    return { at: js[0].at, jobs: js, minutes: Math.max(stay, js.reduce((a, j) => a + jobMinutes(j), 0)), stay };
  });
}

/** The minutes of a day someone is around, as [from, to) on `date`. */
const windowsOf = (h: HandsOn, date: string) => h.week[new Date(`${date}T12:00:00Z`).getUTCDay()] ?? [];

/** Visits and events by day: today first, then every day up to `days` ahead, empty ones too. */
export function planDays(input: { now: number; handsOn: HandsOn; away?: { from: Date; to: Date }[]; visits: PlanVisit[]; events: PlanEvent[]; days: number }): PlanDay[] {
  const local = localDay(input.handsOn.tz);
  const today = local(input.now).date;
  const out: PlanDay[] = [];
  for (let away = 0; away < input.days; away++) {
    const date = new Date(Date.parse(`${today}T12:00:00Z`) + away * 24 * HOUR).toISOString().slice(0, 10);
    const mine = input.visits.filter((v) => local(Date.parse(v.at)).date === date);
    const events = input.events.filter((e) => local(Date.parse(e.at)).date === date).sort((a, b) => a.at.localeCompare(b.at));
    out.push({ date, away, visits: mine, events, minutes: mine.reduce((a, v) => a + v.minutes, 0), free: freeTime(input.handsOn, date, mine, local, away === 0 ? input.now : null, input.away) });
  }
  return out;
}

/** The longest gap between visits inside the day's hands-on hours, from `now` on when it's today. */
function freeTime(h: HandsOn, date: string, day: PlanVisit[], local: ReturnType<typeof localDay>, now: number | null, gone: { from: Date; to: Date }[] = []): PlanDay["free"] {
  // A moment whose local time is known, to turn minutes of this day into moments (good enough across a clock change).
  const anchor = Date.parse(`${date}T12:00:00Z`);
  const at = local(anchor);
  const toMs = (minute: number) => anchor + (minute - at.minute) * MIN - (at.date > date ? 24 * HOUR : at.date < date ? -24 * HOUR : 0);
  let best: { from: number; to: number } | null = null;
  for (const [a, b] of windowsOf(h, date)) {
    const from = Math.max(toMs(a), now ?? 0), to = toMs(b);
    let t = from;
    const taken = [...day.map((x) => ({ s: Date.parse(x.at), e: Date.parse(x.at) + x.minutes * MIN })), ...gone.map((g) => ({ s: g.from.getTime(), e: g.to.getTime() }))].sort((a, b) => a.s - b.s);
    for (const v of [...taken, { s: to, e: to }]) {
      const s = Math.min(Math.max(v.s, from), to);
      if (s - t > (best ? best.to - best.from : 0)) best = { from: t, to: s };
      t = Math.max(t, Math.min(v.e, to));
    }
  }
  return best && best.to - best.from >= 3 * HOUR ? { from: iso(best.from), to: iso(best.to) } : null;
}

/** When each filament that's short is needed: the first plate that would use it, if it were all on the shelf. */
export function neededBy(inputs: DispatchInput[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const i of inputs) {
    const short = new Set(i.lanes.flatMap((l) => l.plates.filter((p) => p.short).map((p) => p.id)));
    if (!short.size) continue;
    const all = dispatch({ ...i, countWaiting: false, horizonHours: 24 * 60, maxPlates: 1000, lanes: i.lanes.map((l) => ({ ...l, plates: l.plates.map((p) => ({ ...p, short: false })) })) });
    for (const s of all.slots) if (short.has(s.plate.id) && s.start < (out.get(s.plate.filamentCode) ?? Infinity)) out.set(s.plate.filamentCode, s.start);
  }
  return out;
}

const ALL = { horizonHours: 24 * 730, maxPlates: 5000, countWaiting: true };
const ends = (inputs: DispatchInput[]) => {
  const out = new Map<number, number>();
  for (const i of inputs) for (const s of dispatch({ ...i, ...ALL }).slots) out.set(s.projectId, Math.max(out.get(s.projectId) ?? 0, s.end));
  return out;
};

/**
 * One plate worth putting off (PARSEC-T-39.1): a visit today or tomorrow that is one printer's plate alone, whose
 * plate could wait for the next visit the same day, within `maxWait`. Offered only when the day really ends up with
 * fewer visits and no project goes from in time to late.
 */
export function saveATrip(printers: { id: number; name: string; input: DispatchInput }[], days: PlanDay[], due: Map<number, number>, maxWait = 4 * HOUR): Trip | null {
  const planned = (list: typeof printers, day: PlanDay, from: number) => {
    const first = Date.parse(day.visits[0].at), last = Date.parse(day.visits.at(-1)!.at);
    const js: PlanJob[] = list.flatMap((p) => dispatch(p.input).slots.filter((s) => s.start >= Math.min(from, first)).map((s) => job(p, s, true)));
    return visits(js).filter((v) => Date.parse(v.at) >= first && Date.parse(v.at) <= last + 6 * HOUR);
  };
  let before: Map<number, number> | null = null;
  for (const day of days.slice(0, 2)) {
    for (let i = 0; i + 1 < day.visits.length; i++) {
      const v = day.visits[i], next = day.visits[i + 1];
      const wait = Date.parse(next.at) - Date.parse(v.at);
      if (v.jobs.length !== 1 || wait > maxWait || next.jobs.every((j) => j.printerId === v.jobs[0].printerId)) continue;
      const j = v.jobs[0];
      const p = printers.find((x) => x.id === j.printerId);
      if (!p || !j.plate.slug) continue;
      const to = Date.parse(next.at);
      const put = printers.map((x) => (x.id !== p.id ? x : { ...x, input: { ...x.input, lanes: x.input.lanes.map((l) => ({ ...l, plates: l.plates.map((q) => (q.id === j.plate.id ? { ...q, notBefore: to } : q)) })) } }));
      if (planned(put, day, Date.parse(v.at)).length >= planned(printers, day, Date.parse(v.at)).length) continue;
      before ??= ends(printers.map((x) => x.input));
      const after = ends(put.map((x) => x.input));
      if ([...after].some(([id, end]) => due.has(id) && end > due.get(id)! && (before!.get(id) ?? 0) <= due.get(id)!)) continue;
      return {
        plateId: j.plate.id,
        slug: j.plate.slug,
        project: j.plate.project,
        seq: j.plate.seq,
        printer: j.printer,
        from: v.at,
        to: next.at,
        with: [...new Set(next.jobs.filter((x) => x.printerId !== p.id).map((x) => x.printer))],
        away: day.away,
      };
    }
  }
  return null;
}

const planPlate = (s: Slot): PlanPlate => ({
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
  start: iso(s.start),
  end: iso(s.end),
  swap: s.swap,
  materialChange: s.materialChange,
  material: s.material,
  ...(s.why === "away" ? { away: true as const } : {}), downloadedAt: s.plate.downloadedAt ?? null,
});
const job = (p: { id: number; name: string }, s: Slot, clear: boolean): PlanJob => ({ printerId: p.id, printer: p.name, at: iso(s.start), clear, plate: planPlate(s) });

/** How far ahead Today looks. */
const DAYS = 3;
/** A plate whose file was taken this recently is on its way to the printer from Bambu Studio. */
const TAKEN = 12 * HOUR;

type CheckIn = Awaited<ReturnType<typeof pendingCheckIns>>[number];
type Run = Awaited<ReturnType<typeof pendingRuns>>[number];

/** What's still on the bed when no plate says so: the printer's last print is done and nothing has started since. */
const leftOn = (t: Timeline) => (t.live?.connected && t.live.state === "FINISH" && t.live.job ? printName(jobName(t.live.job)!) : null);

/** What needs someone right now, most pressing first. */
export function tasksNow(now: number, tl: Timeline[], checks: CheckIn[], asked: Map<number, TodayTask["off"]>, runs: Run[] = []): TodayTask[] {
  const out: TodayTask[] = [];
  const placed = new Set<number>();
  for (const t of tl) {
    if (t.printer.access !== "owner") continue;
    const printer = { id: t.printer.id, ref: printerRef(t.printer), name: t.printer.name, model: t.printer.model, watched: !!t.live, connected: t.live?.connected ?? false };
    const mine = checks.filter((c) => c.printerId === t.printer.id);
    const off = (c?: CheckIn) => (c ? { id: c.id, seq: c.seq, slug: c.slug, project: c.project, pieces: c.pieces, filament: null, hex: null } : null);
    const first = dispatch({ ...t.input, horizonHours: 72, maxPlates: 1 }).slots[0];
    const next = first && first.start <= now + 2 * MIN ? planPlate(first) : null;
    const ask = asked.get(t.printer.id);
    if (ask) out.push({ id: `ask-${ask.id}`, kind: "ask", printer, off: ask, outside: null, run: null, checks: [], next: null, taken: false });
    else if (t.printing?.overdue) {
      const p = t.printing;
      out.push({ id: `mark-${p.id}`, kind: "mark", printer, off: { id: p.id, seq: p.seq, slug: p.slug, project: p.project, pieces: p.pieces, filament: p.filament, hex: p.hex }, outside: null, run: null, checks: [], next, taken: false });
    } else if (!t.printing && !t.outside && next) {
      const taken = !!next.downloadedAt && now - Date.parse(next.downloadedAt) < TAKEN;
      out.push({ id: `start-${next.id}`, kind: "start", printer, off: off(mine[0]), outside: mine[0] ? null : leftOn(t), run: null, checks: mine.map((c) => c.id), next, taken });
      for (const c of mine) placed.add(c.id);
    }
  }
  // The rest of the plates to check, a printer at a time: it's already printing again, or it has nothing to print.
  const left = checks.filter((c) => !placed.has(c.id));
  for (const id of new Set(left.map((c) => c.printerId))) {
    const mine = left.filter((c) => c.printerId === id);
    const t = tl.find((x) => x.printer.id === id);
    out.push({
      id: `check-${mine[0].id}`,
      kind: "check",
      printer: { id, ref: t ? printerRef(t.printer) : mine[0].printer, name: mine[0].printerName, model: t?.printer.model ?? "", watched: !!t?.live, connected: t?.live?.connected ?? false },
      off: { id: mine[0].id, seq: mine[0].seq, slug: mine[0].slug, project: mine[0].project, pieces: mine[0].pieces, filament: null, hex: null },
      outside: null,
      run: null,
      checks: mine.map((c) => c.id),
      next: null,
      taken: false,
    });
  }
  for (const r of runs) {
    const t = tl.find((x) => x.printer.id === r.printerId);
    if (!t) continue;
    out.push({
      id: `again-${r.jobId}`,
      kind: "again",
      printer: { id: t.printer.id, ref: printerRef(t.printer), name: t.printer.name, model: t.printer.model, watched: !!t.live, connected: t.live?.connected ?? false },
      off: { id: r.id, seq: r.seq, slug: r.slug, project: r.project, pieces: r.pieces, filament: r.filament, hex: r.hex },
      outside: null,
      run: { jobId: r.jobId, reprint: r.reprint },
      checks: [],
      next: null,
      taken: false,
    });
  }
  // Waiting on you to print something beats plates already being printed from Bambu Studio.
  const rank = (t: TodayTask) => (t.kind === "ask" ? 0 : t.kind === "start" && !t.taken ? 1 : t.kind === "mark" ? 2 : t.kind === "check" || t.kind === "again" ? 3 : 4);
  return out.map((t, i) => ({ t, i })).sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i).map((x) => x.t);
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / (24 * HOUR));

/** Today (PARSEC-T-39.1): what needs you now, the next days' visits, what to have ready, and a trip to save. */
export async function today(sql: Sql, userId: string): Promise<Today> {
  const active = (await listProjects(sql, userId, { runout: true })).filter((p) => p.role && !p.archivedAt);
  const h: Health = await health(sql, active);
  await settleFinish(sql, userId, h);
  const now = Date.now();
  const hours = (await handsOn(sql, userId)) ?? DEFAULT_HANDS_ON;
  const away = (await awayFor(sql, [userId])).get(userId) ?? [];
  const local = localDay(hours.tz);
  const tl = await timelines(sql, userId, h, { horizonHours: DAYS * 24, maxPlates: 200 });
  const checks = await pendingCheckIns(sql, userId);

  // The watcher's question about a print that stopped early.
  const asked = new Map<number, TodayTask["off"]>();
  const prompts = tl.filter((t) => t.printer.access === "owner" && t.live?.prompt === "failed" && t.live.prompt_plate_id);
  for (const t of prompts) {
    const [p] = await sql<{ id: number; seq: number; slug: string; project: string; pieces: number; filament: string; hex: string }[]>`
      select p.id, p.seq, pj.slug, pj.name as project, p.pieces, coalesce(f.name, p.filament_code) as filament, coalesce(f.hex, '#888888') as hex
      from plates p join projects pj on pj.id = p.project_id left join filaments f on f.code = p.filament_code where p.id = ${t.live!.prompt_plate_id}`;
    if (p) asked.set(t.printer.id, p);
  }
  const todo = tasksNow(now, tl, checks, asked, await pendingRuns(sql, userId));

  // ---------- the days ahead ----------
  const mine = tl.filter((t) => t.printer.access === "owner");
  const jobs: PlanJob[] = [];
  const events: PlanEvent[] = [];
  const startingNow = new Set(todo.map((t) => t.next?.id).filter(Boolean));
  for (const t of mine) {
    const slots = dispatch(t.input).slots;
    // Runs of something: what's on the bed, then each plate; a printer that ends one with nobody around says so.
    const runs = [...(t.printing?.finishAt && !t.printing.overdue ? [{ end: Date.parse(t.printing.finishAt), project: t.printing.project, seq: t.printing.seq }] : []), ...slots.map((s) => ({ end: s.end, project: s.project, seq: s.plate.seq }))];
    slots.forEach((s, i) => {
      if (!startingNow.has(s.plate.id)) jobs.push(job(t.printer, s, i > 0 || !!(t.printing ?? t.outside)));
    });
    for (const r of runs) {
      const next = slots.find((s) => s.start >= r.end - MIN);
      if (r.end > now && r.end < now + DAYS * 24 * HOUR && (!next || next.start - r.end > TOGETHER))
        events.push({ kind: "printer", at: iso(r.end), printerId: t.printer.id, printer: t.printer.name, project: r.project, seq: r.seq, nextAt: next ? iso(next.start) : null });
    }
  }
  for (const { p, o, done } of h.values()) {
    if (p.runout || done || o.progress.of === 0 || o.eta.needsFilament) continue;
    const end = Date.parse(o.eta.date);
    if (end < now || end > now + DAYS * 24 * HOUR) continue;
    events.push({ kind: "project", at: o.eta.date, slug: p.slug, project: p.name, daysEarly: p.dueDate ? daysBetween(local(end).date, p.dueDate) : null });
  }
  const all = visits(jobs);
  const days = planDays({ now, handsOn: hours, away, visits: all, events, days: DAYS });

  // ---------- have these ready ----------
  const by = neededBy(mine.map((t) => t.input));
  const coming = new Map<string, number>();
  for (const o of await listOrders(sql, userId)) coming.set(o.code, (coming.get(o.code) ?? 0) + o.grams);
  const buy = new Map<string, Today["buy"][number]>();
  for (const { p, short } of h.values())
    for (const s of short) {
      const e = buy.get(s.code) ?? { code: s.code, name: s.name, hex: s.hex, grams: 0, by: by.has(s.code) ? iso(by.get(s.code)!) : null, projects: [], coming: false };
      e.grams = Math.max(e.grams, s.needAhead + s.needNext - s.onHand);
      e.coming = (coming.get(s.code) ?? 0) >= e.grams;
      e.projects.push(p.name);
      buy.set(s.code, e);
    }

  // ---------- a trip to save ----------
  const due = new Map([...h.values()].filter((x) => x.p.dueDate).map((x) => [x.p.id, Date.parse(`${x.p.dueDate}T23:59:59Z`)]));
  const trip = saveATrip(mine.map((t) => ({ id: t.printer.id, name: t.printer.name, input: t.input })), days, due);

  const soonest = all[0]?.at ?? null;
  const printing = mine.filter((t) => t.outside || (t.printing && !t.printing.overdue));
  return {
    now: iso(now),
    tz: hours.tz,
    hands: windowsOf(hours, local(now).date),
    away: away.filter((a) => a.from.getTime() < now + DAYS * 24 * HOUR).map((a) => ({ from: iso(a.from.getTime()), to: iso(a.to.getTime()) }))[0] ?? null,
    printers: tl.length,
    printing: printing.length,
    projects: active.filter((p) => !p.runout).length,
    todo,
    next: soonest ? { at: soonest, jobs: all[0].jobs } : null,
    days,
    buy: [...buy.values()].sort((a, b) => Number(a.coming) - Number(b.coming) || (a.by ?? "9").localeCompare(b.by ?? "9") || b.grams - a.grams),
    trip,
    held: mine.flatMap((t) => t.input.lanes.flatMap((l) => l.plates.filter((p) => (p.notBefore ?? 0) > now).map((p) => ({ id: p.id, seq: p.seq, slug: l.slug, project: l.project, printer: t.printer.name, until: iso(p.notBefore!) })))),
  };
}

/** Put a queued plate off until a moment within the next two days, or take that back with null (PARSEC-T-39.1). */
export async function holdPlate(sql: Sql, projectId: number, plateId: number, until: Date | null): Promise<boolean> {
  const r = await sql`update plates set hold_until = ${until} where id = ${plateId} and project_id = ${projectId} and status = 'queued'`;
  return r.count > 0;
}
