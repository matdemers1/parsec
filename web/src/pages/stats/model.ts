import type { StatsJob, StatsPrinter, StatsResponse } from "../../../../src/shared/stats.ts";
import { colourWord } from "../../lib/colourName.ts";
import { hours } from "../../lib/format.ts";

/* What the Stats pages work out from every print (PARSEC-P-20, PARSEC-T-45.1). No page code in here, so it can be tested. */

export const DAY = 86400_000;
/** Prints with a known end before an answer is given. */
export const ENOUGH = 5;

/** Still printing: watched, with no end or result yet. */
export const isOpen = (j: StatsJob) => !j.endedAt && j.source === "watcher" && !j.result;
/** Seconds a job ran; 0 when that isn't known (a print rebuilt from the card with no end or estimate). */
export const durS = (j: StatsJob, now = Date.now()) => (j.endedAt ? (Date.parse(j.endedAt) - Date.parse(j.startedAt)) / 1000 : isOpen(j) ? (now - Date.parse(j.startedAt)) / 1000 : 0);
export const hasLength = (j: StatsJob) => !!j.endedAt || isOpen(j);
export const h1 = (s: number) => hours(s / 3600);
export const money = (v: number) => `$${v >= 100 ? Math.round(v).toLocaleString("en-US") : v.toFixed(2)}`;
export const kwh = (wh: number) => (wh >= 10_000 ? `${Math.round(wh / 1000).toLocaleString("en-US")} kWh` : `${(wh / 1000).toFixed(2)} kWh`);
export const powerCost = (j: StatsJob, rate: number) => (j.energy ? (j.energy.wh / 1000) * rate : null);
/** Filament (from the print file) plus electricity (from the heater readings, or roughed out). */
export const totalCost = (j: StatsJob, rate: number) => {
  const p = powerCost(j, rate);
  return j.cost === null && p === null ? null : (j.cost ?? 0) + (p ?? 0);
};
/** Grams a job used: the print file's own weight, else the plan for its plate. */
export const gramsOf = (j: StatsJob) => j.estGrams ?? j.plate?.planGrams ?? null;
export const counts = (j: StatsJob) => j.result !== "failed" && j.result !== "stopped";
export const known = (j: StatsJob) => j.result === "finished" || j.result === "failed" || j.result === "stopped";
/** PLA, 1.75 mm: about 0.335 m of filament per gram. */
const metresFromGrams = (g: number) => g * 0.335;

export const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
/** Calendar days from then to now, both counted. */
export const daysSince = (t: number, now = Date.now()) => Math.round((new Date(now).setHours(12, 0, 0, 0) - new Date(t).setHours(12, 0, 0, 0)) / DAY) + 1;
export const median = (a: number[]) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const sum = <T,>(a: T[], f: (x: T) => number) => a.reduce((n, x) => n + f(x), 0);
const most = <T,>(a: T[], f: (x: T) => number) => a.reduce<T | null>((best, x) => (best === null || f(x) > f(best) ? x : best), null);

