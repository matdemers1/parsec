import { useState } from "react";
import type { StatsJob, StatsPrinter } from "../../../../src/shared/stats.ts";
import { FilterMenu } from "../../components/FilterMenu.tsx";
import { SidePanel } from "../../components/SidePanel.tsx";
import { FilterSelect, SearchField } from "../../components/ui.tsx";
import { kg } from "../../lib/format.ts";
import { useWide } from "../../lib/road.ts";
import { JobPicture, PrintPanel, SOURCE } from "./Print.tsx";
import { durS, gramsOf, h1, hasLength, hexOf, jobName, jobProject, jobTitle, money, resultOf, totalCost } from "./model.ts";

const day = (iso: string) => {
  const d = new Date(iso), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86400_000);
  return days < 1 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? d.toLocaleDateString("en-US", { weekday: "long" }) : d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "2-digit" }) });
};
/** Its filaments: a name when it was a plate, else what the file says. */
const filaments = (j: StatsJob) => (j.plate?.filament ? [{ name: j.plate.filament, hex: j.plate.hex }] : (j.filaments ?? []).map((f) => ({ name: f.profile ?? f.type ?? "Not known", hex: hexOf(f.colour) })));
const GRID = "grid grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-x-3 lg:grid-cols-[36px_minmax(0,1fr)_104px_84px_60px_112px_74px_52px]";

/** Every print in one table (PARSEC-T-45.1), with the one you pick beside it. */
export function Prints({ jobs, printers, rate, range, open, onOpen, onAll }: { jobs: StatsJob[]; printers: StatsPrinter[]; rate: number; range: string; open: number | null; onOpen: (id: number | null) => void; onAll: (id: number) => void }) {
  const wide = useWide();
  const [find, setFind] = useState(""), [result, setResult] = useState(""), [filament, setFilament] = useState<string[]>([]), [source, setSource] = useState(""), [limit, setLimit] = useState(40);
  const name = new Map(printers.map((p) => [p.id, p.name]));
  const colours = new Map(jobs.flatMap((j) => filaments(j).map((f) => [f.name, f.hex] as const)));
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = jobs.filter((j) => {
    const text = `${jobName(j)} ${j.name} ${name.get(j.printerId) ?? ""} ${filaments(j).map((f) => f.name).join(" ")}`.toLowerCase();
    return words.every((w) => text.includes(w)) && (!result || (result === "bad" ? j.result === "failed" || j.result === "stopped" : (j.result ?? "open") === result)) && (!source || (source === "watcher") === (j.source === "watcher")) && (!filament.length || filaments(j).some((f) => filament.includes(f.name)));
  });
  const picked = shown.find((j) => j.id === open) ?? null, beside = picked ?? (wide ? (shown[0] ?? null) : null);
  const reset = <T,>(set: (v: T) => void) => (v: T) => (set(v), setLimit(40));
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <SearchField className="w-full sm:w-72" value={find} onChange={reset(setFind)} placeholder="A print, project or printer" />
        <FilterSelect label="Result" value={result} onChange={reset(setResult)} options={[{ id: "", label: "Any result" }, { id: "finished", label: "Came out right" }, { id: "bad", label: "Failed or stopped" }, { id: "failed", label: "Failed" }, { id: "unknown", label: "Not seen" }]} />
        {colours.size > 1 && <FilterMenu any="Any filament" many="filaments" options={[...colours].sort(([a], [b]) => a.localeCompare(b)).map(([n, hex]) => ({ id: n, label: n, hex: hex ?? undefined }))} value={filament} onChange={reset(setFilament)} />}
        {jobs.some((j) => j.source !== "watcher") && <FilterSelect label="Known from" value={source} onChange={reset(setSource)} options={[{ id: "", label: "Watched or from the card" }, { id: "watcher", label: "Watched" }, { id: "card", label: "From the card" }]} />}
      </div>
      <div className="flex items-start gap-4">
        <section className="card min-w-0 flex-1 rounded-[22px] p-2" aria-label="Every print">
          {!shown.length ? (
            <p className="px-3 py-8 text-center text-sm text-fg-secondary">{jobs.length ? "None like that. Take a filter off to see more." : "No prints in this time. Pick a longer one above."}</p>
          ) : (
            <>
              <div className={`${GRID} h-8 px-3 text-[13px] text-fg-muted max-lg:hidden`} aria-hidden="true">
                <span />
                {["Print", "Printer", "Started", "Took", "Result", "Used", "Cost"].map((h) => <span key={h}>{h}</span>)}
              </div>
              <ul>
                {shown.slice(0, limit).map((j) => {
                  const r = resultOf(j), g = gramsOf(j), c = totalCost(j, rate);
                  return (
                    <li key={j.id}>
                      <button type="button" aria-pressed={beside?.id === j.id && wide} className={`${GRID} min-h-12 w-full rounded-xl px-3 py-1 text-left text-sm hover:bg-surface-control ${beside?.id === j.id && wide ? "bg-surface-control" : ""}`} onClick={() => onOpen(j.id)}>
                        <JobPicture job={j} className="h-9 w-9 rounded-[10px]" />
                        <span className="min-w-0">
                          <span className="block truncate font-semibold">{jobTitle(j)}</span>
                          <span className="block truncate text-xs text-fg-secondary">
                            {jobProject(j)}
                            <span className="lg:hidden">, {name.get(j.printerId)}</span>
                            {j.source !== "watcher" && `, ${SOURCE[j.source].label.toLowerCase()}`}
                          </span>
                        </span>
                        <span className="truncate max-lg:hidden">{name.get(j.printerId)}</span>
                        <span className="tabular max-lg:hidden" title={new Date(j.startedAt).toLocaleString("en-US")}>
                          {day(j.startedAt)}
                        </span>
                        <span className="tabular max-lg:hidden">{hasLength(j) ? h1(durS(j)) : "–"}</span>
                        <span className={`font-medium max-lg:text-right ${r.tone}`}>
                          <span className="block truncate">{r.word(j)}</span>
                          <span className="block text-xs font-normal text-fg-secondary lg:hidden">
                            {day(j.startedAt)}
                            {hasLength(j) ? `, ${h1(durS(j))}` : ""}
                          </span>
                        </span>
                        <span className="flex items-center gap-1.5 tabular text-fg-secondary max-lg:hidden">
                          {filaments(j).slice(0, 3).map((f, i) => <span key={i} title={f.name} className="h-2.5 w-2.5 shrink-0 rounded-full filament-edge" style={{ background: f.hex ?? "#888" }} />)}
                          {g === null ? "–" : kg(g)}
                        </span>
                        <span className="tabular max-lg:hidden">{c === null ? "–" : money(c)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="mx-3 mt-1.5 flex min-h-11 items-center justify-between gap-3 border-t border-edge pt-1.5 text-[13px] text-fg-secondary">
                {shown.length > limit ? `${limit} of ${shown.length}` : `${shown.length} ${shown.length === 1 ? "print" : "prints"}`} {range}
                {shown.length > limit && (
                  <button type="button" className="btn-quiet btn-sm !text-fg" onClick={() => setLimit(limit + 100)}>
                    Show more
                  </button>
                )}
              </div>
            </>
          )}
        </section>
        {beside && (
          <SidePanel label={jobName(beside)} asked={!!picked} onClose={() => onOpen(null)}>
            <PrintPanel key={beside.id} job={beside} printers={printers} rate={rate} onClose={wide ? undefined : () => onOpen(null)} onAll={() => onAll(beside.id)} />
          </SidePanel>
        )}
      </div>
    </>
  );
}
