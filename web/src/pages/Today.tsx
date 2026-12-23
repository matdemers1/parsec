import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Loading, PlatePicture } from "../components/bits.tsx";
import { useFlow } from "../components/CheckIn.tsx";
import { Icon, type IconName } from "../components/Layout.tsx";
import { CardStrip, usePrinterCards } from "../components/PrinterCards.tsx";
import { Spool } from "../components/Spool.tsx";
import { dayMonth, Pill, type Tone } from "../components/ui.tsx";
import { api, type Attention } from "../lib/api.ts";
import { BRAND } from "../lib/brand.ts";
import { hours, kg, pieces } from "../lib/format.ts";
import { usePrintersLive, type PrinterLive } from "../lib/printers.ts";
import { useSession } from "../lib/session.tsx";
import { atWhen, byWhen, loadOf, soft, useToday, type Load, type PlanDay, type PlanEvent, type PlanJob, type PlanVisit, type Today as TodayData, type TodayTask, type Trip } from "../lib/today.ts";
import { useToast } from "../lib/toast.tsx";
import { useWorkspace } from "../lib/workspace.ts";

/**
 * Today (PARSEC-P-39): one job at a time in the big card, then the visits to the printers over the next days, what to
 * have on the shelf by when, and a trip worth saving.
 */

const clock = (at: string | Date) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());

// ---------- not now ----------

const LATER_KEY = "parsec.today.later";
const HOUR = 3600_000;
type Later = Record<string, number>;
const readLater = (): Later => {
  try {
    const v = JSON.parse(localStorage.getItem(LATER_KEY) ?? "{}") as Later;
    return Object.fromEntries(Object.entries(v).filter(([, until]) => typeof until === "number" && until > Date.now()));
  } catch {
    return {};
  }
};

// ---------- what a job says ----------

interface Step {
  title: ReactNode;
  sub?: ReactNode;
  done?: boolean;
}
interface Card {
  pill: string;
  tone: Tone;
  title: string;
  /** For a phone, under the title instead of the steps. */
  line: string;
  steps: Step[];
  icon: IconName;
  primary: string;
  act: () => void;
  others: { label: string; act: () => void; ghost?: boolean }[];
  plate: { id: number; slug: string; hex?: string | null; project: string; seq: number } | null;
  hex: string;
  /** In a line, for "Then …" and the bar that stays when you scroll. */
  short: string;
  about: string;
}

const spoolStep = (l: Load, slots: number): Step => {
  if (l.state === "in") return { title: slots > 1 ? "Every colour is already loaded" : "It's already loaded", sub: `${l.where}${l.grams !== null ? `, ${l.grams} g left` : ""}`, done: true };
  if (l.state === "guess" && l.same) return { title: "Its spool should still be in", sub: "The last plate here used it", done: true };
  return { title: `Load ${soft(l.name)}`, sub: l.state === "swap" ? (l.instead ? `${l.instead} is in ${l.where} now` : "It isn't in the printer") : "The last plate here used another spool" };
};

/** Marks a plate, answers the watcher's question, and refreshes everything that shows it. */
function useMark() {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ slug, id, what }: { slug: string; id: number; what: "start" | "done" | "failed" | "dismiss"; say: string }) => api<{ eventId?: number }>(`/api/p/${slug}/plates/${id}/${what}`, { method: "POST" }),
    onSuccess: (r, { slug, say }) =>
      toast(
        {
          text: say,
          tone: "good",
          ...(r.eventId
            ? {
                action: {
                  label: "Undo",
                  run: async () => {
                    await api(`/api/p/${slug}/events/${r.eventId}/undo`, { method: "POST" }).catch((e: Error) => toast({ text: e.message, tone: "bad" }));
                    void qc.invalidateQueries();
                  },
                },
              }
            : {}),
        },
        20_000,
      ),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
    onSettled: () => qc.invalidateQueries(),
  });
}

