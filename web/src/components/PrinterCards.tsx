import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "react-router-dom";
import type { PendingCheckIn, WorkspacePrinter } from "../lib/api.ts";
import { BRAND } from "../lib/brand.ts";
import { usePrintersLive, type PrinterLive } from "../lib/printers.ts";
import { useWorkspace } from "../lib/workspace.ts";
import { printName } from "../lib/format.ts";
import { Bar, PlatePicture } from "./bits.tsx";
import { useCheckIns } from "./CheckIn.tsx";
import { Icon } from "./icons.tsx";
import { cantControl, usePrinterCommand } from "./printerControls.tsx";
import { clock, Ring } from "./ui.tsx";

/*
 * Every printer in a word, a picture and a bar (PARSEC-T-38.3): the sidebar's cards, the row along the top of Today on a
 * phone, and what opens when you point at one. Amber needs your hands and red has failed; the rest stays grey.
 */

export type CardState = "print" | "heat" | "clear" | "pause" | "fail" | "idle" | "off";
export interface PrinterCard {
  id: number;
  ref: string;
  name: string;
  state: CardState;
  /** "Done 12:02 AM", "Clear bed", "Offline". */
  text: string;
  percent: number | null;
  /** A print on the bed that isn't a plate of a project's: what to call it. */
  outside: string | null;
  /** What's on the bed. */
  plate: { id: number; slug: string; hex?: string; seq: number; project: string; pieces: number; filament?: string } | null;
  finishAt: Date | null;
  minutesLeft: number | null;
  printer: WorkspacePrinter;
  live: PrinterLive | undefined;
}

/** "12:02 AM", with the day when it isn't today. */
export function clockDay(d: Date) {
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400_000);
  const at = clock(d.toISOString());
  if (days === 0) return at;
  return `${days > 0 && days < 7 ? d.toLocaleDateString(undefined, { weekday: "short" }) : d.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${at}`;
}

/** What to call a print no plate stands for: its file's name, or the finished plate it's another copy of. */
export const outsideName = (o: NonNullable<WorkspacePrinter["outside"]>) => (o.plate ? `${o.plate.project}, plate ${o.plate.seq} again` : (o.name ?? "Someone else's print"));

/** Under "Down for maintenance": until when, and the note. */
export const downText = (d: NonNullable<WorkspacePrinter["down"]>) => `${d.to ? `Until ${clockDay(new Date(d.to))}` : "Until it's back"}.${d.note ? ` ${d.note}` : ""}`;

export function cardOf(printer: WorkspacePrinter, live: PrinterLive | undefined, pending: PendingCheckIn[] = []): PrinterCard {
  const base = { id: printer.id, ref: printer.ref, name: printer.name, printer, live };
  const out = printer.outside;
  const waiting = pending.find((p) => p.printerId === printer.id);
  const done = waiting && { id: waiting.id, slug: waiting.slug, seq: waiting.seq, project: waiting.project, pieces: waiting.pieces };
  const on = printer.printing;
  const card = (state: CardState, text: string, more: Partial<PrinterCard> = {}): PrinterCard => ({ ...base, state, text, percent: null, outside: null, plate: on, finishAt: null, minutesLeft: null, ...more });
  const t = live?.watched && live.connected ? live.telemetry : null;
  // Nothing is planned on it, and nobody minds that it's off; unless it's printing something after all.
  if (printer.down && !on && !(t && ["RUNNING", "PREPARE", "PAUSE"].includes(t.state ?? ""))) return card("off", "Down for maintenance");
  if (printer.watched && live && (!live.connected || !live.watched)) return card("off", "Offline");
  const percent = t?.job.percent ?? (on?.progress != null ? Math.round(on.progress * 100) : null);
  const left = t ? t.job.remainingMin : null;
  const finishAt = left !== null ? new Date(new Date(live!.updatedAt ?? Date.now()).getTime() + left * 60_000) : on?.finishAt ? new Date(on.finishAt) : null;
  // Started somewhere else: the printer says so before the plan does.
  const outside = on ? null : out ? outsideName(out) : t?.job.name ? printName(t.job.name) : null;
  const going = { outside, plate: on ?? (out?.plate?.slug ? out.plate : null), percent, finishAt, minutesLeft: left ?? (finishAt ? Math.max(0, Math.round((finishAt.getTime() - Date.now()) / 60_000)) : null) };
  switch (t?.state) {
    case "RUNNING":
      return card("print", finishAt ? `Done ${clockDay(finishAt)}` : `${percent ?? 0}%`, going);
    case "PREPARE":
    case "SLICING":
    case "INIT":
      return card("heat", "Getting ready", { ...going, percent: percent ?? 0 });
    case "PAUSE":
      return card("pause", `Paused${percent !== null ? `, ${percent}%` : ""}`, going);
    case "FAILED":
      return card("fail", `Stopped${percent !== null ? `, ${percent}%` : ""}`, going);
    case "FINISH":
      return card("clear", "Clear bed", { plate: done ?? on, outside: done || on ? null : outside });
  }
  // From the plan: a printer nobody watches, or one that reports nothing in particular.
  if (on && on.overdue) return card("clear", "Should be done", going);
  if (on) return card("print", finishAt ? `Done ${clockDay(finishAt)}` : "Printing", going);
  if (done) return card("clear", "Clear bed", { plate: done });
  return card("idle", "Free");
}

