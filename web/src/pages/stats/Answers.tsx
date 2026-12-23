import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { StatsJob, StatsPrinter, StatsResponse } from "../../../../src/shared/stats.ts";
import { NameBar, TinyBars, TinyDays, TinyLine } from "../../components/charts.tsx";
import { Icon } from "../../components/icons.tsx";
import { BRAND } from "../../lib/brand.ts";
import { hours, kg } from "../../lib/format.ts";
import { bedWaits, busyByHour, byPrinter, counts, dayKey, daysSince, durS, ENOUGH, filamentUsed, gramsOf, h1, honesty, hoursByDay, jobName, median, money, records, rightOverTime, sameFault, totalCost, totals, trend } from "./model.ts";

/** What each answer is called in the address, and what it asks. */
export const QUESTIONS = {
  right: "Are my prints coming out right?",
  printers: "Which printer should I worry about?",
  cost: "What does printing cost me?",
  idle: "Could I print more?",
  estimates: "Are the time estimates honest?",
  care: "When did I last look after them?",
  filament: "What do I get through?",
  when: "When do I print?",
  records: "What are my records?",
  checks: "Do the records match?",
} as const;
export type About = keyof typeof QUESTIONS;

export interface Seen {
  data: StatsResponse;
  jobs: StatsJob[];
  printers: StatsPrinter[];
  /** When what's shown starts: the range's start, or the first print. */
  from: number;
  colourOf: Map<number, string>;
}

const monthDay = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "long", day: "numeric" });
export const hourName = (h: number) => (h === 0 ? "Midnight" : h === 12 ? "Noon" : `${h % 12} ${h < 12 ? "AM" : "PM"}`);
const Ends = ({ of }: { of: string[] }) => <div className="mt-1.5 flex justify-between text-xs text-fg-muted">{of.map((x) => <span key={x}>{x}</span>)}</div>;

function Card({ about, answer, note, wait, children }: { about: About; answer: ReactNode; note?: ReactNode; /** Not enough prints yet: how many more. */ wait?: number; children?: ReactNode }) {
  return (
    <Link to={`?about=${about}`} className="card group flex min-h-[17rem] flex-col rounded-[22px] px-[22px] pb-[18px] pt-5 hover:bg-surface-control/50">
      <span className="text-sm text-fg-secondary">{QUESTIONS[about]}</span>
      <span className="mt-1 text-[22px] font-semibold leading-tight">{wait ? "Not enough prints yet" : answer}</span>
      <span className="flex min-w-0 flex-1 flex-col justify-center py-3">{wait ? <span className="text-sm text-fg-secondary">{wait === 1 ? "One more print and this has an answer." : `${wait} more prints and this has an answer.`}</span> : children}</span>
      <span className="flex items-end justify-between gap-3 text-[13px] text-fg-secondary">
        <span>{!wait && note}</span>
        <Icon name="chevron" className="h-4 w-4 shrink-0 text-fg-muted group-hover:text-fg" />
      </span>
    </Link>
  );
}

