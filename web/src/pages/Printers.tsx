import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { Bar, Empty, Loading, PlateLink } from "../components/bits.tsx";
import { CameraStill, LiveCamera } from "../components/Camera.tsx";
import { Icon, PrintersTabs } from "../components/Layout.tsx";
import { StartWindow } from "../components/StartPlate.tsx";
import { RecentJobs, Timelapses, type SendablePlate } from "../components/printerJobs.tsx";
import { cantControl, CommandLog, DetectionPanel, FansPanel, MotionPanel, PrintButtons, SpeedControl, TemperaturesPanel, usePrinterCommand } from "../components/printerControls.tsx";
import { clock, PageHead, Panel, Pill, ProjectDot, type Tone } from "../components/ui.tsx";
import type { ScheduleSlot, WorkspacePrinter } from "../lib/api.ts";
import { hours, pieces, plateNo } from "../lib/format.ts";
import { gramsLeft, gramsText, MODEL_NAMES, usePrintersLive, type AmsTray, type PrinterIssue, type PrinterLive, type Telemetry, type Temp } from "../lib/printers.ts";
import { projectColour } from "../lib/projectColour.ts";
import { useSchedule, useWorkspace } from "../lib/workspace.ts";
import { PrinterManager } from "./Account.tsx";
import { CloudCamera, CloudPrintButton, ConnectionBadge, HostedPrintersNote } from "../components/printerConnection.tsx";
import { ACCESS_INFO, YOUR_ACCESS } from "../components/sharing.tsx";
import { useSession } from "../lib/session.tsx";
import { NozzleCard } from "../components/NozzleCard.tsx";
import { BRAND } from "../lib/brand.ts";

/**
 * The printers (PARSEC-T-16.7, T-17.2): each one as it reports over the LAN, with what's printing, temperatures, fans,
 * the AMS and anything that needs you; printers without live status show the plan. One printer's page has the rest.
 */
export function Printers() {
  const { can } = useSession();
  const ws = useWorkspace();
  const live = usePrintersLive();
  const sched = useSchedule(2);
  if (!ws.data) return <Loading q={ws} what="the printers" />;
  const printers = ws.data.printers;
  const liveBy = new Map((live.data ?? []).map((p) => [p.id, p]));
  const unwatched = printers.filter((p) => !p.watched && p.access === "owner");
  const needs = printers.map((p) => ({ p, l: liveBy.get(p.id) })).filter(({ l }) => l?.telemetry && problems(l.telemetry).length > 0);
  const printing = printers.filter((p) => liveBy.get(p.id)?.telemetry?.state === "RUNNING" || (!p.watched && p.printing)).length;
  return (
    <div className="space-y-6">
      <PrintersTabs />
      <PageHead
        title="Printers"
        sub={!printers.length ? undefined : `${printers.length} ${printers.length === 1 ? "printer" : "printers"} · ${printing} printing${needs.length ? `, ${needs.length} ${needs.length === 1 ? "needs" : "need"} you` : ""}${unwatched.length ? "" : " · all watched live"}`}
      >
        <Link to="/account#alerts" className="btn-ghost">
          <Icon name="bell" className="h-4 w-4" />
          Alerts
        </Link>
        {can("printers.manage") && printers.length > 0 && (
          <a href="#manage" className="btn-ghost">
            <Icon name="printer" className="h-4 w-4" />
            Manage printers
          </a>
        )}
      </PageHead>
      {needs.map(({ p, l }) => (
        <NeedsYou key={p.id} printer={p} live={l!} />
      ))}
      {unwatched.length > 0 && <LiveStatusOff printers={unwatched} />}
      {printers.length === 0 ? (
        <Empty title="No printers yet" action={can("printers.manage") ? <Link className="btn-primary" to="#add-printer">Add a printer</Link> : undefined}>
          {can("printers.manage") ? `${BRAND.name} plans plates to fit your printers and can watch them print.` : "Printers show here when someone shares one with you."}
        </Empty>
      ) : (
        <ul className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {printers.map((p) => (
            <li key={p.id} className="min-w-0">
              <PrinterCard printer={p} live={liveBy.get(p.id)} waiting={sched.data?.printers.find((x) => x.id === p.id)?.waiting.length ?? null} />
            </li>
          ))}
        </ul>
      )}
      {printers.some((p) => p.watched) && <RecentJobs printers={printers.filter((p) => p.watched).map((p) => ({ id: p.id, name: p.name }))} />}
      {can("printers.manage") && (
        <div id="manage" className="scroll-mt-20">
          <PrinterManager />
        </div>
      )}
    </div>
  );
}

const sendable = (s: ScheduleSlot): SendablePlate => ({ id: s.id, slug: s.slug, seq: s.seq, project: s.project, filament: s.filament, hex: s.hex, slots: s.slots, pieces: s.pieces, hours: s.hours });
const canSendTo = (live: PrinterLive | undefined) => !cantControl(live) && !active(live?.telemetry);

