import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { JobDetail, PrinterSeries, StatsCheck, StatsJob, StatsPrinter, StatsResponse } from "../../../src/shared/stats.ts";
import { Bars, Calendar, HBar, Legend, Lines, SERIES, Scatter, type BarDatum, type Dot } from "../components/charts.tsx";
import { Empty, Spinner, Stat } from "../components/bits.tsx";
import { PageHead, Panel, Pill, Segmented, type Tone } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { usePrintersLive } from "../lib/printers.ts";
import { useToast } from "../lib/toast.tsx";
import { PrintersTabs } from "../components/Layout.tsx";
import { BRAND } from "../lib/brand.ts";

/**
 * Stats (PARSEC-P-20): everything the printers have done, from what the watcher saw live and what was rebuilt from
 * their storage cards, beside Parsec's own plates and spools, with the places the two disagree.
 */

type Range = "30" | "90" | "365" | "all";
const RANGES: { id: Range; label: string }[] = [
  { id: "30", label: "30 days" },
  { id: "90", label: "90 days" },
  { id: "365", label: "Year" },
  { id: "all", label: "All" },
];
const DAY = 86400_000;
const TABS = [
  { id: "overview", label: "Overview" },
  { id: "prints", label: "Prints" },
  { id: "timing", label: "Timing" },
  { id: "filament", label: "Filament" },
  { id: "printers", label: "Printers" },
  { id: "checks", label: "Checks" },
] as const;
type TabId = (typeof TABS)[number]["id"];
const SOURCE: Record<StatsJob["source"], { label: string; tone: Tone; note: string }> = {
  watcher: { label: "Watched", tone: "teal", note: `Seen live by ${BRAND.name}` },
  timelapse: { label: "Timelapse", tone: "ginger", note: "Rebuilt from a timelapse on the printer's card: start from its name, end when it was written" },
  card: { label: "Card file", tone: "muted", note: "Rebuilt from a print file on the printer's card: printed at least once, around when it was put there" },
  manual: { label: "By hand", tone: "muted", note: "Entered by hand" },
};
const RESULT: Record<string, { label: string; tone: Tone }> = {
  finished: { label: "Finished", tone: "good" },
  failed: { label: "Failed", tone: "bad" },
  stopped: { label: "Stopped", tone: "warn" },
  unknown: { label: "Ended", tone: "muted" },
  open: { label: "Printing", tone: "teal" },
};

/** Still printing: watched, with no end or result yet. */
const isOpen = (j: StatsJob) => !j.endedAt && j.source === "watcher" && !j.result;
/** Seconds a job ran; 0 when that isn't known (a print rebuilt from the card with no end or estimate). */
const durS = (j: StatsJob, now = Date.now()) => (j.endedAt ? (Date.parse(j.endedAt) - Date.parse(j.startedAt)) / 1000 : isOpen(j) ? (now - Date.parse(j.startedAt)) / 1000 : 0);
const hasLength = (j: StatsJob) => !!j.endedAt || isOpen(j);
const h1 = (s: number) => (s >= 3600 ? `${(s / 3600).toFixed(1)} h` : `${Math.round(s / 60)} min`);
const hrsShort = (h: number) => (h >= 100 ? `${Math.round(h)}` : h >= 10 ? h.toFixed(0) : h.toFixed(1));
const kgOrG = (g: number) => (g >= 1000 ? `${(g / 1000).toFixed(g >= 10_000 ? 0 : 1)} kg` : `${Math.round(g)} g`);
const money = (v: number) => `$${v >= 100 ? Math.round(v).toLocaleString() : v.toFixed(2)}`;

/** What electricity costs the viewer, $/kWh (Settings → Electricity). */
const RateCtx = createContext(0.17);
const kwh = (wh: number) => (wh >= 10_000 ? `${Math.round(wh / 1000).toLocaleString()} kWh` : `${(wh / 1000).toFixed(2)} kWh`);
const powerCost = (j: StatsJob, rate: number) => (j.energy ? (j.energy.wh / 1000) * rate : null);
/** Filament (from the print file) plus electricity (from the heater readings, or roughed out). */
const totalCost = (j: StatsJob, rate: number) => {
  const p = powerCost(j, rate);
  return j.cost === null && p === null ? null : (j.cost ?? 0) + (p ?? 0);
};
const costNote = (j: StatsJob, rate: number) => {
  const p = powerCost(j, rate);
  return `${j.cost !== null ? `${money(j.cost)} filament` : "Filament not priced"}${p !== null ? ` + ${money(p)} electricity (${kwh(j.energy!.wh)}${j.energy!.rough ? ", rough" : ""})` : ""}`;
};
const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const bytes = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : `${Math.round(b / 1e3)} kB`);
const median = (a: number[]) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
/** PLA, 1.75 mm: about 0.335 m of filament per gram. */
const metresFromGrams = (g: number) => g * 0.335;

/** Grams a job used: the print file's own weight, else Parsec's plan for its plate. */
const gramsOf = (j: StatsJob) => j.estGrams ?? j.plate?.planGrams ?? null;
const counts = (j: StatsJob) => j.result !== "failed" && j.result !== "stopped";

/** Hours each job ran on each local day. */
function hoursByDay(jobs: StatsJob[]) {
  const out = new Map<string, { hours: number; byPrinter: Map<number, number> }>();
  const now = Date.now();
  for (const j of jobs) {
    if (!hasLength(j)) continue;
    let t = Date.parse(j.startedAt);
    const end = j.endedAt ? Date.parse(j.endedAt) : now;
    if (!(end > t) || end - t > 7 * DAY) continue;
    while (t < end) {
      const d = new Date(t);
      const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
      const slice = Math.min(end, next) - t;
      const k = dayKey(t);
      const e = out.get(k) ?? { hours: 0, byPrinter: new Map() };
      e.hours += slice / 3600_000;
      e.byPrinter.set(j.printerId, (e.byPrinter.get(j.printerId) ?? 0) + slice / 3600_000);
      out.set(k, e);
      t = Math.min(end, next);
    }
  }
  return out;
}

