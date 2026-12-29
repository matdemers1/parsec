import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, Navigate, useLocation, useSearchParams } from "react-router-dom";
import { Bar, Empty, Loading, PlateLink, PlatePicture } from "../components/bits.tsx";
import { FocusNote } from "../components/ColourFocus.tsx";
import { LoadedRow, wanted } from "../components/FilamentBlocks.tsx";
import { BackButton } from "../components/Downtime.tsx";
import { Icon } from "../components/icons.tsx";
import { clockDay, downText, needsYou, usePrinterCards, type PrinterCard } from "../components/PrinterCards.tsx";
import { cantControl, usePrinterCommand } from "../components/printerControls.tsx";
import { ScheduleBoard } from "../components/ScheduleBoard.tsx";
import { useCards, type Card } from "../components/todo.tsx";
import { PageHead, Segmented } from "../components/ui.tsx";
import type { ScheduleView } from "../lib/api.ts";
import { BRAND } from "../lib/brand.ts";
import { hours } from "../lib/format.ts";
import { gapsOf, long, type Lane } from "../lib/planGaps.ts";
import { usePrintersLive, type Telemetry } from "../lib/printers.ts";
import { useSession } from "../lib/session.tsx";
import { atWhen, useToday } from "../lib/today.ts";
import { useSchedule } from "../lib/workspace.ts";

/**
 * Printers (PARSEC-P-40): each one in a column, what it's doing or what it needs, what's in it and what's next; and
 * the same printers over the next weeks, with the time they're free.
 */
export function Printers() {
  const { can } = useSession();
  const [params, setParams] = useSearchParams();
  const { hash } = useLocation();
  const view = params.get("view") === "schedule" ? "schedule" : "now";
  const cards = usePrinterCards();
  const today = useToday();
  const sched = useSchedule(14, true, true);
  // The old page managed printers at its foot; those links go to the printer, or to adding one.
  if (hash === "#add-printer") return <Navigate to="/printers/new" replace />;
  const connect = /^#connect-(\d+)$/.exec(hash);
  if (connect && cards) {
    const p = cards.find((c) => c.id === Number(connect[1]));
    if (p) return <Navigate to={`/printers/${p.ref}?tab=setup`} replace />;
  }
  if (!cards) return <Loading q={today} what="the printers" />;
  const add = can("printers.manage") && (
    <Link to="/printers/new" className={cards.length ? "btn-ghost" : "btn-primary"}>
      <Icon name="plus" className="h-4 w-4" />
      Add a printer
    </Link>
  );
  if (!cards.length)
    return (
      <div className="space-y-6">
        <PageHead title="Printers" />
        <Empty title="No printers yet" action={add || undefined}>
          {can("printers.manage") ? `${BRAND.name} plans plates to fit your printers and can watch them print.` : "Printers show here when someone shares one with you."}
        </Empty>
      </div>
    );
  const n = today.data?.todo.length ?? 0;
  const next = today.data?.next ? atWhen(today.data.next.at) : null;
  const sub = view === "schedule" ? <QuietSub sched={sched.data} /> : today.data ? `${n ? `${n} ${n === 1 ? "needs" : "need"} you now. ` : "Nothing needs you now. "}${next ? `The next ${n ? "after that " : ""}is ${next}.` : ""}` : " ";
  return (
    <div className="space-y-6 max-sm:space-y-4">
      <PageHead title="Printers" sub={sub}>
        <Segmented
          label="View"
          options={[
            { id: "now", label: "Now" },
            { id: "schedule", label: "Schedule" },
          ]}
          value={view}
          onChange={(v) => setParams(v === "schedule" ? { view: "schedule" } : {}, { replace: true })}
        />
        {add}
      </PageHead>
      {view === "schedule" ? sched.data ? <ScheduleBoard sched={sched.data} /> : <Loading q={sched} what="the schedule" /> : <Now cards={cards} lanes={sched.data?.printers} />}
    </div>
  );
}

