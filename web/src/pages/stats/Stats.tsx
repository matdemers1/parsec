import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { StatsResponse } from "../../../../src/shared/stats.ts";
import { Empty, Loading } from "../../components/bits.tsx";
import { SERIES } from "../../components/charts.tsx";
import { Icon } from "../../components/icons.tsx";
import { FilterSelect, PageHead, Segmented } from "../../components/ui.tsx";
import { api } from "../../lib/api.ts";
import { useWide } from "../../lib/road.ts";
import { AboutPage } from "./About.tsx";
import { andList, Answers, Figures, QUESTIONS, type About } from "./Answers.tsx";
import { DAY, dayKey, monthOf, prevMonth } from "./model.ts";
import { monthName, ShareMonth, YourMonth } from "./Month.tsx";
import { PrintDialog } from "./Print.tsx";
import { Prints } from "./Prints.tsx";

type Range = "30" | "90" | "365" | "all";
const RANGES: { id: Range; label: string; said: string }[] = [
  { id: "30", label: "30 days", said: "in the last 30 days" },
  { id: "90", label: "90 days", said: "in the last 90 days" },
  { id: "365", label: "Year", said: "in the last year" },
  { id: "all", label: "All", said: "in all" },
];
type Tab = "answers" | "prints" | "month";
/** The old page's tabs, in links people kept. */
const WAS: Record<string, Tab | About> = { overview: "answers", timing: "idle", filament: "filament", printers: "care", checks: "checks" };
const COUNT = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];

/**
 * Stats (PARSEC-P-20, PARSEC-T-45.1): everything the printers have done, watched live or worked out from their cards.
 * Answers first, each with its charts a press away; every print in one table; and a month at a time.
 */