function useCards(live: PrinterLive[] | undefined, snooze: (id: string) => void): (t: TodayTask) => Card {
  const flow = useFlow();
  const mark = useMark();
  return (t) => {
    const name = t.printer.name;
    const no = { label: "Not now", act: () => snooze(t.id) };
    if (t.kind === "ask" && t.off) {
      const o = t.off;
      return {
        pill: `${name} stopped early`,
        tone: "bad",
        title: `Did plate ${o.seq} fail?`,
        line: `${o.project}, ${pieces(o.pieces)}. The print stopped before it finished.`,
        steps: [{ title: "The print stopped before it finished", sub: `${o.project}, ${pieces(o.pieces)}` }, { title: "If it failed, it goes back to the front of the line", sub: "Its filament goes back on the shelf's count" }],
        icon: "close",
        primary: "Yes, it failed",
        act: () => mark.mutate({ slug: o.slug, id: o.id, what: "failed", say: `Plate ${o.seq} is back at the front of the line.` }),
        others: [{ label: "No, it's fine", act: () => mark.mutate({ slug: o.slug, id: o.id, what: "dismiss", say: "Good. Nothing changed." }), ghost: true }, no],
        plate: o,
        hex: o.hex ?? "#888888",
        short: `Did plate ${o.seq} on ${name} fail?`,
        about: `${o.project}, it stopped early`,
      };
    }
    if (t.kind === "mark" && t.off) {
      const o = t.off;
      return {
        pill: `${name} should be done`,
        tone: "warn",
        title: `Is plate ${o.seq} finished?`,
        line: `${o.project}, ${pieces(o.pieces)}. ${BRAND.name} can't see this printer, so say so here.`,
        steps: [{ title: `Look at ${name}`, sub: `${o.project}, ${pieces(o.pieces)}` }, { title: "Say how it went", sub: `${BRAND.name} isn't watching this printer` }],
        icon: "check",
        primary: "It's finished",
        act: () => mark.mutate({ slug: o.slug, id: o.id, what: "done", say: `Plate ${o.seq} is done.` }),
        others: [{ label: "It failed", act: () => mark.mutate({ slug: o.slug, id: o.id, what: "failed", say: `Plate ${o.seq} is back at the front of the line.` }), ghost: true }, { ...no, label: "Still printing" }],
        plate: o,
        hex: o.hex ?? "#888888",
        short: `Is plate ${o.seq} on ${name} finished?`,
        about: o.project,
      };
    }
    const checks = flow.pending.filter((p) => t.checks.includes(p.id)).map((p) => ({ id: p.id, slug: p.slug, seq: p.seq, project: p.project, printer: p.printerName, pieces: p.pieces, doneAt: p.doneAt }));
    if (t.kind === "check" || !t.next) {
      const o = t.off!;
      const n = t.checks.length;
      return {
        pill: `Off ${name}`,
        tone: "warn",
        title: n > 1 ? `Check ${n} plates from ${name}` : `Check plate ${o.seq}`,
        line: n > 1 ? "Did every piece come out right?" : `${o.project}, ${pieces(o.pieces)}. Did every piece come out right?`,
        steps: [{ title: n > 1 ? `${n} plates came off the bed` : "Look over the pieces", sub: n > 1 ? "Newest first" : `${o.project}, ${pieces(o.pieces)}` }, { title: "Say if something failed", sub: "It prints again by itself" }],
        icon: "check",
        primary: n > 1 ? `Check the ${n} plates` : "Check it",
        act: () => flow.check(checks, null),
        others: [no],
        plate: o,
        hex: "#9a9a9a",
        short: n > 1 ? `Check ${n} plates from ${name}` : `Check plate ${o.seq} from ${name}`,
        about: o.project,
      };
    }
    const p = t.next;
    const next = { printer: t.printer, plate: p };
    const l = loadOf(p, live?.find((x) => x.id === t.printer.id));
    const load = l.state === "swap" || (l.state === "guess" && !l.same) ? soft(l.name) : null;
    const spool = spoolStep(l, p.slots?.length ?? 1);
    if (l.state === "in" && (p.slots?.length ?? 1) === 1) spool.title = `${p.filament} is already loaded`;
    if (l.state === "guess" && l.same) spool.title = `${p.filament} should still be in`;
    const done = `${hours(p.hours)}, done ${atWhen(new Date(Date.now() + p.hours * HOUR))}`;
    const app = flow.starts(t.printer.id);
    const started = { label: "It's already printing", act: () => mark.mutate({ slug: p.slug, id: p.id, what: "start", say: `Plate ${p.seq} is printing on ${name}.` }) };
    if (t.taken)
      return {
        pill: `${name}, now`,
        tone: "warn",
        title: `Now print plate ${p.seq} from Bambu Studio`,
        line: `Open the file, check it and print it on ${name}.`,
        steps: [
          { title: load ? `The bed is clear. Load ${load}` : "The bed is clear", sub: load ? spool.sub : `${p.filament} is loaded`, done: !load },
          { title: "Open the file and check it", sub: `Plate ${p.seq}, ${p.project}` },
          { title: `Print it on ${name}`, sub: t.printer.watched ? `${hours(p.hours)}. ${BRAND.name} sees it start, and this card goes away` : `${hours(p.hours)}. Then say so here` },
        ],
        icon: t.printer.watched ? "download" : "check",
        primary: t.printer.watched ? "Download it again" : "It's printing",
        act: t.printer.watched ? () => flow.go(next, { from: "studio" }) : started.act,
        others: t.printer.watched ? [started] : [{ label: "Download it again", act: () => flow.go(next, { from: "studio" }) }],
        plate: p,
        hex: p.hex,
        short: `Print plate ${p.seq} from Bambu Studio`,
        about: `${p.project}, on ${name}`,
      };
    const first = t.off ? "Clear the bed, then " : load ? `Load ${load}, then ` : "";
    return {
      pill: `${name}, now`,
      tone: "warn",
      title: cap(`${first}start plate ${p.seq}`),
      line: `${load ? `Load ${load}.` : l.state === "in" ? `${p.filament} is already loaded.` : ""} Done ${atWhen(new Date(Date.now() + p.hours * HOUR))}.`.trim(),
      steps: [
        ...(t.off ? [{ title: checks.length ? (checks.length > 1 ? `Lift off ${checks.length} plates and check them` : `Lift off plate ${t.off.seq} and check it`) : "Lift off the last plate", sub: `${t.off.project}, ${pieces(t.off.pieces)}` }] : []),
        spool,
        app ? { title: `Start plate ${p.seq}`, sub: done } : { title: `Get plate ${p.seq} and print it`, sub: `From Bambu Studio, ${hours(p.hours)}` },
      ],
      icon: app ? "play" : "download",
      primary: t.off ? (app ? `It's clear, start plate ${p.seq}` : "It's clear, get the 3MF") : app ? `Start plate ${p.seq}` : "Get the 3MF",
      act: () => (checks.length ? flow.check(checks, next) : flow.go(next, { bedClear: false })),
      others: [no],
      plate: p,
      hex: p.hex,
      short: t.off ? `Clear ${name}, then start plate ${p.seq}` : load ? `Load ${load} in ${name} and start plate ${p.seq}` : `Start plate ${p.seq} on ${name}`,
      about: `${p.project}, ${hours(p.hours)}`,
    };
  };
}