/** Files write a color as "#8E9089" or "8E9089FF". */
export const hexOf = (c: string | null | undefined) => (c && /^#?[0-9a-f]{6}/i.test(c) ? `#${c.replace("#", "").slice(0, 6).toUpperCase()}` : null);

export const jobTitle = (j: StatsJob) => (j.plate ? `Plate ${j.plate.seq}` : j.name);
export const jobProject = (j: StatsJob) => (j.plate ? j.plate.project : "By itself");
/** "Desk organiser, plate 3", or its own name. */
export const jobName = (j: StatsJob) => (j.plate ? `${j.plate.project}, plate ${j.plate.seq}` : j.name);

export const RESULT: Record<string, { word: (j: StatsJob) => string; tone: string }> = {
  finished: { word: () => "Came out right", tone: "text-status-good" },
  failed: { word: (j) => (j.lastPercent ? `Failed at ${j.lastPercent}%` : "Failed"), tone: "text-status-bad" },
  stopped: { word: (j) => (j.lastPercent ? `Stopped at ${j.lastPercent}%` : "Stopped"), tone: "text-fg-secondary" },
  unknown: { word: () => "Not seen", tone: "text-fg-secondary" },
  open: { word: () => "Printing", tone: "text-fg" },
};
export const resultOf = (j: StatsJob) => RESULT[j.result ?? "open"];

/** Hours each job ran on each local day. */
export function hoursByDay(jobs: StatsJob[], now = Date.now()) {
  const out = new Map<string, { hours: number; byPrinter: Map<number, number> }>();
  for (const j of jobs) {
    if (!hasLength(j)) continue;
    let t = Date.parse(j.startedAt);
    const end = j.endedAt ? Date.parse(j.endedAt) : now;
    if (!(end > t) || end - t > 7 * DAY) continue;
    while (t < end) {
      const d = new Date(t);
      const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
      const slice = (Math.min(end, next) - t) / 3600_000;
      const k = dayKey(t);
      const e = out.get(k) ?? { hours: 0, byPrinter: new Map() };
      e.hours += slice;
      e.byPrinter.set(j.printerId, (e.byPrinter.get(j.printerId) ?? 0) + slice);
      out.set(k, e);
      t = Math.min(end, next);
    }
  }
  return out;
}

export function totals(jobs: StatsJob[], rate: number) {
  const used = jobs.filter(counts);
  const weighed = used.filter((j) => gramsOf(j) !== null);
  const costed = used.filter((j) => j.cost !== null), powered = used.filter((j) => j.energy);
  const sure = jobs.filter(known);
  const filament = sum(costed, (j) => j.cost!), power = (sum(powered, (j) => j.energy!.wh) / 1000) * rate;
  const priced = used.filter((j) => totalCost(j, rate) !== null).length;
  return {
    hours: sum(jobs, (j) => Math.max(0, durS(j))) / 3600,
    prints: jobs.length,
    timed: jobs.filter(hasLength).length,
    known: sure.length,
    right: sure.filter((j) => j.result === "finished").length,
    grams: sum(weighed, (j) => gramsOf(j)!),
    metres: sum(used, (j) => (j.filaments?.length ? sum(j.filaments, (f) => f.metres) : metresFromGrams(gramsOf(j) ?? 0))),
    filament, power, cost: filament + power, priced,
    each: priced ? (filament + power) / priced : null,
  };
}

/** How often prints come out right, over the range in even steps; a step with no prints is a gap. */
export function rightOverTime(jobs: StatsJob[], from: number, to: number, steps = 9) {
  const wide = (to - from) / steps;
  return Array.from({ length: steps }, (_, i) => {
    const mine = jobs.filter((j) => known(j) && Math.min(steps - 1, Math.floor((Date.parse(j.startedAt) - from) / wide)) === i);
    return { t: from + (i + 0.5) * wide, n: mine.length, v: mine.length ? (mine.filter((j) => j.result === "finished").length / mine.length) * 100 : null };
  });
}
/** Better or worse lately: the newer half of the prints against the older. */
export function trend(jobs: StatsJob[]): "better" | "worse" | "same" {
  const sure = jobs.filter(known).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  if (sure.length < 20) return "same";
  const half = sure.length >> 1, share = (a: StatsJob[]) => (a.filter((j) => j.result === "finished").length / a.length) * 100;
  const d = share(sure.slice(-half)) - share(sure.slice(0, half));
  return d > 3 ? "better" : d < -3 ? "worse" : "same";
}

export function byPrinter(jobs: StatsJob[], printers: StatsPrinter[]) {
  return printers.map((p) => {
    const mine = jobs.filter((j) => j.printerId === p.id);
    const n = (r: string) => mine.filter((j) => (j.result ?? "open") === r).length;
    const sure = n("finished") + n("failed") + n("stopped");
    return { p, n, jobs: mine, known: sure, right: sure ? n("finished") / sure : null };
  });
}
/** What the prints that failed have in common, in a line. */
export function sameFault(bad: StatsJob[]): string | null {
  const failed = bad.filter((j) => j.result === "failed");
  if (failed.length < 2) return null;
  const of = (f: (j: StatsJob) => string | null | undefined) => (failed.every((j) => f(j) && f(j) === f(failed[0])) ? f(failed[0])! : null);
  const all = failed.length === 2 ? "Both its failures" : `All ${failed.length} of its failures`;
  const filament = of((j) => j.plate?.filament), project = of((j) => (j.plate?.slug ? j.plate.project : null));
  return filament ? `${all} were ${filament}` : project ? `${all} were in ${project}` : null;
}

/** For each hour of the day, how much of it the printers were printing (0 to 1), from each one's first print on. */
export function busyByHour(jobs: StatsJob[], printers: StatsPrinter[], from: number, now = Date.now()) {
  const busy = Array<number>(24).fill(0), there = Array<number>(24).fill(0);
  for (const p of printers) {
    const mine = jobs.filter((j) => j.printerId === p.id && hasLength(j));
    if (!mine.length) continue;
    const add = (a: number[], s: number, e: number) => {
      for (let t = s; t < e; ) {
        const d = new Date(t);
        const next = Math.min(e, new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1).getTime());
        a[d.getHours()] += next - t;
        // Clocks going back can give an hour no length.
        t = next > t ? next : t + 3600_000;
      }
    };
    add(there, Math.max(from, Math.min(...mine.map((j) => Date.parse(j.startedAt)))), now);
    for (const j of mine) if (durS(j, now) < 7 * 86400) add(busy, Date.parse(j.startedAt), j.endedAt ? Date.parse(j.endedAt) : now);
  }
  const share = busy.map((b, h) => (there[h] ? Math.min(1, b / there[h]) : 0));
  const over = (hs: number[]) => (sum(hs, (h) => there[h]) ? sum(hs, (h) => busy[h]) / sum(hs, (h) => there[h]) : 0);
  return { share, all: over([...Array(24).keys()]), night: over([22, 23, 0, 1, 2, 3, 4, 5]) };
}