/** "Send" on a queued plate: opens the send dialog when the printer is free and controllable. */
function SendButton({ printer, live, plate, primary }: { printer: { id: number; name: string }; live: PrinterLive | undefined; plate: SendablePlate; primary?: boolean }) {
  const [open, setOpen] = useState(false);
  // Through the cloud (PARSEC-T-21.5): the plate goes to Bambu Studio or Handy as a file.
  if (live?.connection === "cloud" && live.access !== "watch" && !active(live.telemetry)) return <CloudPrintButton printer={printer} plate={plate} primary={primary} />;
  if (!canSendTo(live)) return null;
  return (
    <>
      <button className={`${primary ? "btn-primary" : "btn-ghost"} btn-sm shrink-0`} onClick={() => setOpen(true)} title={`Send ${plateNo(plate.seq)} to ${printer.name} and start it`}>
        <Icon name="play" className="h-3.5 w-3.5" />
        Send
      </button>
      {open && live && <StartWindow printer={printer} live={live} plate={{ ...plate, slots: plate.slots?.map((x) => ({ code: "", ...x })) ?? null }} onClose={() => setOpen(false)} />}
    </>
  );
}

/** What on a printer wants a person: printer errors, a print error, or a pause that waits on someone. */
function problems(t: Telemetry): { title: string; issue: PrinterIssue | null }[] {
  const out: { title: string; issue: PrinterIssue | null }[] = [];
  if (t.stage?.attention && t.stage.code !== 16) out.push({ title: t.stage.label, issue: null });
  for (const h of t.hms) if (h.severity !== "info") out.push({ title: h.text ?? `Printer error ${h.code}`, issue: h });
  if (t.printError && (t.state === "FAILED" || t.state === "PAUSE")) out.push({ title: t.printError.text ?? `Print error ${t.printError.code}`, issue: t.printError });
  return out;
}

function NeedsYou({ printer, live }: { printer: WorkspacePrinter; live: PrinterLive }) {
  const t = live.telemetry!;
  const list = problems(t);
  const [first] = list;
  const codes = list.filter((x) => x.issue).map((x) => x.issue!);
  return (
    <section className="flex flex-wrap items-start gap-3 rounded-xl border border-status-bad/40 bg-status-bad/10 px-4 py-3">
      <Icon name="alert" className="mt-0.5 h-5 w-5 shrink-0 text-status-bad" />
      <div className="min-w-[min(100%,16rem)] flex-1 space-y-1">
        <div className="font-semibold text-status-bad">{/^Paused: /.test(first.title) ? `${printer.name} paused: ${first.title.slice(8)}` : `${printer.name}${t.state === "PAUSE" ? " paused" : ""}: ${first.title}`}</div>
        <div className="text-sm text-fg-secondary">
          {[...codes.map((c) => `${c.code.length > 9 ? "HMS" : "Error"} ${c.code}`), t.job.layer && t.job.layers ? `layer ${t.job.layer} of ${t.job.layers}` : null, list.length > 1 ? `${list.length - 1} more` : null].filter(Boolean).join(" · ")}
        </div>
      </div>
      {codes[0]?.url && (
        <a className="btn-ghost btn-sm" href={codes[0].url} target="_blank" rel="noreferrer">
          What this code means
          <Icon name="external" className="h-3.5 w-3.5" />
        </a>
      )}
      <Link className="btn-primary btn-sm" to={`/printers/${printer.ref}`}>
        Open {printer.name}
      </Link>
    </section>
  );
}

/** The printer's state in a word, from what it reports, or from the plan when it isn't watched. */
export function stateOf(printer: WorkspacePrinter, live: PrinterLive | undefined): { label: string; tone: Tone } {
  const t = live?.telemetry;
  if (!printer.watched || !live?.watched)
    return printer.printing ? (printer.printing.overdue ? { label: "Should be done", tone: "warn" } : { label: "Printing (plan)", tone: "good" }) : printer.next.length ? { label: "Ready for next plate", tone: "muted" } : { label: "Idle", tone: "muted" };
  if (!live.connected) return { label: "Not connected", tone: "muted" };
  if (!t) return { label: "Connecting…", tone: "muted" };
  const hurt = t.hms.some((h) => h.severity === "fatal" || h.severity === "serious");
  switch (t.state) {
    case "RUNNING":
      return { label: "Printing", tone: hurt ? "bad" : "good" };
    case "PREPARE":
    case "SLICING":
    case "INIT":
      return { label: t.stage?.label ?? "Starting", tone: "teal" };
    case "PAUSE":
      return t.stage?.attention && t.stage.code !== 16 ? { label: "Paused · needs you", tone: "bad" } : { label: "Paused", tone: "warn" };
    case "FAILED":
      return { label: "Failed", tone: "bad" };
    case "FINISH":
      return { label: "Finished · clear the bed", tone: "warn" };
    default:
      return hurt ? { label: "Error", tone: "bad" } : { label: "Idle", tone: "muted" };
  }
}