export function Stats() {
  const [range, setRange] = useState<Range>("90");
  const [printer, setPrinter] = useState<string>("all");
  const [open, setOpen] = useState<number | null>(null);
  const [params, setParams] = useSearchParams();
  const tab: TabId = TABS.some((t) => t.id === params.get("tab")) ? (params.get("tab") as TabId) : "overview";
  const q = useQuery({ queryKey: ["stats"], queryFn: () => api<StatsResponse>("/api/stats"), refetchInterval: 120_000 });
  const data = q.data;
  const colourOf = useMemo(() => new Map((data?.printers ?? []).map((p, i) => [p.id, SERIES[i % SERIES.length]])), [data]);
  // A printer that's never been watched and has no history has nothing to show.
  const known = (data?.printers ?? []).filter((p) => p.connected || p.watchedSince || data?.jobs.some((j) => j.printerId === p.id));
  const printers = known.filter((p) => printer === "all" || String(p.id) === printer);
  const from = range === "all" ? 0 : Date.now() - Number(range) * DAY;
  const jobs = useMemo(() => (data?.jobs ?? []).filter((j) => (printer === "all" || String(j.printerId) === printer) && Date.parse(j.startedAt) >= from), [data, printer, from]);

  if (q.isLoading) return <Spinner />;
  if (q.isError || !data) return <Empty>Couldn't load stats: {(q.error as Error)?.message}</Empty>;
  if (!known.length) {
    const names = data.printers.map((p) => p.name);
    return (
      <div className="space-y-6">
        <PrintersTabs />
        <PageHead title="Stats" />
        <div className="card flex flex-col items-center gap-3 p-8 text-center text-sm">
          <p className="max-w-md text-fg-secondary">
            {names.length
              ? `${new Intl.ListFormat("en", { type: "conjunction" }).format(names)} ${names.length === 1 ? "isn't" : "aren't"} being watched yet. Stats start with the first print after a printer's live status is set up.`
              : "Stats come from your printers. Add one and set up its live status, and every print from then on shows here."}
          </p>
          <Link className="btn-primary" to="/printers#manage">
            {names.length ? "Set up live status" : "Add a printer"}
          </Link>
        </div>
      </div>
    );
  }

  const series = printers.map((p) => ({ name: p.name, colour: colourOf.get(p.id)! }));
  const checks = data.checks.filter((c) => printer === "all" || c.printerId === null || String(c.printerId) === printer);
  const toLook = checks.filter((c) => c.severity === "warn").length;
  return (
    <RateCtx.Provider value={data.powerRate}>
    <div className="space-y-6">
      <PrintersTabs />
      <PageHead title="Stats" sub={`Every print your printers have done: watched live, and rebuilt from their storage cards, checked against ${BRAND.name}'s own records.`}>
        <Segmented label="Printer" value={printer} onChange={setPrinter} options={[{ id: "all", label: "All printers" }, ...known.map((p) => ({ id: String(p.id), label: p.name }))]} />
        <Segmented label="Range" value={range} onChange={setRange} options={RANGES} />
      </PageHead>

      <div className="-mx-1 flex gap-1 overflow-x-auto border-b border-edge px-1" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            ref={tab === t.id ? (el) => el?.scrollIntoView({ block: "nearest", inline: "nearest" }) : undefined}
            className={`-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 py-2 sm:px-4 text-sm font-semibold ${tab === t.id ? "border-accent-teal text-fg" : "border-transparent text-fg-muted hover:text-fg"}`}
            onClick={() => setParams((p) => ({ ...Object.fromEntries(p), tab: t.id }), { replace: true })}
          >
            {t.label}
            {t.id === "prints" && <span className="text-xs font-normal tabular-nums text-fg-muted">{jobs.length}</span>}
            {t.id === "checks" && toLook > 0 && <span className="rounded-md bg-status-warn/15 px-1.5 py-0.5 text-xs text-status-warn">{toLook}</span>}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <>
          <Headline jobs={jobs} printers={printers} />
          <Activity jobs={jobs} series={series} printers={printers} range={range} />
          <Records jobs={jobs} onPick={setOpen} />
        </>
      )}
      {tab === "prints" && (
        <>
          <Outcomes jobs={jobs} printers={printers} hms={data.hms.filter((h) => h.printers.some((id) => printers.some((p) => p.id === id)))} onPick={setOpen} />
          <History jobs={jobs} printers={data.printers} onPick={setOpen} />
        </>
      )}
      {tab === "timing" && (
        <>
          {!jobs.length && <Empty>No prints in this range.</Empty>}
          <Accuracy jobs={jobs} printers={printers} colourOf={colourOf} onPick={setOpen} />
          <Timing jobs={jobs} printers={printers} colourOf={colourOf} />
        </>
      )}
      {tab === "filament" && <Filament jobs={jobs} shelf={data.shelf} />}
      {tab === "printers" && (
        <>
          <PrinterCards printers={printers} colourOf={colourOf} jobs={data.jobs} />
          <Readings printers={printers} counters={data.counters} range={range} colourOf={colourOf} />
        </>
      )}
      {tab === "checks" && <Checks checks={checks} onPick={setOpen} />}
      {open !== null && <JobDrawer id={open} printers={data.printers} onClose={() => setOpen(null)} />}
    </div>
    </RateCtx.Provider>
  );
}

function Headline({ jobs, printers }: { jobs: StatsJob[]; printers: StatsPrinter[] }) {
  const ended = jobs.filter((j) => j.endedAt);
  const hours = jobs.reduce((a, j) => a + Math.max(0, durS(j)), 0) / 3600;
  const timed = jobs.filter(hasLength).length;
  const known = jobs.filter((j) => j.result === "finished" || j.result === "failed" || j.result === "stopped");
  const ok = known.filter((j) => j.result === "finished").length;
  const used = jobs.filter(counts);
  const withGrams = used.filter((j) => gramsOf(j) !== null);
  const grams = withGrams.reduce((a, j) => a + gramsOf(j)!, 0);
  const metres = used.reduce((a, j) => a + (j.filaments?.length ? j.filaments.reduce((x, f) => x + f.metres, 0) : gramsOf(j) ? metresFromGrams(gramsOf(j)!) : 0), 0);
  const rate = useContext(RateCtx);
  const costed = used.filter((j) => j.cost !== null);
  const cost = costed.reduce((a, j) => a + j.cost!, 0);
  const powered = used.filter((j) => j.energy);
  const wh = powered.reduce((a, j) => a + j.energy!.wh, 0);
  const lifetime = printers.reduce((a, p) => a + (p.printHours ?? 0), 0);
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      <Stat label="Print time" value={`${hrsShort(hours)} h`} sub={timed < jobs.length ? `${timed} of ${jobs.length} prints with a known length` : `${jobs.length} prints, ${ended.length} ended`} />
      <Stat label="Finished" value={known.length ? `${Math.round((ok / known.length) * 100)}%` : "—"} sub={known.length ? `${ok} of ${known.length} with a known result` : "No results yet"} />
      <Stat label="Filament" value={kgOrG(grams)} sub={`${withGrams.length} of ${used.length} prints weighed`} />
      <Stat label="Length" value={metres >= 1000 ? `${(metres / 1000).toFixed(2)} km` : `${Math.round(metres)} m`} sub="of 1.75 mm filament" />
      <Stat
        label="Print cost"
        value={costed.length || powered.length ? money(cost + (wh / 1000) * rate) : "—"}
        sub={`${money(cost)} filament + ${money((wh / 1000) * rate)} electricity (${kwh(wh)} at $${rate.toFixed(2)}/kWh)`}
      />
      <Stat label="Lifetime" value={lifetime ? `${lifetime.toLocaleString()} h` : "—"} sub="The printers' own hour counters" />
    </div>
  );
}

