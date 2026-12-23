import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import type { ProjectStatus, WorkspaceProject } from "../lib/api.ts";
import { Icon } from "./icons.tsx";

/*
 * Small pieces of the rebrand's look (PARSEC-T-16.4), shared by the workshop pages: page headings, status
 * pills, project tiles, segmented choices. Colours come from the design tokens in index.css.
 */

/** A page's name, one line about it, and its actions. `tab`: a page inside a project, whose own name is the bigger one. */
export function PageHead({ title, sub, tab, back, children }: { title: ReactNode; sub?: ReactNode; tab?: boolean; /** The page it belongs under. */ back?: { to: string; label: string }; children?: ReactNode }) {
  const Title = tab ? "h2" : "h1";
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <div className="min-w-[min(100%,20rem)] flex-1 space-y-1">
        {back && (
          <Link to={back.to} className="mb-1 inline-flex items-center gap-1.5 text-sm font-medium text-fg-secondary hover:text-fg">
            <Icon name="left" className="h-4 w-4" />
            {back.label}
          </Link>
        )}
        <Title className={tab ? "title-tab" : "title"}>{title}</Title>
        {sub && <p className="max-w-3xl text-[15px] text-fg-secondary">{sub}</p>}
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}

export type Tone = "good" | "warn" | "bad" | "muted" | "teal" | "ginger";

const TONE: Record<Tone, string> = {
  good: "bg-status-good/[0.14] text-status-good",
  warn: "bg-status-warn/[0.14] text-status-warn",
  bad: "bg-status-bad/[0.14] text-status-bad",
  muted: "bg-surface-control text-fg-secondary",
  teal: "bg-accent-teal/[0.14] text-accent-teal",
  ginger: "bg-accent-ginger/[0.14] text-accent-ginger",
};
const DOT: Record<Tone, string> = { good: "bg-status-good", warn: "bg-status-warn", bad: "bg-status-bad", muted: "bg-fg-muted", teal: "bg-accent-teal", ginger: "bg-accent-ginger" };