/** Minutes a finished bed waited for the next print, watched prints only. */
export function bedWaits(jobs: StatsJob[], printers: StatsPrinter[]) {
  const gaps: { printer: number; minutes: number; overnight: boolean }[] = [];
  for (const p of printers) {
    const mine = jobs.filter((j) => j.printerId === p.id && j.source === "watcher").sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    for (let i = 1; i < mine.length; i++) {
      const prev = mine[i - 1];
      if (prev.result !== "finished" || !prev.endedAt) continue;
      const m = (Date.parse(mine[i].startedAt) - Date.parse(prev.endedAt)) / 60_000;
      if (m >= 0 && m < 7 * 24 * 60) gaps.push({ printer: p.id, minutes: m, overnight: new Date(prev.endedAt).getHours() < 7 });
    }
  }
  return gaps;
}

/** Time taken against the plan, the slicer and the printer's own guess: the middle of each. */
export function honesty(jobs: StatsJob[]) {
  const done = jobs.filter((j) => j.result === "finished" && j.endedAt && !j.endedInferred);
  const plan = done.filter((j) => j.plate && j.plate.planSeconds > 0), slicer = done.filter((j) => j.estSeconds);
  return {
    plan,
    slicer,
    toPlan: median(plan.map((j) => durS(j) / j.plate!.planSeconds)),
    toSlicer: median(slicer.map((j) => durS(j) / j.estSeconds!)),
    toPrinter: median(done.filter((j) => j.firstRemainingMin && j.runningAt).map((j) => durS(j) / (j.firstRemainingMin! * 60 + (Date.parse(j.runningAt!) - Date.parse(j.startedAt)) / 1000))),
    warmUp: median(done.map((j) => j.summary.prepareS ?? 0).filter((v) => v > 0)),
  };
}

