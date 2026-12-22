import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import type { ProjectStatus, WorkspaceProject } from "../lib/api.ts";
import { projectColour, projectTint } from "../lib/projectColour.ts";

/*
 * Small pieces of the rebrand's look (PARSEC-T-16.4), shared by the workshop pages: page headings, status
 * pills, project tiles, segmented choices. Colours come from the design tokens in index.css.
 */

/** A page's name, one line about it, and its actions. `tab`: a page inside a project, whose own name is the bigger one. */
export function PageHead({ title, sub, tab, children }: { title: ReactNode; sub?: ReactNode; tab?: boolean; children?: ReactNode }) {
  const Title = tab ? "h2" : "h1";
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-[min(100%,20rem)] flex-1 space-y-1">
        <Title className={tab ? "title-tab" : "title"}>{title}</Title>
        {sub && <p className="max-w-3xl text-sm text-fg-secondary">{sub}</p>}
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}

export type Tone = "good" | "warn" | "bad" | "muted" | "teal" | "ginger";

const TONE: Record<Tone, string> = {
  good: "bg-status-good/10 text-status-good",
  warn: "bg-status-warn/10 text-status-warn",
  bad: "bg-status-bad/10 text-status-bad",
  muted: "bg-fg-muted/10 text-fg-muted",
  teal: "bg-accent-teal/10 text-accent-teal",
  ginger: "bg-accent-ginger/10 text-accent-ginger",
};
const DOT: Record<Tone, string> = { good: "bg-status-good", warn: "bg-status-warn", bad: "bg-status-bad", muted: "bg-fg-muted", teal: "bg-accent-teal", ginger: "bg-accent-ginger" };

export function Pill({ tone = "muted", dot, children, title }: { tone?: Tone; dot?: boolean; children: ReactNode; title?: string }) {
  return (
    <span className={`inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ${TONE[tone]}`} title={title}>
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

export function ProjectTile({ id, size = "h-8 w-8", dot = "h-2 w-2" }: { id: number; size?: string; dot?: string }) {
  return (
    <span className={`grid shrink-0 place-items-center rounded-lg ${size}`} style={{ background: projectTint(id, 0.16) }}>
      <span className={`rounded-full ${dot}`} style={{ background: projectColour(id) }} />
    </span>
  );
}

export function ProjectDot({ id, className = "h-2 w-2" }: { id: number; className?: string }) {
  return <span className={`inline-block shrink-0 rounded-full ${className}`} style={{ background: projectColour(id) }} />;
}

/** Pick one of a few. For moving between pages or panels use LinkTabs or Tabs. */
export function Segmented<T extends string>({ options, value, onChange, label }: { options: { id: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="flex gap-0.5 rounded-lg bg-surface-control p-0.5" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={`flex-1 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${value === o.id ? "bg-surface-selected text-fg shadow-sm" : "text-fg-secondary hover:text-fg"}`}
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
function TabStrip({ label, at, role, children }: { label: string; at: string; role?: "tablist"; children: ReactNode }) {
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
    const on = el?.querySelector<HTMLElement>("[aria-current=page], [aria-selected=true]");
    // Only this strip scrolls: scrollIntoView would move the page too.
    if (el && on) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [at]);
  const mask = more.left || more.right ? `linear-gradient(to right, ${more.left ? "transparent, black 2.5rem" : "black"}, ${more.right ? "black calc(100% - 2.5rem), transparent" : "black"})` : undefined;
  const Strip = role ? "div" : "nav";
  return (
    <div className="border-b border-edge">
      <Strip ref={ref as never} role={role} onScroll={measure} className="relative -mb-px flex gap-5 overflow-x-auto pt-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" style={{ maskImage: mask, WebkitMaskImage: mask }} aria-label={label}>
        {children}
      </Strip>
    </div>
  );
}

const TAB = (on: boolean) => `shrink-0 whitespace-nowrap border-b-2 pb-2.5 text-sm outline-offset-[-2px] ${on ? "border-accent-teal font-medium text-fg" : "border-transparent text-fg-muted hover:text-fg"}`;

/** Tabs between pages. Nothing when there's only one to show. */
export function LinkTabs({ tabs, label }: { tabs: { to: string; label: string; end?: boolean }[]; label: string }) {
  const { pathname } = useLocation();
  if (tabs.length < 2) return null;
  return (
    <TabStrip label={label} at={pathname + tabs.map((t) => t.label).join("|")}>
      {tabs.map((t) => (
        <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => TAB(isActive)}>
          {t.label}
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
                  {c.head}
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
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-edge px-5 py-3.5">
          <h2 className="min-w-0 flex-auto font-semibold">{title}</h2>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export const dayMonth = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
export const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** Where you are in an import (PARSEC-T-16.7): upload, review, add to the queue. */
export function ImportSteps({ step }: { step: 1 | 2 | 3 }) {
  const steps = ["Upload", "Review", "Add to queue"];
  return (
    <ol className="flex flex-wrap items-center gap-2 text-sm" aria-label="Import steps">
      {steps.map((s, i) => {
        const n = i + 1;
        const done = n < step;
        const on = n === step;
        return (
          <li key={s} className="flex items-center gap-2">
            {i > 0 && <span className="h-px w-6 bg-edge-strong" />}
            <span className={`grid h-6 w-6 place-items-center rounded-full text-xs font-semibold ${done || on ? "bg-accent-teal text-fg-on-accent" : "border border-edge-strong text-fg-muted"}`}>{done ? "✓" : n}</span>
            <span className={on ? "font-semibold" : done ? "text-fg" : "text-fg-muted"}>{s}</span>
          </li>
        );
      })}
    </ol>
  );
}