export function Pill({ tone = "muted", dot, children, title }: { tone?: Tone; dot?: boolean; children: ReactNode; title?: string }) {
  return (
    <span className={`inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold leading-none ${TONE[tone]}`} title={title}>
      {dot && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${DOT[tone]}`} />}
      {children}
    </span>
  );
}

/** A project's health in words and a colour; a printer paused for it shows even when it's otherwise on track. */
export function statusOf(p: Pick<WorkspaceProject, "status" | "pausedOn" | "short">): { label: string; tone: Tone } {
  const s: ProjectStatus = p.status;
  if (s === "waiting") return { label: "Waiting for files", tone: "muted" };
  if (s === "done") return { label: "Done", tone: "good" };
  if (s === "paused") return { label: "Paused", tone: "warn" };
  if (s === "blocked") return { label: `Needs ${p.short.map((x) => x.name).slice(0, 2).join(" and ")}`, tone: "bad" };
  if (s === "at_risk") return { label: "At risk", tone: "warn" };
  if (p.pausedOn.length) return { label: `Paused on ${p.pausedOn.map((x) => x.name).join(", ")}`, tone: "warn" };
  return { label: "On track", tone: "good" };
}

export function StatusPill({ project }: { project: Pick<WorkspaceProject, "status" | "pausedOn" | "short"> }) {
  const s = statusOf(project);
  return (
    <Pill tone={s.tone} dot title={s.label}>
      <span className="truncate">{s.label}</span>
    </Pill>
  );
}

const SEG = "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 text-[13px] font-medium min-h-[32px] coarse:min-h-[38px]";
const SEG_ON = "bg-surface-selected text-fg shadow-sm";
const SEG_OFF = "text-fg-secondary hover:text-fg";

/** Pick one of a few. For moving between pages or panels use LinkTabs or Tabs. */
export function Segmented<T extends string>({ options, value, onChange, label }: { options: { id: T; label: ReactNode }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="inline-flex max-w-full rounded-[11px] bg-surface-sunken p-[3px]" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={`${SEG} flex-1 ${value === o.id ? SEG_ON : SEG_OFF}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * The strip both kinds of tabs share. Where they don't all fit it scrolls sideways: the one you're on is brought into
 * view, and an edge with more tabs past it fades.
 */
export function TabStrip({ label, at, role, bare, children }: { label: string; at: string; role?: "tablist"; /** No track behind them. */ bare?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  const measure = () => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setMore((m) => (m.left === left && m.right === right ? m : { left, right }));
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let moved = false;
    const show = () => {
      const on = el.querySelector<HTMLElement>("[aria-current=page], [aria-selected=true]");
      // Only this strip scrolls: scrollIntoView would move the page too.
      if (on && !moved) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
      measure();
    };
    show();
    // Again when a tab gets its count or the page its own font, unless someone has scrolled the strip themselves.
    const byHand = () => void (moved = true);
    const sizes = new ResizeObserver(show);
    for (const x of [el, ...el.children]) sizes.observe(x);
    for (const e of ["wheel", "touchstart"] as const) el.addEventListener(e, byHand, { passive: true });
    return () => {
      sizes.disconnect();
      for (const e of ["wheel", "touchstart"] as const) el.removeEventListener(e, byHand);
    };
  }, [at]);
  const mask = more.left || more.right ? `linear-gradient(to right, ${more.left ? "transparent, black 2.5rem" : "black"}, ${more.right ? "black calc(100% - 2.5rem), transparent" : "black"})` : undefined;
  const Strip = role ? "div" : "nav";
  return (
    <Strip ref={ref as never} role={role} onScroll={measure} className={`relative flex w-fit max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${bare ? "gap-0.5" : "rounded-[11px] bg-surface-sunken p-[3px]"}`} style={{ maskImage: mask, WebkitMaskImage: mask }} aria-label={label}>
      {children}
    </Strip>
  );
}

const TAB = (on: boolean) => `${SEG} shrink-0 ${on ? SEG_ON : SEG_OFF}`;

/** Tabs between pages. Nothing when there's only one to show. */
export function LinkTabs({ tabs, label }: { tabs: { to: string; label: string; /** How many are in it. */ n?: number; end?: boolean; /** Another address of the same page. */ also?: string }[]; label: string }) {
  const { pathname } = useLocation();
  if (tabs.length < 2) return null;
  return (
    <TabStrip label={label} at={pathname + tabs.map((t) => t.label).join("|")}>
      {tabs.map((t) => (
        <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => TAB(isActive || t.also === pathname)} {...(t.also === pathname ? { "aria-current": "page" as const } : {})}>
          {t.label}
          {!!t.n && <span className="ml-1.5 tabular opacity-80">{t.n}</span>}
        </NavLink>
      ))}
    </TabStrip>
  );
}

/** Tabs that switch what one page shows. */
export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: { id: T; label: ReactNode }[]; value: T; onChange: (v: T) => void; label: string }) {
  const step = (by: number) => {
    const to = tabs[(tabs.findIndex((t) => t.id === value) + by + tabs.length) % tabs.length];
    onChange(to.id);
  };
  return (
    <TabStrip label={label} at={value} role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={value === t.id}
          tabIndex={value === t.id ? 0 : -1}
          ref={(el) => void (value === t.id && el?.parentElement?.contains(document.activeElement) && el.focus())}
          onClick={() => onChange(t.id)}
          onKeyDown={(e) => (e.key === "ArrowRight" ? step(1) : e.key === "ArrowLeft" ? step(-1) : undefined)}
          className={TAB(value === t.id)}
        >
          {t.label}
        </button>
      ))}
    </TabStrip>
  );
}

export interface Column<T> {
  head: ReactNode;
  /** What the heading means, on hover. */
  title?: string;
  cell: (row: T) => ReactNode;
  right?: boolean;
  className?: string;
}

/**
 * Rows of facts. On a phone each row is a card: the first column is its name, the rest are labelled lines, so nothing
 * hides past the edge. `fit` keeps it a table there too, for two or three narrow columns.
 */