const NEEDS: CardState[] = ["fail", "clear", "pause"];
export const needsYou = (c: Pick<PrinterCard, "state">) => NEEDS.includes(c.state);

/** Your printers' cards, in your own order; the ones that need you come first once there are more than fit. */
export function usePrinterCards(enabled = true): PrinterCard[] | undefined {
  const ws = useWorkspace(enabled);
  const live = usePrintersLive(enabled);
  const { pending } = useCheckIns();
  return useMemo(() => ws.data?.printers.map((p) => cardOf(p, live.data?.find((l) => l.id === p.id), pending)), [ws.data, live.data, pending]);
}

const TEXT: Record<CardState, string> = { print: "text-fg-secondary", heat: "text-fg-secondary", clear: "font-semibold text-status-warn", pause: "font-semibold text-status-warn", fail: "font-semibold text-status-bad", idle: "text-fg-muted", off: "text-fg-muted" };
const BAR: Record<CardState, string> = { print: "rgb(var(--status-good))", heat: "rgb(var(--status-good))", clear: "rgb(var(--status-warn))", pause: "rgb(var(--status-warn))", fail: "rgb(var(--status-bad))", idle: "transparent", off: "transparent" };
const hasBar = (c: PrinterCard) => c.percent !== null && ["print", "heat", "pause", "fail"].includes(c.state);

const FOLD_KEY = "parsec.sidebar.printers";
const MOST = 4;

/** The sidebar's panel: up to four cards, then rings; or, folded, a line each. */
export function PrintersPanel({ cards, canAdd }: { cards: PrinterCard[]; canAdd: boolean }) {
  const { pathname } = useLocation();
  // A short window starts folded, so the links above never have to scroll.
  const [folded, setFolded] = useState(() => {
    try {
      const v = localStorage.getItem(FOLD_KEY);
      if (v) return v === "1";
    } catch {
      // A private window: by height.
    }
    return window.innerHeight < 720;
  });
  const fold = () =>
    setFolded((f) => {
      try {
        localStorage.setItem(FOLD_KEY, f ? "0" : "1");
      } catch {
        // The choice lasts until reload.
      }
      return !f;
    });
  const many = cards.length > MOST;
  const sorted = many ? [...cards].sort((a, b) => Number(needsYou(b)) - Number(needsYou(a)) || (a.finishAt?.getTime() ?? Infinity) - (b.finishAt?.getTime() ?? Infinity)) : cards;
  const shown = sorted.slice(0, folded ? 8 : MOST);
  const rest = sorted.slice(shown.length);
  const here = pathname === "/printers";
  return (
    <section className="rounded-[18px] bg-surface-raised p-1.5" aria-label="Printers">
      <div className="flex items-center justify-between py-1 pl-2 pr-1">
        <Link to="/printers" className={`flex items-center gap-1 text-xs font-semibold ${here ? "text-fg" : "text-fg-secondary hover:text-fg"}`} aria-current={here ? "page" : undefined}>
          {many ? `${cards.length} printers` : "Printers"}
          <Icon name="chevron" className="h-3.5 w-3.5" weight={2.2} />
        </Link>
        {cards.length > 0 && (
          <button type="button" className="grid h-7 w-7 place-items-center rounded-lg text-fg-muted hover:bg-surface-control hover:text-fg" onClick={fold} aria-label={folded ? "Show printer pictures" : "Show printers as one line each"} title={folded ? "Unfold" : "Fold"}>
            <Icon name={folded ? "unfold" : "fold"} className="h-3.5 w-3.5" weight={2} />
          </button>
        )}
      </div>
      {cards.length === 0 && canAdd && (
        <Link to="/printers/new" className="flex items-center gap-2 rounded-xl px-2 py-2 text-[13px] text-fg-secondary hover:bg-surface-control hover:text-fg">
          <Icon name="plus" className="h-4 w-4" />
          Add a printer
        </Link>
      )}
      <ul>
        {shown.map((c) => (
          <li key={c.id}>
            <Pointed card={c}>{folded ? <LineCard card={c} /> : <LiveCard card={c} on={pathname === `/printers/${c.ref}`} />}</Pointed>
          </li>
        ))}
      </ul>
      {rest.length > 0 && (
        <Link to="/printers" className="block space-y-1.5 px-2 pb-2 pt-1.5" title={rest.map((c) => `${c.name}: ${c.text}`).join("\n")}>
          <span className="flex flex-wrap gap-1.5">
            {rest.slice(0, 16).map((c) => (
              <Ring key={c.id} value={needsYou(c) ? 100 : (c.percent ?? 0)} size={16} width={2.5} colour={BAR[c.state]} />
            ))}
          </span>
          <span className="block text-xs text-fg-secondary">{rest.length} more</span>
        </Link>
      )}
    </section>
  );
}

