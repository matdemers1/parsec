import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { JobDetail, StatsJob, StatsPrinter } from "../../../../src/shared/stats.ts";
import { Loading, PlatePicture } from "../../components/bits.tsx";
import { Legend, Lines, TinyLine } from "../../components/charts.tsx";
import { Dialog } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { api } from "../../lib/api.ts";
import { BRAND } from "../../lib/brand.ts";
import { kg } from "../../lib/format.ts";
import { Line } from "../library/bits.tsx";
import { when } from "./About.tsx";
import { durS, gramsOf, h1, hasLength, hexOf, jobName, jobProject, jobTitle, kwh, money, powerCost, resultOf, totalCost } from "./model.ts";

/** Where a print is known from. */
export const SOURCE: Record<StatsJob["source"], { label: string; note: string }> = {
  watcher: { label: "Watched", note: `${BRAND.name} saw it live` },
  timelapse: { label: "From a timelapse", note: "Worked out from a timelapse on the printer's card: it starts by its name and ends when it was written" },
  card: { label: "From the card", note: "Worked out from a print file on the printer's card: printed at least once, around when it was put there" },
  manual: { label: "By hand", note: "Someone noted it" },
  cloud: { label: "From Bambu", note: `From your Bambu account's print history: ${BRAND.name} wasn't watching at the time` },
};

/** The plate it was, the picture in its file, or its color. */
export function JobPicture({ job, className }: { job: StatsJob; className?: string }) {
  const src = job.thumb && job.fileId ? job.fileId : job.timelapseId;
  const [broken, setBroken] = useState(false);
  if (!job.plate?.slug && src && !broken)
    return (
      <span className={`picture ${className ?? "h-11 w-11 rounded-[11px]"}`}>
        <img src={`/api/stats/files/${src}/thumb`} alt="" loading="lazy" className="h-[86%] w-[86%] object-contain" onError={() => setBroken(true)} />
      </span>
    );
  const hex = job.plate?.hex ?? hexOf(job.filaments?.[0]?.colour);
  return <PlatePicture className={className} plate={job.plate ? { id: job.plate.id, slug: job.plate.slug, hex } : hex ? { id: -job.id, slug: "", hex } : null} />;
}

const useJob = (id: number) => useQuery({ queryKey: ["stats-job", id], queryFn: () => api<JobDetail>(`/api/stats/jobs/${id}`) });
const Close = ({ onClose }: { onClose: () => void }) => (
  <button type="button" className="icon-btn -mr-2 -mt-1.5" aria-label="Close" onClick={onClose}>
    <Icon name="close" className="h-4 w-4" />
  </button>
);
/** At most 60 of them, evenly spread: enough for a line this small. */
const thin = <T,>(a: T[]) => (a.length <= 60 ? a : Array.from({ length: 60 }, (_, i) => a[Math.round((i * (a.length - 1)) / 59)]));