/** The printer's model, unless that's what it's called already. */
export const modelOf = (p: { name: string; model: string }) => {
  const m = MODEL_NAMES[p.model] ?? p.model.toUpperCase();
  return m.toLowerCase() === p.name.trim().toLowerCase() ? null : m;
};

export const active = (t: Telemetry | null | undefined) => !!t && ["RUNNING", "PAUSE", "PREPARE", "SLICING"].includes(t.state ?? "");

function jobLine(t: Telemetry) {
  const j = t.job;
  const left = j.remainingMin !== null && t.state === "RUNNING" ? j.remainingMin : null;
  return [
    j.percent !== null ? `${j.percent}%` : null,
    j.layer !== null && j.layers ? `layer ${j.layer}/${j.layers}` : null,
    left !== null ? `${hours(left / 60)} left` : t.state === "PAUSE" && j.remainingMin !== null ? `${hours(j.remainingMin / 60)} left once resumed` : null,
    left !== null ? `off the bed ~${clock(new Date(Date.now() + left * 60_000).toISOString())}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The figures a running job reports; one the printer hasn't given is left out. */
function jobFigures(t: Telemetry) {
  const j = t.job;
  return (
    [
      ["Progress", j.percent !== null && `${j.percent}%`],
      ["Layer", j.layer !== null && j.layers && `${j.layer} / ${j.layers}`],
      ["Elapsed", j.startedAt && hours((Date.now() - new Date(j.startedAt).getTime()) / 3_600_000)],
      ["Left", j.remainingMin !== null && hours(j.remainingMin / 60)],
      ["Off the bed", j.remainingMin !== null && t.state === "RUNNING" && `~${clock(new Date(Date.now() + j.remainingMin * 60_000).toISOString())}`],
    ] as [string, string | false | null | 0][]
  ).filter((f): f is [string, string] => !!f[1]);
}

const deg = (t: Temp | null) => (t ? `${t.current}°` : "—");
const target = (t: Temp | null) => (!t ? null : t.target === null ? null : t.target === 0 ? "off" : `of ${t.target}°`);

function Metric({ label, value, sub, warn }: { label: string; value: string; sub?: string | null; warn?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-fg-muted">{label}</div>
      <div className={`tabular text-[15px] ${warn ? "text-status-warn" : ""}`}>{value}</div>
      {sub && <div className="text-xs text-fg-muted">{sub}</div>}
    </div>
  );
}

function metrics(t: Telemetry) {
  const heating = (x: Temp | null) => !!x && !!x.target && Math.abs(x.current - x.target) > 5;
  return [
    { label: "Nozzle", value: deg(t.temps.nozzle), sub: target(t.temps.nozzle), warn: heating(t.temps.nozzle) && active(t) },
    { label: "Bed", value: deg(t.temps.bed), sub: target(t.temps.bed), warn: heating(t.temps.bed) && active(t) },
    { label: "Chamber", value: deg(t.temps.chamber), sub: target(t.temps.chamber) },
    { label: "Part fan", value: t.fans.part === null ? "—" : `${t.fans.part}%` },
    { label: "Speed", value: t.speed?.name ?? "—", sub: t.speed?.percent ? `${t.speed.percent}%` : null },
  ];
}

function Spool({ tray, size = "h-6 w-14" }: { tray: AmsTray; size?: string }) {
  return (
    <span
      className={`block rounded-md ${size} ${tray.empty ? "border border-dashed border-edge-strong" : "filament-edge"} ${tray.active ? "ring-2 ring-accent-teal ring-offset-2 ring-offset-surface-raised" : ""}`}
      style={tray.empty || !tray.colour ? undefined : { background: tray.colour }}
      title={tray.empty ? "Empty" : [tray.brand ?? tray.type, tray.remain !== null ? `${tray.remain}% left` : null, gramsLeft(tray) !== null ? `${gramsText(gramsLeft(tray)!)} of filament` : null].filter(Boolean).join(" · ")}
    />
  );
}

function AmsStrip({ t }: { t: Telemetry }) {
  if (!t.ams.units.length && !t.ams.external) return null;
  return (
    <div className="space-y-3">
      {t.ams.units.map((u) => (
        <div key={u.id} className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="label">
              {u.name}
              {u.nozzle && <span className="ml-1.5 normal-case tracking-normal">→ {u.nozzle} nozzle</span>}
            </span>
            <span className="text-fg-muted">{[u.humidity !== null ? `Humidity ${u.humidity}%` : u.humidityLevel !== null ? `Humidity level ${u.humidityLevel}/5` : null, u.temp !== null ? `${Math.round(u.temp)}°` : null].filter(Boolean).join(" · ")}</span>
          </div>
          <div className="flex flex-wrap gap-2.5">
            {u.trays.map((tr) => (
              <div key={tr.slot} className="w-14 space-y-1">
                <Spool tray={tr} />
                <div className="truncate text-[11px] text-fg-secondary">{tr.empty ? "Empty" : (tr.type ?? "Loaded")}</div>
                <div className="tabular text-[11px] text-fg-muted">{tr.empty ? "" : tr.remain !== null ? `${tr.remain}%` : "—"}</div>
                {gramsLeft(tr) !== null && <div className="tabular text-[11px] text-fg-secondary">{gramsText(gramsLeft(tr)!)}</div>}
              </div>
            ))}
            {t.ams.external && (
              <div className="w-14 space-y-1">
                <Spool tray={t.ams.external} />
                <div className="truncate text-[11px] text-fg-secondary">External</div>
                <div className="tabular text-[11px] text-fg-muted">{t.ams.external.empty ? "empty" : (t.ams.external.type ?? "")}</div>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

/** How the printer is watched, in one line: what its state pill doesn't say already. */
function Watched({ live }: { live: PrinterLive | undefined }) {
  if (!live?.watched) return <p className="text-xs text-fg-muted">Planned, not watched live.</p>;
  if (!live.connected) return <p className="text-xs text-fg-muted first-letter:uppercase">{live.error ?? "No answer from the printer right now."}</p>;
  return <ConnectionBadge live={live} />;
}

/** Your printers that only show the plan, and where to turn live status on. */
function LiveStatusOff({ printers }: { printers: WorkspacePrinter[] }) {
  const { caps, can } = useSession();
  const names = printers.map((p) => p.name);
  const canWatch = caps.lan || caps.bambuCloud;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-accent-teal/40 bg-accent-teal/10 px-4 py-3">
      <Icon name="printer" className="h-5 w-5 text-accent-teal" />
      <div className="min-w-[min(100%,16rem)] flex-1 text-sm">
        <div className="font-medium">Live status is off for {names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]}</div>
        <div className="text-fg-secondary">
          {BRAND.name} is showing the plan. {canWatch ? "Turn it on to see real progress, temperatures and errors." : <HostedPrintersNote className="inline" />}
        </div>
      </div>
      {canWatch && can("printers.manage") && (
        <Link to={`/printers#connect-${printers[0].id}`} className="btn-ghost">
          Set up live status
        </Link>
      )}
    </div>
  );
}

