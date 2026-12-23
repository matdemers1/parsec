import { useQuery } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { PrinterSeries, StatsJob, StatsPrinter, StatsResponse } from "../../../../src/shared/stats.ts";
import { Loading } from "../../components/bits.tsx";
import { Bars, Calendar, HBar, Lines, Scatter, type BarDatum, type Dot } from "../../components/charts.tsx";
import { DataTable, PageHead, Panel, Pill } from "../../components/ui.tsx";
import { api } from "../../lib/api.ts";
import { BRAND } from "../../lib/brand.ts";
import { ago, hours, kg } from "../../lib/format.ts";
import { hourName, QUESTIONS, type About as Id, type Seen } from "./Answers.tsx";
import { bedWaits, busyByHour, byPrinter, DAY, dayKey, durS, filamentUsed, gramsOf, h1, honesty, hoursByDay, jobName, kwh, median, money, records, resultOf, rightOverTime, totalCost, totals } from "./model.ts";

/* One answer in full: the charts and lists behind it (PARSEC-T-45.1). Each print in them opens on a press. */

export const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", ...(new Date(iso).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });

export function AboutPage({ id, controls, onPick, range, ...seen }: Seen & { id: Id; controls: ReactNode; onPick: (id: number) => void; range: number | null }) {
  const Page = PAGES[id];
  return (
    <>
      <PageHead back={{ to: "/stats", label: "Stats" }} title={QUESTIONS[id]}>
        {controls}
      </PageHead>
      {seen.jobs.length || id === "care" || id === "checks" ? <Page {...seen} onPick={onPick} range={range} /> : <p className="card px-6 py-8 text-center text-sm text-fg-secondary">No prints in this time. Pick a longer one above.</p>}
    </>
  );
}

type Props = Seen & { onPick: (id: number) => void; range: number | null };
const names = (printers: StatsPrinter[], colourOf: Map<number, string>) => printers.map((p) => ({ name: p.name, colour: colourOf.get(p.id)! }));
const Pad = ({ children }: { children: ReactNode }) => <div className="p-5">{children}</div>;
const Grid = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">{children}</div>;

function Fig({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div>
      <div className="text-[13px] text-fg-secondary">{label}</div>
      <div className="mt-0.5 text-lg font-semibold tabular">{value}</div>
      {note && <div className="text-[13px] text-fg-secondary">{note}</div>}
    </div>
  );
}