export function DataTable<T>({ columns, rows, rowKey, onRow, empty, fit, label }: { columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string | number; onRow?: (row: T) => void; empty?: ReactNode; fit?: boolean; label?: string }) {
  if (!rows.length && empty) return <p className="px-5 py-6 text-sm text-fg-muted">{empty}</p>;
  const [first, ...rest] = columns;
  const open = (r: T) => onRow && { onClick: () => onRow(r), onKeyDown: (e: KeyboardEvent) => e.target === e.currentTarget && (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onRow(r)), tabIndex: 0 };
  return (
    <>
      <div className={`overflow-x-auto ${fit ? "" : "hidden sm:block"}`}>
        <table className="w-full text-sm" aria-label={label}>
          <thead>
            <tr className="label border-b border-edge text-left">
              {columns.map((c, i) => (
                <th key={i} scope="col" title={c.title} className={`px-3 py-2 font-medium first:pl-5 last:pr-5 ${c.right ? "text-right" : ""}`}>
                  {c.head || <span className="sr-only">{i === columns.length - 1 ? "Actions" : "What"}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-edge">
            {rows.map((r) => (
              <tr key={rowKey(r)} {...open(r)} className={onRow ? "cursor-pointer outline-offset-[-2px] hover:bg-surface-sunken" : ""}>
                {columns.map((c, i) => (
                  <td key={i} className={`px-3 py-2.5 first:pl-5 last:pr-5 ${c.right ? "text-right tabular" : ""} ${c.className ?? ""}`}>
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!fit && (
        <ul className="divide-y divide-edge sm:hidden" aria-label={label}>
          {rows.map((r) => (
            <li key={rowKey(r)} {...open(r)} className={`space-y-2 px-5 py-3.5 text-sm ${onRow ? "cursor-pointer outline-offset-[-2px] active:bg-surface-sunken" : ""}`}>
              <div className="font-medium">{first.cell(r)}</div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                {rest.map((c, i) => (
                  <div key={i} className="min-w-0">
                    <dt className="text-xs text-fg-muted">{c.head}</dt>
                    <dd className="break-words tabular">{c.cell(r)}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** A card with an optional heading row. */
export function Panel({ title, right, children, className = "" }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card overflow-hidden ${className}`}>
      {title && (
        // The title keeps its own width, so a long note beside it wraps under it on a phone rather than over it.
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 pb-2 pt-4">
          <h2 className="min-w-0 flex-auto text-[17px] font-semibold">{title}</h2>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export const dayMonth = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
export const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

// ---------- pieces of the redesign (PARSEC-P-38) ----------

/** What waits for you, as a number: on a link, a tab, a heading. */
export function Count({ n, label }: { n: number; label?: string }) {
  if (!n) return null;
  return (
    <span className="grid min-w-[20px] shrink-0 place-items-center rounded-full bg-accent-ginger px-1.5 text-[11px] font-bold leading-5 text-fg-on-accent" aria-label={label}>
      {n > 99 ? "99+" : n}
    </span>
  );
}

/** How far along, as a ring: where a bar has no room. */
export function Ring({ value, size = 20, width = 3, colour = "rgb(var(--status-good))", label }: { /** 0–100 */ value: number; size?: number; width?: number; colour?: string; label?: string }) {
  const r = (size - width) / 2;
  const round = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0 -rotate-90" fill="none" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <circle cx={size / 2} cy={size / 2} r={r} stroke="rgb(var(--surface-control))" strokeWidth={width} />
      {value > 0 && <circle cx={size / 2} cy={size / 2} r={r} stroke={colour} strokeWidth={width} strokeLinecap="round" strokeDasharray={`${(round * Math.min(100, value)) / 100} ${round}`} />}
    </svg>
  );
}

/** One setting: what it is and what it means on the left, the control on the right. */
export function SettingRow({ title, note, children, id }: { title: ReactNode; note?: ReactNode; children?: ReactNode; id?: string }) {
  return (
    <div id={id} className="flex flex-wrap items-center gap-x-5 gap-y-2 py-3">
      <div className="min-w-[min(100%,8.5rem)] flex-1">
        <div className="text-[15px] font-medium">{title}</div>
        {note && <div className="text-[13px] text-fg-secondary">{note}</div>}
      </div>
      {children && <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

/** A card of settings under one heading. */
export function SettingsCard({ title, note, right, id, children }: { title?: ReactNode; note?: ReactNode; right?: ReactNode; id?: string; children: ReactNode }) {
  return (
    <section id={id} className="card scroll-mt-20 px-6 pb-3 pt-5">
      {(title || right) && (
        <div className="mb-1 flex flex-wrap items-center gap-3">
          {title && <h2 className="section min-w-0 flex-1">{title}</h2>}
          {right}
          {note && <p className="basis-full text-[13px] text-fg-secondary max-sm:-mt-1">{note}</p>}
        </div>
      )}
      <div className="divide-y divide-edge">{children}</div>
    </section>
  );
}

/** Finds a row by a word of it. `/` puts you in it. */
export function SearchField({ value, onChange, placeholder, className = "w-full sm:w-80", label }: { value: string; onChange: (v: string) => void; placeholder: string; className?: string; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || document.activeElement?.matches("input, textarea, select, [contenteditable=true]")) return;
      e.preventDefault();
      input.current?.focus();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  return (
    <label className={`relative block ${className}`}>
      <Icon name="search" className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-fg-muted" />
      <input ref={input} type="search" className="input pl-11" value={value} placeholder={placeholder} aria-label={label ?? placeholder} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === "Escape" && (value ? onChange("") : input.current?.blur())} />
    </label>
  );
}

/** A filter with too many choices for chips: the choice reads as the button. */
export function FilterSelect({ value, onChange, options, label, setting, disabled }: { value: string; onChange: (v: string) => void; options: { id: string; label: string }[]; label: string; /** In a row of settings: no "on" look, as there is always a value. */ setting?: boolean; disabled?: boolean }) {
  return (
    <span className="relative inline-flex max-w-full">
      <select disabled={disabled} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={`h-10 cursor-pointer appearance-none truncate rounded-xl py-0 pl-3.5 pr-9 font-medium ${setting ? "max-w-[17rem] text-sm" : "max-w-[13rem] text-[13px]"} ${setting ? "bg-surface-control text-fg" : value ? "bg-surface-selected text-fg" : "bg-surface-sunken text-fg-secondary hover:text-fg"}`}>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
      <Icon name="down" className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
    </span>
  );
}

/** Chips you pick one of; the first is usually everything. */
export function Chips<T extends string>({ options, value, onChange, label }: { options: { id: T; label: ReactNode; n?: number }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" className="chip" aria-pressed={value === o.id} onClick={() => onChange(o.id)}>
          {o.label}
          {o.n !== undefined && <span className="opacity-60">{o.n}</span>}
        </button>
      ))}
    </div>
  );
}

/** How many, as a number to type between a minus and a plus. `show` puts it in other units, which can't be typed. */
export function Stepper({ value, onChange, label, min = 0, max = 200, step = 1, show, disabled }: { value: number; onChange: (n: number) => void; label: string; min?: number; max?: number; step?: number; show?: (n: number) => string; disabled?: boolean }) {
  const b = "grid h-9 w-9 place-items-center rounded-lg text-lg leading-none text-fg-secondary hover:bg-surface-control hover:text-fg disabled:opacity-40";
  const to = (n: number) => onChange(Math.max(min, Math.min(max, n)));
  return (
    <span className="inline-flex shrink-0 items-center rounded-xl bg-surface-sunken p-0.5" role="group" aria-label={label}>
      <button type="button" className={b} aria-label={`Fewer ${label}`} disabled={disabled || value <= min} onClick={() => to(value - step)}>
        −
      </button>
      {show ? (
        <span className="min-w-[4.5rem] text-center text-sm font-semibold tabular" aria-live="polite">
          {show(value)}
        </span>
      ) : (
        <input className="w-9 bg-transparent text-center text-sm font-semibold tabular focus:outline-none" inputMode="numeric" aria-label={`How many ${label}`} disabled={disabled} value={value} onChange={(e) => to(Number(e.target.value.replace(/\D/g, "")) || 0)} />
      )}
      <button type="button" className={b} aria-label={`More ${label}`} disabled={disabled || value >= max} onClick={() => to(value + step)}>
        +
      </button>
    </span>
  );
}