// ---------- the page ----------

const partOfDay = (h: number) => (h < 5 ? "night" : h < 12 ? "morning" : h < 17 ? "afternoon" : h < 22 ? "evening" : "night");

export function Today() {
  const q = useToday();
  const live = usePrintersLive();
  const ws = useWorkspace();
  const cards = usePrinterCards();
  const { session, can } = useSession();
  const [later, setLater] = useState(readLater);
  const [front, setFront] = useState<string | null>(null);
  const hero = useRef<HTMLElement>(null);
  const [gone, setGone] = useState(false);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 20_000);
    return () => clearInterval(t);
  }, []);
  const snooze = (id: string) => {
    const v = { ...readLater(), [id]: Date.now() + HOUR };
    try {
      localStorage.setItem(LATER_KEY, JSON.stringify(v));
    } catch {
      // A private window: it holds until reload.
    }
    setLater(v);
    if (front === id) setFront(null);
  };
  const { todo, put } = useMemo(() => {
    const all = q.data?.todo ?? [];
    const on = all.filter((t) => !((later[t.id] ?? 0) > now.getTime()));
    return { todo: [...on].sort((a, b) => Number(b.id === front) - Number(a.id === front)), put: all.length - on.length };
  }, [q.data, later, front, now]);
  const card = useCards(live.data, snooze);
  const has = !!q.data;
  // Scrolled past the big card: its button stays in a bar at the top.
  useEffect(() => {
    if (!hero.current) return;
    const o = new IntersectionObserver(([e]) => setGone(!e.isIntersecting && e.boundingClientRect.top < 0), { threshold: 0.12 });
    o.observe(hero.current);
    return () => o.disconnect();
  }, [has]);
  if (!q.data) return <Loading q={q} what="your day" />;
  const d = q.data;
  const top = todo[0] ? card(todo[0]) : null;
  const free = d.next ? atWhen(d.next.at, now) : null;
  const other = (ws.data?.attention ?? []).filter((a) => ["paused", "late", "too_big", "empty"].includes(a.kind));
  const started = d.printers > 0 && d.projects > 0;
  return (
    <div>
      <h1 className="sr-only">Today</h1>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-0.5">
        <div className="text-[17px] text-fg-secondary">
          {now.toLocaleDateString(undefined, { weekday: "long" })} {partOfDay(now.getHours())}, {clock(now)}
        </div>
        <div className="text-[15px] text-fg-secondary">
          {todo.length > 0 ? (
            <>
              <b className="font-semibold text-fg">{todo.length === 1 ? "1 thing now" : `${todo.length} things now`}</b>
              {free ? `, then free until ${free}` : d.printers ? ", then nothing planned" : ""}
            </>
          ) : d.printing > 0 ? (
            `${d.printing} printing`
          ) : null}
        </div>
      </div>
      {cards && cards.length > 0 && (
        <div className="mb-3 lg:hidden">
          <CardStrip cards={cards} />
        </div>
      )}
      {top && gone && <SlimBar card={top} />}
      <section ref={hero} aria-label="Now">
        {top ? <Hero card={top} n={todo.length} /> : started ? <Calm d={d} free={free} put={put} onShow={() => (localStorage.removeItem(LATER_KEY), setLater({}))} /> : <FirstRun printers={d.printers > 0} canPrinter={can("printers.manage")} canProject={!!session?.canCreateProjects} />}
      </section>
      {todo.length > 1 && (
        <ul className="mt-3 space-y-2">
          {todo.slice(1).map((t, i) => {
            const c = card(t);
            return (
              <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[20px] bg-surface-raised p-3.5 pr-4">
                <PlatePicture plate={c.plate} className="h-[52px] w-[52px] rounded-xl" />
                <div className="min-w-0 flex-1 basis-52">
                  <div className="text-[15px] font-semibold">
                    {i === 0 ? "Then " : ""}
                    {i === 0 ? c.short.replace(/^./, (x) => x.toLowerCase()) : c.short}
                  </div>
                  <div className="text-sm text-fg-secondary">
                    {c.about}
                    {i === todo.length - 2 && free ? `. After that you're free until ${free}` : ""}
                  </div>
                </div>
                <button type="button" className="btn-ghost" onClick={() => (setFront(t.id), hero.current?.scrollIntoView({ behavior: "smooth", block: "center" }))}>
                  Do this one first
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {put > 0 && top && (
        <button type="button" className="btn-quiet btn-sm mt-2" onClick={() => (localStorage.removeItem(LATER_KEY), setLater({}))}>
          {put} put off. Show {put === 1 ? "it" : "them"}
        </button>
      )}
      {started && (
        <div className="mt-10 grid items-start gap-x-7 gap-y-10 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-y-7">
          <div className="space-y-10">
            {d.days.map((day) => (
              <Day key={day.date} day={day} data={d} now={now} empty={!todo.length && !d.printing} />
            ))}
            <div className="flex justify-center lg:pl-[130px]">
              <Link to="/printers?view=schedule" className="btn-quiet">
                See the whole week on Printers
                <Icon name="right" className="h-4 w-4" />
              </Link>
            </div>
          </div>
          <aside className="space-y-4 max-lg:order-first">
            {d.buy.length > 0 && <Ready buy={d.buy} now={now} />}
            {d.trip && <SaveTrip trip={d.trip} />}
            {d.held.map((h) => (
              <Held key={h.id} h={h} />
            ))}
            {other.length > 0 && <Worth items={other} />}
          </aside>
        </div>
      )}
      {!started && other.length > 0 && (
        <div className="mt-8 max-w-md">
          <Worth items={other} />
        </div>
      )}
    </div>
  );
}

const glow = (hex: string, a = "42") => ({ background: `radial-gradient(circle at 52% 52%, ${hex}${a}, transparent 60%)` });

function Hero({ card: c, n }: { card: Card; n: number }) {
  return (
    <div className="grid overflow-hidden rounded-[28px] bg-surface-raised lg:min-h-[470px] lg:grid-cols-[minmax(0,540px)_minmax(0,1fr)]">
      <div className="flex flex-col px-5 pb-5 pt-2 lg:py-9 lg:pl-10 lg:pr-0 max-lg:order-2">
        <div className="flex items-center gap-2.5">
          <Pill tone={c.tone} dot>
            {c.pill}
          </Pill>
          {n > 1 && <span className="text-[13px] text-fg-muted">1 of {n}</span>}
        </div>
        <h2 className="mt-3 text-[28px] font-semibold leading-[1.08] tracking-[-0.022em] lg:mt-4 lg:text-[46px]">{c.title}</h2>
        <p className="mt-2.5 text-sm text-fg-secondary lg:hidden">{c.line}</p>
        <ol className="mt-5 space-y-3.5 max-lg:hidden">
          {c.steps.map((s, i) => (
            <li key={i} className="flex items-center gap-3.5">
              <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[13px] font-bold ${s.done ? "bg-status-good/[0.16] text-status-good" : "bg-surface-control"}`}>{s.done ? <Icon name="check" className="h-4 w-4" /> : i + 1}</span>
              <span className="min-w-0">
                <span className={`block text-base font-semibold leading-snug ${s.done ? "text-fg-secondary" : ""}`}>{s.title}</span>
                {s.sub && <span className="block text-sm text-fg-muted">{s.sub}</span>}
              </span>
            </li>
          ))}
        </ol>
        <div className="mt-auto flex flex-wrap items-center gap-2.5 pt-5 lg:pt-7">
          <button type="button" className="btn-primary btn-lg max-lg:w-full" onClick={c.act}>
            <Icon name={c.icon} className="h-5 w-5" />
            {c.primary}
          </button>
          {c.others.map((o) => (
            <button key={o.label} type="button" className={`${o.ghost ? "btn-ghost" : "btn-quiet"} btn-lg max-lg:flex-1`} onClick={o.act}>
              {o.label}
            </button>
          ))}
        </div>
      </div>
      <div className="grid place-items-center px-4 max-lg:order-1 max-lg:h-52" style={glow(c.hex)}>
        {c.plate && (
          <Link to={`/p/${c.plate.slug}/plates/${c.plate.id}`} aria-label={`Plate ${c.plate.seq} of ${c.plate.project}`} className="block h-full w-full max-lg:max-w-[290px]">
            <PlatePicture plate={c.plate} bed className="h-full w-full !bg-transparent" />
          </Link>
        )}
      </div>
    </div>
  );
}

/** The big card's button once you've scrolled past it. */
function SlimBar({ card: c }: { card: Card }) {
  return (
    <div className="sticky top-2 z-20 h-0 lg:top-3">
      <div className="flex items-center gap-3.5 rounded-[18px] bg-surface-control p-2.5 pr-3 shadow-2xl">
        <PlatePicture plate={c.plate} className="h-11 w-11 rounded-xl" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-semibold">{c.short}</div>
          <div className={`text-[13px] ${c.tone === "bad" ? "text-status-bad" : "text-status-warn"}`}>Waiting for you now</div>
        </div>
        <button type="button" className="btn-primary" onClick={c.act}>
          <Icon name={c.icon} className="h-4 w-4" />
          <span className="max-sm:hidden">{c.primary}</span>
          <span className="sm:hidden">{c.icon === "check" ? "Check" : c.icon === "download" ? "3MF" : c.icon === "play" ? "Start" : "Answer"}</span>
        </button>
      </div>
    </div>
  );
}

function Calm({ d, free, put, onShow }: { d: TodayData; free: string | null; put: number; onShow: () => void }) {
  const j = d.next?.jobs[0];
  return (
    <div className="grid overflow-hidden rounded-[28px] bg-surface-raised lg:min-h-[360px] lg:grid-cols-[minmax(0,560px)_minmax(0,1fr)]">
      <div className="flex flex-col justify-center gap-3.5 p-6 lg:p-10 max-lg:order-2">
        <div>{d.printing ? <Pill tone="good" dot>{d.printing === d.printers ? "Everything's running" : `${d.printing} printing`}</Pill> : <Pill tone="muted" dot>Nothing is printing</Pill>}</div>
        <h2 className="text-[34px] font-semibold leading-[1.05] tracking-[-0.022em] lg:text-[50px]">{free ? `You're free until ${free}` : "Nothing needs you"}</h2>
        <p className="max-w-md text-base leading-relaxed text-fg-secondary">
          {j ? `Next is ${j.printer}: ${lowerFirst(jobText(j, true))}.` : d.printing ? "Nothing is planned after what's printing." : "Every plate that can print is done."} {d.printing > 0 && "You'll hear if anything stops."}
        </p>
        {put > 0 && (
          <div>
            <button type="button" className="btn-ghost" onClick={onShow}>
              {put === 1 ? "Show what you put off" : `Show the ${put} you put off`}
            </button>
          </div>
        )}
      </div>
      <div className="grid place-items-center px-6 max-lg:h-44" style={glow(j?.plate.hex ?? "#2dd4bf", "30")}>
        {j ? <PlatePicture plate={j.plate} bed className="h-full w-full !bg-transparent" dim /> : <Icon name="coffee" className="h-24 w-24 text-accent-teal/70" />}
      </div>
    </div>
  );
}

function FirstRun({ printers, canPrinter, canProject }: { printers: boolean; canPrinter: boolean; canProject: boolean }) {
  const need = !printers && canPrinter;
  return (
    <div className="rounded-[28px] bg-surface-raised p-6 lg:p-10">
      <h2 className="text-[32px] font-semibold leading-tight tracking-[-0.022em] lg:text-[44px]">{need ? "Add your first printer" : "Start your first project"}</h2>
      <p className="mt-3 max-w-lg text-fg-secondary">{need ? `${BRAND.name} plans plates to fit your printers, so start there. Then bring in a 3MF or a few STLs.` : canProject ? "Bring in a 3MF or a few STLs, and the plates plan themselves. What to do next shows up here." : "Ask someone to share a project with you. What to do next shows up here."}</p>
      <div className="mt-6 flex flex-wrap gap-2.5">
        {need && (
          <Link to="/printers/new" className="btn-primary btn-lg">
            <Icon name="plus" className="h-5 w-5" />
            Add a printer
          </Link>
        )}
        {canProject && (
          <Link to="/projects/new" className={`${need ? "btn-ghost" : "btn-primary"} btn-lg`}>
            <Icon name="plus" className="h-5 w-5" />
            New project
          </Link>
        )}
      </div>
    </div>
  );
}

// ---------- the days ahead ----------

const lowerFirst = (s: string) => s.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());
function jobText(j: PlanJob, bare = false) {
  const on = bare ? (j.clear ? "clear it" : "") : j.clear ? `Clear ${j.printer}` : "";
  const what = j.plate.materialChange || j.plate.swap ? `load ${soft(j.plate.filament)}` : `start plate ${j.plate.seq}`;
  return cap(on ? `${on}${bare ? " and " : ", "}${what}` : bare ? what : `${what} ${j.plate.swap ? "in" : "on"} ${j.printer}`);
}

const DAY_FROM = 6 * 60, DAY_TO = 24 * 60;
/** 6 AM to midnight as a bar: a mark for every visit, the long free stretch in teal. */
function DayBar({ day, tz, faint }: { day: PlanDay; tz: string; faint?: boolean }) {
  const at = (iso: string) => {
    const [h, m] = new Date(iso).toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).split(":").map(Number);
    return Math.max(0, Math.min(100, ((h * 60 + m - DAY_FROM) / (DAY_TO - DAY_FROM)) * 100));
  };
  const end = (iso: string) => at(iso) || 100;
  return (
    <div aria-hidden>
      <div className="relative h-[22px] overflow-hidden rounded-lg bg-surface-sunken">
        {day.free && !faint && <div className="absolute inset-y-0 rounded-md bg-accent-teal/[0.15]" style={{ left: `${at(day.free.from)}%`, right: `${100 - end(day.free.to)}%` }} />}
        {day.visits.map((v) => (
          <div key={v.at} className={`absolute top-1 h-3.5 w-[5px] rounded-[3px] ${faint ? "bg-fg-muted" : "bg-fg"}`} style={{ left: `min(${at(v.at)}%, calc(100% - 5px))` }} />
        ))}
      </div>
      <div className="relative mt-1.5 h-4 text-[11px] text-fg-muted">
        {["6 AM", "9", "Noon", "3", "6", "9", "Midnight"].map((x, i) => (
          <span key={i} className={`absolute ${i === 0 ? "" : i === 6 ? "right-0" : "-translate-x-1/2"}`} style={i === 6 ? undefined : { left: `${(i / 6) * 100}%` }}>
            {x}
          </span>
        ))}
      </div>
    </div>
  );
}

const freeWord = (free: PlanDay["free"], tz: string) => {
  if (!free) return "";
  const h = (iso: string) => Number(new Date(iso).toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit" }).slice(0, 2)) + Number(new Date(iso).toLocaleTimeString("en-GB", { timeZone: tz, minute: "2-digit" })) / 60;
  const [a, b] = [h(free.from), h(free.to) || 24];
  if (a <= 9 && b >= 21) return "The day is yours.";
  if (a <= 14 && b >= 17) return a <= 10 ? "You're free from the morning on." : b >= 21 ? "Your afternoon and evening are free." : "Your afternoon is free.";
  if (a <= 9.5 && b >= 12) return "Your morning is free.";
  if (a <= 18.5 && b >= 21.5) return "Your evening is free.";
  return `Free from ${clock(free.from)} to ${clock(free.to)}.`;
};

function Day({ day, data, now, empty }: { day: PlanDay; data: TodayData; now: Date; empty: boolean }) {
  const noon = new Date(`${day.date}T12:00:00`);
  const late = now.getHours() >= 17;
  const rest = noon.toLocaleDateString(undefined, { weekday: "long", day: "numeric" });
  const title = day.away === 0 ? (late ? "Tonight" : "Later today") : day.away === 1 ? "Tomorrow" : noon.toLocaleDateString(undefined, { weekday: "long" });
  const n = day.visits.length;
  const mine = [...new Set(day.visits.flatMap((v) => v.jobs.map((j) => j.plate.project)))];
  const sentence =
    day.away === 2
      ? n
        ? `About ${n === 1 ? "1 visit" : `${n} visits`}${mine.length === 1 ? `, all for ${mine[0]}` : ""}. Times firm up tomorrow.`
        : "Nothing planned yet."
      : n
        ? `${n === 1 ? "1 visit" : `${n} visits`}, about ${day.minutes} minutes${n > 1 ? " in all" : ""}. ${freeWord(day.free, data.tz)}`
        : day.away === 0
          ? data.printing
            ? `Nobody's needed. ${data.printing === 1 ? "One printer runs" : data.printing === data.printers ? (data.printers === 2 ? "Both printers run" : `All ${data.printers} printers run`) : `${data.printing} printers run`} on ${late ? "through the night" : "by themselves"}.`
            : "Nothing else today."
          : "Nobody's needed all day.";
  // A quiet rest of today says nothing when nothing runs and nothing happens.
  if (day.away === 0 && !n && !day.events.length && empty) return null;
  return (
    <section aria-label={title}>
      <div className="flex items-baseline gap-3">
        <h2 className="text-[22px] font-semibold tracking-[-0.02em] lg:text-[26px]">{title}</h2>
        <span className="text-[15px] text-fg-muted">{day.away === 2 ? "in two days" : rest}</span>
      </div>
      <p className="mt-1 text-[15px] text-fg-secondary">{sentence}</p>
      {(n > 1 || (n > 0 && day.away > 0)) && (
        <div className="mt-4 lg:pl-[130px]">
          <DayBar day={day} tz={data.tz} faint={day.away === 2} />
        </div>
      )}
      {day.away === 2 ? <Tiles visits={day.visits} /> : <Rows day={day} />}
    </section>
  );
}

function Tiles({ visits }: { visits: PlanVisit[] }) {
  if (!visits.length) return null;
  const rounded = (iso: string) => clock(new Date(Math.round(Date.parse(iso) / (30 * 60_000)) * 30 * 60_000)).replace(":00", "");
  return (
    <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:ml-[130px] xl:grid-cols-3">
      {visits.slice(0, 6).map((v) => (
        <li key={v.at}>
          <Link to={`/p/${v.jobs[0].plate.slug}/plates/${v.jobs[0].plate.id}`} className="flex items-center gap-3 rounded-[18px] bg-surface-raised p-3 hover:bg-surface-sunken">
            <PlatePicture plate={v.jobs[0].plate} />
            <span className="min-w-0">
              <span className="block text-[13px] font-semibold text-fg-muted">Around {rounded(v.at)}</span>
              <span className="block truncate text-sm font-semibold">{[...new Set(v.jobs.map((j) => j.plate.project))].join(", ")}</span>
              <span className="block truncate text-xs text-fg-secondary">{v.jobs.length > 1 ? `${v.jobs.length} plates` : `Needs ${soft(v.jobs[0].plate.filament)}`}</span>
            </span>
          </Link>
        </li>
      ))}
      {visits.length > 6 && <li className="self-center text-sm text-fg-secondary">and {visits.length - 6} more</li>}
    </ul>
  );
}

function Rows({ day }: { day: PlanDay }) {
  const rows: { at: string; key: string; el: ReactNode }[] = [
    ...day.visits.map((v) => ({ at: v.at, key: `v${v.at}`, el: <VisitRow v={v} /> })),
    ...day.events.map((e) => ({ at: e.at, key: `e${e.kind}${e.at}${"printerId" in e ? e.printerId : e.slug}`, el: <EventRow e={e} /> })),
    ...(day.free && day.visits.some((v) => v.at < day.free!.from) ? [{ at: day.free.from, key: "free", el: <FreeRow to={day.free.to} last={!day.visits.some((v) => v.at >= day.free!.to)} /> }] : []),
  ].sort((a, b) => a.at.localeCompare(b.at));
  return <ul className="mt-3.5 space-y-3">{rows.map((r) => <li key={r.key}>{r.el}</li>)}</ul>;
}

function VisitRow({ v }: { v: PlanVisit }) {
  const printers = new Set(v.jobs.map((j) => j.printerId)).size;
  return (
    <div className="flex max-lg:flex-col max-lg:gap-1.5" id={`visit-${Date.parse(v.at)}`}>
      <div className="flex shrink-0 items-baseline gap-2 px-1 lg:w-[96px] lg:flex-col lg:items-end lg:gap-0 lg:px-0 lg:pt-5">
        <span className="whitespace-nowrap text-[15px] font-semibold tabular">{clock(v.at)}</span>
        <span className="whitespace-nowrap text-xs text-fg-muted">{v.stay >= 5 && printers === 1 ? `stay ${v.stay} min` : printers === 1 ? "1 printer" : `${printers} printers`}</span>
      </div>
      <div className="flex w-[34px] shrink-0 justify-center pt-[26px] max-lg:hidden">
        <span className="h-[9px] w-[9px] rounded-full bg-surface-selected" />
      </div>
      <ul className="min-w-0 flex-1 rounded-[18px] bg-surface-raised py-1">
        {v.jobs.map((j, i) => {
          const again = v.jobs.findIndex((x) => x.printerId === j.printerId) < i;
          return (
            <li key={j.plate.id}>
              <Link to={`/p/${j.plate.slug}/plates/${j.plate.id}`} className="group flex items-center gap-3.5 rounded-[18px] px-3 py-2.5 pr-4">
                <PlatePicture plate={j.plate} className="h-[46px] w-[46px] rounded-xl" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold group-hover:underline">{again ? `Then ${lowerFirst(jobText(j, true))}` : jobText(j)}</span>
                  <span className="block truncate text-[13px] text-fg-secondary">
                    {j.plate.project}, plate {j.plate.seq}
                    {!j.plate.swap && !j.plate.materialChange ? `, ${soft(j.plate.filament)} stays in` : ""}
                  </span>
                </span>
                <span className="shrink-0 text-[13px] text-fg-muted tabular">{hours(j.plate.hours)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function EventRow({ e }: { e: PlanEvent }) {
  return (
    <div className="flex items-center">
      <span className="shrink-0 whitespace-nowrap text-right text-[13px] text-fg-muted tabular max-lg:mr-3 max-lg:pl-1 lg:w-[96px]">{clock(e.at)}</span>
      <span className="flex w-[34px] shrink-0 justify-center max-lg:hidden">
        <span className="h-[7px] w-[7px] rounded-full bg-surface-control" />
      </span>
      <span className="min-w-0 flex-1 py-0.5 text-sm text-fg-secondary lg:px-3">
        {e.kind === "printer" ? (
          <>
            <b className="font-semibold text-fg">{e.printer} finishes</b> {e.project}, plate {e.seq}
            {e.nextAt ? " and waits for you" : ". Nothing is planned after it"}
          </>
        ) : (
          <>
            <Link to={`/p/${e.slug}`} className="font-semibold text-fg hover:underline">
              {e.project} is finished
            </Link>
            {e.daysEarly === null ? "" : e.daysEarly > 0 ? `, ${e.daysEarly} ${e.daysEarly === 1 ? "day" : "days"} early` : e.daysEarly === 0 ? ", right on time" : <span className="text-status-warn">, {-e.daysEarly} {e.daysEarly === -1 ? "day" : "days"} late</span>}
          </>
        )}
      </span>
    </div>
  );
}

function FreeRow({ to, last }: { to: string; last: boolean }) {
  return (
    <div className="flex items-center gap-2 px-1.5 py-0.5 text-[13px] font-medium text-accent-teal lg:ml-[130px]">
      <Icon name="coffee" className="h-[15px] w-[15px]" />
      {last ? "Free for the rest of the day" : `Free until ${clock(to)}`}
    </div>
  );
}

// ---------- beside the days ----------

function Ready({ buy, now }: { buy: TodayData["buy"]; now: Date }) {
  const toast = useToast();
  const [all, setAll] = useState(false);
  const soon = (by: string | null) => !!by && Date.parse(by) - now.getTime() < 36 * HOUR;
  const list = all ? buy : buy.slice(0, 5);
  const copy = async () => {
    const text = buy.map((b) => `${b.name}: ${kg(b.grams)}${b.by ? ` (${byWhen(b.by, now).toLowerCase()})` : ""}`).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast({ text: "Copied the list.", tone: "good" });
    } catch {
      toast({ text: "The browser didn't allow copying.", tone: "bad" });
    }
  };
  return (
    <section className="rounded-[22px] bg-surface-raised p-5" aria-label="Have these ready">
      <h2 className="text-[17px] font-semibold">Have these ready</h2>
      <p className="mt-0.5 text-[13px] text-fg-secondary">Not enough on your shelf</p>
      <ul className="mt-4 space-y-3.5">
        {list.map((b) => (
          <li key={b.code} className="flex items-center gap-3">
            <span className="picture h-[42px] w-[42px] rounded-[11px]">
              <Spool hex={b.hex} size={34} />
            </span>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold" title={b.projects.join(", ")}>
                {b.name}, {kg(b.grams)}
              </div>
              <div className={`text-[13px] ${soon(b.by) ? "text-status-warn" : "text-fg-secondary"}`}>{b.by ? byWhen(b.by, now) : `For ${b.projects[0]}`}</div>
            </div>
          </li>
        ))}
      </ul>
      {buy.length > 5 && (
        <button type="button" className="btn-quiet btn-sm -ml-2 mt-2" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `${buy.length - 5} more`}
        </button>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="btn-ghost" onClick={() => void copy()}>
          <Icon name="copy" className="h-4 w-4" />
          Copy the list
        </button>
        <Link to="/filament/buy" className="btn-quiet">
          To buy
        </Link>
      </div>
    </section>
  );
}

function useHold() {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (v: { slug: string; id: number; until: string | null; say: string }) => api(`/api/p/${v.slug}/plates/${v.id}/hold`, { method: "POST", json: { until: v.until } }),
    onSuccess: (_r, v) => toast({ text: v.say, tone: "good" }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
    onSettled: () => Promise.all([["today"], ["workspace"], ["schedule"]].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
}

function SaveTrip({ trip: t }: { trip: Trip }) {
  const hold = useHold();
  const show = () => {
    const el = document.getElementById(`visit-${Date.parse(t.from)}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    el?.animate([{ opacity: 1 }, { opacity: 0.35 }, { opacity: 1 }], { duration: 900, iterations: 2 });
  };
  return (
    <section className="rounded-[22px] bg-accent-teal/10 p-5" aria-label="Save a trip">
      <div className="flex items-center gap-2">
        <Icon name="sparkles" className="h-[17px] w-[17px] text-accent-teal" />
        <h2 className="text-[15px] font-semibold">Save a trip {t.away ? "tomorrow" : "today"}</h2>
      </div>
      <p className="mt-2.5 text-sm leading-relaxed text-fg-secondary">
        Leave plate {t.seq} until {clock(t.to)}, with {t.with.join(" and ")}, and skip the {clock(t.from)} visit. Nothing finishes late because of it.
      </p>
      <div className="mt-3 flex gap-2">
        <button type="button" className="btn-ghost" disabled={hold.isPending} onClick={() => hold.mutate({ slug: t.slug, id: t.plateId, until: t.to, say: `Plate ${t.seq} waits until ${clock(t.to)}.` })}>
          Do that
        </button>
        <button type="button" className="btn-quiet" onClick={show}>
          Show me
        </button>
      </div>
    </section>
  );
}

function Held({ h }: { h: TodayData["held"][number] }) {
  const hold = useHold();
  return (
    <div className="flex items-center gap-3 rounded-[18px] bg-surface-raised py-3 pl-5 pr-3">
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">
          Plate {h.seq} waits until {atWhen(h.until)}
        </div>
        <div className="truncate text-[13px] text-fg-secondary">
          {h.project}, on {h.printer}
        </div>
      </div>
      <button type="button" className="btn-quiet btn-sm" disabled={hold.isPending} onClick={() => hold.mutate({ slug: h.slug, id: h.id, until: null, say: `Plate ${h.seq} starts when ${h.printer} is free.` })}>
        Undo
      </button>
    </div>
  );
}

/** Not for today's hands, but worth knowing: a pause, a project running late, parts nothing can print. */
function Worth({ items }: { items: Attention[] }) {
  const [all, setAll] = useState(false);
  return (
    <section className="rounded-[22px] bg-surface-raised p-5" aria-label="Worth a look">
      <h2 className="text-[17px] font-semibold">Worth a look</h2>
      <ul className="mt-3 space-y-3.5">
        {(all ? items : items.slice(0, 3)).map((a) => (
          <li key={a.id}>
            <div className="text-sm font-semibold">{a.title}</div>
            <div className="mt-0.5 text-[13px] text-fg-secondary">{a.detail.replace(/\b\d{4}-\d\d-\d\d\b/g, dayMonth)}</div>
            {a.action && (
              <Link to={a.action.to} className="mt-1 inline-block text-[13px] font-semibold text-accent-teal hover:underline">
                {a.action.label}
              </Link>
            )}
          </li>
        ))}
      </ul>
      {items.length > 3 && (
        <button type="button" className="btn-quiet btn-sm -ml-2 mt-2" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `${items.length - 3} more`}
        </button>
      )}
    </section>
  );
}