/** A plate waiting its turn on a printer. Its number always shows: it's what tells two plates of a project apart. */
function QueueRow({ s, stacked, children }: { s: ScheduleSlot; /** For a narrow column: the filament and time go under the plate. */ stacked?: boolean; children?: ReactNode }) {
  const filament = s.slots && s.slots.length > 1 ? `${s.slots.length} colours` : s.filament;
  const dot = <span className="h-2.5 w-2.5 shrink-0 rounded-full filament-edge" style={{ background: s.hex }} title={filament} />;
  if (stacked)
    return (
      <>
        <span className="min-w-0 flex-1">
          <PlateLink plate={s} className="flex items-center gap-1.5 hover:underline">
            <ProjectDot id={s.projectId} />
            <span className="truncate">{s.project}</span>
            <span className="tabular">{plateNo(s.seq)}</span>
          </PlateLink>
          <span className="mt-0.5 flex items-center gap-1.5 pl-3.5 text-xs text-fg-muted">
            {dot}
            <span className="truncate">{filament}</span>
            <span className="whitespace-nowrap tabular">· {hours(s.hours)}</span>
          </span>
        </span>
        {children}
      </>
    );
  return (
    <>
      <ProjectDot id={s.projectId} />
      <PlateLink plate={s} className="flex min-w-0 flex-1 gap-1.5 hover:underline">
        <span className="truncate">{s.project}</span>
        <span className="tabular">{plateNo(s.seq)}</span>
      </PlateLink>
      {dot}
      <span className="hidden w-24 truncate text-xs text-fg-secondary sm:block">{filament}</span>
      <span className="w-14 text-right tabular text-xs text-fg-muted">{hours(s.hours)}</span>
      {children}
    </>
  );
}