function PrinterCards({ printers, colourOf, jobs }: { printers: StatsPrinter[]; colourOf: Map<number, string>; jobs: StatsJob[] }) {
  const live = usePrintersLive();
  const toast = useToast();
  const qc = useQueryClient();
  const sync = useMutation({
    mutationFn: (id: number) => api<{ started: boolean }>(`/api/stats/printers/${id}/sync`, { method: "POST" }),
    onSuccess: () => {
      toast({ text: "Copying the card in the background; this page updates as files arrive.", tone: "good" }, 5000);
      setTimeout(() => void qc.invalidateQueries({ queryKey: ["stats"] }), 30_000);
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      {printers.map((p) => {
        const mine = jobs.filter((j) => j.printerId === p.id);
        const oldest = mine.length ? mine[mine.length - 1].startedAt : null;
        const bySource = (s: StatsJob["source"]) => mine.filter((j) => j.source === s).length;
        const owner = live.data?.find((x) => x.id === p.id)?.access === "owner";
        const a = p.archive;
        return (
          <Panel
            key={p.id}
            title={
              <span className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ background: colourOf.get(p.id) }} />
                {p.name}
                <span className="text-sm font-normal text-fg-muted">{p.model.toUpperCase()}</span>
              </span>
            }
            right={<Pill tone={p.connected ? "good" : "muted"} dot>{p.connected ? "Watching" : "Not connected"}</Pill>}
          >
            <div className="grid grid-cols-2 gap-x-6 gap-y-3 p-5 text-sm sm:grid-cols-3">
              <Fact label="Lifetime print time" value={p.printHours !== null ? `${p.printHours.toLocaleString()} h` : "—"} note="As the printer counts it" />
              <Fact label="History goes back to" value={oldest ? new Date(oldest).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—"} note={`${mine.length} prints: ${bySource("watcher")} watched, ${bySource("timelapse")} from timelapses, ${bySource("card")} from card files`} />
              <Fact label="Watched since" value={p.watchedSince ? new Date(p.watchedSince).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—"} />
              <Fact label="Firmware" value={p.firmware ?? "—"} />
              <Fact label="Nozzle" value={p.nozzle ?? "—"} />
              <Fact label="Clock" value={p.clockOffsetMin === null ? "—" : `UTC${p.clockOffsetMin >= 0 ? "+" : "−"}${Math.abs(p.clockOffsetMin / 60)}`} note="The printer's clock, for its file names" />
            </div>
            <div className="space-y-2 border-t border-edge px-5 py-4 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">Kept from this printer</span>
                {owner && p.storage !== "no card" && (
                  <button className="btn-ghost ml-auto min-h-0 px-3 py-1 text-xs" disabled={sync.isPending} onClick={() => sync.mutate(p.id)}>
                    Copy card now
                  </button>
                )}
              </div>
              <ul className="grid gap-x-6 gap-y-1 text-fg-secondary sm:grid-cols-2">
                <li>
                  Every message it sent: <span className="text-fg">{a.rawDays} days</span> ({bytes(a.rawBytes)})
                </li>
                <li>
                  Readings: <span className="text-fg">{a.samples.toLocaleString()}</span>, changes logged: <span className="text-fg">{a.logEntries.toLocaleString()}</span>
                </li>
                {p.storage === "no card" ? (
                  <li className="sm:col-span-2">No storage card in the printer, so it keeps no history of its own: {BRAND.name}'s watching is all there is.</li>
                ) : (
                  <>
                    <li>
                      Card: <span className="text-fg">{a.files.toLocaleString()} files</span>
                      {a.filesGone ? `, ${a.filesGone} since deleted (copies kept)` : ""}
                    </li>
                    <li>
                      Copied: <span className="text-fg">{a.copied}</span> ({bytes(a.copiedBytes)}){a.pending ? `, ${a.pending} still to copy (${bytes(a.pendingBytes)})` : ", all of it"}
                    </li>
                    {a.recordings > 0 && (
                      <li className="sm:col-span-2">
                        Camera recordings: {a.recordings} ({bytes(a.recordingBytes)}), listed but not copied
                      </li>
                    )}
                    {a.lastSync && (
                      <li className="sm:col-span-2 text-xs text-fg-muted">
                        Last copied {when(a.lastSync.at)}
                        {a.lastSync.error ? `: ${a.lastSync.error}` : a.lastSync.errors.length ? `: ${a.lastSync.errors.length} files failed (${a.lastSync.errors[0]})` : ""}
                      </li>
                    )}
                  </>
                )}
              </ul>
              {owner && <RawDays printerId={p.id} />}
            </div>
            {Object.keys(p.care).length > 0 && (
              <div className="border-t border-edge px-5 py-3 text-xs text-fg-muted">
                Maintenance counters, as reported: {Object.entries(p.care).map(([k, v]) => `${k} ${v}`).join(" · ")}
              </div>
            )}
          </Panel>
        );
      })}
    </div>
  );
}

function RawDays({ printerId }: { printerId: number }) {
  const [show, setShow] = useState(false);
  const q = useQuery({ queryKey: ["stats-raw", printerId], queryFn: () => api<{ day: string; bytes: number; gz: boolean }[]>(`/api/stats/printers/${printerId}/raw`), enabled: show });
  return (
    <div className="text-xs">
      <button className="text-accent-teal underline" onClick={() => setShow(!show)}>
        {show ? "Hide" : "Download"} the raw messages
      </button>
      {show && (
        <div className="mt-2 flex flex-wrap gap-2">
          {(q.data ?? []).map((d) => (
            <a key={d.day} className="rounded-md bg-surface-sunken px-2 py-1 tabular-nums hover:text-fg" href={`/api/stats/printers/${printerId}/raw/${d.day}.ndjson${d.gz ? ".gz" : ""}`}>
              {d.day} · {bytes(d.bytes)}
            </a>
          ))}
          {q.data && !q.data.length && <span className="text-fg-muted">None yet.</span>}
        </div>
      )}
    </div>
  );
}

function Fact({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return (
    <div>
      <div className="label">{label}</div>
      <div className="mt-0.5 font-medium tabular-nums">{value}</div>
      {note && <div className="text-xs text-fg-muted">{note}</div>}
    </div>
  );
}

function Activity({ jobs, series, printers, range }: { jobs: StatsJob[]; series: { name: string; colour: string }[]; printers: StatsPrinter[]; range: Range }) {
  const byDay = useMemo(() => hoursByDay(jobs), [jobs]);
  const first = jobs.length ? Math.min(...jobs.map((j) => Date.parse(j.startedAt))) : Date.now();
  const start = range === "all" ? first : Date.now() - Number(range) * DAY;
  const days: { day: string; value: number; detail?: ReactNode }[] = [];
  const d0 = new Date(start);
  // Step by calendar day, not 24 h, so a clock change doesn't repeat or skip a date.
  for (let i = 0; ; i++) {
    const t = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + i, 12).getTime();
    if (t > Date.now() + DAY / 2) break;
    const k = dayKey(t);
    const e = byDay.get(k);
    days.push({
      day: k,
      value: e?.hours ?? 0,
      detail:
        e && printers.length > 1 ? (
          <div className="text-fg-muted">
            {printers.map((p) => (
              <div key={p.id}>
                {p.name}: {(e.byPrinter.get(p.id) ?? 0).toFixed(1)} h
              </div>
            ))}
          </div>
        ) : undefined,
    });
  }
  // Weeks for 90 days or less, months beyond.
  const monthly = days.length > 120;
  const buckets = new Map<string, BarDatum>();
  for (const d of days) {
    const dt = new Date(`${d.day}T12:00:00`);
    const k = monthly ? d.day.slice(0, 7) : dayKey(new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - ((dt.getDay() + 6) % 7)).getTime());
    const b = buckets.get(k) ?? {
      key: k,
      label: monthly ? dt.toLocaleDateString(undefined, { month: "short", year: "2-digit" }) : dt.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      title: monthly ? dt.toLocaleDateString(undefined, { month: "long", year: "numeric" }) : `Week of ${dt.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`,
      values: printers.map(() => 0),
    };
    const e = byDay.get(d.day);
    printers.forEach((p, i) => (b.values[i] += e?.byPrinter.get(p.id) ?? 0));
    buckets.set(k, b);
  }
  const busy = days.filter((d) => d.value > 0).length;
  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <Panel title="Print time per day" right={<span className="text-xs text-fg-muted">{busy} of {days.length} days printing</span>}>
        <div className="p-5">{jobs.length ? <Calendar days={days} format={(v) => `${v.toFixed(1)} h`} /> : <p className="text-sm text-fg-muted">No prints in this range.</p>}</div>
      </Panel>
      <Panel title={`Print time per ${monthly ? "month" : "week"}`}>
        <div className="p-5">
          <Bars data={[...buckets.values()]} series={series} format={(v) => (v >= 10 ? v.toFixed(0) : v.toFixed(1))} unit=" h" />
        </div>
      </Panel>
    </div>
  );
}