/** Filament used by color and material: from print files, else the plan. */
export function filamentUsed(jobs: StatsJob[], shelf: StatsResponse["shelf"] = []) {
  const out = new Map<string, { hex: string; name: string; type: string; grams: number; cost: number; prints: number }>();
  for (const j of jobs.filter(counts)) {
    const fs = j.filaments?.length ? j.filaments : j.plate ? [{ type: null, colour: j.plate.hex, grams: j.plate.planGrams }] : [];
    const share = j.cost && gramsOf(j) ? j.cost / gramsOf(j)! : 0;
    for (const f of fs) {
      const hex = hexOf(f.colour) ?? "#888888";
      const own = shelf.find((s) => s.hex?.toUpperCase() === hex && (!f.type || s.material.toUpperCase().startsWith(f.type.toUpperCase().split(/[\s-]/)[0])));
      const name = (fs.length === 1 && j.plate?.hex?.toUpperCase() === hex ? j.plate.filament : null) ?? own?.name ?? (f.colour ? colourWord(hex) : "Not known");
      const k = `${name} ${f.type ?? ""} ${hex}`;
      const e = out.get(k) ?? { hex, name, type: f.type ?? "", grams: 0, cost: 0, prints: 0 };
      e.grams += f.grams;
      e.cost += f.grams * share;
      e.prints++;
      out.set(k, e);
    }
  }
  return [...out.values()].sort((a, b) => b.grams - a.grams);
}

export function records(jobs: StatsJob[], rate: number) {
  const byDay = hoursByDay(jobs);
  const days = new Set(byDay.keys());
  let run = 0, streak = 0, streakEnd = "";
  for (const d of [...days].sort()) {
    run = days.has(dayKey(new Date(`${d}T12:00:00`).getTime() - DAY)) ? run + 1 : 1;
    if (run > streak) {
      streak = run;
      streakEnd = d;
    }
  }
  const busiest = most([...byDay.entries()], ([, e]) => e.hours);
  return {
    longest: most(jobs.filter((j) => j.endedAt && counts(j)), durS),
    heaviest: most(jobs.filter((j) => gramsOf(j) !== null && counts(j)), (j) => gramsOf(j)!),
    dearest: most(jobs.filter((j) => totalCost(j, rate) !== null), (j) => totalCost(j, rate)!),
    busiest: busiest && { day: busiest[0], hours: busiest[1].hours },
    streak, streakEnd,
    days: days.size,
    layers: sum(jobs.filter(counts), (j) => j.lastLayer ?? j.layers ?? 0),
  };
}

/** One calendar month: everything Your month says, and the month before to set it against. */
export function monthOf(all: StatsJob[], month: string, rate: number, now = Date.now()) {
  const [y, m] = month.split("-").map(Number);
  const start = new Date(y, m - 1, 1).getTime(), end = Math.min(now, new Date(y, m, 1).getTime());
  const within = (j: StatsJob, a: number, b: number) => Date.parse(j.startedAt) >= a && Date.parse(j.startedAt) < b;
  const jobs = all.filter((j) => within(j, start, end));
  const day = hoursByDay(all, now);
  const inMonth = (k: string) => sum([...day.entries()].filter(([d]) => d.startsWith(k)), ([, e]) => e.hours);
  const months = [...new Set([...day.keys()].map((d) => d.slice(0, 7)))].sort();
  const printed = inMonth(month), before = inMonth(prevMonth(month));
  return {
    jobs, start, end,
    hours: printed,
    before: months.includes(prevMonth(month)) ? before : null,
    busiest: months.length > 1 && months.every((k) => k === month || inMonth(k) < printed),
    days: Array.from({ length: Math.max(1, Math.ceil((end - start) / DAY - 0.05)) }, (_, i) => ((k) => ({ day: k, hours: day.get(k)?.hours ?? 0 }))(dayKey(new Date(y, m - 1, i + 1, 12).getTime()))),
    total: totals(jobs, rate),
    filament: filamentUsed(jobs),
    longest: records(jobs, rate).longest,
  };
}
export const prevMonth = (k: string, by = -1) => dayKey(new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1 + by, 1, 12).getTime()).slice(0, 7);
