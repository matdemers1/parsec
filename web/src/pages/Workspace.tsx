import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Bar, Empty, Spinner } from "../components/bits.tsx";
import { Icon, useProjects, type IconName } from "../components/Layout.tsx";
import { clock, dayMonth, PageHead, Panel, Pill, PriorityPill, ProjectDot, ProjectTile, Segmented, StatusPill, type Tone } from "../components/ui.tsx";
import { api, type Attention, type ScheduleSlot, type ScheduleView, type Workspace, type WorkspaceProject } from "../lib/api.ts";
import { hours, int } from "../lib/format.ts";
import { projectColour, projectTint } from "../lib/projectColour.ts";
import { useSession } from "../lib/session.tsx";

/*
 * The workshop-wide pages (PARSEC-T-16.2, T-16.4): Home in full; Schedule, Printers and Drop-offs are first versions
 * until R5 and R7.
 */

export function useWorkspace() {
  return useQuery({ queryKey: ["workspace"], queryFn: () => api<Workspace>("/api/workspace"), refetchInterval: 60_000 });
}

function useSchedule(days = 7) {
  return useQuery({ queryKey: ["schedule", days], queryFn: () => api<ScheduleView>(`/api/schedule?days=${days}`), refetchInterval: 120_000 });
}

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

// ---------- Home ----------

const KIND_ICON: Record<Attention["kind"], IconName> = {
  ask: "alert",
  idle: "printer",
  finishing: "clock",
  short: "cart",
  paused: "pause",
  late: "schedule",
  too_big: "alert",
  empty: "import",
};
const SEV_TONE: Record<Attention["severity"], Tone> = { bad: "bad", warn: "warn", info: "teal" };
const TILE: Record<Tone, string> = {
  bad: "bg-status-bad/10 text-status-bad",
  warn: "bg-status-warn/10 text-status-warn",
  teal: "bg-accent-teal/10 text-accent-teal",
  good: "bg-status-good/10 text-status-good",
  muted: "bg-fg-muted/10 text-fg-muted",
  ginger: "bg-accent-ginger/10 text-accent-ginger",
};

function attentionTitle(a: Attention) {
  return a.kind === "finishing" && a.at && a.severity === "info" ? `${a.title} at ${clock(a.at)}` : a.title;
}