function Accuracy({ jobs, printers, colourOf, onPick }: { jobs: StatsJob[]; printers: StatsPrinter[]; colourOf: Map<number, string>; onPick: (id: number) => void }) {
  const idx = new Map(printers.map((p, i) => [p.id, i]));
  const series = printers.map((p) => ({ name: p.name, colour: colourOf.get(p.id)! }));
  const done = jobs.filter((j) => j.result === "finished" && j.endedAt && !j.endedInferred);
  const plan = done.filter((j) => j.plate && j.plate.planSeconds > 0);
  const slicer = done.filter((j) => j.estSeconds);
  const dot = (j: StatsJob, est: number): Dot & { id: number } => ({
    id: j.id,
    x: est / 3600,
    y: durS(j) / 3600,
    series: idx.get(j.printerId) ?? 0,
    title: (
      <>
        <div className="font-medium text-fg">{j.plate ? `${j.plate.project} #${j.plate.seq}` : j.name}</div>
        <div className="text-fg-secondary">
          Estimate {h1(est)}, took {h1(durS(j))} ({Math.round((durS(j) / est) * 100)}%)
        </div>
      </>
    ),
  });
  const ratio = (list: StatsJob[], est: (j: StatsJob) => number) => median(list.map((j) => durS(j) / est(j)));
  const rPlan = ratio(plan, (j) => j.plate!.planSeconds);
  const rSlicer = ratio(slicer, (j) => j.estSeconds!);
  const rPrinter = ratio(
    done.filter((j) => j.firstRemainingMin && j.runningAt),
    (j) => j.firstRemainingMin! * 60 + (Date.parse(j.runningAt!) - Date.parse(j.startedAt)) / 1000,
  );
  const prep = median(done.map((j) => j.summary.prepareS ?? null).filter((v): v is number => v !== null && v > 0));
  const say = (r: number | null) => (r === null ? "—" : `${Math.round(r * 100)}%`);
  if (!plan.length && !slicer.length) return null;
  return (
    <Panel title="Estimates against what happened">
      <div className="grid gap-3 border-b border-edge p-5 sm:grid-cols-4">
        <Fact label={`Against ${BRAND.name}'s plan`} value={say(rPlan)} note={`Median time taken, ${plan.length} plates`} />
        <Fact label="Against the slicer" value={say(rSlicer)} note={`${slicer.length} prints with their file`} />
        <Fact label="Against the printer" value={say(rPrinter)} note="Its own estimate once printing began" />
        <Fact label="Warm-up" value={prep === null ? "—" : h1(prep)} note="Median from start to first layer" />
      </div>
      <div className="grid gap-6 p-5 lg:grid-cols-2">
        {plan.length > 0 && (
          <div>
            <h3 className="mb-2 text-sm font-medium">{BRAND.name}'s plan</h3>
            <Scatter dots={plan.map((j) => dot(j, j.plate!.planSeconds))} series={series} xLabel="Planned hours" yLabel="Hours it took" format={(v) => v.toFixed(0)} onPick={(d) => onPick((d as Dot & { id: number }).id)} />
          </div>
        )}
        {slicer.length > 0 && (
          <div>
            <h3 className="mb-2 text-sm font-medium">The slicer's estimate in the print file</h3>
            <Scatter dots={slicer.map((j) => dot(j, j.estSeconds!))} series={series} xLabel="Slicer's hours" yLabel="Hours it took" format={(v) => v.toFixed(0)} onPick={(d) => onPick((d as Dot & { id: number }).id)} />
          </div>
        )}
      </div>
    </Panel>
  );
}

function Timing({ jobs, printers, colourOf }: { jobs: StatsJob[]; printers: StatsPrinter[]; colourOf: Map<number, string> }) {
  const starts = Array.from({ length: 24 }, () => 0);
  const ends = Array.from({ length: 24 }, () => 0);
  for (const j of jobs) {
    starts[new Date(j.startedAt).getHours()]++;
    if (j.endedAt && !j.endedInferred) ends[new Date(j.endedAt).getHours()]++;
  }
  const hourLabel = (h: number) => new Date(2026, 0, 1, h).toLocaleTimeString(undefined, { hour: "numeric" });
  const toBars = (a: number[]): BarDatum[] => a.map((v, h) => ({ key: String(h), label: hourLabel(h), title: `${hourLabel(h)}–${hourLabel((h + 1) % 24)}`, values: [v] }));
  // The bed sitting finished: from one print ending to the next starting, watched prints only.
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
  const BINS: [string, number][] = [
    ["<15m", 15],
    ["15–60m", 60],
    ["1–3h", 180],
    ["3–8h", 480],
    ["8–24h", 1440],
    [">1 day", Infinity],
  ];
  const binned: BarDatum[] = BINS.map(([label, top], i) => ({
    key: label,
    label,
    values: printers.map((p) => gaps.filter((g) => g.printer === p.id && g.minutes < top && g.minutes >= (i ? BINS[i - 1][1] : 0)).length),
  }));
  const med = median(gaps.map((g) => g.minutes));
  const waiting = gaps.reduce((a, g) => a + g.minutes, 0) / 60;
  if (!jobs.length) return null;
  return (
    <div className="grid gap-3 xl:grid-cols-3">
      <Panel title="When prints start">
        <div className="p-5">
          <Bars data={toBars(starts)} series={[{ name: "Starts", colour: "var(--series-1)" }]} every={6} />
        </div>
      </Panel>
      <Panel title="When prints finish">
        <div className="p-5">
          <Bars data={toBars(ends)} series={[{ name: "Finishes", colour: "var(--series-1)" }]} every={6} />
        </div>
      </Panel>
      <Panel title="Bed waiting for the next print" right={<span className="text-xs text-fg-muted">median {med === null ? "—" : h1(med * 60)}</span>}>
        <div className="space-y-2 p-5">
          <Bars data={binned} series={printers.map((p) => ({ name: p.name, colour: colourOf.get(p.id)! }))} every={1} />
          <p className="text-xs text-fg-muted">
            From one watched print finishing to the next starting: {waiting.toFixed(0)} h in all over {gaps.length} turnarounds, {gaps.filter((g) => g.overnight).length} of them after a print finished overnight.
          </p>
        </div>
      </Panel>
    </div>
  );
}

