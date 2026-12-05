import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Bar, Empty, Spinner } from "../components/bits.tsx";
import { Icon, useProjects, type IconName } from "../components/Layout.tsx";
import { clock, dayMonth, PageHead, Panel, Pill, PriorityPill, ProjectDot, ProjectTile, StatusPill, type Tone } from "../components/ui.tsx";
import { api, type Attention, type ScheduleView, type Workspace, type WorkspaceProject } from "../lib/api.ts";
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

function useSchedule(limit = 1) {
  return useQuery({ queryKey: ["schedule", limit], queryFn: () => api<ScheduleView>(`/api/schedule?limit=${limit}`), refetchInterval: 120_000 });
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

/** Each printer's queued time over the next two weeks, one project after another in priority order. */
function Capacity({ sched, projects }: { sched: ScheduleView; projects: WorkspaceProject[] }) {
  const span = DAYS * 24;
  const now = Date.now();
  const rows = sched.printers.map((pr) => {
    const segs: { id: number; name: string; from: number; to: number }[] = [];
    let t = 0;
    if (pr.printing) {
      const elapsed = pr.printing.startedAt ? (now - new Date(pr.printing.startedAt).getTime()) / 3600_000 : 0;
      const left = Math.max(0.25, pr.printing.hours - elapsed);
      segs.push({ id: pr.printing.projectId, name: `${pr.printing.project} #${pr.printing.seq} (printing)`, from: 0, to: left });
      t = left;
    }
    for (const l of pr.projects) {
      if (l.paused || t >= span) continue;
      segs.push({ id: l.projectId, name: `${l.project}: ${l.queued} ${l.queued === 1 ? "plate" : "plates"}, ${hours(l.hours)}`, from: t, to: t + l.hours });
      t += l.hours;
    }
    return { pr, segs, total: t };
  });
  const shown = projects.filter((p) => rows.some((r) => r.segs.some((s) => s.id === p.id)));
  const day = (i: number) => new Date(now + i * 86400_000);
  return (
    <Panel title="Printer time · next 14 days">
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
              <div className="relative h-8 flex-1 rounded-md bg-surface-sunken">
                {segs.map((s, i) => (
                  <div
                    key={i}
                    title={s.name}
                    className="absolute inset-y-0 rounded-[5px] border border-surface-raised"
                    style={{ left: `${(100 * s.from) / span}%`, width: `${(100 * (Math.min(s.to, span) - s.from)) / span}%`, background: projectColour(s.id) }}
                  />
                ))}
                {segs.length === 0 && <span className="absolute inset-0 grid place-items-center text-xs text-fg-muted">Nothing queued</span>}
                <div className="absolute inset-y-[-4px] left-0 w-0.5 rounded bg-accent-ginger" />
              </div>
              <div className="w-20 shrink-0 pl-3 text-right text-xs text-fg-muted tabular">{total > span ? `${Math.round(total / 24)} d queued` : hours(total)}</div>
            </div>
          ))}
          <div className="ml-24 mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-fg-muted">
            {shown.map((p) => (
              <span key={p.id} className="flex items-center gap-1.5">
                <ProjectDot id={p.id} />
                {p.name}
              </span>
            ))}
            <span className="basis-full">Print time in priority order; paused projects are left out.</span>
          </div>
        </div>
      </div>
    </Panel>
  );
}

export function WorkspaceHome() {
  const { session } = useSession();
  const ws = useWorkspace();
  const sched = useSchedule();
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

// ---------- first versions, until R5 and R7 ----------

/** Until the cross-project timeline (R5): each printer's queue, project by project. */
export function Schedule() {
  const s = useSchedule(4);
  if (!s.data) return <Spinner />;
  return (
    <div className="space-y-6">
      <PageHead title="Schedule" sub="Every project's plates on your printers, in priority order." />
      {s.data.printers.map((pr) => (
        <Panel key={pr.id} title={pr.name} right={pr.printing && <span className="text-sm text-fg-muted">Printing {pr.printing.project} #{pr.printing.seq}</span>}>
          <ul className="divide-y divide-edge">
            {pr.projects.map((l) => (
              <li key={l.projectId} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                <ProjectDot id={l.projectId} />
                <Link to={`/p/${l.slug}/queues`} className="min-w-0 flex-1 truncate font-medium hover:underline">
                  {l.project}
                </Link>
                {l.paused && <Pill tone="warn">Paused here</Pill>}
                <span className="flex gap-1">
                  {l.plates.map((p) => (
                    <span key={p.id} className="h-3 w-3 rounded-full border border-edge-strong" style={{ background: p.hex }} title={`#${p.seq} ${p.filament}${p.short ? " (short)" : ""}`} />
                  ))}
                </span>
                <span className="w-36 text-right text-fg-muted tabular">
                  {l.queued} {l.queued === 1 ? "plate" : "plates"} · {hours(l.hours)}
                </span>
              </li>
            ))}
            {pr.projects.length === 0 && <li className="px-5 py-3 text-sm text-fg-muted">Nothing queued.</li>}
          </ul>
        </Panel>
      ))}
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