function PrinterCard({ printer, live, waiting }: { printer: WorkspacePrinter; live: PrinterLive | undefined; waiting: number | null }) {
  const t = live?.telemetry ?? null;
  const st = stateOf(printer, live);
  const plate = printer.printing;
  return (
    <section className="card overflow-hidden">
      {/* A printer that isn't answering has no picture to show, so its card doesn't hold a big black box for one. */}
      {live?.watched &&
        live.connected &&
        live.connection === "lan" &&
        (t?.camera.liveview === false ? (
          <Link to={`/printers/${printer.ref}`} className="block" aria-label={`Open ${printer.name}`}>
            <CameraOff />
          </Link>
        ) : (
          <CameraStill printerId={printer.id} label={`${printer.name} camera`} link={`/printers/${printer.ref}`} />
        ))}
      <div className="space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Link to={`/printers/${printer.ref}`} className="text-lg font-semibold hover:underline">
            {printer.name}
          </Link>
          {modelOf(printer) && <span className="text-sm text-fg-muted">{modelOf(printer)}</span>}
          <span className="flex-1" />
          {t?.wifiDbm !== null && t?.wifiDbm !== undefined && (
            <span className="hidden items-center gap-1 tabular text-[11px] text-fg-muted sm:flex" title="Wi-Fi signal">
              <Icon name="wifi" className="h-3.5 w-3.5" />
              {t.wifiDbm} dBm
            </span>
          )}
          <Pill tone={st.tone} dot>
            {st.label}
          </Pill>
        </div>
        <Watched live={live} />
        {printer.owner && <Shared printer={printer} />}

        {(plate || active(t)) && (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm">
              {plate ? (
                <PlateLink plate={plate} className="flex min-w-0 items-center gap-2 font-medium hover:underline">
                  <ProjectDot id={plate.projectId} />
                  <span className="truncate">
                    {plate.project} · {plateNo(plate.seq)}
                  </span>
                </PlateLink>
              ) : (
                <span className="truncate font-medium">{t?.job.name ?? `A job ${BRAND.name} didn't send`}</span>
              )}
              <span className="flex-1" />
              {plate && (
                <span className="flex shrink-0 items-center gap-1.5 text-xs text-fg-secondary">
                  <span className="h-2.5 w-2.5 rounded-full filament-edge" style={{ background: plate.hex }} />
                  {plate.filament} · {pieces(plate.pieces)}
                </span>
              )}
            </div>
            {t && active(t) ? (
              <>
                <Bar value={t.job.percent ?? 0} of={100} colour={t.state === "PAUSE" ? "rgb(var(--status-warn))" : "rgb(var(--accent-teal))"} className="h-1.5" />
                <div className="tabular text-xs text-fg-secondary">{jobLine(t)}</div>
                {t.stage && t.stage.code !== 0 && <div className="text-xs text-fg-muted">{t.stage.label}</div>}
              </>
            ) : (
              plate && (
                <>
                  {plate.progress !== null && <Bar value={plate.progress * 100} of={100} colour={projectColour(plate.projectId)} className="h-1.5" />}
                  {plate.finishAt && <div className="text-xs text-fg-muted">{plate.overdue ? `Was due off the bed at ${clock(plate.finishAt)}` : `Done about ${clock(plate.finishAt)} (plan)`}</div>}
                </>
              )
            )}
          </div>
        )}
        {t && !active(t) && !plate && <div className="text-sm text-fg-muted">{t.state === "FINISH" ? "Done: clear the bed for the next plate." : t.state === "FAILED" ? "The last print failed." : "Nothing on the bed."}</div>}
        {!t && !plate && <div className="text-sm text-fg-muted">Nothing on the bed.</div>}

        {t && (
          <div className="grid grid-cols-3 gap-x-4 gap-y-3 border-t border-edge pt-4 sm:grid-cols-5">
            {metrics(t).map((m) => (
              <Metric key={m.label} {...m} />
            ))}
          </div>
        )}
        {t && (t.ams.units.length > 0 || t.ams.external) && (
          <div className="border-t border-edge pt-4">
            <AmsStrip t={t} />
          </div>
        )}

        {t && active(t) && (
          <div className="border-t border-edge pt-4">
            <PrintButtons printer={printer} live={live} plate={plate ? { id: plate.id, slug: plate.slug, seq: plate.seq, pieces: plate.pieces } : null} small />
          </div>
        )}
        {printer.pausedFor.length > 0 && (
          <div className="flex items-center gap-2 rounded-lg bg-status-warn/10 px-3 py-2 text-xs text-status-warn">
            <Icon name="pause" className="h-3.5 w-3.5" />
            Paused for {printer.pausedFor.map((x) => x.name).join(", ")}: their plates skip it until you resume.
          </div>
        )}
        <div className="space-y-1.5 border-t border-edge pt-4">
          <div className="label">Up next</div>
          {printer.next.length === 0 ? (
            <div className="text-sm text-fg-muted">Nothing queued.</div>
          ) : (
            <ul className="space-y-1">
              {printer.next.map((n, i) => (
                <li key={n.id} className="flex items-center gap-2 text-sm">
                  <QueueRow s={n}>{i === 0 && <SendButton printer={printer} live={live} plate={sendable(n)} primary />}</QueueRow>
                </li>
              ))}
            </ul>
          )}
          {waiting ? <div className="text-xs text-status-warn">{waiting} waiting on filament</div> : null}
        </div>
        <div className="flex justify-end">
          <Link to={`/printers/${printer.ref}`} className="flex items-center gap-1 text-sm font-medium text-accent-teal">
            Open {printer.name}
            <Icon name="chevron" className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    </section>
  );
}

