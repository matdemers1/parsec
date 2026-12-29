import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Bar, Empty, Loading, PlateLink, PlatePicture } from "../components/bits.tsx";
import { CameraStill, LiveCamera } from "../components/Camera.tsx";
import { useAsk } from "../components/dialog.tsx";
import { FocusNote } from "../components/ColourFocus.tsx";
import { FilamentBlock, LoadedRow } from "../components/FilamentBlocks.tsx";
import { BackButton } from "../components/Downtime.tsx";
import { Icon } from "../components/icons.tsx";
import { LanSettings } from "../components/LanSettings.tsx";
import { cardOf, clockDay, downText, type PrinterCard } from "../components/PrinterCards.tsx";
import { ConnectionSettings, ConnectionThisWeek, health, HostedPrintersNote, LAN_ONLY, useConnectionHistory, ViewOnlyNote } from "../components/printerConnection.tsx";
import { cantControl, CommandLog, DetectionPanel, FansPanel, MotionPanel, PrintButtons, SpeedControl, usePrinterCommand } from "../components/printerControls.tsx";
import { Timelapses } from "../components/printerJobs.tsx";
import { ACCESS_INFO, personName, PrinterSharePanel, YOUR_ACCESS } from "../components/sharing.tsx";
import { TemperatureControl } from "../components/TemperatureControl.tsx";
import { useCards } from "../components/todo.tsx";
import { Pill, SettingRow, SettingsCard, Tabs, type Tone } from "../components/ui.tsx";
import { useCheckIns } from "../components/CheckIn.tsx";
import { api, NOZZLE_TYPES, type MyPrinter, type NozzleType, type PrinterShare, type WorkspacePrinter } from "../lib/api.ts";
import { BRAND } from "../lib/brand.ts";
import { spoolKind, useTrayName } from "../lib/colourName.ts";
import { ago, hours, kg } from "../lib/format.ts";
import { gapsOf } from "../lib/planGaps.ts";
import { gramsLeft, MODEL_NAMES, usePrintersLive, type AmsTray, type PrinterIssue, type PrinterLive, type Telemetry } from "../lib/printers.ts";
import { useSession } from "../lib/session.tsx";
import { atWhen, useToday } from "../lib/today.ts";
import { useToast } from "../lib/toast.tsx";
import { useSchedule, useWorkspace } from "../lib/workspace.ts";
import type { StatsJob, StatsPrinter, StatsResponse } from "../../../src/shared/stats.ts";

/**
 * One printer (PARSEC-T-40.4): what it's doing now, every control, what it has printed, and how it's set up.
 */

type Tab = "now" | "controls" | "history" | "setup";

/** The printer's model, unless that's what it's called already. */
const modelOf = (p: { name: string; model: string }) => {
  const m = MODEL_NAMES[p.model] ?? p.model.toUpperCase();
  return m.toLowerCase() === p.name.trim().toLowerCase() ? null : m;
};
const active = (t: Telemetry | null | undefined) => !!t && ["RUNNING", "PAUSE", "PREPARE", "SLICING"].includes(t.state ?? "");
const H2_MODELS = new Set(["h2s", "h2d", "h2d-pro", "h2c"]);

const DOWN: [string, Tone] = ["Down", "muted"];
const STATE: Record<PrinterCard["state"], [string, Tone]> = { print: ["Printing", "good"], heat: ["Getting ready", "good"], clear: ["Clear the bed", "warn"], pause: ["Paused", "warn"], fail: ["Stopped", "bad"], idle: ["Free", "muted"], off: ["Not connected", "muted"] };