/** Prints in a list, each a button. */
function JobList({ jobs, printers, onPick, right, empty }: { jobs: StatsJob[]; printers: StatsPrinter[]; onPick: (id: number) => void; right?: (j: StatsJob) => ReactNode; empty: string }) {
  const [all, setAll] = useState(false);
  if (!jobs.length) return <p className="p-5 text-sm text-fg-secondary">{empty}</p>;
  return (
    <>
      <ul className="p-2">
        {(all ? jobs : jobs.slice(0, 8)).map((j) => {
          const r = resultOf(j);
          return (
            <li key={j.id}>
              <button type="button" className="flex w-full items-center gap-4 rounded-xl px-3 py-2 text-left text-sm hover:bg-surface-control" onClick={() => onPick(j.id)}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{jobName(j)}</span>
                  <span className="block truncate text-[13px] text-fg-secondary">
                    {printers.find((p) => p.id === j.printerId)?.name}, {when(j.startedAt)}
                    {j.printError ? `, ${j.printError}` : ""}
                  </span>
                </span>
                <span className={`shrink-0 font-medium tabular ${right ? "" : r.tone}`}>{right ? right(j) : r.word(j)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {!all && jobs.length > 8 && (
        <button type="button" className="btn-quiet btn-sm mb-2 ml-3 !text-fg" onClick={() => setAll(true)}>
          All {jobs.length}
        </button>
      )}
    </>
  );
}

function Right({ jobs, printers, from, onPick }: Props) {
  const t = totals(jobs, 0), line = rightOverTime(jobs, from, Date.now(), 12);
  const bad = jobs.filter((j) => j.result === "failed" || j.result === "stopped");
  return (
    <Grid>
      <Panel title="Over time" right={<span className="text-[13px] text-fg-secondary">{t.known ? `${t.right} of ${t.known}` : ""}</span>}>
        <Pad>
          <Lines series={[{ name: "Came out right", colour: "var(--series-1)", points: line.map((p) => ({ t: p.t, v: p.v })) }]} unit="%" yMin={0} yMax={100} />
        </Pad>
      </Panel>
      <Panel title="The ones that didn't">
        <JobList jobs={bad} printers={printers} onPick={onPick} empty="None in this time." />
      </Panel>
    </Grid>
  );
}

function ByPrinter({ data, jobs, printers }: Props) {
  const hms = data.hms.filter((h) => h.printers.some((id) => printers.some((p) => p.id === id)));
  const [all, setAll] = useState(false);
  return (
    <Grid>
      <Panel title="How prints ended">
        <DataTable
          label="How prints ended"
          rowKey={(r) => r.p.id}
          rows={byPrinter(jobs, printers)}
          columns={[
            { head: "Printer", cell: (r) => <Link className="font-semibold hover:underline" to={`/printers/${r.p.code}`}>{r.p.name}</Link> },
            ...([["finished", "Right"], ["failed", "Failed"], ["stopped", "Stopped"], ["unknown", "Not seen"]] as const).map(([k, head]) => ({ head, right: true, cell: (r: ReturnType<typeof byPrinter>[number]) => r.n(k) })),
            { head: "Share", title: "Came out right, of the prints whose end was seen", right: true, cell: (r) => <b className="font-semibold">{r.right === null ? "–" : `${Math.round(r.right * 100)}%`}</b> },
          ]}
        />
        <p className="border-t border-edge px-5 py-3 text-[13px] text-fg-secondary">Not seen: worked out from the printer's card, which doesn't say how a print ended.</p>
      </Panel>
      <Panel title="Errors the printers showed" right={<span className="text-[13px] text-fg-secondary">since watching began</span>}>
        {hms.length ? (
          <ul className="divide-y divide-edge text-sm">
            {(all ? hms : hms.slice(0, 8)).map((h) => (
              <li key={h.code} className="flex items-start gap-3 px-5 py-2.5">
                <Pill tone={h.severity === "fatal" || h.severity === "serious" ? "bad" : h.severity === "info" ? "muted" : "warn"}>{h.severity || "error"}</Pill>
                <span className="min-w-0 flex-1">
                  <span className="block">{h.text ?? h.code}</span>
                  <span className="block text-[13px] text-fg-secondary">
                    {h.printers.map((id) => data.printers.find((p) => p.id === id)?.name).filter(Boolean).join(", ")}, last {when(h.last)}, code {h.code}
                  </span>
                </span>
                <span className="tabular text-fg-secondary">{h.count === 1 ? "once" : `${h.count} times`}</span>
              </li>
            ))}
            {!all && hms.length > 8 && (
              <li>
                <button type="button" className="btn-quiet btn-sm m-2 !text-fg" onClick={() => setAll(true)}>
                  All {hms.length}
                </button>
              </li>
            )}
          </ul>
        ) : (
          <p className="p-5 text-sm text-fg-secondary">None yet.</p>
        )}
      </Panel>
    </Grid>
  );
}

/** Weeks for four months or less, months beyond that: a value for each printer. */
function inTime(jobs: StatsJob[], printers: StatsPrinter[], from: number, of: (day: string) => (p: StatsPrinter) => number): BarDatum[] {
  const first = new Date(from), days: string[] = [];
  // By calendar day, not 24 h, so a clock change doesn't repeat or skip a date.
  for (let i = 0; ; i++) {
    const t = new Date(first.getFullYear(), first.getMonth(), first.getDate() + i, 12).getTime();
    if (t > Date.now() + DAY / 2) break;
    days.push(dayKey(t));
  }
  const monthly = days.length > 120;
  const out = new Map<string, BarDatum>();
  for (const day of days) {
    const d = new Date(`${day}T12:00:00`);
    const k = monthly ? day.slice(0, 7) : dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7), 12).getTime());
    const b = out.get(k) ?? { key: k, label: d.toLocaleDateString("en-US", monthly ? { month: "short" } : { month: "short", day: "numeric" }), title: monthly ? d.toLocaleDateString("en-US", { month: "long", year: "numeric" }) : `Week of ${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`, values: printers.map(() => 0) };
    printers.forEach((p, i) => (b.values[i] += of(day)(p)));
    out.set(k, b);
  }
  return [...out.values()];
}

function Cost({ data, jobs, printers, from, colourOf, onPick }: Props) {
  const rate = data.powerRate, t = totals(jobs, rate);
  const wh = jobs.filter((j) => j.energy && j.result !== "failed" && j.result !== "stopped").reduce((a, j) => a + j.energy!.wh, 0);
  const wasted = jobs.filter((j) => j.result === "failed" || j.result === "stopped").reduce((a, j) => a + (totalCost(j, rate) ?? 0) * Math.min(1, (j.lastPercent ?? 100) / 100), 0);
  const perDay = useMemo(() => {
    const m = new Map<string, Map<number, number>>();
    for (const j of jobs) {
      const k = dayKey(Date.parse(j.startedAt)), e = m.get(k) ?? new Map<number, number>();
      if (j.result !== "failed" && j.result !== "stopped") e.set(j.printerId, (e.get(j.printerId) ?? 0) + (totalCost(j, rate) ?? 0));
      m.set(k, e);
    }
    return m;
  }, [jobs, rate]);
  const dear = jobs.filter((j) => totalCost(j, rate) !== null).sort((a, b) => totalCost(b, rate)! - totalCost(a, rate)!);
  return (
    <>
      <section className="card grid grid-cols-2 gap-5 px-6 py-5 lg:grid-cols-4" aria-label="In figures">
        <Fig label="In all" value={money(t.cost)} note={t.each === null ? undefined : `${money(t.each)} a print`} />
        <Fig label="Filament" value={money(t.filament)} note={`${kg(t.grams)} of it`} />
        <Fig label="Power" value={money(t.power)} note={<>{kwh(wh)} at ${rate.toFixed(2)}. <Link className="link" to="/account#electricity">Change it</Link></>} />
        <Fig label="On prints that failed" value={money(wasted)} note="Not counted in the others" />
      </section>
      <Grid>
        <Panel title="Over time">
          <Pad>
            <Bars data={inTime(jobs, printers, from, (d) => (p) => perDay.get(d)?.get(p.id) ?? 0)} series={names(printers, colourOf)} format={(v) => `$${v >= 10 ? v.toFixed(0) : v.toFixed(2)}`} />
          </Pad>
        </Panel>
        <Panel title="The dearest prints">
          <JobList jobs={dear.slice(0, 20)} printers={printers} onPick={onPick} right={(j) => money(totalCost(j, rate)!)} empty="No prices yet." />
        </Panel>
      </Grid>
    </>
  );
}

function Idle({ jobs, printers, from, colourOf }: Props) {
  const starts = Array<number>(24).fill(0), ends = Array<number>(24).fill(0);
  for (const j of jobs) {
    starts[new Date(j.startedAt).getHours()]++;
    if (j.endedAt && !j.endedInferred) ends[new Date(j.endedAt).getHours()]++;
  }
  const toBars = (a: number[]): BarDatum[] => a.map((v, h) => ({ key: String(h), label: hourName(h), title: `${hourName(h)} to ${hourName((h + 1) % 24)}`, values: [v] }));
  const gaps = bedWaits(jobs, printers), med = median(gaps.map((g) => g.minutes)), waiting = gaps.reduce((a, g) => a + g.minutes, 0) / 60, night = gaps.filter((g) => g.overnight).length;
  const BINS: [string, number][] = [["15 min", 15], ["1 h", 60], ["3 h", 180], ["8 h", 480], ["a day", 1440], ["longer", Infinity]];
  const busy = busyByHour(jobs, printers, from);
  return (
    <Grid>
      <Panel title="Printing, by the hour" right={<span className="text-[13px] text-fg-secondary">{Math.round(busy.all * 100)}% of the time</span>}>
        <Pad>
          <Bars data={toBars(busy.share.map((v) => v * 100))} series={[{ name: "Printing", colour: "var(--series-1)" }]} every={6} unit="%" />
        </Pad>
      </Panel>
      <Panel title="How long a finished bed waits" right={<span className="text-[13px] text-fg-secondary">{med === null ? "" : `usually ${h1(med * 60)}`}</span>}>
        <Pad>
          <Bars data={BINS.map(([label, top], i) => ({ key: label, label, title: i === 5 ? "More than a day" : `Up to ${label}`, values: printers.map((p) => gaps.filter((g) => g.printer === p.id && g.minutes < top && g.minutes >= (i ? BINS[i - 1][1] : 0)).length) }))} series={names(printers, colourOf)} every={1} />
          <p className="mt-3 text-[13px] text-fg-secondary">
            {hours(waiting)} in all over {gaps.length} turnarounds{night ? `, ${night} of them after a print finished in the night` : ""}.
          </p>
        </Pad>
      </Panel>
      <Panel title="When prints start">
        <Pad>
          <Bars data={toBars(starts)} series={[{ name: "Starts", colour: "var(--series-1)" }]} every={6} />
        </Pad>
      </Panel>
      <Panel title="When prints finish">
        <Pad>
          <Bars data={toBars(ends)} series={[{ name: "Finishes", colour: "var(--series-1)" }]} every={6} />
        </Pad>
      </Panel>
    </Grid>
  );
}

function Estimates({ jobs, printers, colourOf, onPick }: Props) {
  const h = honesty(jobs), idx = new Map(printers.map((p, i) => [p.id, i]));
  const dot = (j: StatsJob, est: number): Dot & { id: number } => ({
    id: j.id, x: est / 3600, y: durS(j) / 3600, series: idx.get(j.printerId) ?? 0,
    title: (
      <>
        <div className="font-medium text-fg">{jobName(j)}</div>
        <div className="text-fg-secondary">
          Planned {h1(est)}, took {h1(durS(j))} ({Math.round((durS(j) / est) * 100)}%)
        </div>
      </>
    ),
  });
  const say = (r: number | null) => (r === null ? "–" : `${Math.round(r * 100)}%`);
  const pick = (d: Dot) => onPick((d as Dot & { id: number }).id);
  return (
    <>
      <section className="card grid grid-cols-2 gap-5 px-6 py-5 lg:grid-cols-4" aria-label="In figures">
        <Fig label={`Against ${BRAND.name}'s plan`} value={say(h.toPlan)} note={`the middle of ${h.plan.length} prints`} />
        <Fig label="Against the slicer" value={say(h.toSlicer)} note={`${h.slicer.length} prints with their file`} />
        <Fig label="Against the printer" value={say(h.toPrinter)} note="its own guess once it was going" />
        <Fig label="Warming up" value={h.warmUp === null ? "–" : h1(h.warmUp)} note="from starting to the first layer" />
      </section>
      <Panel title="What finish times go by">
        <ul className="divide-y divide-edge px-5 text-sm">
          {printers.map((p) => (
            <li key={p.id} className="flex items-baseline justify-between gap-4 py-3">
              <span className="font-semibold">{p.name}</span>
              <span className="text-right text-fg-secondary">{p.pace ? <><b className="font-semibold tabular text-fg">{Math.round(p.pace.factor * 100)}%</b> of the plan, from its last {p.pace.prints} prints</> : "The plan as it is, until it has done a few more"}</span>
            </li>
          ))}
        </ul>
      </Panel>
      <Grid>
        {h.plan.length > 0 && (
          <Panel title={`${BRAND.name}'s plan`}>
            <Pad>
              <Scatter dots={h.plan.map((j) => dot(j, j.plate!.planSeconds))} series={names(printers, colourOf)} xLabel="Planned hours" yLabel="Hours it took" onPick={pick} />
            </Pad>
          </Panel>
        )}
        {h.slicer.length > 0 && (
          <Panel title="The slicer's estimate in the print file">
            <Pad>
              <Scatter dots={h.slicer.map((j) => dot(j, j.estSeconds!))} series={names(printers, colourOf)} xLabel="Slicer's hours" yLabel="Hours it took" onPick={pick} />
            </Pad>
          </Panel>
        )}
      </Grid>
    </>
  );
}

function Care({ data, printers, range, colourOf }: Props) {
  return (
    <>
      <Panel title="Your printers">
        <DataTable
          label="Your printers"
          rowKey={(p) => p.id}
          rows={printers}
          columns={[
            { head: "Printer", cell: (p) => <Link className="font-semibold hover:underline" to={`/printers/${p.code}?tab=history`}>{p.name}</Link> },
            { head: "Last clean", cell: (p) => (p.cleaned ? ago(p.cleaned.at) : "Not noted") },
            { head: "Printed since", right: true, cell: (p) => (p.cleaned ? `${Math.round(p.cleaned.hours)} h` : "–") },
            { head: "In its life", right: true, title: "As the printer counts it", cell: (p) => (p.printHours === null ? "–" : `${p.printHours.toLocaleString("en-US")} h`) },
            { head: "Nozzle", cell: (p) => p.nozzle?.replaceAll("_", " ") ?? "–" },
            { head: "Firmware", cell: (p) => p.firmware ?? "–" },
            { head: "Clock", title: "The printer's own clock, which its file names go by", cell: (p) => (p.clockOffsetMin === null ? "–" : `UTC${p.clockOffsetMin >= 0 ? "+" : "−"}${Math.abs(p.clockOffsetMin / 60)}`) },
            { head: "Its counters", title: "Maintenance counters, as the printer reports them", cell: (p) => Object.entries(p.care).map(([k, v]) => `${k} ${v}`).join(", ") || "–" },
          ]}
        />
      </Panel>
      <Readings printers={printers} counters={data.counters} range={range} colourOf={colourOf} />
    </>
  );
}

function Readings({ printers, counters, range, colourOf }: { printers: StatsPrinter[]; counters: StatsResponse["counters"]; range: number | null; colourOf: Map<number, string> }) {
  const days = Math.min(365, range ?? 365);
  const qs = useQuery({
    queryKey: ["stats-series", printers.map((p) => p.id).join(","), days],
    queryFn: () => Promise.all(printers.map((p) => api<PrinterSeries>(`/api/stats/printers/${p.id}/series?days=${days}`))),
  });
  if (!qs.data) return <Loading inline q={qs} what="the readings" />;
  const all = qs.data;
  const name = (id: number) => printers.find((p) => p.id === id)?.name ?? "";
  const pts = (s: PrinterSeries, f: (p: PrinterSeries["points"][number]) => number | null) => s.points.map((p) => ({ t: Date.parse(p.at), v: f(p) }));
  const each = (f: (p: PrinterSeries["points"][number]) => number | null) => all.map((s) => ({ name: name(s.printerId), colour: colourOf.get(s.printerId)!, points: pts(s, f) }));
  const humidity = all.flatMap((s) => {
    const units = [...new Set(s.points.flatMap((p) => p.ams.map((u) => u.id)))];
    return units.map((u, i) => ({ name: `${name(s.printerId)}${units.length > 1 ? ` AMS ${i + 1}` : ""}`, colour: colourOf.get(s.printerId)!, points: pts(s, (p) => p.ams.find((x) => x.id === u)?.humidity ?? null) }));
  });
  const life = printers.map((p) => ({ name: p.name, colour: colourOf.get(p.id)!, points: counters.filter((c) => c.printerId === p.id).map((c) => ({ t: Date.parse(c.at), v: c.printHours })) })).filter((s) => s.points.length > 1);
  if (!all.some((s) => s.points.length)) return <p className="card px-6 py-5 text-sm text-fg-secondary">Readings show here as the printers send them: humidity, Wi-Fi and chamber temperature.</p>;
  return (
    <Grid>
      <Panel title="Humidity in the AMS">
        <Pad>
          <Lines series={humidity} unit="%" />
          <p className="mt-2 text-[13px] text-fg-secondary">A line that keeps rising means the drying packs are spent.</p>
        </Pad>
      </Panel>
      <Panel title="Wi-Fi">
        <Pad>
          <Lines series={each((p) => p.wifi)} unit=" dBm" />
          <p className="mt-2 text-[13px] text-fg-secondary">Closer to 0 is stronger. Below about −70, the camera and file copies struggle.</p>
        </Pad>
      </Panel>
      <Panel title="Chamber temperature">
        <Pad>
          <Lines series={each((p) => p.chamber)} unit=" °C" />
        </Pad>
      </Panel>
      {life.length > 0 && (
        <Panel title="Hours in their lives">
          <Pad>
            <Lines series={life} unit=" h" />
          </Pad>
        </Panel>
      )}
    </Grid>
  );
}

function Filament({ data, jobs }: Props) {
  const used = filamentUsed(jobs, data.shelf), charged = Math.max(0, ...data.shelf.map((s) => s.charged));
  const [all, setAll] = useState(false);
  const dot = (hex: string | null, name: ReactNode) => (
    <span className="inline-flex max-w-full items-center gap-2">
      <span className="h-3 w-3 shrink-0 rounded-full filament-edge" style={{ background: hex ?? "#888" }} />
      <span className="truncate">{name}</span>
    </span>
  );
  const cut = <T,>(a: T[]) => (all ? a : a.slice(0, 14));
  return (
    <>
      <Grid>
        <Panel title="Used, by color" right={<span className="text-[13px] text-fg-secondary">{kg(used.reduce((a, f) => a + f.grams, 0))}</span>}>
          <div className="space-y-2.5 p-5">
            {cut(used).map((f) => (
              <HBar key={f.name + f.type + f.hex} label={dot(f.hex, <>{f.name}{f.type && <span className="text-fg-secondary"> {f.type}</span>}</>)} value={f.grams} of={used[0].grams} colour="var(--series-1)" right={`${kg(f.grams)}${f.cost ? `, ${money(f.cost)}` : ""}`} />
            ))}
          </div>
        </Panel>
        <Panel title="Taken off your spools" right={<span className="text-[13px] text-fg-secondary">all time</span>}>
          <div className="space-y-2.5 p-5">
            {data.shelf.length ? (
              cut(data.shelf).map((s) => <HBar key={s.code} label={dot(s.hex, s.name)} value={s.charged} of={charged} colour="var(--series-1)" right={`${kg(s.charged)}, ${kg(s.onHand)} left${s.spoolsEmptied ? `, ${s.spoolsEmptied} finished` : ""}`} />)
            ) : (
              <p className="text-sm text-fg-secondary">
                Count your spools in <Link className="link" to="/filament">Filament</Link> and this fills in.
              </p>
            )}
          </div>
        </Panel>
      </Grid>
      {!all && Math.max(used.length, data.shelf.length) > 14 && (
        <button type="button" className="btn-ghost" onClick={() => setAll(true)}>
          Every color
        </button>
      )}
    </>
  );
}

function When({ jobs, printers, from, colourOf }: Props) {
  const byDay = useMemo(() => hoursByDay(jobs), [jobs]);
  const days: { day: string; value: number; detail?: ReactNode }[] = [], first = new Date(from);
  for (let i = 0; ; i++) {
    const t = new Date(first.getFullYear(), first.getMonth(), first.getDate() + i, 12).getTime();
    if (t > Date.now() + DAY / 2) break;
    const e = byDay.get(dayKey(t));
    days.push({ day: dayKey(t), value: e?.hours ?? 0, detail: e && printers.length > 1 ? printers.map((p) => <div key={p.id} className="text-fg-muted">{p.name}: {hours(e.byPrinter.get(p.id) ?? 0)}</div>) : undefined });
  }
  return (
    <Grid>
      <Panel title="Each day" right={<span className="text-[13px] text-fg-secondary">printing on {days.filter((d) => d.value > 0).length} of {days.length} days</span>}>
        <Pad>
          <Calendar days={days} format={hours} />
        </Pad>
      </Panel>
      <Panel title={days.length > 120 ? "Each month" : "Each week"}>
        <Pad>
          <Bars data={inTime(jobs, printers, from, (d) => (p) => byDay.get(d)?.byPrinter.get(p.id) ?? 0)} series={names(printers, colourOf)} format={(v) => (v >= 10 ? v.toFixed(0) : v.toFixed(1))} unit=" h" />
        </Pad>
      </Panel>
    </Grid>
  );
}

function Records({ data, jobs, onPick }: Props) {
  const r = records(jobs, data.powerRate), rate = data.powerRate;
  const date = (k: string) => new Date(`${k}T12:00:00`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  const cards: [string, string | null, string, StatsJob?][] = [
    ["Longest print", r.longest && h1(durS(r.longest)), r.longest ? jobName(r.longest) : "", r.longest ?? undefined],
    ["Heaviest", r.heaviest && kg(gramsOf(r.heaviest)!), r.heaviest ? jobName(r.heaviest) : "", r.heaviest ?? undefined],
    ["Dearest", r.dearest && money(totalCost(r.dearest, rate)!), r.dearest ? jobName(r.dearest) : "", r.dearest ?? undefined],
    ["Busiest day", r.busiest && hours(r.busiest.hours), r.busiest ? date(r.busiest.day) : ""],
    ["Longest run of days", r.streak ? `${r.streak} days` : null, r.streakEnd ? `up to ${date(r.streakEnd)}` : ""],
    ["Layers laid", r.layers ? r.layers.toLocaleString("en-US") : null, "in prints with a layer count"],
  ];
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {cards.map(([label, value, sub, job]) => (
        <button key={label} type="button" disabled={!job} className="card rounded-[22px] p-6 text-left enabled:hover:bg-surface-control/50" onClick={() => job && onPick(job.id)}>
          <span className="block text-sm text-fg-secondary">{label}</span>
          <span className="mt-1 block text-[32px] font-semibold leading-tight tabular">{value ?? "–"}</span>
          <span className="mt-1 block truncate text-sm text-fg-secondary">{sub}</span>
        </button>
      ))}
    </div>
  );
}

function Checks({ data, printers, onPick }: Props) {
  const checks = data.checks.filter((c) => c.printerId === null || printers.some((p) => p.id === c.printerId));
  const look = checks.filter((c) => c.severity === "warn"), notes = checks.filter((c) => c.severity !== "warn");
  const [all, setAll] = useState(false);
  const rows = (a: typeof checks) => (
    <ul className="divide-y divide-edge text-sm">
      {a.map((c, i) => (
        <li key={i} className="flex items-start gap-4 px-5 py-3">
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{c.title}</span>
            <span className="block text-[13px] text-fg-secondary">{c.detail}</span>
          </span>
          {c.jobId && (
            <button type="button" className="link shrink-0" onClick={() => onPick(c.jobId!)}>
              The print
            </button>
          )}
          {c.href && (
            <Link className="link shrink-0" to={c.href}>
              The plate
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
  return (
    <>
      <Panel title="Worth a look">{look.length ? rows(look) : <p className="p-5 text-sm text-fg-secondary">Nothing. What {BRAND.name} has down and what the printers say agree.</p>}</Panel>
      {notes.length > 0 && (
        <Panel title="Small differences" right={<span className="text-[13px] text-fg-secondary">{notes.length}</span>}>
          {rows(all ? notes : notes.slice(0, 10))}
          {!all && notes.length > 10 && (
            <button type="button" className="btn-quiet btn-sm m-2 !text-fg" onClick={() => setAll(true)}>
              All {notes.length}
            </button>
          )}
        </Panel>
      )}
    </>
  );
}

const PAGES: Record<Id, (p: Props) => ReactNode> = { right: Right, printers: ByPrinter, cost: Cost, idle: Idle, estimates: Estimates, care: Care, filament: Filament, when: When, records: Records, checks: Checks };