const pc = (v: number) => `${Math.round(v * 100)}%`;
const list = (a: string[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(a);

export function Answers({ data, jobs, printers, from, colourOf }: Seen) {
  const rate = data.powerRate, now = Date.now();
  const t = totals(jobs, rate);
  const need = (n: number) => Math.max(0, ENOUGH - n);

  const way = trend(jobs), line = rightOverTime(jobs, from, now), last = [...line].reverse().find((p) => p.v !== null);
  const low = Math.min(70, ...line.flatMap((p) => (p.v === null ? [] : [Math.floor(p.v / 10) * 10])));

  const each = byPrinter(jobs, printers).filter((x) => x.jobs.length);
  const sure = each.filter((x) => x.known >= ENOUGH).sort((a, b) => a.right! - b.right!);
  const worst = sure[0], bad = worst && worst.right! < 0.9;

  const busy = busyByHour(jobs, printers, from), waits = median(bedWaits(jobs, printers).map((g) => g.minutes));
  const ran = jobs.filter((j) => durS(j) > 0).length;

  const h = honesty(jobs), off = h.toPlan === null ? 0 : Math.round((h.toPlan - 1) * 100), learned = printers.filter((p) => p.pace);

  const cleaned = printers.filter((p) => p.cleaned).sort((a, b) => b.cleaned!.hours - a.cleaned!.hours), never = printers.filter((p) => !p.cleaned);
  const longest = cleaned[0]?.cleaned!.hours ?? 0;

  const used = filamentUsed(jobs, data.shelf), all = used.reduce((n, f) => n + f.grams, 0);
  const top = used.slice(0, 4), two = top[1] && top[1].grams > top[0].grams * 0.5;

  const byDay = hoursByDay(jobs), r = records(jobs, rate);
  const days: { day: string; value: number }[] = [];
  for (let d = new Date(Math.max(from, now - 118 * 86400_000)); d.getTime() <= now + 1; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) days.push({ day: dayKey(d.getTime()), value: byDay.get(dayKey(d.getTime()))?.hours ?? 0 });
  const span = daysSince(from), often = r.days / span;
  const half = days.length >> 1, sumOf = (a: { value: number }[]) => a.reduce((n, d) => n + d.value, 0), more = sumOf(days.slice(-half)) / Math.max(1, sumOf(days.slice(0, half)));
  const looks = data.checks.filter((c) => c.severity === "warn" && (c.printerId === null || printers.some((p) => p.id === c.printerId))).length;

  return (
    <>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Card about="right" wait={need(t.known)} answer={`${pc(t.right / t.known)} do${way === "better" ? ", and it's getting better" : way === "worse" ? ", fewer than before" : ""}`} note={last && last.n > 2 ? `Lately ${last.v === 100 ? `all ${last.n}` : `${Math.round((last.v! / 100) * last.n)} of ${last.n}`} did` : `${t.right} of ${t.known} prints`}>
          <TinyLine points={line.map((p) => p.v)} lo={low} hi={100} label={`Prints that came out right, from ${monthDay(from)} to now`} />
          <Ends of={[monthDay(from), "Now"]} />
        </Card>
        <Card
          about="printers"
          wait={worst ? 0 : Math.min(...each.map((x) => need(x.known)), ENOUGH)}
          answer={bad ? `${worst.p.name}${sure.length > 1 ? ", it fails most" : ` fails ${pc(1 - worst.right!)} of the time`}` : sure.length > 1 ? "None of them" : `Not ${worst?.p.name}`}
          note={worst && ((bad ? sameFault(worst.jobs) : null) ?? `${worst.p.name}: ${worst.n("finished")} of ${worst.known} came out right`)}
        >
          {each.slice(0, 4).map((x) => (
            <NameBar key={x.p.id} name={x.p.name} share={x.right ?? 0} value={x.right === null ? "–" : pc(x.right)} colour={colourOf.get(x.p.id)} />
          ))}
        </Card>
        <Card about="cost" wait={need(t.priced)} answer={t.each !== null ? `About ${money(t.each)} a print` : ""} note={`Power at $${rate.toFixed(2)} per kWh${data.powerRateSet ? "" : ", the US average"}`}>
          <NameBar name="Filament" share={t.cost ? t.filament / t.cost : 0} value={money(t.filament)} />
          <NameBar name="Power" share={t.cost ? t.power / t.cost : 0} value={money(t.power)} />
        </Card>
        <Card
          about="idle"
          wait={need(ran)}
          answer={busy.all > 0.7 ? "Not much more" : busy.night < 0.35 ? `Yes, ${printers.length > 1 ? "they sit" : "it sits"} idle most nights` : `Yes, ${printers.length > 1 ? "they're" : "it's"} busy ${pc(busy.all)} of the time`}
          note={waits === null ? `Printing ${pc(busy.all)} of the time` : `A finished bed usually waits ${h1(waits * 60)}`}
        >
          <TinyBars values={busy.share} titles={busy.share.map((v, i) => `${hourName(i)}: printing ${pc(v)} of the time`)} />
          <Ends of={["Midnight", "6 AM", "Noon", "6 PM", "11 PM"]} />
        </Card>
        <Card
          about="estimates"
          wait={need(h.plan.length)}
          answer={Math.abs(off) < 3 ? "Yes, they're about right" : `Prints take ${Math.abs(off)}% ${off > 0 ? "longer" : "less"} than planned`}
          note={learned.length ? `${BRAND.name} goes by this in your finish times` : `Finish times will go by this after a few more`}
        >
          <NameBar name="Planned" share={1 / Math.max(1, h.toPlan ?? 1)} value="100%" colour="rgb(var(--text-muted))" />
          <NameBar name="Took" share={(h.toPlan ?? 1) / Math.max(1, h.toPlan ?? 1)} value={`${100 + off}%`} />
        </Card>
        <Card about="care" answer={!cleaned.length ? "You haven't noted a clean yet" : printers.length === 1 ? `${Math.round(longest)} hours of printing ago` : never.length ? `${never[0].name} hasn't had one noted` : `${cleaned[0].name} has gone longest`} note={cleaned.length ? "Hours printed since the last clean" : "Note one on a printer's own page"}>
          {cleaned.length ? (
            cleaned.slice(0, 4).map((p) => <NameBar key={p.id} name={p.name} share={longest ? p.cleaned!.hours / longest : 0} value={`${Math.round(p.cleaned!.hours)} h`} colour={colourOf.get(p.id)} />)
          ) : (
            printers.filter((p) => p.printHours !== null).slice(0, 4).map((p) => <NameBar key={p.id} name={p.name} share={p.printHours! / Math.max(...printers.map((x) => x.printHours ?? 0), 1)} value={`${p.printHours!.toLocaleString("en-US")} h`} colour={colourOf.get(p.id)} />)
          )}
        </Card>
        <Card about="filament" wait={need(used.reduce((n, f) => n + f.prints, 0))} answer={top[0] && `Mostly ${top[0].name.toLowerCase()}${two && top[1].name !== top[0].name ? ` and ${top[1].name.toLowerCase()}` : ""}`} note={`${used.length} ${used.length === 1 ? "color" : "colors"}, ${kg(all)} in all`}>
          {top.map((f) => (
            <NameBar key={f.name + f.type + f.hex} name={f.name} share={f.grams / top[0].grams} value={kg(f.grams)} colour={f.hex} edge />
          ))}
        </Card>
        <Card about="when" wait={need(ran)} answer={`${often > 0.8 ? "Nearly every day" : often > 0.5 ? "Most days" : often > 0.25 ? "A few days a week" : "Now and then"}${days.length > 27 && more > 1.25 ? ", and more lately" : days.length > 27 && more < 0.75 ? ", less lately" : ""}`} note={r.streak > 1 ? `The longest run was ${r.streak} days in a row` : `${r.days} of ${span} days`}>
          <TinyDays days={days} format={hours} />
          <Ends of={[monthDay(Date.parse(`${days[0].day}T12:00:00`)), "Today"]} />
        </Card>
        <Card about="records" wait={need(ran)} answer={r.longest ? `${h1(durS(r.longest))} is the longest` : "None yet"} note={printers.length > 1 ? "Across all your printers" : undefined}>
          {(
            [
              ["Heaviest", r.heaviest && kg(gramsOf(r.heaviest)!), r.heaviest && jobName(r.heaviest)],
              ["Dearest", r.dearest && money(totalCost(r.dearest, rate)!), r.dearest && jobName(r.dearest)],
              ["Busiest day", r.busiest && hours(r.busiest.hours), r.busiest && monthDay(Date.parse(`${r.busiest.day}T12:00:00`))],
            ] as const
          ).map(([k, v, of]) =>
            v ? (
              <span key={k} className="flex h-8 items-center justify-between gap-4 text-sm">
                <span className="shrink-0 text-fg-secondary">{k}</span>
                <span className="truncate">
                  <b className="font-semibold">{v}</b>, {of}
                </span>
              </span>
            ) : null,
          )}
        </Card>
      </div>
      <Link to="?about=checks" className="card flex items-center gap-3 px-[22px] py-4 text-sm hover:bg-surface-control/50">
        <span className="min-w-0 flex-1">
          <b className="font-semibold">{looks ? `${looks} ${looks === 1 ? "thing doesn't" : "things don't"} line up` : "Everything lines up"}</b>
          <span className="text-fg-secondary"> between {BRAND.name}'s records and {printers.length > 1 ? "the printers' own" : "the printer's own"}</span>
        </span>
        <Icon name="chevron" className="h-4 w-4 shrink-0 text-fg-muted" />
      </Link>
    </>
  );
}

/** The figures over the answers. */
export function Figures({ data, jobs, printers, from }: Omit<Seen, "colourOf">) {
  const t = totals(jobs, data.powerRate), days = hoursByDay(jobs).size, span = daysSince(from);
  const life = printers.reduce((a, p) => a + (p.printHours ?? 0), 0);
  const priced = jobs.filter(counts).some((j) => totalCost(j, data.powerRate) !== null);
  const F = ({ label, value, sub, tone = "" }: { label: string; value: string; sub: string; tone?: string }) => (
    <div className="min-w-0">
      <div className="text-[13px] text-fg-secondary">{label}</div>
      <div className={`text-[22px] font-semibold tabular ${tone}`}>{value}</div>
      <div className="text-[13px] text-fg-secondary">{sub}</div>
    </div>
  );
  return (
    <section className="card grid grid-cols-2 gap-x-6 gap-y-5 rounded-[22px] px-6 py-5 sm:grid-cols-3 lg:grid-cols-6" aria-label="In figures">
      <F label="Printed for" value={hours(t.hours)} sub={t.timed < t.prints ? `${t.timed} of ${t.prints} prints with a known length` : `on ${days} of ${span} days`} />
      <F label="Prints" value={t.prints.toLocaleString("en-US")} sub={`${t.known} with a known result`} />
      <F label="Came out right" value={t.known ? pc(t.right / t.known) : "–"} tone={t.known && t.right / t.known >= 0.8 ? "text-status-good" : ""} sub={t.known ? `${t.right} of ${t.known}` : "none known yet"} />
      <F label="Filament" value={kg(t.grams)} sub={`about ${t.metres >= 1000 ? `${(t.metres / 1000).toFixed(1)} km` : `${Math.round(t.metres)} m`}`} />
      <F label="Cost" value={priced ? money(t.cost) : "–"} sub={priced ? `${money(t.filament)} filament, ${money(t.power)} power` : "no prices yet"} />
      <F label="In their lives" value={life ? `${life.toLocaleString("en-US")} h` : "–"} sub={printers.length > 1 ? "as the printers count" : "as the printer counts"} />
    </section>
  );
}

export { list as andList };