/** One print, beside the list. */
export function PrintPanel({ job: j, printers, rate, onClose, onAll }: { job: StatsJob; printers: StatsPrinter[]; rate: number; onClose?: () => void; onAll: () => void }) {
  const d = useJob(j.id).data, r = resultOf(j);
  const grams = gramsOf(j), cost = totalCost(j, rate), power = powerCost(j, rate), planned = j.estSeconds ?? j.plate?.planSeconds ?? null;
  const part = !["finished", "unknown"].includes(j.result ?? "open") && j.lastPercent && grams ? (grams * j.lastPercent) / 100 : null;
  const nozzle = d ? thin(d.samples.map((s) => s.nozzle).filter((v): v is number => v !== null)) : [];
  const percent = d ? thin(d.samples.map((s) => s.percent).filter((v): v is number => v !== null)) : [];
  const mini = (label: string, value: string, points: number[], lo: number, hi: number) =>
    points.length > 1 && (
      <div className="mt-3">
        <div className="flex justify-between text-[13px]">
          <span className="text-fg-secondary">{label}</span>
          <span className="font-semibold tabular">{value}</span>
        </div>
        <TinyLine points={points} lo={lo} hi={hi} label={`${label} through the print`} height={48} />
      </div>
    );
  return (
    <>
      <div className="flex items-start gap-2">
        <h2 className="min-w-0 flex-1 text-xl font-semibold leading-tight">{jobName(j)}</h2>
        {onClose && <Close onClose={onClose} />}
      </div>
      <p className={`mt-1 text-sm ${r.tone}`}>
        {r.word(j)}
        {j.result !== "finished" && j.layers && j.lastLayer ? `, layer ${j.lastLayer} of ${j.layers}` : ""}
      </p>
      <JobPicture job={j} className="mt-3 h-36 w-full rounded-2xl" />
      <div className="mt-2">
        <Line label="Printer">{printers.find((p) => p.id === j.printerId)?.name}</Line>
        <Line label="Started">{when(j.startedAt)}</Line>
        <Line label="Took">
          {hasLength(j) ? h1(durS(j)) : "Not known"}
          {planned ? `, planned ${h1(planned)}` : ""}
        </Line>
        <Line label={j.plate?.filament ?? "Filament"}>{grams === null ? "Not known" : part ? `${kg(part)} of ${kg(grams)}` : kg(grams)}</Line>
        {cost !== null && (
          <Line label="Cost">
            {money(cost)}
            {power && j.cost !== null ? `, ${power < 1 ? `${Math.max(1, Math.round(power * 100))} cents` : money(power)} of it power` : ""}
          </Line>
        )}
        {j.printError && <Line label="Why">{j.printError}</Line>}
        <Line label="Known from">{SOURCE[j.source].label}</Line>
      </div>
      {mini("Nozzle", `${Math.round(Math.max(...nozzle, 0))}°`, nozzle, 0, Math.max(...nozzle, 1))}
      {mini("Progress", j.result === "finished" ? "all of it" : j.lastPercent ? `up to ${j.lastPercent}%` : "", percent, 0, 100)}
      <div className="mt-4 flex flex-wrap gap-2.5">
        {j.plate?.slug && (
          <Link className="btn-ghost" to={`/p/${j.plate.slug}/plates/${j.plate.id}`}>
            Open the plate
          </Link>
        )}
        {(d?.file || j.plate?.slug) && (
          <a className="btn-ghost" href={d?.file ? `/api/stats/files/${d.file.id}/download` : `/api/p/${j.plate!.slug}/plates/${j.plate!.id}/3mf`}>
            <Icon name="download" className="h-4 w-4" />
            Get the file
          </a>
        )}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
        <button type="button" className="font-semibold hover:underline" onClick={onAll}>
          Everything that happened
        </button>
        {j.timelapseId && (
          <a className="font-semibold hover:underline" href={`/api/stats/files/${j.timelapseId}/download`}>
            Timelapse
          </a>
        )}
      </div>
    </>
  );
}

const LOG_TEXT: Record<string, (d: Record<string, unknown>) => string> = {
  state: (d) => `It went from ${String(d.from ?? "nothing").toLowerCase()} to ${String(d.to).toLowerCase()}`,
  stage: (d) => (d.label ? `${d.label}` : "Back to printing"),
  job_start: (d) => `Started ${d.name ?? "a print"}`,
  hms_on: (d) => `Error: ${d.text ?? d.code}`,
  hms_off: (d) => `Error gone: ${d.text ?? d.code}`,
  print_error: (d) => (d.cleared ? "Print error gone" : `Print error ${d.code}${d.text ? `: ${d.text}` : ""}`),
  tray: (d) => `Filament from slot ${d.from ?? "none"} to ${d.to ?? "none"}${d.spool && typeof d.spool === "object" ? ` (${(d.spool as { type?: string }).type ?? ""} ${(d.spool as { colour?: string }).colour ?? ""})` : ""}`,
  spool_in: (d) => `Spool in slot ${d.slot}: ${d.type ?? ""} ${d.colour ?? ""}`,
  spool_out: (d) => `Spool out of slot ${d.slot}`,
  spool_swap: (d) => `Spool swapped in slot ${d.slot}`,
  speed: (d) => `Speed from ${d.from ?? "none"} to ${d.to}`,
  light: (d) => `${d.node} light ${d.on === undefined ? d.mode : d.on ? "on" : "off"}`,
  door: (d) => `Door ${d.open ? "opened" : "closed"}`,
  print_hours: (d) => `Its counter reached ${d.to} h`,
  firmware: (d) => `Firmware ${d.module}: ${d.from ?? "none"} to ${d.to}`,
  connected: () => `${BRAND.name} connected`,
  disconnected: () => `${BRAND.name} lost the connection`,
};
/** "layerHeight" as "Layer height". */
const words = (k: string) => k.replace(/([A-Z])/g, " $1").toLowerCase().replace(/^\s*./, (c) => c.trim().toUpperCase());

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2.5">
      <h3 className="section">{title}</h3>
      {children}
    </section>
  );
}