function QuietSub({ sched }: { sched: ScheduleView | undefined }) {
  if (!sched) return <>&nbsp;</>;
  const blocked = sched.printers.flatMap((p) => p.blocks).sort((a, b) => a.from.localeCompare(b.from))[0];
  if (blocked && Date.parse(blocked.from) > Date.now()) return <>{dayName(blocked.from)} is set aside for maintenance.</>;
  return <>What every printer does over the next two weeks, and when it's free.</>;
}
const dayName = (at: string) => new Date(at).toLocaleDateString(undefined, { weekday: "long" });

function Now({ cards, lanes }: { cards: PrinterCard[]; lanes: Lane[] | undefined }) {
  const today = useToday();
  const live = usePrintersLive();
  const job = useCards(live.data, () => undefined);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const todo = today.data?.todo ?? [];
  const jobs = new Map(todo.map((t) => [t.printer.id, job(t)] as const).reverse());
  const first = todo[0]?.printer.id;
  return (
    <ul className={`grid grid-cols-1 gap-3 sm:gap-5 ${cards.length === 1 ? "sm:max-w-[560px]" : "sm:grid-cols-2 xl:grid-cols-3"}`}>
      {cards.map((c) => (
        <li key={c.id} className={`min-w-0 ${jobs.has(c.id) || needsYou(c) ? "max-sm:-order-1" : ""}`}>
          <Column card={c} job={jobs.get(c.id)} first={c.id === first} lane={lanes?.find((l) => l.id === c.id)} now={now} />
        </li>
      ))}
    </ul>
  );
}

const left = (min: number) => (min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m left` : `${min}m left`);
/** What on a printer wants a person: a printer error, a print error, or a pause that waits on someone. */
export function problems(t: Telemetry): string[] {
  const out: string[] = [];
  if (t.stage?.attention && t.stage.code !== 16) out.push(t.stage.label);
  for (const h of t.hms) if (h.severity !== "info") out.push(h.text ?? `Printer error ${h.code}`);
  if (t.printError && (t.state === "FAILED" || t.state === "PAUSE")) out.push(t.printError.text ?? `Print error ${t.printError.code}`);
  return out;
}

/** The big words on a printer: what it's doing, or what it wants from you. */
function words(c: PrinterCard, job: Card | undefined, lane: Lane | undefined): { big: string; line: string; tone: "" | "warn" | "bad" | "off" } {
  const plate = c.outside ?? (c.plate ? `${c.plate.project}, plate ${c.plate.seq}` : null);
  const trouble = c.live?.telemetry && c.live.connected ? problems(c.live.telemetry)[0] : undefined;
  if (c.state === "print") return { big: c.minutesLeft !== null ? left(c.minutesLeft) : "Printing", line: plate ?? `A job ${BRAND.name} didn't send`, tone: "" };
  if (c.state === "heat") return { big: "Getting ready", line: [c.live?.telemetry?.stage?.label, plate].filter(Boolean).join(". ") || "Starting a print", tone: "" };
  if (c.state === "pause") return { big: "Paused", line: trouble ?? plate ?? "Resume it when you're ready", tone: "warn" };
  if (job) return { big: job.now, line: job.under, tone: job.tone === "bad" ? "bad" : "warn" };
  if (c.state === "fail") return { big: "Stopped", line: trouble ?? plate ?? "The last print didn't finish", tone: "bad" };
  if (c.state === "clear") return { big: c.printer.printing?.overdue ? "Should be done" : "Clear the bed", line: plate ? `${plate} is done` : "The last print is done", tone: "warn" };
  if (c.state === "off" && c.printer.down) return { big: "Down for maintenance", line: downText(c.printer.down), tone: "off" };
  if (c.state === "off") return { big: "Offline", line: "Turn it on and it's found by itself", tone: "off" };
  if (lane?.waiting.length) return { big: "Waiting for filament", line: `${lane.waiting[0].project} needs ${lane.waiting[0].filament}`, tone: "off" };
  return { big: "Free", line: c.printer.next.length ? "Its next plate can start any time" : "Nothing is waiting for it", tone: "off" };
}
const TONE = { "": "", warn: "text-status-warn", bad: "text-status-bad", off: "text-fg-secondary" };

