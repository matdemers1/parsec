import type { ReactNode } from "react";
import type { Priority, ProjectStatus, WorkspaceProject } from "../lib/api.ts";
import { projectColour, projectTint } from "../lib/projectColour.ts";

/*
 * Small pieces of the rebrand's look (PARSEC-T-16.4), shared by the workshop pages: page headings, status and priority
 * pills, project tiles, segmented choices. Colours come from the design tokens in index.css.
 */

export function PageHead({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-[min(100%,20rem)] flex-1 space-y-1">
        <h1 className="text-[28px] font-semibold leading-tight">{title}</h1>
        {sub && <p className="text-fg-secondary">{sub}</p>}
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
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ${TONE[tone]}`} title={title}>
      {dot && <span className={`h-1.5 w-1.5 rounded-full ${DOT[tone]}`} />}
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
    <Pill tone={s.tone} dot>
      {s.label}
    </Pill>
  );
}

export const PRIORITY_LABEL: Record<Priority, string> = { high: "High", normal: "Normal", low: "Low" };
export function PriorityPill({ priority }: { priority: Priority }) {
  return <Pill tone={priority === "high" ? "ginger" : "muted"}>{PRIORITY_LABEL[priority]}</Pill>;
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
          className={`flex-1 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${value === o.id ? "bg-surface-raised text-fg shadow-sm" : "text-fg-muted hover:text-fg"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A card with an optional heading row. */
export function Panel({ title, right, children, className = "" }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card overflow-hidden ${className}`}>
      {title && (
        <div className="flex items-center gap-3 border-b border-edge px-5 py-3.5">
          <h2 className="min-w-0 flex-1 font-semibold">{title}</h2>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export const dayMonth = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
export const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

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