export function Stats() {
  const wide = useWide();
  const [range, setRange] = useState<Range>("90"), [full, setFull] = useState<number | null>(null);
  const [params, setParams] = useSearchParams();
  // A printer's page links here with its number.
  const [printer, setPrinter] = useState(() => params.get("printer") ?? "");
  const asked = params.get("tab") ?? "", was = WAS[asked];
  const about = [params.get("about") ?? "", was ?? ""].find((x) => x in QUESTIONS) as About | undefined;
  const tab: Tab = asked === "prints" || asked === "month" ? asked : "answers";
  const go = (p: Record<string, string>) => setParams(p, { replace: true });
  const q = useQuery({ queryKey: ["stats"], queryFn: () => api<StatsResponse>("/api/stats"), refetchInterval: 120_000 });
  const data = q.data;
  const colourOf = useMemo(() => new Map((data?.printers ?? []).map((p, i) => [p.id, SERIES[i % SERIES.length]])), [data]);
  // A printer that's never been watched and has no history has nothing to show.
  const seen = useMemo(() => (data?.printers ?? []).filter((p) => p.connected || p.watchedSince || data?.jobs.some((j) => j.printerId === p.id)), [data]);
  const printers = useMemo(() => seen.filter((p) => !printer || String(p.id) === printer), [seen, printer]);
  const mine = useMemo(() => (data?.jobs ?? []).filter((j) => !printer || String(j.printerId) === printer), [data, printer]);
  const oldest = mine.length ? Date.parse(mine[mine.length - 1].startedAt) : Date.now() - DAY;
  const from = range === "all" ? oldest : Math.max(oldest, Date.now() - Number(range) * DAY);
  const jobs = useMemo(() => mine.filter((j) => Date.parse(j.startedAt) >= from), [mine, from]);

  if (!data) return <Loading q={q} what="the stats" />;
  if (!seen.length) {
    const names = data.printers.map((p) => p.name);
    return (
      <div className="space-y-5">
        <PageHead title="Stats" />
        <Empty
          title={names.length ? "Nothing watched yet" : "No printers yet"}
          action={
            <Link className="btn-primary" to={names.length ? "/printers" : "/printers/new"}>
              {names.length ? "Set up live status" : "Add a printer"}
            </Link>
          }
        >
          {names.length ? `${andList(names)} ${names.length === 1 ? "isn't" : "aren't"} being watched yet. Stats start with the first print after live status is set up.` : "Stats come from your printers. Add one with live status, and every print from then on shows here."}
        </Empty>
      </div>
    );
  }

  const thisMonth = dayKey(Date.now()).slice(0, 7), month = /^\d{4}-\d{2}$/.test(params.get("month") ?? "") ? params.get("month")! : thisMonth;
  const m = tab === "month" && !about ? monthOf(mine, month, data.powerRate) : null;
  const firstMonth = dayKey(oldest).slice(0, 7);
  const pick = seen.length > 1 && <FilterSelect label="Printer" value={printer} onChange={setPrinter} options={[{ id: "", label: "All printers" }, ...seen.map((p) => ({ id: String(p.id), label: p.name }))]} />;
  const times = wide ? <Segmented label="How far back" value={range} onChange={setRange} options={RANGES} /> : <FilterSelect setting label="How far back" value={range} onChange={(v) => setRange(v as Range)} options={RANGES} />;
  const since = new Date(from).toLocaleDateString("en-US", { month: "long", day: "numeric", ...(new Date(from).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
  const day = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "long", day: "numeric" });
  const all = { data, jobs, printers, from, colourOf };
  return (
    <div className="space-y-5">
      {about ? (
        <AboutPage id={about} {...all} range={range === "all" ? null : Number(range)} onPick={setFull} controls={about === "checks" ? pick : <>{pick}{times}</>} />
      ) : (
        <>
          <PageHead
            title={m ? `Your ${monthName(month, month.slice(0, 4) !== thisMonth.slice(0, 4))}` : "Stats"}
            sub={m ? (month === thisMonth ? `${day(m.start)} to ${day(Date.now())}` : "The whole month") + `, ${printers.length === 1 ? printers[0].name : `${(COUNT[printers.length] ?? printers.length).toString().toLowerCase()} printers`}` : `${printers.length === 1 ? printers[0].name : `${COUNT[printers.length] ?? printers.length} printers`}, since ${since}`}
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented label="Stats" value={tab} onChange={(t) => go(t === "answers" ? {} : { tab: t })} options={[{ id: "answers", label: "Answers" }, { id: "prints", label: "Every print" }, { id: "month", label: "Your month" }]} />
            <div className="flex flex-wrap items-center gap-2">
              {pick}
              {m ? (
                <>
                  {month > firstMonth && (
                    <button type="button" className="btn-ghost" onClick={() => go({ tab: "month", month: prevMonth(month) })}>
                      <Icon name="left" className="h-4 w-4" />
                      {monthName(prevMonth(month))}
                    </button>
                  )}
                  {month < thisMonth && (
                    <button type="button" className="btn-ghost" onClick={() => go({ tab: "month", month: prevMonth(month, 1) })}>
                      {monthName(prevMonth(month, 1))}
                      <Icon name="right" className="h-4 w-4" />
                    </button>
                  )}
                  <ShareMonth m={m} month={month} />
                </>
              ) : (
                times
              )}
            </div>
          </div>
          {m ? (
            <YourMonth m={m} month={month} printers={data.printers} onPick={setFull} />
          ) : tab === "prints" ? (
            <Prints jobs={jobs} printers={data.printers} rate={data.powerRate} range={RANGES.find((r) => r.id === range)!.said} open={Number(params.get("print")) || null} onOpen={(id) => go({ tab: "prints", ...(id ? { print: String(id) } : {}) })} onAll={setFull} />
          ) : (
            <>
              <Figures {...all} />
              <Answers {...all} />
            </>
          )}
        </>
      )}
      {full !== null && <PrintDialog id={full} printers={data.printers} rate={data.powerRate} onClose={() => setFull(null)} />}
    </div>
  );
}