function LiveCard({ card: c, on }: { card: PrinterCard; on?: boolean }) {
  return (
    <Link to={`/printers/${c.ref}`} aria-current={on ? "page" : undefined} className={`flex items-center gap-3 rounded-xl p-2 transition ${on ? "bg-surface-control" : "hover:bg-surface-sunken"}`}>
      <PlatePicture plate={c.plate} dim={c.state === "off"} />
      <span className="min-w-0 flex-1 space-y-[3px]">
        <span className={`block truncate text-[13px] font-semibold leading-tight ${c.state === "off" ? "text-fg-secondary" : ""}`}>{c.name}</span>
        <span className={`block truncate text-xs leading-tight tabular ${TEXT[c.state]}`}>{c.text}</span>
        {hasBar(c) && <Bar value={c.percent!} of={100} colour={BAR[c.state]} className="!mt-1.5 h-[3px]" />}
      </span>
    </Link>
  );
}

function LineCard({ card: c }: { card: PrinterCard }) {
  return (
    <Link to={`/printers/${c.ref}`} className="flex h-[30px] items-center gap-2.5 rounded-lg px-2 hover:bg-surface-sunken">
      <Ring value={needsYou(c) ? 100 : (c.percent ?? 0)} size={16} width={2.5} colour={BAR[c.state]} />
      <span className={`min-w-0 flex-1 truncate text-[13px] font-medium ${c.state === "off" ? "text-fg-muted" : ""}`}>{c.name}</span>
      <span className={`shrink-0 text-xs tabular ${TEXT[c.state]}`}>{c.text.replace(/^Done /, "")}</span>
    </Link>
  );
}

/** The narrow sidebar: a picture and its bar. */
export function RailCards({ cards }: { cards: PrinterCard[] }) {
  return (
    <ul className="flex flex-col items-center gap-3">
      {cards.slice(0, 6).map((c) => (
        <li key={c.id}>
          <Pointed card={c}>
            <Link to={`/printers/${c.ref}`} aria-label={`${c.name}: ${c.text}`} className="block space-y-1.5">
              <PlatePicture plate={c.plate} dim={c.state === "off"} />
              {(hasBar(c) || needsYou(c)) && <Bar value={needsYou(c) ? 100 : c.percent!} of={100} colour={BAR[c.state]} className="h-1" />}
            </Link>
          </Pointed>
        </li>
      ))}
    </ul>
  );
}