function Column({ card: c, job: asked, first, lane, now }: { card: PrinterCard; job: Card | undefined; first: boolean; lane: Lane | undefined; now: number }) {
  const cmd = usePrinterCommand(c.id);
  // Down for maintenance comes first: a plate to check from before has its own line at the top.
  const job = c.state === "off" && c.printer.down ? undefined : asked;
  const w = words(c, job, lane);
  const steer = !cantControl(c.live);
  const running = ["print", "heat", "pause"].includes(c.state);
  const gap = useMemo(() => (lane ? gapsOf(lane, now, now + 14 * 86400_000)[0] : undefined), [lane, now]);
  const plates = lane?.slots.filter((s) => !s.waits) ?? c.printer.next;
  const want = c.printer.access === "owner" ? wanted(plates.slice(0, 3), c.live, !running) : null;
  const trouble = c.live?.connected && c.live.telemetry ? problems(c.live.telemetry) : [];
  const free = gap ? (gap.from - now < 60_000 ? "Free now" : `Free ${clockDay(new Date(gap.from))}`) : null;
  const picture = c.plate ?? (job?.plate && { ...job.plate, hex: job.plate.hex ?? undefined }) ?? (c.outside ? null : plates[0]) ?? null;
  const button: ReactNode = running ? (
    c.state === "pause" && steer ? (
      <button type="button" className="btn-primary max-sm:w-full" disabled={cmd.isPending} onClick={() => cmd.mutate({ kind: "resume" })}>
        <Icon name="play" className="h-4 w-4" />
        Resume
      </button>
    ) : null
  ) : c.state === "off" && c.printer.down && c.printer.access === "owner" ? (
    <BackButton printerId={c.id} blockId={c.printer.down.id} className="btn-ghost max-sm:w-full" />
  ) : job ? (
    <button type="button" className={`${first ? "btn-primary" : "btn-ghost"} max-w-full max-sm:w-full`} onClick={job.act}>
      <Icon name={job.icon} className="h-4 w-4 shrink-0" />
      <span className="truncate">{job.primary}</span>
    </button>
  ) : c.state === "fail" ? (
    <Link to={`/printers/${c.ref}#errors`} className="btn-ghost max-sm:w-full">
      What went wrong
    </Link>
  ) : null;
  return (
    <section className="relative flex h-full flex-col rounded-[28px] bg-surface-raised p-6 max-sm:rounded-3xl max-sm:p-4" aria-label={c.name}>
      <div className="flex items-start justify-between gap-3">
        <h2 className="min-w-0">
          <Link to={`/printers/${c.ref}`} className="block truncate text-base font-semibold hover:underline max-sm:text-sm max-sm:font-medium max-sm:text-fg-secondary">
            {c.name}
          </Link>
          {c.printer.owner && <span className="block truncate text-[13px] text-fg-secondary">{c.printer.owner} shares it with you</span>}
        </h2>
        <span className="shrink-0 pt-0.5 text-[13px] text-fg-muted max-sm:hidden">{c.state === "off" ? (c.printer.down ? "" : "Not connected") : !c.printer.watched ? "Not watched" : ""}</span>
      </div>
      <Link to={`/printers/${c.ref}`} tabIndex={-1} aria-hidden className="block max-sm:absolute max-sm:right-3 max-sm:top-3">
        <PlatePicture plate={picture} bed dim={c.state === "off"} className="h-[200px] w-full !bg-transparent max-sm:h-[84px] max-sm:w-[116px]" />
      </Link>
      <div className="mt-2 max-sm:mt-0.5 max-sm:pr-[118px]">
        <div className={`text-[32px] font-semibold leading-tight tracking-[-0.01em] tabular max-sm:text-2xl ${TONE[w.tone]}`}>{w.big}</div>
        <div className="mt-0.5 line-clamp-2 text-[15px] text-fg-secondary max-sm:text-sm" title={w.line}>
          {w.line}
        </div>
      </div>
      <div className={`mt-4 flex min-h-[38px] items-center max-sm:mt-3 ${!running && !button ? "max-sm:hidden" : ""} ${running && !button ? "max-sm:min-h-0" : ""}`}>
        {running && c.percent !== null && !button ? <Bar value={c.percent} of={100} colour={c.state === "pause" ? "rgb(var(--status-warn))" : undefined} className="h-1.5 w-full" /> : button}
      </div>
      {trouble.length > 0 && w.line !== trouble[0] && (
        <Link to={`/printers/${c.ref}#errors`} className="mt-3 flex items-start gap-2 rounded-xl bg-status-bad/[0.14] px-3 py-2 text-[13px] text-status-bad">
          <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="line-clamp-2">
            {trouble[0]}
            {trouble.length > 1 ? `, and ${trouble.length - 1} more` : ""}
          </span>
        </Link>
      )}
      <div className="mt-6 max-sm:hidden">
        <LoadedRow live={c.live} loaded={lane?.loaded ?? null} want={want} />
      </div>
      {c.printer.focus.length > 0 && (
        <div className="mt-4 max-sm:mt-3">
          <FocusNote focus={c.printer.focus} />
        </div>
      )}
      <div className="mt-3 flex items-end justify-between gap-3 sm:hidden">
        <LoadedRow live={c.live} loaded={lane?.loaded ?? null} want={want} small />
        {free && (
          <span className="ml-auto text-right text-[13px] leading-snug">
            <span className="block text-fg-secondary">Next free</span>
            <span className="font-semibold tabular">{free.replace("Free ", "").replace(/^n/, "N")}</span>
          </span>
        )}
      </div>
      <div className="mt-auto max-sm:hidden">
        {lane && (gap || !c.printer.down) && (
          <Link to="/printers?view=schedule" className="mt-5 flex items-center gap-2 rounded-xl bg-surface-sunken px-3 py-2 text-[13px] hover:bg-surface-control">
            <Icon name="schedule" className="h-4 w-4 text-fg-secondary" />
            <span className="font-semibold tabular">{free ?? "Busy for two weeks"}</span>
            <span className="ml-auto text-fg-secondary">{gap ? (gap.open ? "nothing planned after" : `for ${long(gap.to - gap.from)}`) : ""}</span>
          </Link>
        )}
        {c.printer.pausedFor.length > 0 && <p className="mt-3 text-[13px] text-status-warn">Paused for {c.printer.pausedFor.map((x) => x.name).join(", ")}: those plates skip it.</p>}
        {plates.length > 0 && (
          <ul className="-mx-2 mt-4 min-h-[132px]" aria-label="Next plates">
            {plates.slice(0, 3).map((p, i) => (
              <li key={p.id}>
                <PlateLink plate={p} className="flex items-center gap-3 rounded-xl px-2 py-1 hover:bg-surface-sunken">
                  <PlatePicture plate={p} className="h-9 w-10 rounded-lg !bg-transparent" />
                  <span className="min-w-0 flex-1 truncate text-[15px]">
                    <span className="font-medium">Plate {p.seq}</span>
                    <span className="text-fg-secondary">, {p.project}</span>
                  </span>
                  <span className="shrink-0 text-[13px] text-fg-secondary tabular">{i === 0 && Date.parse(p.start) - now < 10 * 60_000 ? `Next, ${hours(p.hours)}` : clockDay(new Date(p.start))}</span>
                </PlateLink>
              </li>
            ))}
          </ul>
        )}
        {lane && lane.waiting.length > 0 && (
          <Link to="/filament/buy" className="mt-2 block text-[13px] text-status-warn hover:underline">
            {lane.slots.filter((s) => s.waits).length || lane.waiting.length} more once there's {[...new Set(lane.waiting.map((x) => x.filament))].slice(0, 2).join(" and ")}
          </Link>
        )}
      </div>
    </section>
  );
}