export function PrinterPage() {
  const { code } = useParams();
  const { can } = useSession();
  const ws = useWorkspace();
  const live = usePrintersLive();
  const { pending } = useCheckIns();
  const [params, setParams] = useSearchParams();
  const ready = !!ws.data && !!live.data;
  // From an alert: straight to what the printer is reporting, once it's on the page.
  useEffect(() => {
    if (ready && window.location.hash === "#errors") document.getElementById("errors")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [ready, code]);
  if (!ws.data) return <Loading q={ws} what="the printer" />;
  const printer = ws.data.printers.find((p) => p.ref === code);
  if (!printer)
    return (
      <Empty title={`No printer called “${code}”`} action={<Link to="/printers" className="btn-ghost">All printers</Link>}>
        It was removed, renamed, or isn't shared with you any more.
      </Empty>
    );
  const l = live.data?.find((p) => p.id === printer.id);
  const t = l?.telemetry ?? null;
  const card = cardOf(printer, l, pending);
  const [word, tone] = (card.state === "off" && printer.down ? DOWN : STATE[card.state]);
  const mine = printer.access === "owner" && can("printers.manage");
  const tabs: { id: Tab; label: string }[] = [{ id: "now", label: "Now" }, ...(l?.watched && l.connection !== "cloud" ? [{ id: "controls" as const, label: "Controls" }] : []), { id: "history", label: "History" }, ...(mine ? [{ id: "setup" as const, label: "Setup" }] : [])];
  const tab = tabs.find((x) => x.id === params.get("tab"))?.id ?? "now";
  const h = health(l);
  const way = l?.connection === "lan" ? "On your network" : l?.connection === "cloud" ? "Through Bambu's cloud" : l?.connection === "relay" ? "Through a relay" : null;
  const plate = printer.printing;
  return (
    <div className="space-y-5">
      <header>
        <Link to="/printers" className="-ml-1 inline-flex items-center gap-1.5 text-[15px] text-fg-secondary hover:text-fg">
          <Icon name="back" className="h-4 w-4" />
          Printers
        </Link>
        <div className="mt-1 flex flex-wrap items-end gap-x-4 gap-y-3">
          <div className="min-w-[min(100%,18rem)] flex-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="title">{printer.name}</h1>
              <Pill tone={tone} dot>
                {word}
              </Pill>
            </div>
            <p className="mt-1 text-[15px] text-fg-secondary">
              {[modelOf(printer), t?.nozzle.label ? `${t.nozzle.label} nozzle` : null].filter(Boolean).join(", ")}
              {modelOf(printer) || t?.nozzle.label ? ". " : ""}
              {way ? `${way}, ${l?.connected ? h.words : (l?.error ?? "not connected")}` : `${BRAND.name} plans for it without watching`}
              {t?.wifiDbm != null ? `, Wi-Fi ${t.wifiDbm} dBm` : ""}.
            </p>
            {printer.owner && (
              <p className="mt-1 text-[13px] text-fg-secondary">
                {printer.owner} shares it with you at {ACCESS_INFO[printer.access].name}: {YOUR_ACCESS[printer.access]}.
              </p>
            )}
          </div>
          <PrintButtons printer={printer} live={l} plate={plate ? { id: plate.id, slug: plate.slug, seq: plate.seq, pieces: plate.pieces } : null} />
        </div>
      </header>
      <Tabs label="This printer" tabs={tabs} value={tab} onChange={(v) => setParams(v === "now" ? {} : { tab: v }, { replace: true })} />
      {tab === "now" && l?.connection === "cloud" && <ViewOnlyNote mine={mine} />}
      {tab === "now" ? <Now printer={printer} live={l} card={card} mine={mine} /> : tab === "controls" ? <Controls printer={printer} live={l} /> : tab === "history" ? <History printer={printer} live={l} mine={mine} /> : <Setup printer={printer} reported={t?.nozzle ?? null} firmware={t?.firmware ?? null} />}
    </div>
  );
}

// ---------- Now ----------

const left = (min: number) => (min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m left` : `${min}m left`);

function Now({ printer, live: l, card, mine }: { printer: WorkspacePrinter; live: PrinterLive | undefined; card: PrinterCard; mine: boolean }) {
  const today = useToday();
  const sched = useSchedule(14, true, true);
  const live = usePrintersLive();
  const job = useCards(live.data, () => undefined);
  const { hosted, caps } = useSession();
  const shares = useQuery({ queryKey: ["printers", printer.id, "shares"], queryFn: () => api<{ shares: PrinterShare[] }>(`/api/printers/${printer.id}/shares`), enabled: mine });
  const t = l?.telemetry ?? null;
  const off = cantControl(l);
  const plate = printer.printing;
  const lane = sched.data?.printers.find((p) => p.id === printer.id);
  const now = Date.now();
  const gap = lane ? gapsOf(lane, now, now + 14 * 86400_000)[0] : undefined;
  const task = today.data?.todo.find((x) => x.printer.id === printer.id);
  const todo = task && !active(t) && !(card.state === "off" && printer.down) ? job(task) : null;
  const sofar = t?.job.startedAt ? hours((now - Date.parse(t.job.startedAt)) / 3600_000) : null;
  const issues = t ? [...t.hms, ...(t.printError ? [t.printError] : [])] : [];
  const running = active(t) || card.state === "print";
  const who = mine ? (shares.data?.shares ?? []).map(personName) : [];
  // Bambu's cloud tells what the printer is doing and takes no commands: this page is then all there is, to read.
  const viewOnly = l?.connection === "cloud";
  const spools = ((t && (t.ams.units.length > 0 || t.ams.external)) || lane?.loaded) && (
    <Loaded live={l} loaded={lane?.loaded ?? null} wide={viewOnly}>
      {viewOnly && printer.focus.length > 0 && (
        <div className="border-t border-edge pt-4">
          <FocusNote focus={printer.focus} />
        </div>
      )}
    </Loaded>
  );
  const pictured = viewOnly || l?.connection === "relay" ? card.plate : null;
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_344px]">
      <div className="min-w-0 space-y-4">
        <section className="overflow-hidden rounded-[28px] bg-surface-raised">
          {l?.connection === "lan" && l.connected && <Watch printer={printer} live={l} who={who} />}
          <div className={pictured ? "flex items-center gap-6 p-6 max-sm:block max-sm:p-4 lg:max-xl:block" : "p-6 max-sm:p-4"}>
            {pictured && <PlatePicture plate={pictured} bed className="h-[168px] w-[208px] shrink-0 rounded-[20px] max-sm:mb-4 max-sm:h-40 max-sm:w-full lg:max-xl:mb-5 lg:max-xl:w-full" dim={card.state === "off"} />}
            <div className="min-w-0 flex-1">
              {running ? (
                <>
                  <div className="text-[15px] text-fg-secondary">{plate ? `${plate.project}, plate ${plate.seq}` : (card.outside ?? `A job ${BRAND.name} didn't send`)}</div>
                  <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
                    <div className={`text-[34px] font-semibold leading-tight tracking-[-0.01em] tabular ${card.state === "pause" ? "text-status-warn" : ""}`}>{card.state === "pause" ? "Paused" : card.state === "heat" ? "Getting ready" : card.minutesLeft !== null ? left(card.minutesLeft) : "Printing"}</div>
                    <div className="text-right max-sm:text-left">
                      {card.finishAt && card.state === "print" && <div className="text-[15px] font-semibold tabular">Off the bed at {clockDay(card.finishAt)}</div>}
                      <div className="text-sm text-fg-secondary tabular">
                        {[card.percent !== null ? `${card.percent}%` : null, t?.job.layer && t.job.layers ? `layer ${t.job.layer} of ${t.job.layers}` : null, sofar ? `${sofar} so far` : null].filter(Boolean).join(", ")}
                      </div>
                    </div>
                  </div>
                  {card.percent !== null && <Bar value={card.percent} of={100} colour={card.state === "pause" ? "rgb(var(--status-warn))" : undefined} className="mt-3 h-2" />}
                  {t?.stage && t.stage.code !== 0 && <p className={`mt-2 text-sm ${t.stage.attention ? "text-status-warn" : "text-fg-secondary"}`}>{t.stage.label}</p>}
                  <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3 text-[15px]">
                    {t && active(t) && (
                      <span className="flex max-w-full flex-wrap items-center gap-2.5">
                        <span className="text-fg-secondary">Speed</span>
                        <SpeedControl printerId={printer.id} t={t} disabled={!!off} />
                      </span>
                    )}
                    {t?.camera.timelapse != null && (
                      <span>
                        <span className="text-fg-secondary">Timelapse</span> <span className="font-medium">{t.camera.timelapse ? "On" : "Off"}</span>
                      </span>
                    )}
                    {plate?.slug && (
                      <PlateLink plate={plate} className="ml-auto text-sm font-medium hover:underline">
                        Open plate {plate.seq}
                      </PlateLink>
                    )}
                  </div>
                </>
              ) : (
                <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
                  <div className="min-w-[min(100%,15rem)] flex-1">
                    <div className={`text-[28px] font-semibold leading-tight ${todo ? (todo.tone === "bad" ? "text-status-bad" : "text-status-warn") : card.state === "fail" ? "text-status-bad" : ""}`}>{todo ? todo.now : card.state === "off" ? card.text : card.state === "fail" ? "The last print failed" : card.state === "clear" ? "Clear the bed" : "Nothing on the bed"}</div>
                    <div className="mt-0.5 text-[15px] text-fg-secondary">{todo ? todo.under : card.state === "off" ? (printer.down ? downText(printer.down) : "Turn it on and it's found by itself.") : printer.next[0] ? `Next: ${printer.next[0].project}, plate ${printer.next[0].seq}, in ${printer.next[0].filament}.` : "Nothing is waiting for it."}</div>
                  </div>
                  {!todo && card.state === "off" && printer.down && printer.access === "owner" && <BackButton printerId={printer.id} blockId={printer.down.id} />}
                  {todo && (
                    <button type="button" className="btn-primary btn-lg" onClick={todo.act}>
                      <Icon name={todo.icon} className="h-5 w-5" />
                      {todo.primary}
                    </button>
                  )}
                </div>
              )}
              {off && !viewOnly && l?.watched && l.connected && printer.access === "owner" && <p className="mt-3 text-[13px] text-fg-secondary">{off}</p>}
              {l?.connection === "relay" && l.connected && <p className="mt-3 text-[13px] text-fg-secondary">{LAN_ONLY.relayCamera}</p>}
            </div>
          </div>
        </section>
        {!l?.watched && printer.access === "owner" && (
          <section className="card flex flex-wrap items-center gap-4 p-5">
            <Icon name="eye" className="h-5 w-5 text-fg-secondary" />
            <div className="min-w-[min(100%,16rem)] flex-1">
              <div className="text-[15px] font-semibold">Live status is off</div>
              <div className="text-sm text-fg-secondary">
                {BRAND.name} shows the plan. {caps.lan || caps.bambuCloud || caps.relay ? "Turn it on to see real progress, temperatures and errors." : <HostedPrintersNote className="inline" />}
              </div>
            </div>
            {mine && (caps.lan || caps.bambuCloud || caps.relay) && (
              <Link to="?tab=setup" className="btn-ghost">
                Set up live status
              </Link>
            )}
          </section>
        )}
        {issues.length > 0 && <Errors printerId={printer.id} issues={issues} disabled={!!off} viewOnly={viewOnly} hosted={hosted} />}
        {viewOnly && spools}
        {viewOnly && t && l.connected && <Readings printer={printer} t={t} />}
      </div>
      <div className="space-y-3">
        {!viewOnly && spools}
        {(!viewOnly || !spools) && <FocusNote focus={printer.focus} />}
        {t && !viewOnly && (
          <section className="card grid grid-cols-4 gap-2 p-5" aria-label="Temperatures">
            {(
              [
                ["Nozzle", t.temps.nozzle ? `${t.temps.nozzle.current}°` : "–", t.temps.nozzle?.target],
                ["Bed", t.temps.bed ? `${t.temps.bed.current}°` : "–", t.temps.bed?.target],
                ["Chamber", t.temps.chamber ? `${t.temps.chamber.current}°` : "–", t.temps.chamber?.target],
                ["Fan", t.fans.part === null ? "–" : `${t.fans.part}%`, null],
              ] as [string, string, number | null | undefined][]
            ).map(([label, value, target]) => (
              <div key={label} title={target ? `Heading for ${target}°` : undefined}>
                <div className="text-sm text-fg-secondary">{label}</div>
                <div className="text-xl font-semibold tabular">{value}</div>
              </div>
            ))}
          </section>
        )}
        <section className="card p-5">
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <h2 className="text-[17px] font-semibold">Up next</h2>
            <Link to="/printers?view=schedule" className="text-sm text-fg-secondary hover:text-fg hover:underline tabular">
              {gap ? (gap.from - now < 60_000 ? "Free now" : `Free ${clockDay(new Date(gap.from))}`) : "Schedule"}
            </Link>
          </div>
          {!lane?.slots.length ? (
            <p className="text-sm text-fg-secondary">Nothing is waiting for it.</p>
          ) : (
            <ul className="-mx-2">
              {lane.slots.slice(0, 5).map((s) => (
                <li key={s.id}>
                  <PlateLink plate={s} className="flex items-center gap-3 rounded-xl px-2 py-1.5 hover:bg-surface-sunken">
                    <PlatePicture plate={s} dim={s.waits} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium">
                        Plate {s.seq}
                        <span className="font-normal text-fg-secondary">, {s.project}</span>
                      </span>
                      <span className={`block truncate text-[13px] ${s.waits ? "text-status-warn" : "text-fg-secondary"}`}>
                        {s.waits ? "Waiting for " : ""}
                        {s.slots && s.slots.length > 1 ? `${s.slots.length} colors` : s.filament}, {hours(s.hours)}
                      </span>
                    </span>
                    <span className="shrink-0 text-sm text-fg-secondary tabular">{Date.parse(s.start) - now < 10 * 60_000 ? "Next" : clockDay(new Date(s.start))}</span>
                  </PlateLink>
                </li>
              ))}
            </ul>
          )}
          {printer.pausedFor.length > 0 && <p className="mt-2 text-[13px] text-status-warn">Paused for {printer.pausedFor.map((x) => x.name).join(", ")}: those plates skip it.</p>}
        </section>
        {t && issues.length === 0 && <NoErrors printerId={printer.id} />}
      </div>
    </div>
  );
}