// ---------- One printer ----------

/** Whose a shared printer is and what you can do with it (PARSEC-P-19). */
function Shared({ printer }: { printer: WorkspacePrinter }) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
      <Pill tone="muted">{ACCESS_INFO[printer.access].name}</Pill>
      <span>
        Shared by {printer.owner}: {YOUR_ACCESS[printer.access]}.
      </span>
    </p>
  );
}

export function PrinterPage() {
  const { code } = useParams();
  const { hosted } = useSession();
  const ws = useWorkspace();
  const live = usePrintersLive();
  const sched = useSchedule(2);
  // From Home's alert icon: straight to what the printer is reporting, once it's on the page.
  const ready = !!ws.data && !!live.data;
  useEffect(() => {
    if (ready && window.location.hash === "#errors") document.getElementById("errors")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [ready, code]);
  // The live view runs only while asked for: it stops on Stop, on another printer, and when the tab goes to the background.
  const [watching, setWatching] = useState(false);
  useEffect(() => setWatching(false), [code]);
  useEffect(() => {
    const hide = () => document.visibilityState === "hidden" && setWatching(false);
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, []);
  if (!ws.data) return <Loading q={ws} what="the printers" />;
  const printer = ws.data.printers.find((p) => p.ref === code);
  if (!printer)
    return (
      <Empty>
        No printer called “{code}”. <Link to="/printers" className="text-accent-teal">All printers</Link>
      </Empty>
    );
  const l = live.data?.find((p) => p.id === printer.id);
  const t = l?.telemetry ?? null;
  const st = stateOf(printer, l);
  const tl = sched.data?.printers.find((p) => p.id === printer.id);
  const plate = printer.printing;
  const off = cantControl(l);
  const sub = [modelOf(printer), t?.nozzle.label ? `${t.nozzle.label} nozzle` : null, t?.firmware ? `firmware ${t.firmware}` : null, t?.wifiDbm !== null && t?.wifiDbm !== undefined ? `Wi-Fi ${t.wifiDbm} dBm` : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-1.5 text-sm text-fg-muted">
        <Link to="/printers" className="hover:text-fg">
          Printers
        </Link>
        <Icon name="chevron" className="h-3.5 w-3.5" />
        <span className="text-fg-secondary">{printer.name}</span>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-surface-sunken text-fg-secondary">
          <Icon name="printer" className="h-6 w-6" />
        </span>
        <div className="min-w-[min(100%,16rem)] flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="title">{printer.name}</h1>
            <Pill tone={st.tone} dot>
              {st.label}
            </Pill>
          </div>
          {sub && <p className="text-sm text-fg-muted">{sub}</p>}
        </div>
        <PrintButtons printer={printer} live={l} plate={plate ? { id: plate.id, slug: plate.slug, seq: plate.seq, pieces: plate.pieces } : null} />
      </div>
      {(l?.watched || printer.access !== "owner") && <Watched live={l} />}
      {printer.owner && <Shared printer={printer} />}
      {!l?.watched && printer.access === "owner" && <LiveStatusOff printers={[printer]} />}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-5">
          {l?.watched && l.connected && (
            <section className="card overflow-hidden">
              {l.connection === "cloud" || l.connection === "relay" ? (
                <CloudCamera relay={l.connection === "relay"} />
              ) : t?.camera.liveview === false ? (
                <CameraOff />
              ) : watching ? (
                <LiveCamera
                  printerId={printer.id}
                  overlay={
                    <button className="absolute bottom-3 right-12 flex h-8 items-center gap-1.5 rounded-lg bg-black/60 px-2.5 text-xs text-white hover:bg-black/80" onClick={() => setWatching(false)}>
                      <Icon name="eye" className="h-3.5 w-3.5" />
                      Stop watching
                    </button>
                  }
                />
              ) : (
                <CameraStill printerId={printer.id} label={`${printer.name} camera`} onLive={() => setWatching(true)} />
              )}
              {l.connection === "lan" && (
              <div className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-xs text-fg-muted">
                <span className="flex-1">Main camera · {printer.access === "owner" ? "only you, and people you share it with, can see it" : `${printer.owner}'s, shared with you`}</span>
                {t?.camera.timelapse !== null && t?.camera.timelapse !== undefined && <span>Timelapse {t.camera.timelapse ? "on" : "off"}</span>}
              </div>
              )}
            </section>
          )}
          <Panel title="Current job" right={plate?.slug && <PlateLink plate={plate} className="btn-ghost btn-sm">Open plate</PlateLink>}>
            <div className="space-y-4 px-5 py-4">
              {plate || active(t) ? (
                <>
                  <div className="flex items-center gap-2">
                    {plate && <ProjectDot id={plate.projectId} className="h-2.5 w-2.5" />}
                    <div className="min-w-0">
                      <div className="truncate font-semibold">{plate ? `${plate.project} · plate ${plateNo(plate.seq)}` : (t?.job.name ?? `A job ${BRAND.name} didn't send`)}</div>
                      <div className="truncate text-xs text-fg-muted">{plate && `${plate.filament} · ${pieces(plate.pieces)}`}</div>
                    </div>
                  </div>
                  {t && active(t) && (
                    <>
                      {t.stage && <div className="text-sm text-fg-secondary">{t.stage.label}</div>}
                      <Bar value={t.job.percent ?? 0} of={100} colour={t.state === "PAUSE" ? "rgb(var(--status-warn))" : "rgb(var(--accent-teal))"} className="h-2" />
                      <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
                        {jobFigures(t).map(([label, value]) => (
                          <Metric key={label} label={label} value={value} />
                        ))}
                      </div>
                    </>
                  )}
                  {!active(t) && plate?.finishAt && <div className="text-sm text-fg-muted">{plate.overdue ? `Was due off the bed at ${clock(plate.finishAt)}` : `Done about ${clock(plate.finishAt)} (plan)`}</div>}
                </>
              ) : (
                <p className="text-sm text-fg-muted">{t?.state === "FINISH" ? "Done: clear the bed for the next plate." : t?.state === "FAILED" ? "The last print failed." : "Nothing on the bed."}</p>
              )}
              {t && active(t) && <SpeedControl printerId={printer.id} t={t} disabled={!!off} />}
              {off && l?.watched && <p className="text-xs text-fg-muted">{off}</p>}
            </div>
          </Panel>

          {t && (t.ams.units.length > 0 || t.ams.external) && <AmsPanel t={t} printerId={printer.id} disabled={!!off} />}

          {t && (
          <div id="errors" className="scroll-mt-20">
          <Panel
            title="Printer errors"
            right={
              <span className="flex items-center gap-2">
                {(t.hms.length > 0 || t.printError) && <ClearError printerId={printer.id} disabled={!!off} />}
                <Pill tone={t.hms.length || t.printError ? "bad" : "good"} dot>
                  {t.hms.length || t.printError ? `${t.hms.length + (t.printError ? 1 : 0)} now` : "None now"}
                </Pill>
              </span>
            }
          >
            {t.hms.length === 0 && !t.printError ? (
              <p className="px-5 py-4 text-sm text-fg-muted">Nothing wrong right now. Errors show here and at the top of Printers as the printer reports them.</p>
            ) : (
              <ul className="divide-y divide-edge">
                {[...t.hms, ...(t.printError ? [t.printError] : [])].map((h) => (
                  <li key={h.code} className="flex flex-wrap items-center gap-3 px-5 py-3">
                    <div className="min-w-[min(100%,16rem)] flex-1">
                      <div className="text-sm">{h.text ?? (hosted ? "Look this code up on Bambu's wiki." : "Bambu doesn't describe this code.")}</div>
                      <div className="font-mono text-[11px] text-fg-muted">
                        {h.code.length > 9 ? "HMS" : "Print error"} {h.code}
                      </div>
                    </div>
                    <Pill tone={h.severity === "fatal" || h.severity === "serious" ? "bad" : h.severity === "info" ? "muted" : "warn"} dot>
                      {h.severity[0].toUpperCase() + h.severity.slice(1)}
                    </Pill>
                    {h.url && (
                      <a href={h.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs font-medium text-accent-teal">
                        Bambu wiki
                        <Icon name="external" className="h-3 w-3" />
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          </div>
          )}
          {l?.watched && <RecentJobs printers={[{ id: printer.id, name: printer.name }]} limit={10} />}
          {l?.connection === "lan" && <Timelapses printerId={printer.id} />}
        </div>

        <div className="space-y-5">
          {t && <TemperaturesPanel printerId={printer.id} t={t} chamberHeater={H2_MODELS.has(printer.model)} disabled={!!off} />}
          {t && <FansPanel printerId={printer.id} t={t} disabled={!!off} />}
          {t && <DetectionPanel printerId={printer.id} t={t} disabled={!!off} />}
          {t && <MotionPanel printerId={printer.id} t={t} disabled={!!off} />}
          <Panel title={`Up next on ${printer.name}`} right={<Link to="/schedule" className="text-sm text-accent-teal">Schedule</Link>}>
            {!tl || tl.slots.length === 0 ? (
              <p className="px-5 py-4 text-sm text-fg-muted">Nothing queued.</p>
            ) : (
              <ul className="divide-y divide-edge">
                {tl.slots.slice(0, 5).map((s, i) => (
                  <li key={s.id} className="flex items-center gap-2.5 px-5 py-2.5 text-sm">
                    <QueueRow s={s} stacked>
                      <SendButton printer={printer} live={l} plate={sendable(s)} primary={i === 0} />
                    </QueueRow>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          {printer.access === "owner" && <NozzleCard printerId={printer.id} model={printer.model} reported={t?.nozzle ?? null} />}
          {l?.watched && <CommandLog printerId={printer.id} />}
          {l?.watched && (
            <p className="px-1 text-xs text-fg-muted">
              {l.updatedAt ? `Last report ${clock(l.updatedAt)}. ` : ""}
              <a className="text-accent-teal" href={`/api/printers/${printer.id}/report`} target="_blank" rel="noreferrer">
                Everything it sent
              </a>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

const H2_MODELS = new Set(["h2s", "h2d", "h2d-pro", "h2c"]);

function ClearError({ printerId, disabled }: { printerId: number; disabled: boolean }) {
  const cmd = usePrinterCommand(printerId);
  return (
    <button className="btn-ghost btn-sm" disabled={disabled || cmd.isPending} onClick={() => cmd.mutate({ kind: "clearError" })} title="Tell the printer you've dealt with it">
      Clear
    </button>
  );
}

function AmsPanel({ t, printerId, disabled }: { t: Telemetry; printerId: number; disabled: boolean }) {
  const cmd = usePrinterCommand(printerId);
  const printing = t.state === "RUNNING" || t.state === "PREPARE";
  const act = (tray: AmsTray, unit: number) =>
    tray.empty ? null : tray.active ? (
      <button className="btn-ghost btn-sm w-full" disabled={disabled || printing || cmd.isPending} title={printing ? "Pause the print first" : undefined} onClick={() => cmd.mutate({ kind: "unload" })}>
        Unload
      </button>
    ) : (
      <button className="btn-ghost btn-sm w-full" disabled={disabled || printing || cmd.isPending} title={printing ? "Pause the print first" : undefined} onClick={() => cmd.mutate({ kind: "load", unit, slot: tray.slot })}>
        Load
      </button>
    );
  return (
    <>
      {t.ams.units.map((u) => (
        <Panel
          key={u.id}
          title={u.name}
          right={
            <span className="flex items-center gap-1.5 text-xs text-fg-muted">
              <Icon name="drop" className="h-3.5 w-3.5" />
              {[u.humidity !== null ? `Humidity ${u.humidity}%` : u.humidityLevel !== null ? `Humidity level ${u.humidityLevel}/5` : null, u.temp !== null ? `${Math.round(u.temp)}°` : null].filter(Boolean).join(" · ")}
            </span>
          }
        >
          <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-4">
            {u.trays.map((tr) => (
              <Slot key={tr.slot} tray={tr} action={act(tr, u.id)} />
            ))}
          </div>
        </Panel>
      ))}
      {t.ams.external && !t.ams.external.empty && (
        <Panel title="External spool">
          <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-4">
            <Slot tray={t.ams.external} />
          </div>
        </Panel>
      )}
    </>
  );
}

function Slot({ tray, action }: { tray: AmsTray; action?: React.ReactNode }) {
  return (
    <div className={`space-y-2 rounded-xl border bg-surface-sunken p-3 ${tray.active ? "border-2 border-accent-teal" : "border-edge"}`}>
      <span className={`block h-9 rounded-md ${tray.empty ? "border border-dashed border-edge-strong" : "filament-edge"}`} style={tray.empty || !tray.colour ? undefined : { background: tray.colour }} />
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{tray.empty ? "Empty" : (tray.type ?? "Loaded")}</span>
        {tray.active && <Pill tone="teal">In use</Pill>}
      </div>
      {!tray.empty && <div className="truncate text-xs text-fg-muted">{tray.brand ?? (tray.type ? "No tag" : "No tag, not set up")}</div>}
      {!tray.empty &&
        (tray.remain !== null ? (
          <>
            <Bar value={tray.remain} of={100} colour={tray.remain < 20 ? "rgb(var(--status-warn))" : "rgb(var(--text-secondary))"} className="h-1" />
            <div className={`tabular text-[11px] ${tray.remain < 20 ? "text-status-warn" : "text-fg-muted"}`}>
              {tray.remain}% left · {gramsText(gramsLeft(tray)!)}
            </div>
          </>
        ) : (
          <div className="text-[11px] text-fg-muted">Amount unknown</div>
        ))}
      {action}
    </div>
  );
}

function CameraOff() {
  return (
    <div className="grid aspect-video w-full place-items-center bg-surface-sunken p-6 text-center text-sm text-fg-muted">
      <div className="max-w-xs space-y-1">
        <div className="font-medium text-fg-secondary">The camera is off at the printer</div>
        <div>Turn on LAN Only Liveview in the printer's network settings to watch it here.</div>
      </div>
    </div>
  );
}