/** Everything kept about one print: its readings, settings and log. */
export function PrintDialog({ id, printers, rate, onClose }: { id: number; printers: StatsPrinter[]; rate: number; onClose: () => void }) {
  const q = useJob(id), d = q.data, j = d?.job;
  if (!d || !j)
    return (
      <Dialog side title="Print" onClose={onClose}>
        <Loading inline q={q} what="this print" />
      </Dialog>
    );
  const pts = (f: (s: JobDetail["samples"][number]) => number | null) => d.samples.map((s) => ({ t: Date.parse(s.at), v: f(s) }));
  const temps = [
    { name: "Nozzle", colour: "var(--series-1)", points: pts((s) => s.nozzle) },
    { name: "Bed", colour: "var(--series-2)", points: pts((s) => s.bed) },
    { name: "Chamber", colour: "var(--series-3)", points: pts((s) => s.chamber) },
  ];
  const fans = [
    { name: "Part", colour: "var(--series-1)", points: pts((s) => s.fanPart) },
    { name: "Side", colour: "var(--series-2)", points: pts((s) => s.fanAux) },
    { name: "Chamber", colour: "var(--series-3)", points: pts((s) => s.fanChamber) },
  ];
  const meta = d.file?.meta as { settings?: Record<string, unknown>; slicer?: string } | null | undefined;
  const settings = Object.entries(meta?.settings ?? {}).filter(([, v]) => v !== null && v !== "");
  const s = j.summary, deg = (v: number | null | undefined) => (v === null || v === undefined ? null : `${Math.round(v)} °C`);
  const grams = gramsOf(j), cost = totalCost(j, rate), power = powerCost(j, rate);
  const facts: [string, ReactNode][] = (
    [
      ["Printer", printers.find((p) => p.id === j.printerId)?.name],
      ["Started", when(j.startedAt)],
      ["Took", hasLength(j) ? `${h1(durS(j))}${j.endedInferred ? ", its end worked out" : ""}` : null],
      ["The plan", j.plate ? h1(j.plate.planSeconds) : null],
      ["The slicer's estimate", j.estSeconds ? h1(j.estSeconds) : null],
      ["Filament", grams === null ? null : `${kg(grams)}${j.plate ? `, planned ${kg(j.plate.planGrams)}${j.plate.charged !== null ? `, ${kg(j.plate.charged)} taken off spools` : ""}` : ""}`],
      ["Cost", cost === null ? null : `${money(cost)}${j.cost !== null && power !== null ? `: ${money(j.cost)} filament, ${money(power)} power` : ""}`],
      ["Power", j.energy ? `${kwh(j.energy.wh)}, about ${j.energy.avgW} W${j.energy.rough ? ", going by its length and material" : `, ${j.energy.peakW} W at most`}` : null],
      ["Layers", j.layers ? `${j.lastLayer ?? "?"} of ${j.layers}` : null],
      ["Warming up", s.prepareS ? h1(s.prepareS) : null],
      ["Paused", s.pauses ? `${h1(s.pauseS ?? 0)}, ${s.pauses === 1 ? "once" : `${s.pauses} times`}` : null],
      ["Waited for someone", s.attentionS ? h1(s.attentionS) : null],
      ["Filament changes", s.filamentSwaps || null],
      ["Hottest nozzle", deg(s.temps?.nozzleMax)],
      ["Chamber, on average", deg(s.temps?.chamberAvg)],
      ["Wi-Fi", s.wifi?.avg ? `${Math.round(s.wifi.avg)} dBm${s.wifi.min ? `, ${s.wifi.min} at its worst` : ""}` : null],
      ["Door open", s.doorOpenS ? h1(s.doorOpenS) : null],
      ["Known from", <span key="s" title={SOURCE[j.source].note}>{SOURCE[j.source].label}</span>],
    ] as [string, ReactNode][]
  ).filter(([, v]) => v !== null && v !== undefined);
  const r = resultOf(j), log = d.log.filter((l) => l.kind !== "detection" && l.kind !== "camera");
  return (
    <Dialog side title={jobTitle(j)} sub={jobProject(j)} onClose={onClose}>
      <div className="space-y-7">
        <div>
          <p className={`font-semibold ${r.tone}`}>{r.word(j)}</p>
          {j.printError && <p className="mt-1 text-sm">{j.printError}</p>}
          <div className="mt-3 grid grid-cols-1 gap-x-10 sm:grid-cols-2">
            {facts.map(([k, v]) => (
              <Line key={k} label={k}>
                {v}
              </Line>
            ))}
          </div>
        </div>
        {d.samples.length > 1 ? (
          <>
            <Part title="Temperatures">
              <Legend items={temps} />
              <Lines series={temps} unit=" °C" />
            </Part>
            {fans.some((f) => f.points.some((p) => p.v !== null)) && (
              <Part title="Fans">
                <Legend items={fans} />
                <Lines series={fans} unit="%" yMin={0} yMax={100} />
              </Part>
            )}
            <Part title="Progress">
              <Lines series={[{ name: "Done", colour: "var(--series-1)", points: pts((x) => x.percent) }]} unit="%" yMin={0} yMax={100} />
            </Part>
          </>
        ) : (
          <p className="text-sm text-fg-secondary">There are no readings for this one{j.source === "watcher" ? "" : ": it's known only from the printer's card"}.</p>
        )}
        {!!j.filaments?.length && (
          <Part title="Filament in the print file">
            <ul className="space-y-1.5 text-sm">
              {j.filaments.map((f, i) => (
                <li key={i} className="flex items-center gap-2">
                  <span className="h-3 w-3 rounded-full filament-edge" style={{ background: hexOf(f.colour) ?? "#888" }} />
                  <span className="min-w-0 flex-1 truncate">
                    {f.type} {f.profile && <span className="text-fg-secondary">{f.profile}</span>}
                  </span>
                  <span className="tabular text-fg-secondary">
                    {kg(f.grams)}, {f.metres.toFixed(1)} m
                  </span>
                </li>
              ))}
            </ul>
          </Part>
        )}
        {(settings.length > 0 || d.file) && (
          <Part title="How it was sliced">
            <div className="grid grid-cols-1 gap-x-10 sm:grid-cols-2">
              {settings.map(([k, v]) => (
                <Line key={k} label={words(k)}>
                  {String(v)}
                </Line>
              ))}
              {meta?.slicer && <Line label="Bambu Studio">{meta.slicer}</Line>}
            </div>
            {d.file && (
              <a className="btn-ghost" href={`/api/stats/files/${d.file.id}/download`}>
                <Icon name="download" className="h-4 w-4" />
                The print file
              </a>
            )}
          </Part>
        )}
        {j.timelapseId && (
          <a className="btn-ghost" href={`/api/stats/files/${j.timelapseId}/download`}>
            <Icon name="download" className="h-4 w-4" />
            The timelapse
          </a>
        )}
        {log.length > 0 && (
          <Part title="What happened">
            <ul className="space-y-1.5 text-sm">
              {log.map((l, i) => (
                <li key={i} className="flex gap-3">
                  <span className="w-[4.5rem] shrink-0 tabular text-fg-secondary">{new Date(l.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</span>
                  <span>{(LOG_TEXT[l.kind] ?? ((x) => `${words(l.kind)} ${JSON.stringify(x)}`))(l.detail)}</span>
                </li>
              ))}
            </ul>
          </Part>
        )}
      </div>
    </Dialog>
  );
}