function Filament({ jobs, shelf }: { jobs: StatsJob[]; shelf: StatsResponse["shelf"] }) {
  const byColour = new Map<string, { colour: string; type: string; grams: number; cost: number; prints: number }>();
  for (const j of jobs.filter(counts)) {
    const fs = j.filaments?.length ? j.filaments : j.plate ? [{ type: "PLA", colour: j.plate.hex, grams: j.plate.planGrams, metres: 0 }] : [];
    const share = j.cost && j.estGrams ? j.cost / j.estGrams : 0;
    for (const f of fs) {
      const colour = (f.colour ?? "#888888").slice(0, 7).toUpperCase();
      const k = `${f.type ?? "?"} ${colour}`;
      const e = byColour.get(k) ?? { colour, type: f.type ?? "?", grams: 0, cost: 0, prints: 0 };
      e.grams += f.grams;
      e.cost += f.grams * share;
      e.prints++;
      byColour.set(k, e);
    }
  }
  const rows = [...byColour.values()].sort((a, b) => b.grams - a.grams);
  const top = rows[0]?.grams ?? 0;
  const shelfTop = Math.max(0, ...shelf.map((s) => s.charged));
  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <Panel title="Filament used, by colour" right={<span className="text-xs text-fg-muted">from print files, else {BRAND.name}'s plan</span>}>
        <div className="space-y-2 p-5">
          {rows.length ? (
            rows.slice(0, 14).map((r) => (
              <HBar
                key={`${r.type}${r.colour}`}
                label={
                  <span className="inline-flex items-center gap-2">
                    <span className="h-3 w-3 shrink-0 rounded-sm border border-edge" style={{ background: r.colour }} />
                    {r.type} <span className="text-fg-muted">{r.colour}</span>
                  </span>
                }
                value={r.grams}
                of={top}
                colour="var(--series-1)"
                right={`${kgOrG(r.grams)}${r.cost ? ` · ${money(r.cost)}` : ""}`}
              />
            ))
          ) : (
            <p className="text-sm text-fg-muted">No filament recorded in this range.</p>
          )}
          {rows.length > 14 && <p className="text-xs text-fg-muted">and {rows.length - 14} more colours</p>}
        </div>
      </Panel>
      <Panel title={`Spools charged by ${BRAND.name}`} right={<span className="text-xs text-fg-muted">all time</span>}>
        <div className="space-y-2 p-5">
          {shelf.length ? (
            shelf.slice(0, 14).map((s) => (
              <HBar
                key={s.code}
                label={
                  <span className="inline-flex items-center gap-2">
                    <span className="h-3 w-3 shrink-0 rounded-sm border border-edge" style={{ background: s.hex ?? "#888" }} />
                    {s.name}
                  </span>
                }
                value={s.charged}
                of={shelfTop}
                colour="var(--series-1)"
                right={`${kgOrG(s.charged)} used · ${kgOrG(s.onHand)} left${s.spoolsEmptied ? ` · ${s.spoolsEmptied} emptied` : ""}`}
              />
            ))
          ) : (
            <p className="text-sm text-fg-muted">The filament shelf isn't set up yet.</p>
          )}
        </div>
      </Panel>
    </div>
  );
}