/** The camera: a still until someone asks for the live picture, which stops when they leave. */
function Watch({ printer, live: l, who }: { printer: WorkspacePrinter; live: PrinterLive; who: string[] }) {
  const [watching, setWatching] = useState(false);
  useEffect(() => setWatching(false), [printer.id]);
  useEffect(() => {
    const hide = () => document.visibilityState === "hidden" && setWatching(false);
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, []);
  if (l.telemetry?.camera.liveview === false)
    return (
      <div className="grid aspect-[21/9] w-full place-items-center bg-surface-sunken p-6 text-center text-sm text-fg-secondary">
        <div className="max-w-xs space-y-1">
          <div className="font-medium text-fg">The camera is off at the printer</div>
          <div>Turn on LAN Only Liveview in the printer's network settings to watch it here.</div>
        </div>
      </div>
    );
  const seen = printer.access !== "owner" ? `${printer.owner}'s camera, shared with you` : who.length ? `You and ${who.length > 2 ? `${who.length} others` : who.join(" and ")} can see this camera` : "Only you can see this camera";
  return (
    <div className="relative">
      {watching ? (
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
      <span className="pointer-events-none absolute bottom-4 left-4 text-[13px] text-white/70 max-sm:hidden">{seen}</span>
    </div>
  );
}

const humid = (u: Telemetry["ams"]["units"][number]) => {
  const dry = u.humidity !== null ? (u.humidity <= 30 ? "dry" : u.humidity <= 50 ? "a little damp" : "damp") : null;
  return [u.humidity !== null ? `${dry}, ${u.humidity}%` : u.humidityLevel !== null ? `humidity ${u.humidityLevel} of 5` : null, u.temp !== null ? `${Math.round(u.temp)}°` : null].filter(Boolean).join(", ");
};

/** What's in each slot: its colour, what plastic it is, and how much is left. `wide` puts the slots side by side. */
function Loaded({ live: l, loaded, wide, children }: { live: PrinterLive | undefined; loaded: { name: string; hex: string } | null; wide?: boolean; children?: ReactNode }) {
  const t = l?.connected ? l.telemetry : null;
  const name = useTrayName();
  const slot = (tr: AmsTray, label: string, where: string) => {
    const grams = gramsLeft(tr);
    const amount = grams !== null && <span className={`tabular ${tr.remain! < 20 ? "text-status-warn" : "text-fg-secondary"}`}>{grams} g</span>;
    return (
      <li key={label} className="flex min-w-0 items-center gap-3.5">
        <span className={wide ? "w-[60px] shrink-0" : "w-12 shrink-0"}>
          <FilamentBlock hex={tr.empty ? null : tr.colour} left={tr.remain} active={tr.active} className={wide ? "h-[68px]" : "h-12"} label={`${label}: ${tr.empty ? "empty" : `${name(tr)}, ${spoolKind(tr)}`}${tr.active ? ", in use" : ""}`} />
        </span>
        <span className="min-w-0 flex-1 text-[13px] leading-snug">
          <span className={`block truncate text-[15px] ${tr.empty ? "text-fg-secondary" : "font-semibold"}`}>{tr.empty ? "Empty" : name(tr)}</span>
          {!tr.empty && <span className="block break-words">{spoolKind(tr)}</span>}
          <span className="block text-fg-secondary">
            {wide && amount ? <>{amount}, </> : null}
            {wide && amount ? where.toLowerCase() : where}
            {tr.active ? ", in use" : ""}
          </span>
        </span>
        {!wide && amount && <span className="shrink-0 text-sm">{amount}</span>}
      </li>
    );
  };
  const list = wide ? "grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2 2xl:grid-cols-4" : "space-y-3";
  if (!t || (!t.ams.units.length && !t.ams.external))
    return (
      <section className="card p-5">
        <h2 className="mb-3 text-[17px] font-semibold">Loaded</h2>
        <LoadedRow live={undefined} loaded={loaded} want={null} />
        {children}
      </section>
    );
  return (
    <section className="card space-y-5 p-5">
      {t.ams.units.map((u, i) => (
        <div key={u.id}>
          <div className={`mb-3.5 ${wide ? "flex flex-wrap items-baseline justify-between gap-x-3" : ""}`}>
            <h2 className="text-[17px] font-semibold">{i === 0 ? "Loaded" : `${u.name} ${i + 1}`}</h2>
            <p className="text-[13px] text-fg-secondary">{[`${u.name}${u.nozzle ? ` (${u.nozzle} nozzle)` : ""}`, humid(u)].filter(Boolean).join(", ")}</p>
          </div>
          <ul className={list}>
            {u.trays.map((tr) => slot(tr, `${u.name} ${i + 1} slot ${tr.slot + 1}`, `Slot ${tr.slot + 1}`))}
            {i === t.ams.units.length - 1 && t.ams.external && !t.ams.external.empty && slot(t.ams.external, "Outside holder", "Outside holder")}
          </ul>
        </div>
      ))}
      {!t.ams.units.length && t.ams.external && (
        <div>
          <h2 className="mb-3.5 text-[17px] font-semibold">Loaded</h2>
          <ul className={list}>{slot(t.ams.external, "Outside holder", "Outside holder")}</ul>
        </div>
      )}
      {children}
    </section>
  );
}

/** Everything a printer says about itself, to read: for one Parsec can't control. */
function Readings({ printer, t }: { printer: WorkspacePrinter; t: Telemetry }) {
  const temp = (x: Telemetry["temps"]["nozzle"]): [string, string | null] | null => (x ? [`${x.current}°`, x.target && x.target !== x.current ? `heading for ${x.target}°` : null] : null);
  const fan = (n: number | null): [string, null] | null => (n === null ? null : [n ? `${n}%` : "Off", null]);
  const on = (v: boolean | null, note: string | null = null): [string, string | null] | null => (v === null ? null : [v ? "On" : "Off", v ? note : null]);
  const groups: [string, [string, [string, string | null] | null][]][] = [
    ["Temperatures", [["Nozzle", temp(t.temps.nozzle)], ["Bed", temp(t.temps.bed)], ["Chamber", temp(t.temps.chamber)]]],
    ["Fans", [["Part", fan(t.fans.part)], ["Side", fan(t.fans.aux)], ["Chamber", fan(t.fans.chamber)], ["Hotend", fan(t.fans.heatbreak)]]],
    [
      "Set at the printer",
      [
        ["Spaghetti check", on(t.detection.spaghetti, t.detection.sensitivity)],
        ["First layer check", on(t.detection.firstLayer)],
        ["Build plate check", on(t.detection.buildPlate)],
        ["Camera recording", on(t.camera.recording)],
        ["Chamber light", on(t.lights.chamber)],
        ["Door", t.doorOpen === null ? null : [t.doorOpen ? "Open" : "Closed", null]],
      ],
    ],
  ];
  const shown = groups.map(([title, rows]) => [title, rows.filter(([, v]) => v)] as const).filter(([, rows]) => rows.length);
  if (!shown.length) return null;
  return (
    <section className="card p-5" aria-label="What it reports">
      <div className="grid grid-cols-1 gap-x-10 gap-y-6 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map(([title, rows]) => (
          <div key={title}>
            <h2 className="mb-1.5 text-[17px] font-semibold">{title}</h2>
            <dl className="text-[15px]">
              {rows.map(([k, v]) => (
                <div key={k} className="flex items-baseline justify-between gap-3 py-1">
                  <dt className="text-fg-secondary">{k}</dt>
                  <dd className="text-right font-medium tabular">
                    {v![0]}
                    {v![1] && <span className="font-normal text-fg-secondary">, {v![1]}</span>}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
      {(printer.access === "owner" || printer.access === "control") && (
        <a className="mt-4 inline-block text-sm font-medium hover:underline" href={`/api/printers/${printer.id}/report`} target="_blank" rel="noreferrer" title="The printer's last full report, as it sent it">
          Everything it reports
        </a>
      )}
    </section>
  );
}

function Errors({ printerId, issues, disabled, viewOnly, hosted }: { printerId: number; issues: PrinterIssue[]; disabled: boolean; viewOnly: boolean; hosted: boolean }) {
  const cmd = usePrinterCommand(printerId);
  return (
    <section id="errors" className="card scroll-mt-20 p-5">
      <div className="mb-1 flex items-center justify-between gap-3">
        <h2 className="text-[17px] font-semibold">{issues.length === 1 ? "The printer reports a problem" : `The printer reports ${issues.length} problems`}</h2>
        {!viewOnly && (
          <button className="btn-ghost btn-sm" disabled={disabled || cmd.isPending} onClick={() => cmd.mutate({ kind: "clearError" })} title="Tell the printer you've dealt with it">
            Clear {issues.length === 1 ? "it" : "them"}
          </button>
        )}
      </div>
      <ul className="divide-y divide-edge">
        {issues.map((h) => {
          const bad = h.severity === "fatal" || h.severity === "serious";
          return (
            <li key={h.code} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-3">
              <Icon name={h.severity === "info" ? "info" : "alert"} className={`mt-0.5 h-[18px] w-[18px] shrink-0 ${bad ? "text-status-bad" : h.severity === "info" ? "text-fg-muted" : "text-status-warn"}`} />
              <div className="min-w-0 flex-1 basis-56">
                <div className="text-[15px]">{h.text ?? (hosted ? "Look this code up on Bambu's wiki." : "Bambu doesn't describe this code.")}</div>
                <div className="text-[13px] text-fg-secondary">
                  {h.severity[0].toUpperCase() + h.severity.slice(1)}, code <span className="font-mono text-xs">{h.code}</span>
                </div>
              </div>
              {h.url && (
                <a href={h.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-sm font-medium hover:underline">
                  What this code means
                  <Icon name="external" className="h-3.5 w-3.5" />
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const useStats = (enabled = true) => useQuery({ queryKey: ["stats"], queryFn: () => api<StatsResponse>("/api/stats"), staleTime: 60_000, enabled });

function NoErrors({ printerId }: { printerId: number }) {
  const stats = useStats();
  const last = stats.data?.hms.filter((h) => h.printers.includes(printerId) && h.severity !== "info").sort((a, b) => b.last.localeCompare(a.last))[0];
  return (
    <section id="errors" className="card flex scroll-mt-20 items-center gap-3 p-5">
      <Icon name="checked" className="h-5 w-5 shrink-0 text-status-good" />
      <div>
        <div className="text-[15px] font-semibold">No errors</div>
        <div className="text-sm text-fg-secondary">{last ? `The last one was ${ago(last.last)}` : "None since it was added"}</div>
      </div>
    </section>
  );
}

// ---------- Controls ----------

function Controls({ printer, live: l }: { printer: WorkspacePrinter; live: PrinterLive | undefined }) {
  const t = l?.telemetry ?? null;
  const off = cantControl(l);
  return (
    <div className="space-y-3.5">
      {off && (
        <p className="flex items-start gap-2.5 rounded-2xl bg-surface-raised px-4 py-3 text-[15px] text-fg-secondary">
          <Icon name="lock" className="mt-0.5 h-4 w-4 shrink-0" />
          {off}
        </p>
      )}
      {t && (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
          <TemperatureControl printerId={printer.id} t={t} chamberHeater={H2_MODELS.has(printer.model)} disabled={!!off} />
          <FansPanel printerId={printer.id} t={t} disabled={!!off} />
          <MotionPanel printerId={printer.id} t={t} disabled={!!off} />
        </div>
      )}
      <div className="grid grid-cols-1 items-start gap-3.5 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        {t && <DetectionPanel printerId={printer.id} t={t} disabled={!!off} />}
        <CommandLog printerId={printer.id} />
      </div>
      {t && t.ams.units.length > 0 && <Slots printerId={printer.id} t={t} disabled={!!off} />}
    </div>
  );
}

/** Load or unload one of the AMS's slots; the printer won't in the middle of a print. */
function Slots({ printerId, t, disabled }: { printerId: number; t: Telemetry; disabled: boolean }) {
  const cmd = usePrinterCommand(printerId);
  const name = useTrayName();
  const printing = t.state === "RUNNING" || t.state === "PREPARE";
  const no = disabled || printing || cmd.isPending;
  return (
    <section className="card p-5">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="text-[17px] font-semibold">Load or unload a slot</h2>
        {printing && (
          <span className="flex items-center gap-1.5 text-sm text-fg-secondary">
            <Icon name="lock" className="h-3.5 w-3.5" />
            After this print, or while it's paused
          </span>
        )}
      </div>
      <ul className="grid grid-cols-1 gap-x-8 sm:grid-cols-2 xl:grid-cols-4">
        {t.ams.units.flatMap((u, i) =>
          u.trays.map((tr) => (
            <li key={`${u.id}-${tr.slot}`} className="flex min-h-[52px] items-center gap-3 border-t border-edge py-2">
              <span className={`h-8 w-8 shrink-0 rounded-[10px] ${tr.empty ? "border border-dashed border-edge-strong" : "filament-edge"}`} style={tr.empty || !tr.colour ? undefined : { background: tr.colour }} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-medium">{tr.empty ? "Empty" : name(tr)}</span>
                <span className="block truncate text-[13px] text-fg-secondary">
                  {tr.empty ? "" : `${spoolKind(tr)}, `}
                  {t.ams.units.length > 1 ? `${u.name} ${i + 1}, slot` : tr.empty ? "Slot" : "slot"} {tr.slot + 1}
                  {tr.active ? ", in use" : ""}
                </span>
              </span>
              {!tr.empty && (
                <button className="btn-ghost btn-sm" disabled={no} onClick={() => cmd.mutate(tr.active ? { kind: "unload" } : { kind: "load", unit: u.id, slot: tr.slot })}>
                  {tr.active ? "Unload" : "Load"}
                </button>
              )}
            </li>
          )),
        )}
      </ul>
    </section>
  );
}

// ---------- History ----------

const day = (iso: string) => {
  const n = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86400_000);
  return n === 0 ? "Today" : n === 1 ? "Yesterday" : n < 7 ? new Date(iso).toLocaleDateString(undefined, { weekday: "long" }) : new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
};
const outcome = (j: StatsJob): [string, string] =>
  j.result === null ? ["Printing", ""] : j.result === "finished" ? ["Finished", "text-status-good"] : j.result === "failed" ? [`Failed${j.lastPercent !== null ? ` at ${j.lastPercent}%` : ""}`, "text-status-bad"] : j.result === "stopped" ? [`Stopped${j.lastPercent !== null ? ` at ${j.lastPercent}%` : ""}`, "text-fg-secondary"] : ["Ended", "text-fg-secondary"];

function Figure({ label, value, note, tone = "" }: { label: string; value: ReactNode; note: ReactNode; tone?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-sm text-fg-secondary">{label}</div>
      <div className={`text-[22px] font-semibold leading-snug tabular ${tone}`}>{value}</div>
      <div className="text-[13px] text-fg-secondary">{note}</div>
    </div>
  );
}

function History({ printer, live: l, mine }: { printer: WorkspacePrinter; live: PrinterLive | undefined; mine: boolean }) {
  const stats = useStats();
  const sched = useSchedule(14, true, true);
  const conn = useConnectionHistory(printer.id, mine);
  const qc = useQueryClient();
  const toast = useToast();
  const clean = useMutation({
    mutationFn: () => api(`/api/printers/${printer.id}/cleans`, { method: "POST" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["schedule"] });
      toast({ text: `${printer.name} is clean. Its hours count from now.`, tone: "good" });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (!stats.data) return <Loading q={stats} what="its history" />;
  const p = stats.data.printers.find((x) => x.id === printer.id);
  const jobs = stats.data.jobs.filter((j) => j.printerId === printer.id);
  const recent = jobs.filter((j) => Date.parse(j.startedAt) > Date.now() - 90 * 86400_000);
  const ended = recent.filter((j) => j.result === "finished" || j.result === "failed" || j.result === "stopped");
  const good = ended.filter((j) => j.result === "finished").length;
  const time = recent.reduce((a, j) => a + (j.endedAt ? Date.parse(j.endedAt) - Date.parse(j.startedAt) : 0), 0) / 3600_000;
  const cleaned = sched.data?.printers.find((x) => x.id === printer.id)?.cleaned ?? null;
  const week = conn.data?.windows.find((w) => w.hours > 24) ?? conn.data?.windows[0];
  const errors = stats.data.hms.filter((h) => h.printers.includes(printer.id)).sort((a, b) => b.last.localeCompare(a.last));
  const rate = stats.data.powerRate;
  return (
    <div className="space-y-3.5">
      <section className="card grid grid-cols-2 gap-x-6 gap-y-5 p-5 sm:grid-cols-3 lg:grid-cols-5" aria-label="In figures">
        <Figure label="Finished" value={ended.length ? `${good} of ${ended.length}` : "–"} tone={ended.length ? (good / ended.length > 0.9 ? "text-status-good" : good / ended.length > 0.7 ? "" : "text-status-warn") : ""} note="in the last 90 days" />
        <Figure label="Print time" value={time ? hours(time) : "–"} note="in the last 90 days" />
        <Figure label="In its life" value={p?.printHours != null ? `${p.printHours.toLocaleString()} h` : "–"} note="as the printer counts it" />
        <Figure
          label="Since its last clean"
          value={cleaned ? `${Math.round(cleaned.hours)} h` : "–"}
          note={
            mine ? (
              <button type="button" className="font-medium text-fg hover:underline" disabled={clean.isPending} onClick={() => clean.mutate()}>
                I cleaned it
              </button>
            ) : cleaned ? (
              `cleaned ${ago(cleaned.at)}`
            ) : (
              "not noted yet"
            )
          }
        />
        {mine && <Figure label="Connection" value={week?.uptime != null ? `${(week.uptime * 100).toFixed(week.uptime > 0.999 ? 0 : 1)}%` : "–"} note={week ? `${week.drops || "no"} ${week.drops === 1 ? "drop" : "drops"} this week` : "not watched"} />}
      </section>
      <div className="grid grid-cols-1 items-start gap-3.5 xl:grid-cols-[minmax(0,1fr)_344px]">
        <section className="card min-w-0 p-5">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-[17px] font-semibold">Prints</h2>
            <Link to={`/stats?tab=prints&printer=${printer.id}`} className="text-sm font-medium hover:underline">
              {jobs.length > 10 ? `All ${jobs.length} in Stats` : "Stats"}
            </Link>
          </div>
          {!jobs.length ? (
            <p className="border-t border-edge pt-3 text-sm text-fg-secondary">{l?.watched ? "None seen yet. They show here from the next print on." : "Prints show here once its live status is on."}</p>
          ) : (
            <ul className="divide-y divide-edge border-t border-edge text-[15px]">
              {jobs.slice(0, 10).map((j) => {
                const [word, tone] = outcome(j);
                const grams = j.plate?.planGrams ?? j.estGrams;
                const cost = (j.cost ?? 0) + (j.energy ? (j.energy.wh / 1000) * rate : 0);
                const label = (
                  <span className="min-w-0 truncate">
                    <span className="font-medium">{j.plate ? `Plate ${j.plate.seq}` : j.name}</span>
                    {j.plate && <span className="text-fg-secondary">, {j.plate.project}</span>}
                  </span>
                );
                return (
                  <li key={j.id} className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-x-3 py-1.5 sm:grid-cols-[40px_minmax(0,1fr)_88px_72px_118px_58px_58px]">
                    <PlatePicture plate={j.plate ? { id: j.plate.id, slug: j.plate.slug, hex: j.plate.hex } : j.filaments?.[0]?.colour ? { id: -j.id, slug: "", hex: j.filaments[0].colour } : null} className="h-10 w-10 rounded-[10px]" />
                    {j.plate?.slug ? (
                      <Link to={`/p/${j.plate.slug}/plates/${j.plate.id}`} className="flex min-w-0 hover:underline">
                        {label}
                      </Link>
                    ) : (
                      label
                    )}
                    <span className="text-sm text-fg-secondary max-sm:text-right" title={new Date(j.startedAt).toLocaleString()}>
                      {day(j.startedAt)}
                    </span>
                    <span className="text-sm text-fg-secondary tabular max-sm:col-start-2">{hours(((j.endedAt ? Date.parse(j.endedAt) : Date.now()) - Date.parse(j.startedAt)) / 3600_000)}</span>
                    <span className={`text-sm font-medium ${tone} max-sm:text-right`}>{word}</span>
                    <span className="text-right text-sm text-fg-secondary tabular max-sm:hidden">{grams ? kg(grams) : ""}</span>
                    <span className="text-right text-sm text-fg-secondary tabular max-sm:hidden">{cost >= 0.005 ? `$${cost.toFixed(2)}` : ""}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <div className="space-y-3.5">
          <section className="card p-5">
            <h2 className="mb-2 text-[17px] font-semibold">Errors</h2>
            {!errors.length ? (
              <p className="text-sm text-fg-secondary">None since it was added.</p>
            ) : (
              <ul className="space-y-3">
                {errors.slice(0, 3).map((h) => (
                  <li key={h.code} className="flex gap-2.5">
                    <Icon name="notice" className="mt-0.5 h-[18px] w-[18px] shrink-0 text-fg-muted" />
                    <div className="min-w-0">
                      <div className="line-clamp-2 text-[15px] font-medium">{h.text ?? `Code ${h.code}`}</div>
                      <div className="text-[13px] text-fg-secondary">
                        {day(h.last)}
                        {h.count > 1 ? `, ${h.count} times in all` : ""}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {p && <Kept p={p} mine={mine} />}
        </div>
      </div>
      {l?.connection === "lan" && <Timelapses printerId={printer.id} />}
    </div>
  );
}

const bytes = (b: number) => (b >= 1 << 30 ? `${(b / (1 << 30)).toFixed(1)} GB` : `${Math.max(1, Math.round(b / (1 << 20)))} MB`);

/** What's kept from a printer: its card's files, its readings, and every message it sent. */
export function Kept({ p, mine }: { p: StatsPrinter; mine: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [show, setShow] = useState(false);
  const days = useQuery({ queryKey: ["stats-raw", p.id], queryFn: () => api<{ day: string; bytes: number; gz: boolean }[]>(`/api/stats/printers/${p.id}/raw`), enabled: show });
  const sync = useMutation({
    mutationFn: () => api<{ started: boolean }>(`/api/stats/printers/${p.id}/sync`, { method: "POST" }),
    onSuccess: () => {
      toast({ text: "Copying the card in the background. This page updates as files arrive.", tone: "good" });
      setTimeout(() => void qc.invalidateQueries({ queryKey: ["stats"] }), 30_000);
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const a = p.archive;
  const card = p.storage !== "no card";
  const problem = a.lastSync?.error ?? (a.lastSync?.errors.length ? `${a.lastSync.errors.length === 1 ? "1 file" : `${a.lastSync.errors.length} files`} failed: ${a.lastSync.errors[0]}` : null);
  const rows: [string, string, string?][] = [
    ...(card ? ([["Its card, copied", a.files ? `${a.copied.toLocaleString()} of ${a.files.toLocaleString()} files` : "Nothing yet", [bytes(a.copiedBytes), a.pending ? `${a.pending} still to copy` : null, a.filesGone ? `${a.filesGone} since deleted there, copies kept` : null].filter(Boolean).join(", ")]] as [string, string, string][]) : []),
    ["Messages it sent", a.rawDays ? `${a.rawDays} ${a.rawDays === 1 ? "day" : "days"}` : "None yet", a.rawBytes ? bytes(a.rawBytes) : undefined],
    ["Readings", a.samples.toLocaleString()],
    ...(card && a.recordings ? ([["Camera recordings", `${a.recordings} on the card`, `${bytes(a.recordingBytes)}, not copied`]] as [string, string, string][]) : []),
    ...(card && a.lastSync ? ([["Newest copy", atWhen(a.lastSync.at)]] as [string, string][]) : []),
  ];
  return (
    <section className="card p-5">
      <h2 className="mb-2 text-[17px] font-semibold">Kept from this printer</h2>
      <dl className="text-[15px]">
        {rows.map(([k, v, note]) => (
          <div key={k} className="flex items-baseline justify-between gap-3 py-1.5" title={note}>
            <dt className="text-fg-secondary">{k}</dt>
            <dd className="text-right font-medium tabular">{v}</dd>
          </div>
        ))}
      </dl>
      {!card && <p className="mt-1 text-[13px] text-fg-secondary">There's no storage card in it, so it keeps no history of its own.</p>}
      {problem && <p className="mt-1 text-[13px] text-status-warn">The last copy had trouble: {problem}</p>}
      {mine && (
        <div className="mt-3 flex flex-wrap gap-2">
          {card && (
            <button className="btn-ghost btn-sm" disabled={sync.isPending} onClick={() => sync.mutate()}>
              <Icon name="copy" className="h-4 w-4" />
              Copy the card now
            </button>
          )}
          <button className="btn-ghost btn-sm" aria-expanded={show} onClick={() => setShow(!show)}>
            <Icon name="download" className="h-4 w-4" />
            Messages
          </button>
        </div>
      )}
      {show && (
        <div className="mt-3 flex flex-wrap gap-1.5 text-[13px]">
          {(days.data ?? []).map((d) => (
            <a key={d.day} className="rounded-lg bg-surface-sunken px-2.5 py-1 tabular hover:bg-surface-control" href={`/api/stats/printers/${p.id}/raw/${d.day}.ndjson${d.gz ? ".gz" : ""}`}>
              {d.day}, {bytes(d.bytes)}
            </a>
          ))}
          {days.data && !days.data.length && <span className="text-fg-secondary">None kept yet.</span>}
        </div>
      )}
    </section>
  );
}

// ---------- Setup ----------

function Setup({ printer, reported, firmware }: { printer: WorkspacePrinter; reported: Telemetry["nozzle"] | null; firmware: string | null }) {
  const qc = useQueryClient();
  const toast = useToast();
  const go = useNavigate();
  const { confirm } = useAsk();
  const mine = useQuery({ queryKey: ["printers"], queryFn: () => api<MyPrinter[]>("/api/printers") });
  const lib = useQuery({ queryKey: ["printer-library"], queryFn: () => api<{ key: string; nozzles: number[]; extruders: number }[]>("/api/printer-library"), staleTime: 10 * 60_000 });
  const conn = useConnectionHistory(printer.id, true);
  const [name, setName] = useState(printer.name);
  useEffect(() => setName(printer.name), [printer.name]);
  const onError = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const save = useMutation({
    mutationFn: (patch: { name?: string; nozzle?: number; nozzleType?: NozzleType | null }) => api(`/api/printers/${printer.id}`, { method: "PATCH", json: patch }),
    onSuccess: (_r, patch) => {
      toast({ text: patch.name ? `It's called ${patch.name} now.` : "Nozzle saved. Its projects are planned again for it.", tone: "good" });
      void qc.invalidateQueries();
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => api(`/api/printers/${printer.id}`, { method: "DELETE" }),
    onSuccess: () => {
      go("/printers");
      toast({ text: `${printer.name} is removed.`, tone: "good" });
      void qc.invalidateQueries();
    },
    onError,
  });
  const p = mine.data?.find((x) => x.id === printer.id);
  if (!p) return <Loading q={mine} what="its setup" />;
  const known = lib.data?.find((x) => x.key === p.model);
  const sizes = known?.nozzles ?? [p.nozzle];
  const type = p.nozzleType ?? null;
  const differs = reported && ((reported.diameter !== null && reported.diameter !== p.nozzle && sizes.includes(reported.diameter)) || (reported.material && reported.material !== type));
  const rename = () => (name.trim() && name.trim() !== printer.name ? save.mutate({ name: name.trim() }) : setName(printer.name));
  return (
    <div className="grid grid-cols-1 items-start gap-3.5 xl:grid-cols-2">
      <div className="space-y-3.5">
      <SettingsCard title="This printer" note={`${MODEL_NAMES[p.model] ?? p.model.toUpperCase()}, prints up to ${p.bed.x} × ${p.bed.y} × ${p.bed.z} mm`}>
        <SettingRow title="Name">
          <input className="input w-52" aria-label="Name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
        </SettingRow>
        <SettingRow title="Nozzle size" note={sizes.length < 2 ? `Only ${sizes[0]} mm is available right now` : "Its parts are sliced for this size"}>
          <select className="input w-52" aria-label="Nozzle size" value={p.nozzle} disabled={save.isPending} onChange={(e) => save.mutate({ nozzle: Number(e.target.value) })}>
            {sizes.map((n) => (
              <option key={n} value={n}>
                {n} mm
              </option>
            ))}
          </select>
        </SettingRow>
        <SettingRow title="Nozzle material" note="Carbon and glass fiber filaments need hardened steel">
          <select className="input w-52" aria-label="Nozzle material" value={type ?? ""} disabled={save.isPending} onChange={(e) => save.mutate({ nozzleType: (e.target.value || null) as NozzleType | null })}>
            <option value="">Stainless steel (default)</option>
            {NOZZLE_TYPES.filter((n) => n.id !== "stainless_steel" || type === n.id).map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </select>
        </SettingRow>
        {differs && (
          <SettingRow title="It says it has another nozzle" note={`The printer reports ${reported!.label}`}>
            <button type="button" className="btn-ghost" disabled={save.isPending} onClick={() => save.mutate({ ...(reported!.diameter !== null && sizes.includes(reported!.diameter) ? { nozzle: reported!.diameter } : {}), ...(reported!.material ? { nozzleType: reported!.material } : {}) })}>
              Use what it reports
            </button>
          </SettingRow>
        )}
        {(known?.extruders ?? 1) > 1 && <SettingRow title="Two nozzles" note={`${BRAND.name} plans one filament a plate. Bambu Studio may ask how many nozzles are fitted when you open a plate's file.`} />}
        {firmware && (
          <SettingRow title="Firmware">
            <span className="text-[15px] text-fg-secondary tabular">{firmware}</span>
          </SettingRow>
        )}
        <SettingRow title="Prints for" note={p.projects.length ? p.projects.join(", ") : "No project yet. Turn it on in a project's settings."} />
      </SettingsCard>
      <section id="connection" className="card p-6">
        <h2 className="section mb-3">How {BRAND.name} reaches it</h2>
        <ConnectionSettings printerId={printer.id} name={printer.name} lanSettings={<LanSettings printerId={printer.id} name={printer.name} />} />
      </section>
      </div>
      <div className="space-y-3.5">
      <section id="sharing" className="card p-6">
        <h2 className="section mb-1">Who else can use it</h2>
        <PrinterSharePanel printerId={printer.id} name={printer.name} />
      </section>
        <section className="card p-6">
          <h2 className="section mb-3">Its connection this week</h2>
          <ConnectionThisWeek data={conn.data} />
        </section>
        <section className="card flex flex-wrap items-center gap-4 p-6">
          <div className="min-w-[min(100%,14rem)] flex-1">
            <h2 className="text-[17px] font-semibold">Remove this printer</h2>
            <p className="text-sm text-fg-secondary">{p.projects.length ? `${p.projects.length === 1 ? `${p.projects[0]} prints` : `${p.projects.length} projects print`} on it. Turn it off in ${p.projects.length === 1 ? "that project's" : "their"} settings first.` : `${BRAND.name} stops watching it and forgets its connection.`}</p>
          </div>
          <button
            className="btn-bad"
            disabled={p.projects.length > 0 || remove.isPending}
            onClick={async () => (await confirm({ title: `Remove ${printer.name}?`, body: `${BRAND.name} stops watching it and forgets its connection. Add it again any time.`, action: "Remove printer", bad: true })) && remove.mutate()}
          >
            Remove
          </button>
        </section>
      </div>
    </div>
  );
}