function NeedsAttention({ items }: { items: Attention[] }) {
  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          Needs attention
          {items.length > 0 && <Pill tone="ginger">{items.length}</Pill>}
        </span>
      }
      right={<span className="hidden text-xs text-fg-muted sm:block">What stops a printer first</span>}
    >
      {items.length === 0 ? (
        <div className="flex items-center gap-3 px-5 py-4 text-sm text-fg-secondary">
          <span className={`grid h-7 w-7 place-items-center rounded-md ${TILE.good}`}>
            <Icon name="check" className="h-4 w-4" />
          </span>
          Nothing needs you right now.
        </div>
      ) : (
        <ul className="divide-y divide-edge">
          {items.map((a) => (
            <li key={a.id} className="flex items-center gap-3 px-5 py-2.5">
              <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-md ${TILE[SEV_TONE[a.severity]]}`}>
                <Icon name={KIND_ICON[a.kind]} className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1 xl:flex xl:items-baseline xl:gap-2.5">
                <div className="shrink-0 text-sm font-medium xl:max-w-[50%] xl:truncate">{attentionTitle(a)}</div>
                <div className="truncate text-sm text-fg-muted">{a.detail}</div>
              </div>
              {a.projectId !== null && <ProjectDot id={a.projectId} />}
              {a.action && (
                <Link to={a.action.to} className="btn-ghost min-h-[30px] shrink-0 px-3 text-xs">
                  {a.action.label}
                  <Icon name="chevron" className="h-3 w-3" />
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function ProjectCard({ p, next }: { p: WorkspaceProject; next?: Attention }) {
  const pc = p.progress.percent;
  return (
    <Link to={`/p/${p.slug}`} className="card flex h-full flex-col gap-3 p-4 transition hover:border-edge-strong">
      <div className="flex items-start justify-between gap-2">
        <ProjectTile id={p.id} />
        <StatusPill project={p} />
      </div>
      <div className="font-semibold leading-snug">{p.name}</div>
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-xl font-semibold tabular">{p.progress.of ? `${pc.toFixed(pc > 0 && pc < 10 ? 1 : 0)}%` : "—"}</span>
          <span className="text-xs text-fg-muted tabular">{p.progress.of ? `${int(p.progress.pieces)} of ${int(p.progress.of)} pieces` : "No parts yet"}</span>
        </div>
        <Bar value={pc} of={100} colour={projectColour(p.id)} className="h-1.5" />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {p.eta && <span className="chip">Est. {dayMonth(p.eta)}</span>}
        {p.dueDate ? <span className={`chip ${p.late ? "border-status-warn/50 text-status-warn" : ""}`}>Due {dayMonth(p.dueDate)}</span> : p.status !== "done" && <span className="chip">No due date</span>}
        {p.priority !== "normal" && <PriorityPill priority={p.priority} />}
      </div>
      <div className="mt-auto flex items-center gap-1.5 border-t border-edge pt-3 text-sm font-medium text-accent-teal">
        <Icon name="chevron" className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{next ? next.title : p.status === "done" ? "Archive it from Projects" : "Open project"}</span>
      </div>
    </Link>
  );
}

const DAYS = 14;

/** Each printer's next two weeks on the shared queue (PARSEC-T-16.5): what's on it now, then plate after plate. */
function Capacity({ sched, projects }: { sched: ScheduleView; projects: WorkspaceProject[] }) {
  const span = DAYS * 24 * 3600_000;
  const now = Date.now();
  const pos = (iso: string) => Math.max(0, new Date(iso).getTime() - now);
  const rows = sched.printers.map((pr) => {
    const segs: { id: number; name: string; from: number; to: number }[] = [];
    if (pr.printing) segs.push({ id: pr.printing.projectId, name: `${pr.printing.project} #${pr.printing.seq} (printing)`, from: 0, to: Math.max(pos(pr.freeAt), 15 * 60_000) });
    for (const s of pr.slots) if (pos(s.start) < span) segs.push({ id: s.projectId, name: `${s.project} #${s.seq} · ${s.filament} · ${hours(s.hours)}`, from: pos(s.start), to: pos(s.end) });
    const last = pr.slots.at(-1);
    return { pr, segs, total: last ? pos(last.end) : pr.printing ? pos(pr.freeAt) : 0 };
  });
  const shown = projects.filter((p) => rows.some((r) => r.segs.some((s) => s.id === p.id)));
  const day = (i: number) => new Date(now + i * 86400_000);
  return (
    <Panel title="Printer time · next 14 days" right={<Link to="/schedule" className="text-sm text-accent-teal">Schedule</Link>}>
      <div className="overflow-x-auto px-5 pb-4 pt-3">
        <div className="min-w-[560px]">
          <div className="ml-24 grid text-[11px] text-fg-muted" style={{ gridTemplateColumns: `repeat(${DAYS}, minmax(0, 1fr))` }}>
            {Array.from({ length: DAYS }, (_, i) => (
              <span key={i} className={`border-l border-edge pl-1.5 ${i === 0 ? "font-medium text-accent-teal" : ""}`}>
                {day(i).toLocaleDateString(undefined, i === 0 || day(i).getDate() === 1 ? { day: "numeric", month: "short" } : { day: "numeric" })}
              </span>
            ))}
          </div>
          {rows.map(({ pr, segs, total }) => (
            <div key={pr.id} className="mt-2 flex items-center">
              <div className="w-24 shrink-0 truncate pr-2 text-sm font-medium">{pr.name}</div>
              <div className="relative h-8 flex-1 overflow-hidden rounded-md bg-surface-sunken">
                {segs.map((s, i) => (
                  <div
                    key={i}
                    title={s.name}
                    className="absolute inset-y-0 rounded-[4px] border border-surface-raised"
                    style={{ left: `${(100 * s.from) / span}%`, width: `${(100 * (Math.min(s.to, span) - s.from)) / span}%`, background: projectColour(s.id) }}
                  />
                ))}
                {segs.length === 0 && <span className="absolute inset-0 grid place-items-center text-xs text-fg-muted">Nothing queued</span>}
                <div className="absolute inset-y-0 left-0 w-0.5 bg-accent-ginger" />
              </div>
              <div className="w-20 shrink-0 pl-3 text-right text-xs text-fg-muted tabular">{total > span ? `${pr.queued} plates` : hours(total / 3600_000)}</div>
            </div>
          ))}
          <div className="ml-24 mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-fg-muted">
            {shown.map((p) => (
              <span key={p.id} className="flex items-center gap-1.5">
                <ProjectDot id={p.id} />
                {p.name}
              </span>
            ))}
          </div>
        </div>
      </div>
    </Panel>
  );
}

export function WorkspaceHome() {
  const { session } = useSession();
  const ws = useWorkspace();
  const sched = useSchedule(14);
  if (!ws.data) return <Spinner />;
  const { projects, attention } = ws.data;
  const active = projects.filter((p) => p.status !== "done");
  const first = session?.user?.displayName?.split(/\s+/)[0];
  const urgent = attention.find((a) => a.severity !== "info");
  const nextFor = (id: number) => attention.find((a) => a.projectId === id && a.kind !== "finishing");
  return (
    <div className="space-y-6">
      <PageHead
        title={first ? `${greeting()}, ${first}` : greeting()}
        sub={`${active.length} ${active.length === 1 ? "project" : "projects"} in progress.${urgent ? ` ${urgent.title}.` : ""}`}
      >
        <Link className="btn-primary" to="/projects?new=1">
          <Icon name="plus" className="h-4 w-4" />
          New project
        </Link>
      </PageHead>
      <NeedsAttention items={attention} />
      {projects.length === 0 ? (
        <Empty>No projects yet. Start one from Projects.</Empty>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {projects.map((p) => (
            <li key={p.id}>
              <ProjectCard p={p} next={nextFor(p.id)} />
            </li>
          ))}
        </ul>
      )}
      {sched.data && <Capacity sched={sched.data} projects={projects} />}
    </div>
  );
}

// ---------- Schedule (PARSEC-T-16.5) ----------

const WHY: Record<ScheduleSlot["why"], string> = {
  priority: "higher priority",
  "due date": "would miss its due date",
  order: "next in your project order",
  "material run": "keeps the printer on the same material",
  loaded: "uses the filament already loaded",
};

function Marker({ kind }: { kind: "swap" | "material" }) {
  return (
    <span
      className={`absolute -top-2.5 z-10 grid h-5 w-5 -translate-x-1/2 place-items-center border-2 border-surface-raised text-[10px] font-bold text-fg-on-accent ${kind === "material" ? "rounded-md bg-status-bad" : "rounded-full bg-accent-ginger"}`}
      title={kind === "material" ? "Material change: clean the plate, load the other spools" : "Spool swap"}
    >
      {kind === "material" ? "M" : "↻"}
    </span>
  );
}

function Timeline({ sched, days, hidden }: { sched: ScheduleView; days: number; hidden: Set<number> }) {
  const from = new Date(sched.from);
  // Start the view at the beginning of today (or this hour, for a day).
  const start = days === 1 ? new Date(from.getFullYear(), from.getMonth(), from.getDate(), from.getHours()).getTime() : new Date(from.getFullYear(), from.getMonth(), from.getDate()).getTime();
  const span = days * 86400_000;
  const x = (t: number) => (100 * (t - start)) / span;
  const now = Date.now();
  const ticks = days === 1 ? Array.from({ length: 12 }, (_, i) => start + i * 2 * 3600_000) : Array.from({ length: days }, (_, i) => start + i * 86400_000);
  const tick = (t: number) => (days === 1 ? new Date(t).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : new Date(t).toLocaleDateString(undefined, { weekday: "short", day: "numeric" }));
  return (
    <Panel>
      <div className="overflow-x-auto">
        <div className="min-w-[900px]">
          <div className="flex border-b border-edge bg-surface-sunken">
            <div className="w-40 shrink-0" />
            <div className="relative h-9 flex-1">
              {ticks.map((t, i) => (
                <span key={t} className={`absolute inset-y-0 flex items-center border-l border-edge pl-2 text-xs ${i === 0 && days > 1 ? "font-medium text-accent-teal" : "text-fg-secondary"}`} style={{ left: `${x(t)}%` }}>
                  {tick(t)}
                </span>
              ))}
            </div>
          </div>
          {sched.printers.map((pr) => (
            <div key={pr.id} className="flex border-b border-edge last:border-b-0">
              <div className="w-40 shrink-0 space-y-0.5 px-4 py-4">
                <div className="text-sm font-semibold">{pr.name}</div>
                <div className="text-xs text-fg-muted">
                  {pr.printing ? (pr.printing.overdue ? "Should be done" : `Printing · free ${clock(pr.freeAt)}`) : pr.slots.length ? "Free now" : "Nothing queued"}
                </div>
                <div className="text-xs text-fg-muted">{pr.queued} plates queued</div>
              </div>
              <div className="relative h-[104px] flex-1">
                {ticks.map((t) => (
                  <span key={t} className="absolute inset-y-0 border-l border-edge" style={{ left: `${x(t)}%` }} />
                ))}
                {pr.printing && (
                  <div
                    className="absolute top-5 h-[68px] overflow-hidden rounded-md border-2 border-dashed px-2 py-1.5 text-xs"
                    style={{ left: `${Math.max(0, x(new Date(pr.printing.startedAt ?? sched.from).getTime()))}%`, width: `${Math.max(0.6, x(new Date(pr.freeAt).getTime()) - Math.max(0, x(new Date(pr.printing.startedAt ?? sched.from).getTime())))}%`, borderColor: projectColour(pr.printing.projectId), background: projectTint(pr.printing.projectId, 0.12) }}
                    title={`${pr.printing.project} #${pr.printing.seq} · ${pr.printing.filament} · on the bed`}
                  >
                    <div className="truncate font-medium">#{pr.printing.seq} on the bed</div>
                  </div>
                )}
                {pr.slots.map((s) => {
                  const t0 = new Date(s.start).getTime();
                  const t1 = new Date(s.end).getTime();
                  if (t0 > start + span) return null;
                  const w = x(Math.min(t1, start + span)) - x(t0);
                  const wide = (w / 100) * 900 > 52;
                  return (
                    <div key={s.id} className="absolute top-5 h-[68px]" style={{ left: `${x(t0)}%`, width: `${w}%`, opacity: hidden.has(s.projectId) ? 0.25 : 1 }}>
                      {s.materialChange ? <Marker kind="material" /> : s.swap ? <Marker kind="swap" /> : null}
                      <Link
                        to={`/p/${s.slug}/plates/${s.id}`}
                        className="absolute inset-y-0 left-px right-px overflow-hidden rounded-md border px-2 py-1.5 text-xs hover:brightness-110"
                        style={{ background: projectTint(s.projectId, 0.16), borderColor: projectTint(s.projectId, 0.45), boxShadow: `inset 3px 0 0 ${projectColour(s.projectId)}` }}
                        title={`${s.project} #${s.seq} · ${s.filament} · ${hours(s.hours)} · ${new Date(s.start).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}\nHere because it ${WHY[s.why]}`}
                      >
                        {wide && (
                          <>
                            <div className="flex items-center gap-1 truncate font-medium">
                              <span className="h-2 w-2 shrink-0 rounded-full border border-black/20" style={{ background: s.hex }} />#{s.seq} {s.filament}
                            </div>
                            <div className="truncate font-mono text-[11px] text-fg-muted">{hours(s.hours)}</div>
                          </>
                        )}
                      </Link>
                    </div>
                  );
                })}
                {now >= start && now <= start + span && (
                  <div className="absolute inset-y-0 z-20 w-0.5 bg-accent-ginger" style={{ left: `${x(now)}%` }}>
                    <span className="absolute -left-5 bottom-0.5 rounded bg-accent-ginger px-1 text-[10px] font-semibold text-fg-on-accent">Now</span>
                  </div>
                )}
              </div>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-edge px-4 py-2.5 text-xs text-fg-secondary">
            {sched.projects
              .filter((p) => sched.printers.some((pr) => pr.slots.some((s) => s.projectId === p.id)))
              .map((p) => (
                <span key={p.id} className="flex items-center gap-1.5">
                  <ProjectDot id={p.id} />
                  {p.name}
                </span>
              ))}
            <span className="flex items-center gap-1.5">
              <span className="grid h-3.5 w-3.5 place-items-center rounded-full bg-accent-ginger text-[8px] text-fg-on-accent">↻</span>Spool swap
            </span>
            <span className="flex items-center gap-1.5">
              <span className="grid h-3.5 w-3.5 place-items-center rounded-[4px] bg-status-bad text-[8px] font-bold text-fg-on-accent">M</span>Material change
            </span>
            <span className="ml-auto text-fg-muted">Hover a plate to see why it's there</span>
          </div>
        </div>
      </div>
    </Panel>
  );
}

const JOB_ICON: Record<ScheduleView["jobs"][number]["kind"], IconName> = { start: "play", clear: "hand", swap: "swap", material: "drop" };

export function Schedule() {
  const [days, setDays] = useState(7);
  const [hidden, setHidden] = useState<Set<number>>(new Set());
  const s = useSchedule(days);
  if (!s.data) return <Spinner />;
  const sched = s.data;
  const first = new Date(sched.from);
  const last = new Date(first.getTime() + (days - 1) * 86400_000);
  const waiting = sched.printers.flatMap((pr) => pr.waiting.map((w) => ({ ...w, printer: pr.name })));
  const toggle = (id: number) => setHidden((h) => (h.has(id) ? new Set([...h].filter((x) => x !== id)) : new Set([...h, id])));
  return (
    <div className="space-y-5">
      <PageHead title="Schedule" sub="Every plate from every project on your printers, in the order they'll print.">
        <Segmented
          label="Range"
          options={[
            { id: "1", label: "Day" },
            { id: "7", label: "Week" },
            { id: "14", label: "2 weeks" },
          ]}
          value={String(days)}
          onChange={(v) => setDays(Number(v))}
        />
        <span className="flex items-center rounded-lg border border-edge bg-surface-raised px-3 text-sm font-medium">
          {days === 1 ? dayMonth(sched.from) : `${dayMonth(first.toISOString())} – ${dayMonth(last.toISOString())}`}
        </span>
      </PageHead>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-fg-muted">Show</span>
        {sched.projects
          .filter((p) => sched.printers.some((pr) => pr.slots.some((x) => x.projectId === p.id)))
          .map((p) => (
            <button key={p.id} onClick={() => toggle(p.id)} aria-pressed={!hidden.has(p.id)} className={`flex items-center gap-1.5 rounded-full border px-3 py-1 ${hidden.has(p.id) ? "border-edge text-fg-muted line-through" : "border-edge bg-surface-raised text-fg"}`}>
              <ProjectDot id={p.id} />
              {p.name}
              {p.priority !== "normal" && <span className="text-xs text-fg-muted">{p.priority}</span>}
              {p.late && <span className="text-xs text-status-warn">late</span>}
            </button>
          ))}
        <Link to="/projects" className="ml-auto text-sm text-accent-teal">
          Change the order
        </Link>
      </div>
      <Timeline sched={sched} days={days} hidden={hidden} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Panel title={<span className="flex items-center gap-2">Hands-on jobs · next 24 h</span>} right={<span className="hidden text-xs text-fg-muted sm:block">What to physically do, and when</span>}>
          {sched.jobs.length === 0 ? (
            <p className="px-5 py-4 text-sm text-fg-muted">Nothing to do in the next day.</p>
          ) : (
            <ul className="divide-y divide-edge">
              {sched.jobs.map((j, i) => (
                <li key={i} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                  <span className={`w-24 shrink-0 whitespace-nowrap font-mono text-xs ${j.overdue ? "text-status-warn" : "text-fg"}`}>{j.overdue ? "Now" : new Date(j.at).toLocaleString(undefined, { weekday: new Date(j.at).getDate() === first.getDate() ? undefined : "short", hour: "numeric", minute: "2-digit" })}</span>
                  <span className="w-20 shrink-0 truncate text-fg-muted">{j.printer}</span>
                  <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-md ${j.kind === "material" ? "bg-status-bad/10 text-status-bad" : j.kind === "swap" ? "bg-accent-ginger/10 text-accent-ginger" : "bg-accent-teal/10 text-accent-teal"}`}>
                    <Icon name={JOB_ICON[j.kind]} className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{j.title}</div>
                    <div className="truncate text-xs text-fg-muted">{j.detail}</div>
                  </div>
                  {j.plate && (
                    <Link to={`/p/${j.plate.slug}/plates/${j.plate.id}`} className="btn-ghost min-h-[28px] shrink-0 px-2.5 text-xs">
                      Plate
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Waiting on filament" right={waiting.length > 0 && <Link to="/filament" className="text-sm text-accent-teal">Shelf</Link>}>
          {waiting.length === 0 ? (
            <p className="px-5 py-4 text-sm text-fg-muted">Nothing is held back.</p>
          ) : (
            <ul className="divide-y divide-edge">
              {waiting.map((w) => (
                <li key={`${w.printer}-${w.id}`} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                  <span className="h-3 w-3 shrink-0 rounded-full border border-black/20" style={{ background: w.hex }} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">
                      {w.project} #{w.seq}
                    </div>
                    <div className="truncate text-xs text-fg-muted">
                      {w.filament} · {hours(w.hours)} · {w.printer}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}

export function Printers() {
  const ws = useWorkspace();
  if (!ws.data) return <Spinner />;
  return (
    <div className="space-y-6">
      <PageHead title="Printers" sub={`${ws.data.printers.length} ${ws.data.printers.length === 1 ? "printer" : "printers"}.`}>
        <Link className="btn-ghost" to="/account#printers">
          Add or change printers
        </Link>
      </PageHead>
      <ul className="grid gap-4 md:grid-cols-2">
        {ws.data.printers.map((p) => (
          <li key={p.id} className="card space-y-3 p-5">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-lg bg-surface-sunken text-fg-secondary">
                <Icon name="printer" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{p.name}</div>
                <div className="text-xs text-fg-muted">
                  Bed {p.bed.x} × {p.bed.y} × {p.bed.z} mm
                </div>
              </div>
              <Pill tone={p.printing ? "good" : "muted"} dot>
                {p.printing ? "Printing" : "Idle"}
              </Pill>
            </div>
            {p.printing && (
              <div className="space-y-1.5 text-sm">
                <div className="flex items-center gap-2">
                  <ProjectDot id={p.printing.projectId} />
                  {p.printing.project} #{p.printing.seq} · {p.printing.filament}
                </div>
                {p.printing.progress !== null && <Bar value={p.printing.progress * 100} of={100} colour={projectColour(p.printing.projectId)} className="h-1.5" />}
              </div>
            )}
            {p.next[0] && (
              <div className="text-sm text-fg-muted">
                Next: {p.next[0].project} #{p.next[0].seq} in {p.next[0].filament}
              </div>
            )}
            {p.pausedFor.length > 0 && <div className="text-sm text-status-warn">Paused for {p.pausedFor.map((x) => x.name).join(", ")}</div>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Drop-off links live in each project's Settings for now; this page lists where. */
export function DropOffs() {
  const projects = useProjects();
  if (!projects.data) return <Spinner />;
  const owned = projects.data.filter((p) => p.role === "owner" && !p.archivedAt);
  return (
    <div className="space-y-6">
      <PageHead title="Drop-offs" sub="Links people use to send you files for a project. You review what arrives before it prints." />
      <ul className="card divide-y divide-edge">
        {owned.map((p) => (
          <li key={p.id}>
            <Link to={`/p/${p.slug}/settings#dropoffs`} className="flex items-center gap-3 px-5 py-3.5 hover:bg-surface-sunken/50">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg" style={{ background: projectTint(p.id, 0.16) }}>
                <ProjectDot id={p.id} />
              </span>
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              <span className="text-sm text-fg-muted">Drop-off links</span>
              <Icon name="chevron" className="h-4 w-4 text-fg-muted" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