function Outcomes({ jobs, printers, hms, onPick }: { jobs: StatsJob[]; printers: StatsPrinter[]; hms: StatsResponse["hms"]; onPick: (id: number) => void }) {
  const bad = jobs.filter((j) => j.result === "failed" || j.result === "stopped");
  const KINDS = ["finished", "failed", "stopped", "unknown"] as const;
  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <Panel title="How prints ended">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-fg-muted">
              <tr>
                <th className="px-5 py-2 font-medium">Printer</th>
                {KINDS.map((k) => (
                  <th key={k} className="px-3 py-2 text-right font-medium">
                    {RESULT[k].label}
                  </th>
                ))}
                <th className="px-5 py-2 text-right font-medium">Finished</th>
              </tr>
            </thead>
            <tbody>
              {printers.map((p) => {
                const mine = jobs.filter((j) => j.printerId === p.id);
                const c = (k: string) => mine.filter((j) => (j.result ?? "open") === k).length;
                const known = c("finished") + c("failed") + c("stopped");
                return (
                  <tr key={p.id} className="border-t border-edge">
                    <td className="px-5 py-2">{p.name}</td>
                    {KINDS.map((k) => (
                      <td key={k} className="px-3 py-2 text-right tabular-nums">
                        {c(k)}
                      </td>
                    ))}
                    <td className="px-5 py-2 text-right tabular-nums">{known ? `${Math.round((c("finished") / known) * 100)}%` : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="border-t border-edge px-5 py-2 text-xs text-fg-muted">“Ended” is a print rebuilt from the card: it ran, but how it ended wasn't recorded.</p>
        {bad.length > 0 && (
          <ul className="divide-y divide-edge border-t border-edge text-sm">
            {bad.slice(0, 8).map((j) => (
              <li key={j.id}>
                <button className="flex w-full items-start gap-3 px-5 py-2 text-left hover:bg-surface-sunken" onClick={() => onPick(j.id)}>
                  <Pill tone={RESULT[j.result!].tone}>{RESULT[j.result!].label}</Pill>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{j.plate ? `${j.plate.project} #${j.plate.seq}` : j.name}</span>
                    <span className="block text-xs text-fg-muted">
                      {when(j.startedAt)} · {h1(durS(j))}
                      {j.lastPercent ? ` · got to ${j.lastPercent}%` : ""}
                      {j.printError ? ` · ${j.printError}` : ""}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel title="Printer errors (HMS)" right={<span className="text-xs text-fg-muted">since watching began</span>}>
        {hms.length ? (
          <ul className="divide-y divide-edge text-sm">
            {hms.slice(0, 12).map((h) => (
              <li key={h.code} className="flex items-start gap-3 px-5 py-2">
                <Pill tone={h.severity === "fatal" || h.severity === "serious" ? "bad" : h.severity === "info" ? "muted" : "warn"}>{h.severity || "error"}</Pill>
                <span className="min-w-0 flex-1">
                  <span className="block">{h.text ?? h.code}</span>
                  <span className="block text-xs text-fg-muted">
                    {h.code} · last {when(h.last)}
                  </span>
                </span>
                <span className="tabular-nums text-fg-secondary">×{h.count}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="p-5 text-sm text-fg-muted">None logged yet. Errors are logged as they appear from now on.</p>
        )}
      </Panel>
    </div>
  );
}

function Readings({ printers, counters, range, colourOf }: { printers: StatsPrinter[]; counters: StatsResponse["counters"]; range: Range; colourOf: Map<number, string> }) {
  const days = range === "all" ? 365 : Math.min(365, Number(range));
  const qs = useQuery({
    queryKey: ["stats-series", printers.map((p) => p.id).join(","), days],
    queryFn: () => Promise.all(printers.map((p) => api<PrinterSeries>(`/api/stats/printers/${p.id}/series?days=${days}`))),
  });
  const all = qs.data ?? [];
  const pts = (s: PrinterSeries, f: (p: PrinterSeries["points"][number]) => number | null) => s.points.map((p) => ({ t: Date.parse(p.at), v: f(p) }));
  const name = (id: number) => printers.find((p) => p.id === id)?.name ?? "";
  const humidity = all.flatMap((s) => {
    const units = [...new Set(s.points.flatMap((p) => p.ams.map((u) => u.id)))];
    return units.map((u, i) => ({
      name: `${name(s.printerId)}${units.length > 1 ? ` AMS ${i + 1}` : ""}`,
      colour: colourOf.get(s.printerId)!,
      points: pts(s, (p) => p.ams.find((x) => x.id === u)?.humidity ?? null),
    }));
  });
  const wifi = all.map((s) => ({ name: name(s.printerId), colour: colourOf.get(s.printerId)!, points: pts(s, (p) => p.wifi) }));
  const chamber = all.map((s) => ({ name: name(s.printerId), colour: colourOf.get(s.printerId)!, points: pts(s, (p) => p.chamber) }));
  const odo = printers
    .map((p) => ({ name: p.name, colour: colourOf.get(p.id)!, points: counters.filter((c) => c.printerId === p.id).map((c) => ({ t: Date.parse(c.at), v: c.printHours })) }))
    .filter((s) => s.points.length > 1);
  const any = all.some((s) => s.points.length);
  return (
    <Panel title="Readings over time" right={<span className="text-xs text-fg-muted">{qs.data?.[0] ? `averaged per ${qs.data[0].bucketMin >= 60 ? `${qs.data[0].bucketMin / 60} h` : `${qs.data[0].bucketMin} min`}` : ""}</span>}>
      {qs.isLoading ? (
        <div className="p-5">
          <Spinner />
        </div>
      ) : !any ? (
        <p className="p-5 text-sm text-fg-muted">{BRAND.name} started keeping readings with this update; they fill in from now on (every 10 seconds while printing, every minute otherwise).</p>
      ) : (
        <div className="grid gap-6 p-5 lg:grid-cols-2">
          <ChartBlock title="AMS humidity" note="Relative humidity inside each AMS. Dry boxes sit low; a rising line means the desiccant is spent.">
            <Lines series={humidity} unit="%" format={(v) => v.toFixed(0)} />
          </ChartBlock>
          <ChartBlock title="Wi-Fi signal" note="dBm: closer to 0 is stronger; below about −70 is where cameras and file copies struggle.">
            <Lines series={wifi} unit=" dBm" format={(v) => v.toFixed(0)} />
          </ChartBlock>
          <ChartBlock title="Chamber temperature">
            <Lines series={chamber} unit=" °C" format={(v) => v.toFixed(0)} />
          </ChartBlock>
          {odo.length > 0 && (
            <ChartBlock title="Lifetime hour counters" note="The printers' own count of hours printed, as read.">
              <Lines series={odo} unit=" h" format={(v) => v.toFixed(0)} />
            </ChartBlock>
          )}
        </div>
      )}
    </Panel>
  );
}

function ChartBlock({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <div>
        <h3 className="text-sm font-medium">{title}</h3>
        {note && <p className="text-xs text-fg-muted">{note}</p>}
      </div>
      {children}
    </div>
  );
}

function Records({ jobs, onPick }: { jobs: StatsJob[]; onPick: (id: number) => void }) {
  const ended = jobs.filter((j) => j.endedAt && counts(j));
  const pick = <T,>(list: T[], f: (x: T) => number) => list.reduce<T | null>((best, x) => (best === null || f(x) > f(best) ? x : best), null);
  const longest = pick(ended, durS);
  const heaviest = pick(jobs.filter((j) => gramsOf(j) !== null && counts(j)), (j) => gramsOf(j)!);
  const priciest = pick(jobs.filter((j) => j.cost !== null), (j) => j.cost!);
  const byDay = hoursByDay(jobs);
  const busiest = pick([...byDay.entries()], ([, e]) => e.hours);
  // Longest run of days with something printing.
  const daysSet = new Set(byDay.keys());
  let streak = 0;
  let best = 0;
  let bestEnd = "";
  for (const d of [...daysSet].sort()) {
    const prev = dayKey(new Date(`${d}T12:00:00`).getTime() - DAY);
    streak = daysSet.has(prev) ? streak + 1 : 1;
    if (streak > best) {
      best = streak;
      bestEnd = d;
    }
  }
  const layers = jobs.filter(counts).reduce((a, j) => a + (j.lastLayer ?? j.layers ?? 0), 0);
  const name = (j: StatsJob) => (j.plate ? `${j.plate.project} #${j.plate.seq}` : j.name);
  const R = ({ label, value, sub, job }: { label: string; value: string; sub: string; job?: StatsJob | null }) => (
    <button className="card p-4 text-left hover:bg-surface-sunken disabled:hover:bg-surface-raised" disabled={!job} onClick={() => job && onPick(job.id)}>
      <div className="label">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums">{value}</div>
      <div className="mt-0.5 truncate text-xs text-fg-muted">{sub}</div>
    </button>
  );
  if (!jobs.length) return null;
  return (
    <section className="space-y-2">
      <h2 className="font-semibold">Records</h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <R label="Longest print" value={longest ? h1(durS(longest)) : "—"} sub={longest ? name(longest) : ""} job={longest} />
        <R label="Heaviest" value={heaviest ? kgOrG(gramsOf(heaviest)!) : "—"} sub={heaviest ? name(heaviest) : ""} job={heaviest} />
        <R label="Most filament cost" value={priciest ? money(priciest.cost!) : "—"} sub={priciest ? name(priciest) : ""} job={priciest} />
        <R label="Busiest day" value={busiest ? `${busiest[1].hours.toFixed(1)} h` : "—"} sub={busiest ? new Date(`${busiest[0]}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : ""} />
        <R label="Longest streak" value={best ? `${best} days` : "—"} sub={bestEnd ? `printing every day to ${new Date(`${bestEnd}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : ""} />
        <R label="Layers laid" value={layers.toLocaleString()} sub="in prints with a layer count" />
      </div>
    </section>
  );
}

function Checks({ checks, onPick }: { checks: StatsCheck[]; onPick: (id: number) => void }) {
  const [all, setAll] = useState(false);
  const warn = checks.filter((c) => c.severity === "warn");
  const shown = all ? checks : checks.slice(0, 10);
  return (
    <Panel
      title={`Checked against ${BRAND.name}'s records`}
      right={
        <span className="text-xs text-fg-muted">
          {warn.length} to look at · {checks.length - warn.length} notes
        </span>
      }
    >
      {checks.length ? (
        <>
          <ul className="divide-y divide-edge text-sm">
            {shown.map((c, i) => (
              <li key={i} className="flex items-start gap-3 px-5 py-2.5">
                <Pill tone={c.severity === "warn" ? "warn" : "muted"}>{c.severity === "warn" ? "Look" : "Note"}</Pill>
                <span className="min-w-0 flex-1">
                  <span className="block">{c.title}</span>
                  <span className="block text-xs text-fg-muted">{c.detail}</span>
                </span>
                <span className="flex shrink-0 gap-2 text-xs">
                  {c.jobId && (
                    <button className="text-accent-teal underline" onClick={() => onPick(c.jobId!)}>
                      Job
                    </button>
                  )}
                  {c.href && (
                    <Link className="text-accent-teal underline" to={c.href}>
                      Plate
                    </Link>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {checks.length > 10 && (
            <button className="w-full border-t border-edge px-5 py-2 text-xs text-fg-secondary hover:bg-surface-sunken" onClick={() => setAll(!all)}>
              {all ? "Show fewer" : `Show all ${checks.length}`}
            </button>
          )}
        </>
      ) : (
        <p className="p-5 text-sm text-fg-muted">Everything lines up.</p>
      )}
    </Panel>
  );
}

function History({ jobs, printers, onPick }: { jobs: StatsJob[]; printers: StatsPrinter[]; onPick: (id: number) => void }) {
  const rate = useContext(RateCtx);
  const [source, setSource] = useState<"all" | StatsJob["source"]>("all");
  const [limit, setLimit] = useState(50);
  const list = jobs.filter((j) => source === "all" || j.source === source);
  const name = (id: number) => printers.find((p) => p.id === id)?.name ?? "";
  return (
    <Panel
      title={`Every print (${list.length})`}
      right={
        <Segmented
          label="Source"
          value={source}
          onChange={setSource}
          options={[
            { id: "all", label: "All" },
            { id: "watcher", label: "Watched" },
            { id: "timelapse", label: "Timelapse" },
            { id: "card", label: "Card file" },
          ]}
        />
      }
    >
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-fg-muted">
            <tr>
              <th className="px-5 py-2 font-medium">Print</th>
              <th className="px-3 py-2 font-medium">Printer</th>
              <th className="px-3 py-2 font-medium">Started</th>
              <th className="px-3 py-2 text-right font-medium">Took</th>
              <th className="px-3 py-2 font-medium">Result</th>
              <th className="px-3 py-2 text-right font-medium">Filament</th>
              <th className="px-5 py-2 text-right font-medium">Cost</th>
            </tr>
          </thead>
          <tbody>
            {list.slice(0, limit).map((j) => {
              const r = RESULT[j.result ?? "open"];
              return (
                <tr key={j.id} className="cursor-pointer border-t border-edge hover:bg-surface-sunken" onClick={() => onPick(j.id)}>
                  <td className="max-w-[22rem] px-5 py-2">
                    <div className="flex items-center gap-3">
                      <Thumb job={j} size={36} />
                      <div className="min-w-0">
                        <div className="truncate">{j.plate ? `${j.plate.project} #${j.plate.seq}` : j.name}</div>
                        <div className="flex items-center gap-1.5 text-xs text-fg-muted">
                          <span title={SOURCE[j.source].note}>
                            <Pill tone={SOURCE[j.source].tone}>{SOURCE[j.source].label}</Pill>
                          </span>
                          {j.plate && <span className="truncate">{j.name}</span>}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2">{name(j.printerId)}</td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{when(j.startedAt)}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {hasLength(j) ? h1(durS(j)) : "—"}
                    {j.endedInferred && <span className="text-fg-muted" title="The end wasn't seen; from the timelapse or the slicer's estimate">*</span>}
                  </td>
                  <td className="px-3 py-2">
                    <Pill tone={r.tone}>{r.label}</Pill>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    <span className="inline-flex items-center gap-1.5">
                      {(j.filaments ?? []).slice(0, 4).map((f, i) => (
                        <span key={i} className="h-2.5 w-2.5 rounded-sm border border-edge" style={{ background: f.colour ?? "#888" }} title={`${f.type ?? ""} ${f.colour ?? ""} ${Math.round(f.grams)} g`} />
                      ))}
                      {!j.filaments?.length && j.plate?.hex && <span className="h-2.5 w-2.5 rounded-sm border border-edge" style={{ background: j.plate.hex }} />}
                      {gramsOf(j) !== null ? kgOrG(gramsOf(j)!) : "—"}
                    </span>
                  </td>
                  <td className="px-5 py-2 text-right tabular-nums" title={costNote(j, rate)}>
                    {totalCost(j, rate) !== null ? money(totalCost(j, rate)!) : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {list.length > limit && (
        <button className="w-full border-t border-edge px-5 py-2 text-xs text-fg-secondary hover:bg-surface-sunken" onClick={() => setLimit(limit + 100)}>
          Show more ({list.length - limit} left)
        </button>
      )}
    </Panel>
  );
}

function Thumb({ job, size }: { job: StatsJob; size: number }) {
  const src = job.thumb && job.fileId ? `/api/stats/files/${job.fileId}/thumb` : job.timelapseId ? `/api/stats/files/${job.timelapseId}/thumb` : null;
  const [broken, setBroken] = useState(false);
  if (!src || broken) return <div className="shrink-0 rounded-md bg-surface-sunken" style={{ width: size, height: size }} />;
  return <img src={src} alt="" loading="lazy" className="shrink-0 rounded-md bg-surface-sunken object-cover" style={{ width: size, height: size }} onError={() => setBroken(true)} />;
}

const LOG_TEXT: Record<string, (d: Record<string, unknown>) => string> = {
  state: (d) => `State: ${d.from ?? "—"} → ${d.to}`,
  stage: (d) => (d.label ? `${d.label}` : "Stage cleared"),
  job_start: (d) => `Job started: ${d.name ?? ""}`,
  hms_on: (d) => `Error: ${d.text ?? d.code}`,
  hms_off: (d) => `Error cleared: ${d.text ?? d.code}`,
  print_error: (d) => (d.cleared ? "Print error cleared" : `Print error ${d.code}${d.text ? `: ${d.text}` : ""}`),
  tray: (d) => `Filament: tray ${d.from ?? "—"} → ${d.to ?? "—"}${d.spool && typeof d.spool === "object" ? ` (${(d.spool as { type?: string }).type ?? ""} ${(d.spool as { colour?: string }).colour ?? ""})` : ""}`,
  spool_in: (d) => `Spool in slot ${d.slot}: ${d.type ?? ""} ${d.colour ?? ""}`,
  spool_out: (d) => `Spool out of slot ${d.slot}`,
  spool_swap: (d) => `Spool swapped in slot ${d.slot}`,
  speed: (d) => `Speed level ${d.from ?? "—"} → ${d.to}`,
  light: (d) => `${d.node} light ${d.on === undefined ? d.mode : d.on ? "on" : "off"}`,
  door: (d) => `Door ${d.open ? "opened" : "closed"}`,
  print_hours: (d) => `Hour counter: ${d.to} h`,
  firmware: (d) => `Firmware ${d.module}: ${d.from ?? "—"} → ${d.to}`,
  connected: () => `${BRAND.name} connected`,
  disconnected: () => `${BRAND.name} lost the connection`,
};

function JobDrawer({ id, printers, onClose }: { id: number; printers: StatsPrinter[]; onClose: () => void }) {
  const rate = useContext(RateCtx);
  const q = useQuery({ queryKey: ["stats-job", id], queryFn: () => api<JobDetail>(`/api/stats/jobs/${id}`) });
  const d = q.data;
  const j = d?.job;
  const t = (s: { at: string }) => Date.parse(s.at);
  const temps = d
    ? [
        { name: "Nozzle", colour: "var(--series-1)", points: d.samples.map((s) => ({ t: t(s), v: s.nozzle })) },
        { name: "Bed", colour: "var(--series-2)", points: d.samples.map((s) => ({ t: t(s), v: s.bed })) },
        { name: "Chamber", colour: "var(--series-3)", points: d.samples.map((s) => ({ t: t(s), v: s.chamber })) },
      ]
    : [];
  const fans = d
    ? [
        { name: "Part", colour: "var(--series-1)", points: d.samples.map((s) => ({ t: t(s), v: s.fanPart })) },
        { name: "Aux", colour: "var(--series-2)", points: d.samples.map((s) => ({ t: t(s), v: s.fanAux })) },
        { name: "Chamber", colour: "var(--series-3)", points: d.samples.map((s) => ({ t: t(s), v: s.fanChamber })) },
      ]
    : [];
  const meta = d?.file?.meta as { settings?: Record<string, unknown>; model?: Record<string, unknown>; objects?: string[]; slicer?: string; warnings?: string[] } | null | undefined;
  const sm = j?.summary ?? {};
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/40" onClick={onClose}>
      <div className="h-full w-full max-w-2xl overflow-y-auto border-l border-edge bg-surface-canvas p-5" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Print details">
        <div className="mb-4 flex items-start gap-3">
          <h2 className="min-w-0 flex-1 text-lg font-semibold">{j ? (j.plate ? `${j.plate.project} #${j.plate.seq}` : j.name) : "Print"}</h2>
          <button className="btn-ghost min-h-0 px-3 py-1 text-xs" onClick={onClose}>
            Close
          </button>
        </div>
        {!d || !j ? (
          <Spinner />
        ) : (
          <div className="space-y-5">
            <div className="flex gap-4">
              <Thumb job={j} size={120} />
              <div className="grid flex-1 grid-cols-2 gap-3 text-sm">
                <Fact label="Printer" value={printers.find((p) => p.id === j.printerId)?.name ?? ""} />
                <Fact label="Result" value={<Pill tone={RESULT[j.result ?? "open"].tone}>{RESULT[j.result ?? "open"].label}</Pill>} />
                <Fact label="Started" value={when(j.startedAt)} />
                <Fact label="Took" value={hasLength(j) ? `${h1(durS(j))}${j.endedInferred ? " (inferred)" : ""}` : "Not known"} />
                <Fact label="Slicer's estimate" value={j.estSeconds ? h1(j.estSeconds) : "—"} />
                <Fact label={`${BRAND.name}'s plan`} value={j.plate ? h1(j.plate.planSeconds) : "—"} />
                <Fact label="Filament" value={gramsOf(j) !== null ? kgOrG(gramsOf(j)!) : "—"} note={j.plate ? `Plan ${Math.round(j.plate.planGrams)} g${j.plate.charged !== null ? `, charged ${Math.round(j.plate.charged)} g` : ""}` : undefined} />
                <Fact label="Cost" value={totalCost(j, rate) !== null ? money(totalCost(j, rate)!) : "—"} note={costNote(j, rate)} />
                <Fact
                  label="Electricity"
                  value={j.energy ? kwh(j.energy.wh) : "—"}
                  note={j.energy ? (j.energy.rough ? `Rough: no heater readings, ~${j.energy.avgW} W for its length and material` : `~${j.energy.avgW} W average, ${j.energy.peakW} W peak, from its heater readings`) : undefined}
                />
                <Fact label="Source" value={SOURCE[j.source].label} note={SOURCE[j.source].note} />
                <Fact label="Layers" value={j.layers ? `${j.lastLayer ?? "?"} of ${j.layers}` : "—"} />
              </div>
            </div>
            {j.printError && <p className="rounded-lg border border-status-bad/40 px-3 py-2 text-sm text-status-bad">{j.printError}</p>}
            {(sm.samples ?? 0) > 0 && (
              <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <Fact label="Warm-up" value={sm.prepareS ? h1(sm.prepareS) : "—"} />
                <Fact label="Paused" value={sm.pauses ? `${h1(sm.pauseS ?? 0)} (${sm.pauses}×)` : "No"} />
                <Fact label="Waiting on you" value={sm.attentionS ? h1(sm.attentionS) : "—"} />
                <Fact label="Filament swaps" value={String(sm.filamentSwaps ?? 0)} />
                <Fact label="Max nozzle" value={sm.temps?.nozzleMax !== null && sm.temps?.nozzleMax !== undefined ? `${Math.round(sm.temps.nozzleMax)} °C` : "—"} />
                <Fact label="Chamber avg" value={sm.temps?.chamberAvg !== null && sm.temps?.chamberAvg !== undefined ? `${Math.round(sm.temps.chamberAvg)} °C` : "—"} />
                <Fact label="Wi-Fi" value={sm.wifi?.avg ? `${Math.round(sm.wifi.avg)} dBm` : "—"} note={sm.wifi?.min ? `worst ${sm.wifi.min}` : undefined} />
                <Fact label="Door open" value={sm.doorOpenS ? h1(sm.doorOpenS) : "No"} />
              </div>
            )}
            {d.samples.length > 1 ? (
              <>
                <ChartBlock title="Temperatures">
                  <Legend items={temps} />
                  <Lines series={temps} unit=" °C" />
                </ChartBlock>
                <ChartBlock title="Fans">
                  <Legend items={fans} />
                  <Lines series={fans} unit="%" yMin={0} yMax={100} />
                </ChartBlock>
                <ChartBlock title="Progress">
                  <Lines series={[{ name: "Done", colour: "var(--series-1)", points: d.samples.map((s) => ({ t: t(s), v: s.percent })) }]} unit="%" yMin={0} yMax={100} />
                </ChartBlock>
              </>
            ) : (
              <p className="text-sm text-fg-muted">No readings for this print: it's from before {BRAND.name} kept them{j.source !== "watcher" ? ", rebuilt from the printer's card" : ""}.</p>
            )}
            {j.filaments && j.filaments.length > 0 && (
              <ChartBlock title="Filament in the print file">
                <ul className="space-y-1 text-sm">
                  {j.filaments.map((f, i) => (
                    <li key={i} className="flex items-center gap-2">
                      <span className="h-3 w-3 rounded-sm border border-edge" style={{ background: f.colour ?? "#888" }} />
                      {f.type} {f.profile ? <span className="text-fg-muted">{f.profile}</span> : null}
                      <span className="ml-auto tabular-nums text-fg-secondary">
                        {Math.round(f.grams)} g · {f.metres.toFixed(1)} m
                      </span>
                    </li>
                  ))}
                </ul>
              </ChartBlock>
            )}
            {meta?.settings && (
              <ChartBlock title="Slicer settings">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                  {Object.entries(meta.settings)
                    .filter(([, v]) => v !== null && v !== "")
                    .map(([k, v]) => (
                      <div key={k} className="contents">
                        <dt className="text-fg-muted">{k.replace(/([A-Z])/g, " $1").toLowerCase()}</dt>
                        <dd className="truncate">{String(v)}</dd>
                      </div>
                    ))}
                  {meta.slicer && (
                    <div className="contents">
                      <dt className="text-fg-muted">bambu studio</dt>
                      <dd>{meta.slicer}</dd>
                    </div>
                  )}
                </dl>
                {d.file && (
                  <a className="text-xs text-accent-teal underline" href={`/api/stats/files/${d.file.id}/download`}>
                    Download the print file
                  </a>
                )}
              </ChartBlock>
            )}
            {j.timelapseId && (
              <a className="text-sm text-accent-teal underline" href={`/api/stats/files/${j.timelapseId}/download`}>
                Download the timelapse
              </a>
            )}
            {d.log.length > 0 && (
              <ChartBlock title="What happened">
                <ul className="space-y-1 text-sm">
                  {d.log
                    .filter((l) => l.kind !== "detection" && l.kind !== "camera")
                    .map((l, i) => (
                      <li key={i} className="flex gap-3">
                        <span className="w-20 shrink-0 tabular-nums text-fg-muted">{new Date(l.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</span>
                        <span>{(LOG_TEXT[l.kind] ?? ((x) => `${l.kind} ${JSON.stringify(x)}`))(l.detail)}</span>
                      </li>
                    ))}
                </ul>
              </ChartBlock>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