/** Along the top of Today on a phone. */
export function CardStrip({ cards }: { cards: PrinterCard[] }) {
  if (!cards.length) return null;
  const sorted = [...cards].sort((a, b) => Number(needsYou(b)) - Number(needsYou(a)));
  return (
    <ul className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {sorted.map((c) => (
        <li key={c.id} className="shrink-0">
          <Link to={`/printers/${c.ref}`} className="flex items-center gap-2.5 rounded-2xl bg-surface-raised p-2 pr-3.5">
            <PlatePicture plate={c.plate} dim={c.state === "off"} className="h-10 w-10 rounded-[10px]" />
            <span>
              <span className="block text-[13px] font-semibold leading-tight">{c.name}</span>
              <span className={`block text-xs tabular ${TEXT[c.state]}`}>{c.text}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

const WORD: Record<CardState, [string, string]> = {
  print: ["Printing", "text-status-good"],
  heat: ["Getting ready", "text-status-good"],
  clear: ["Clear bed", "text-status-warn"],
  pause: ["Paused", "text-status-warn"],
  fail: ["Stopped", "text-status-bad"],
  idle: ["Free", "text-fg-secondary"],
  off: ["Offline", "text-fg-muted"],
};

/** Point at a card for a bigger picture and the button that matters most. The keyboard goes to the printer's page. */
function Pointed({ card, children }: { card: PrinterCard; children: React.ReactNode }) {
  const at = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { pathname } = useLocation();
  const open = () => {
    clearTimeout(timer.current);
    if (pos || !matchMedia("(hover: hover)").matches) return;
    timer.current = setTimeout(() => {
      const r = at.current?.getBoundingClientRect();
      if (r) setPos({ left: r.right + 14, top: Math.max(12, Math.min(r.top - 40, innerHeight - 380)) });
    }, 350);
  };
  const close = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setPos(null), 160);
  };
  useEffect(() => {
    clearTimeout(timer.current);
    setPos(null);
  }, [pathname]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <div ref={at} onMouseEnter={open} onMouseLeave={close}>
      {children}
      {pos &&
        createPortal(
          <div className="fixed z-50 w-80 rounded-3xl border border-edge bg-surface-sunken p-[18px] shadow-2xl" style={pos} onMouseEnter={() => clearTimeout(timer.current)} onMouseLeave={close}>
            <Closer card={card} />
          </div>,
          document.body,
        )}
    </div>
  );
}

function Closer({ card: c }: { card: PrinterCard }) {
  const cmd = usePrinterCommand(c.id);
  const next = c.printer.next[0];
  const t = c.live?.telemetry;
  const [word, tone] = c.state === "off" && c.printer.down ? ["Down", WORD.off[1]] : WORD[c.state];
  const steer = !cantControl(c.live);
  return (
    <div className="space-y-3.5">
      <PlatePicture plate={c.plate ?? (c.outside ? null : next)} bed className="h-32 w-full rounded-2xl" dim={c.state === "off"} />
      <div className="flex items-center justify-between gap-3">
        <span className="truncate text-base font-semibold">{c.name}</span>
        <span className={`shrink-0 text-[13px] font-semibold ${tone}`}>{word}</span>
      </div>
      {c.plate || c.outside ? (
        <div>
          <div className="line-clamp-2 break-words text-sm font-medium">{c.outside ?? `${c.plate!.project}, plate ${c.plate!.seq}`}</div>
          <div className="text-[13px] text-fg-secondary">
            {c.state === "clear" && next ? `Next: ${next.project}, plate ${next.seq}, in ${next.filament}` : [c.plate?.filament ?? (c.outside ? `Not from ${BRAND.name}` : null), t?.job.layer && t.job.layers ? `layer ${t.job.layer} of ${t.job.layers}` : null].filter(Boolean).join(", ")}
          </div>
        </div>
      ) : (
        <div className="text-[13px] text-fg-secondary">{next ? `Next: ${next.project}, plate ${next.seq}, in ${next.filament}` : c.state === "off" ? (c.printer.down ? downText(c.printer.down) : "Turn it on and it's found by itself.") : "Nothing is waiting for it."}</div>
      )}
      {hasBar(c) && (
        <div className="space-y-1.5">
          <Bar value={c.percent!} of={100} colour={BAR[c.state]} className="h-[5px]" />
          <div className="flex justify-between text-[13px] text-fg-secondary tabular">
            <span>{c.minutesLeft !== null ? `${c.minutesLeft >= 60 ? `${Math.floor(c.minutesLeft / 60)}h ` : ""}${c.minutesLeft % 60}m left` : `${c.percent}%`}</span>
            {c.finishAt && <span>Done {clockDay(c.finishAt)}</span>}
          </div>
        </div>
      )}
      <div className="flex items-center gap-1">
        {(c.state === "clear" && (next || !c.outside)) || (c.state === "idle" && next) ? (
          <Link to="/" className="btn-white">
            {c.state === "clear" ? "Clear it" : "Start the next plate"}
          </Link>
        ) : c.state === "fail" ? (
          <Link to={`/printers/${c.ref}#errors`} className="btn-white">
            What went wrong
          </Link>
        ) : c.state === "pause" && steer ? (
          <button className="btn-ghost" disabled={cmd.isPending} onClick={() => cmd.mutate({ kind: "resume" })}>
            <Icon name="play" className="h-4 w-4" />
            Resume
          </button>
        ) : c.state === "print" && steer ? (
          <button className="btn-ghost" disabled={cmd.isPending} onClick={() => cmd.mutate({ kind: "pause" })}>
            <Icon name="pause" className="h-4 w-4" />
            Pause
          </button>
        ) : null}
        <Link to={`/printers/${c.ref}`} className="btn-quiet">
          Open
        </Link>
      </div>
    </div>
  );
}
