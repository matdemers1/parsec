import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Bar, Empty, Loading, PlateLink } from "../components/bits.tsx";
import { Icon, useProjects, type IconName } from "../components/Layout.tsx";
import { DropOffLinks } from "./Settings.tsx";
import { clock, dayMonth, PageHead, Panel, Pill, ProjectDot, ProjectTile, Segmented, StatusPill, type Tone } from "../components/ui.tsx";
import { type Attention, type ScheduleJob, type ScheduleSlot, type ScheduleView, type WorkspacePrinter, type WorkspaceProject } from "../lib/api.ts";
import { ModelView } from "../components/ModelView.tsx";
import { usePrintersLive, type PrinterLive } from "../lib/printers.ts";
import { active, modelOf, stateOf } from "./Printers.tsx";
import { useSchedule, useWorkspace } from "../lib/workspace.ts";
import { hours, int, pieces, plateNo } from "../lib/format.ts";
import { projectColour, projectTint } from "../lib/projectColour.ts";
import { useSession } from "../lib/session.tsx";
import { BRAND } from "../lib/brand.ts";
import { Popover } from "../components/dialog.tsx";

/* The workshop-wide pages (PARSEC-T-16.2, T-16.4): Home, Schedule and Drop-offs. Printers has its own file. */

export { useWorkspace } from "../lib/workspace.ts";

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

// ---------- Home ----------

const KIND_ICON: Record<Attention["kind"], IconName> = {
  ask: "alert",
  checkin: "check",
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

/** The server writes days as 2026-12-24; people read them as the rest of the page writes them. */
const attentionDetail = (a: Attention) => a.detail.replace(/\b\d{4}-\d\d-\d\d\b/g, dayMonth);

/** Everything Parsec thinks could use you, folded away until you open it: most of it you know, or it can wait. */
function NeedsAttention({ items }: { items: Attention[] }) {
  const bad = items.filter((a) => a.severity === "bad").length;
  return (
    <details className="card group overflow-hidden">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-5 py-3.5 [&::-webkit-details-marker]:hidden">
        <Icon name="chevron" className="h-3.5 w-3.5 text-fg-muted transition group-open:rotate-90" />
        <span className="shrink-0 font-semibold">Needs attention</span>
        {items.length > 0 && <Pill tone={bad ? "bad" : "muted"}>{items.length}</Pill>}
        <span className="hidden min-w-0 flex-1 truncate text-right text-xs text-fg-muted sm:block">{items.length ? `Most urgent: ${attentionTitle(items[0])}` : "Nothing right now"}</span>
      </summary>
      <div className="border-t border-edge">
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
                <div className="text-sm text-fg-muted sm:truncate">{attentionDetail(a)}</div>
              </div>
              {a.projectId !== null && <ProjectDot id={a.projectId} />}
              {a.action && (
                <Link to={a.action.to} className="btn-ghost btn-sm shrink-0">
                  {a.action.label}
                  <Icon name="chevron" className="h-3 w-3" />
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
      </div>
    </details>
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
    if (pr.printing) segs.push({ id: pr.printing.projectId, name: `${pr.printing.project} ${plateNo(pr.printing.seq)} (printing)`, from: 0, to: Math.max(pos(pr.freeAt), 15 * 60_000) });
    for (const s of pr.slots) if (pos(s.start) < span) segs.push({ id: s.projectId, name: `${s.project} ${plateNo(s.seq)} · ${s.filament} · ${hours(s.hours)}`, from: pos(s.start), to: pos(s.end) });
    const last = pr.slots.at(-1);
    return { pr, segs, total: last ? pos(last.end) : pr.printing ? pos(pr.freeAt) : 0 };
  });
  const shown = projects.filter((p) => rows.some((r) => r.segs.some((s) => s.id === p.id)));
  const day = (i: number) => new Date(now + i * 86400_000);
  // A phone has room for the first week: the strip is drawn twice as wide as its row, and the row hides the rest.
  const strip = "absolute inset-y-0 left-0 w-[200%] sm:w-full";
  const row = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[8rem_minmax(0,1fr)_4.5rem]";
  return (
    <Panel
      title={
        <>
          Printer time · next <span className="sm:hidden">7</span>
          <span className="hidden sm:inline">{DAYS}</span> days
        </>
      }
      right={<Link to="/schedule" className="text-sm text-accent-teal">Schedule</Link>}
    >
      <div className="space-y-2 px-5 pb-4 pt-3">
        <div className={`${row} text-[11px] text-fg-muted`}>
          <span className="hidden sm:block" />
          <div className="relative col-span-2 h-4 overflow-hidden sm:col-span-1">
            <div className={`${strip} grid`} style={{ gridTemplateColumns: `repeat(${DAYS}, minmax(0, 1fr))` }}>
              {Array.from({ length: DAYS }, (_, i) => (
                <span key={i} className={`truncate border-l border-edge pl-1.5 ${i === 0 ? "font-medium text-accent-teal" : ""}`}>
                  {i === 0 ? "Today" : day(i).toLocaleDateString(undefined, day(i).getDate() === 1 ? { day: "numeric", month: "short" } : { day: "numeric" })}
                </span>
              ))}
            </div>
          </div>
          <span className="hidden text-right sm:block">Busy for</span>
        </div>
        {rows.map(({ pr, segs, total }) => (
          <div key={pr.id} className={row}>
            <div className="truncate text-sm font-medium" title={pr.name}>
              {pr.name}
            </div>
            <div className="text-right text-xs text-fg-muted tabular sm:order-last">
              {total > 0 && <span className="sm:hidden">busy for </span>}
              {total > span ? `${DAYS}+ days` : total > 0 ? hours(total / 3600_000) : "—"}
            </div>
            <div className="relative col-span-2 h-8 overflow-hidden rounded-md bg-surface-sunken sm:col-span-1">
              <div className={strip}>
                {segs.map((s, i) => (
                  <div
                    key={i}
                    title={s.name}
                    className="absolute inset-y-0 rounded-[4px] border border-surface-raised"
                    style={{ left: `${(100 * s.from) / span}%`, width: `${(100 * (Math.min(s.to, span) - s.from)) / span}%`, background: projectColour(s.id) }}
                  />
                ))}
              </div>
              {segs.length === 0 && <span className="absolute inset-0 grid place-items-center text-xs text-fg-muted">Nothing queued</span>}
              <div className="absolute inset-y-0 left-0 w-0.5 bg-accent-ginger" />
            </div>
          </div>
        ))}
        {shown.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 text-xs text-fg-muted sm:pl-[8.75rem]">
            {shown.map((p) => (
              <span key={p.id} className="flex items-center gap-1.5">
                <ProjectDot id={p.id} />
                {p.name}
              </span>
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
}

/** Projects in the order they matter: unfinished first, then your own ranking (which is the priority). */
export function byImportance(a: WorkspaceProject, b: WorkspaceProject) {
  return Number(a.status === "done") - Number(b.status === "done") || a.rank - b.rank;
}

export function WorkspaceHome() {
  const { session, can } = useSession();
  const ws = useWorkspace();
  const sched = useSchedule(14);
  const live = usePrintersLive();
  if (!ws.data) return <Loading q={ws} what="your workshop" />;
  const { projects, attention, printers } = ws.data;
  const waiting = projects.filter((p) => p.status === "waiting").length;
  const going = projects.filter((p) => p.status !== "done").length - waiting;
  const first = session?.user?.displayName?.split(/\s+/)[0];
  const nextFor = (id: number) => attention.find((a) => a.projectId === id && a.kind !== "finishing");
  const liveBy = new Map((live.data ?? []).map((l) => [l.id, l]));
  const ranked = [...projects].sort(byImportance);
  return (
    <div className="space-y-6">
      <PageHead title={first ? `${greeting()}, ${first}` : greeting()} sub={`${going} ${going === 1 ? "project" : "projects"} in progress${waiting ? `, ${waiting} waiting for files` : ""}.`}>
        <Link className="btn-primary" to="/projects/new">
          <Icon name="plus" className="h-4 w-4" />
          New project
        </Link>
      </PageHead>
      {sched.data?.jobs[0] && <NextJob job={sched.data.jobs[0]} more={sched.data.jobs.length - 1} />}
      {printers.length === 0 && can("printers.manage") && (
        <Empty title="No printers yet" action={<Link className="btn-primary" to="/printers#add-printer">Add a printer</Link>}>
          {BRAND.name} plans plates to fit your printers, so add one before your first project.
        </Empty>
      )}
      {printers.length > 0 && (
        <div className={`grid gap-4 ${printers.length > 1 ? "lg:grid-cols-2" : ""} ${printers.length > 2 ? "2xl:grid-cols-3" : ""}`}>
          {printers.map((pr) => (
            <PrinterNow key={pr.id} printer={pr} live={liveBy.get(pr.id)} />
          ))}
        </div>
      )}
      {sched.data && printers.length > 0 && <Capacity sched={sched.data} projects={projects} />}
      {projects.length === 0 ? (
        <Empty title="No projects yet" action={session?.canCreateProjects ? <Link className="btn-primary" to="/projects/new">New project</Link> : undefined}>
          {session?.canCreateProjects ? "Start one with a 3MF, or a few STLs." : "Ask someone to share one with you."}
        </Empty>
      ) : <RankedProjects projects={ranked} nextFor={nextFor} />}
      <NeedsAttention items={attention} />
    </div>
  );
}

const relDay = (d: Date) => {
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400_000);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return d.toLocaleDateString(undefined, days > 1 && days < 7 ? { weekday: "long" } : { weekday: "short", day: "numeric", month: "short" });
};
const span = (min: number) => (min >= 60 ? `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, "0")}m` : `${Math.max(1, Math.round(min))}m`);

/**
 * One printer on Home: what's on the bed in 3D, how far along it is, and when it'll be done. The finish comes from the
 * printer's own report when it's watched, else from the plan.
 */
function PrinterNow({ printer, live }: { printer: WorkspacePrinter; live: PrinterLive | undefined }) {
  const t = live?.watched && live.connected ? live.telemetry : null;
  const base = stateOf(printer, live);
  // What the printer is complaining about: a small icon to the printer page's errors, so the pill can just say printing.
  const issues = t ? [...t.hms.filter((h) => h.severity !== "info"), ...(t.printError && (t.state === "FAILED" || t.state === "PAUSE") ? [t.printError] : [])] : [];
  const serious = issues.some((h) => h.severity === "fatal" || h.severity === "serious");
  const st = t?.state === "RUNNING" ? { ...base, tone: "good" as Tone } : base;
  const plate = printer.printing;
  const printing = active(t);
  const pct = t && printing ? t.job.percent : plate?.progress != null ? Math.round(plate.progress * 100) : null;
  const left = t && printing && t.job.remainingMin !== null ? t.job.remainingMin : null;
  const finish = left !== null ? new Date(new Date(live!.updatedAt ?? Date.now()).getTime() + left * 60_000) : plate?.finishAt ? new Date(plate.finishAt) : null;
  const fromPlan = left === null && !!plate?.finishAt;
  const paused = t?.state === "PAUSE";
  const up = printer.next[0];
  return (
    <section className="card overflow-hidden">
      <div className="flex items-center gap-3 px-5 pt-4">
        <Link to={`/printers/${printer.ref}`} className="text-lg font-semibold hover:underline">
          {printer.name}
        </Link>
        {modelOf(printer) && <span className="text-sm text-fg-muted">{modelOf(printer)}</span>}
        <span className="flex-1" />
        {issues.length > 0 && (
          <Link
            to={`/printers/${printer.ref}#errors`}
            title={issues.length === 1 ? (issues[0].text ?? `Error ${issues[0].code}`) : `${issues.length} printer errors`}
            aria-label={`${printer.name}: ${issues.length === 1 ? "1 printer error" : `${issues.length} printer errors`}`}
            className={`grid h-6 w-6 place-items-center rounded-md transition hover:bg-surface-sunken ${serious ? "text-status-bad" : "text-status-warn"}`}
          >
            <Icon name="alert" className="h-4 w-4" />
          </Link>
        )}
        <Pill tone={st.tone} dot>
          {st.label}
        </Pill>
      </div>
      {plate ? (
        <div className="grid gap-4 p-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <PlateLink plate={plate} aria-label={`Open ${plate.project} plate ${plate.seq}`} className="block">
            {plate.slug ? (
              <ModelView url={`/api/p/${plate.slug}/plates/${plate.id}/preview.bin`} colour={plate.hex} className="h-52 rounded-xl bg-surface-sunken sm:h-full sm:min-h-[220px]" />
            ) : (
              <div className="h-52 rounded-xl bg-surface-sunken sm:h-full sm:min-h-[220px]" style={{ boxShadow: `inset 0 -6px 0 ${plate.hex}` }} />
            )}
          </PlateLink>
          <div className="flex min-w-0 flex-col gap-3">
            <div className="min-w-0">
              <PlateLink plate={plate} className="flex items-center gap-2 font-medium hover:underline">
                <ProjectDot id={plate.projectId} />
                <span className="truncate">{plate.project}</span>
              </PlateLink>
              <div className="mt-0.5 flex items-center gap-1.5 text-sm text-fg-secondary">
                <span className="tabular">{plateNo(plate.seq)}</span>·
                <span className="h-2.5 w-2.5 rounded-full filament-edge" style={{ background: plate.hex }} />
                {plate.filament} · {pieces(plate.pieces)}
              </div>
            </div>
            {finish && (
              <div>
                <div className="label">{paused ? "Done once resumed" : plate.overdue && fromPlan ? "Was due off the bed" : "Done at"}</div>
                <div className="text-3xl font-semibold leading-tight tabular">{clock(finish.toISOString())}</div>
                <div className="text-sm text-fg-secondary">
                  {relDay(finish)}
                  {left !== null && ` · ${span(left)} left`}
                  {fromPlan && " · from the plan"}
                </div>
              </div>
            )}
            {pct !== null && (
              <div className="mt-auto space-y-1.5">
                <div className="flex items-baseline justify-between text-sm tabular">
                  <span className="font-semibold">{pct}%</span>
                  {t && printing && t.job.layers ? (
                    <span className="text-xs text-fg-muted">
                      layer {t.job.layer ?? 0} of {t.job.layers}
                    </span>
                  ) : null}
                </div>
                <Bar value={pct} of={100} colour={paused ? "rgb(var(--status-warn))" : projectColour(plate.projectId)} className="h-2.5" />
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className={`gap-4 p-5 ${up?.slug && !printing ? "grid sm:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]" : ""}`}>
          {up?.slug && !printing && (
            <PlateLink plate={up} aria-label={`Open ${up.project} plate ${up.seq}`} className="hidden sm:block">
              <ModelView url={`/api/p/${up.slug}/plates/${up.id}/preview.bin`} colour={up.hex} className="h-full min-h-[220px] rounded-xl bg-surface-sunken" />
            </PlateLink>
          )}
          <div className="flex min-w-0 flex-col gap-3 text-sm">
            <p className="text-fg-secondary">{t?.state === "FINISH" ? "Done: clear the bed for the next plate." : printing && t?.job.name ? `Printing ${t.job.name}, a job ${BRAND.name} didn't send.` : up ? "Nothing on the bed." : "Nothing on the bed, and nothing queued."}</p>
            {up && (
              <div className="min-w-0">
                <div className="label">Next up</div>
                <PlateLink plate={up} className="mt-0.5 flex items-center gap-2 text-base font-medium hover:underline">
                  <ProjectDot id={up.projectId} />
                  <span className="truncate">{up.project}</span>
                </PlateLink>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-fg-secondary">
                  <span className="tabular">{plateNo(up.seq)}</span>·
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full filament-edge" style={{ background: up.hex }} />
                    <span className="truncate">{up.slots && up.slots.length > 1 ? `${up.slots.length} colours` : up.filament}</span>·
                  </span>
                  <span className="whitespace-nowrap">
                    {pieces(up.pieces)} · {hours(up.hours)}
                  </span>
                </div>
              </div>
            )}
            {up?.slug && !printing && (
              <PlateLink plate={up} className="btn-ghost mt-auto self-start">
                Open the plate
              </PlateLink>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/** What needs you on a project, in its own row, where its name is already said. */
function projectNote(p: WorkspaceProject, a: Attention | undefined) {
  if (p.status === "waiting") return "No parts yet: add a file";
  if (!a) return null;
  if (a.kind === "late") return "Finishes after it's due";
  return a.title.replace(` for ${p.name}`, "").replace(`${p.name} `, "");
}

/** Every project, most important first: the order you ranked them in. */
function RankedProjects({ projects, nextFor }: { projects: WorkspaceProject[]; nextFor: (id: number) => Attention | undefined }) {
  return (
    <Panel title="Projects" right={<Link to="/projects" className="text-sm text-accent-teal">Reorder</Link>}>
      <ol className="divide-y divide-edge">
        {projects.map((p, i) => {
          const pc = p.progress.percent;
          const note = projectNote(p, nextFor(p.id));
          return (
            <li key={p.id}>
              <Link to={`/p/${p.slug}`} className="grid grid-cols-[1.5rem_auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 px-5 py-3 transition hover:bg-surface-sunken sm:grid-cols-[1.5rem_auto_minmax(0,1fr)_10rem_10.5rem]">
                <span className="text-right tabular text-sm text-fg-muted">{i + 1}</span>
                <ProjectTile id={p.id} />
                <div className="min-w-0">
                  <div className="truncate font-medium">{p.name}</div>
                  <div className="truncate text-xs text-fg-muted">
                    {p.status === "done" ? `All ${pieces(p.progress.of)} printed` : [p.eta && `Est. ${dayMonth(p.eta)}`, p.dueDate && `Due ${dayMonth(p.dueDate)}`, note].filter(Boolean).join(" · ") || "No plates queued"}
                  </div>
                </div>
                {p.progress.of > 0 ? (
                  <div className="col-span-2 col-start-2 space-y-1 sm:col-span-1 sm:col-start-auto">
                    <div className="flex justify-between text-xs tabular">
                      <span className="font-medium">{`${pc.toFixed(pc > 0 && pc < 10 ? 1 : 0)}%`}</span>
                      <span className="text-fg-muted">{`${int(p.progress.pieces)}/${int(p.progress.of)}`}</span>
                    </div>
                    <Bar value={pc} of={100} colour={projectColour(p.id)} className="h-1.5" />
                  </div>
                ) : (
                  <span className="hidden sm:block" />
                )}
                <span className="col-span-2 col-start-2 flex min-w-0 sm:col-span-1 sm:col-start-auto">
                  <StatusPill project={p} />
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

const JOB_TILE: Record<ScheduleJob["kind"], string> = { start: TILE.teal, clear: TILE.teal, swap: TILE.ginger, material: TILE.bad };

/** Home opens on the next thing to do at the printer (PARSEC-T-16.8): a card on a phone, a line on a desktop. */
function NextJob({ job, more }: { job: ScheduleJob; more: number }) {
  return (
    <section className="card flex flex-wrap items-center gap-3 p-4 lg:px-5 lg:py-3">
      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${JOB_TILE[job.kind]}`}>
        <Icon name={JOB_ICON[job.kind]} className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-3 text-xs lg:justify-start">
          <span className="label">Next at the printer</span>
          <span className={`tabular ${job.overdue ? "text-status-warn" : "text-fg-secondary"}`}>{jobTime(job)}</span>
        </div>
        <div className="lg:flex lg:items-baseline lg:gap-2.5">
          <div className="font-semibold">{job.title}</div>
          <div className="min-w-0 text-sm text-fg-muted lg:truncate">
            {job.printer} · {job.detail}
          </div>
        </div>
      </div>
      <div className="flex w-full gap-2 lg:w-auto">
        {job.plate?.slug && (
          <Link to={`/p/${job.plate.slug}/plates/${job.plate.id}`} className="btn-primary flex-1 whitespace-nowrap">
            Open the plate
          </Link>
        )}
        <Link to="/schedule" className="btn-ghost flex-1 whitespace-nowrap">
          {more > 0 ? `${more} more ${more === 1 ? "job" : "jobs"}` : "Schedule"}
        </Link>
      </div>
    </section>
  );
}

// ---------- Schedule (PARSEC-T-16.5) ----------

const WHY: Record<ScheduleSlot["why"], string> = {
  "due date": "its project would miss its due date",
  order: "it's next in your project order",
  loaded: "it uses the filament already loaded",
  "common print": "it's a common print you asked for next",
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

/** What a printer is doing, in a line under its name on the Schedule. */
const laneState = (pr: ScheduleView["printers"][number]) =>
  pr.printing ? (pr.printing.overdue ? "Should be done" : `Printing, free ${clock(pr.freeAt)}`) : pr.slots.length ? "Ready for next plate" : "Nothing queued";

/** Why a plate is where it is, and when: what pressing it on the Schedule opens. */
function SlotDetails({ s }: { s: ScheduleSlot }) {
  return (
    <div className="space-y-3 text-sm">
      <div>
        <div className="flex items-center gap-2 font-semibold">
          <ProjectDot id={s.projectId} />
          <span className="min-w-0 truncate">{s.project}</span>
          <span className="tabular">{plateNo(s.seq)}</span>
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-fg-secondary">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full filament-edge" style={{ background: s.hex }} />
          {s.slots && s.slots.length > 1 ? `${s.slots.length} colours` : s.filament} · {pieces(s.pieces)}
        </div>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        <dt className="text-fg-muted">Prints</dt>
        <dd className="tabular">
          {dayTime(s.start)}, for {hours(s.hours)}
        </dd>
        <dt className="text-fg-muted">Here because</dt>
        <dd>{WHY[s.why]}</dd>
        {(s.materialChange || s.swap) && (
          <>
            <dt className="text-fg-muted">First</dt>
            <dd>{s.materialChange ? `clean the plate and load ${s.filament}` : `load ${s.filament}`}</dd>
          </>
        )}
      </dl>
      {s.slug && (
        <PlateLink plate={s} className="btn-ghost btn-sm">
          Open the plate
        </PlateLink>
      )}
    </div>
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
  const tick = (t: number) => (days === 1 ? new Date(t).toLocaleTimeString(undefined, { hour: "numeric" }) : new Date(t).toLocaleDateString(undefined, { weekday: "short", day: "numeric" }));
  // How wide the strip really is, for which plates have room for their number and filament.
  const strip = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!strip.current) return;
    const seen = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    seen.observe(strip.current);
    return () => seen.disconnect();
  }, []);
  const [open, setOpen] = useState<{ id: number; at: HTMLElement } | null>(null);
  const shown = open && sched.printers.flatMap((pr) => pr.slots).find((s) => s.id === open.id);
  const slots = sched.printers.flatMap((pr) => pr.slots);
  const nowIn = now >= start && now <= start + span;
  return (
    <Panel>
      <div className="overflow-x-auto">
        <div className="min-w-[640px]">
          <div className="flex border-b border-edge bg-surface-sunken">
            <div className="w-44 shrink-0" />
            <div ref={strip} className="relative h-9 flex-1">
              {ticks.map((t, i) => (
                <span key={t} className={`absolute inset-y-0 flex items-center border-l border-edge pl-2 text-xs ${i === 0 && days > 1 ? "font-medium text-accent-teal" : "text-fg-secondary"}`} style={{ left: `${x(t)}%` }}>
                  {tick(t)}
                </span>
              ))}
              {nowIn && <span className="absolute bottom-0 z-20 h-2 w-2 -translate-x-1/2 translate-y-1/2 rounded-full bg-accent-ginger" style={{ left: `${x(now)}%` }} title="Now" />}
            </div>
          </div>
          {sched.printers.map((pr) => (
            <div key={pr.id} className="flex border-b border-edge last:border-b-0">
              <div className="w-44 shrink-0 space-y-0.5 px-4 py-4">
                <div className="truncate text-sm font-semibold" title={pr.name}>
                  {pr.name}
                </div>
                <div className="text-xs text-fg-muted">{laneState(pr)}</div>
                {pr.queued > 0 && <div className="text-xs text-fg-muted">{pr.queued} queued</div>}
              </div>
              <div className="relative h-[104px] flex-1">
                {ticks.map((t) => (
                  <span key={t} className="absolute inset-y-0 border-l border-edge" style={{ left: `${x(t)}%` }} />
                ))}
                {pr.printing &&
                  (() => {
                    const p = pr.printing;
                    const left = Math.max(0, x(new Date(p.startedAt ?? sched.from).getTime()));
                    const w = Math.max(0.6, x(new Date(pr.freeAt).getTime()) - left);
                    return (
                      <div
                        className="absolute top-5 h-[68px] overflow-hidden rounded-md border-2 border-dashed px-1 py-1.5 text-xs"
                        style={{ left: `${left}%`, width: `${w}%`, borderColor: projectColour(p.projectId), background: projectTint(p.projectId, 0.12) }}
                        title={`${p.project} ${plateNo(p.seq)} · ${p.filament} · printing now`}
                      >
                        {(w / 100) * width > 50 && (
                          <>
                            <div className="truncate font-medium tabular">{plateNo(p.seq)}</div>
                            <div className="truncate text-[11px] text-fg-muted">Printing</div>
                          </>
                        )}
                      </div>
                    );
                  })()}
                {pr.slots.map((s) => {
                  const t0 = new Date(s.start).getTime();
                  const t1 = new Date(s.end).getTime();
                  if (t0 > start + span) return null;
                  const w = x(Math.min(t1, start + span)) - x(t0);
                  const px = (w / 100) * width;
                  return (
                    <div key={s.id} className="absolute top-5 h-[68px]" style={{ left: `${x(t0)}%`, width: `${w}%`, opacity: hidden.has(s.projectId) ? 0.25 : 1 }}>
                      {s.materialChange ? <Marker kind="material" /> : s.swap ? <Marker kind="swap" /> : null}
                      <button
                        type="button"
                        aria-label={`${s.project} ${plateNo(s.seq)}, ${s.filament}, ${dayTime(s.start)}`}
                        aria-haspopup="dialog"
                        aria-expanded={open?.id === s.id}
                        onClick={(e) => setOpen(open?.id === s.id ? null : { id: s.id, at: e.currentTarget })}
                        className="absolute inset-y-0 left-px right-px min-w-[6px] overflow-hidden rounded-md border px-2 py-1.5 text-left align-top text-xs hover:brightness-110"
                        style={{ background: projectTint(s.projectId, 0.16), borderColor: projectTint(s.projectId, 0.45), boxShadow: `inset 3px 0 0 ${projectColour(s.projectId)}` }}
                      >
                        {px > 58 && (
                          <span className="absolute inset-x-2 top-1.5">
                            <span className="flex items-center gap-1 font-medium">
                              {px > 76 && <span className="h-2 w-2 shrink-0 rounded-full filament-edge" style={{ background: s.hex }} />}
                              <span className="truncate">
                                <span className="tabular">{plateNo(s.seq)}</span>
                                {px > 120 && ` ${s.filament}`}
                              </span>
                            </span>
                            <span className="block truncate tabular text-[11px] text-fg-muted">{hours(s.hours)}</span>
                          </span>
                        )}
                      </button>
                    </div>
                  );
                })}
                {nowIn && <div className="pointer-events-none absolute inset-y-0 z-20 w-0.5 -translate-x-1/2 bg-accent-ginger" style={{ left: `${x(now)}%` }} />}
              </div>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-edge px-4 py-2.5 text-xs text-fg-secondary">
            {nowIn && (
              <span className="flex items-center gap-1.5">
                <span className="h-3.5 w-0.5 bg-accent-ginger" />
                Now
              </span>
            )}
            {slots.some((s) => s.swap && !s.materialChange) && (
              <span className="flex items-center gap-1.5">
                <span className="grid h-3.5 w-3.5 place-items-center rounded-full bg-accent-ginger text-[8px] text-fg-on-accent">↻</span>Spool swap
              </span>
            )}
            {slots.some((s) => s.materialChange) && (
              <span className="flex items-center gap-1.5">
                <span className="grid h-3.5 w-3.5 place-items-center rounded-[4px] bg-status-bad text-[8px] font-bold text-fg-on-accent">M</span>Material change
              </span>
            )}
            {slots.length > 0 && <span className="ml-auto text-fg-muted">Press a plate to see when it prints and why</span>}
          </div>
        </div>
      </div>
      {open && shown && (
        <Popover at={open.at} label={`${shown.project} ${plateNo(shown.seq)}`} onClose={() => setOpen(null)}>
          <SlotDetails s={shown} />
        </Popover>
      )}
    </Panel>
  );
}

const FIRST = 4;

/** The Schedule on a phone: each printer's plates in order, as a strip two weeks long can't be read there. */
function Lanes({ sched, hidden }: { sched: ScheduleView; hidden: Set<number> }) {
  const [all, setAll] = useState<Set<number>>(new Set());
  return (
    <div className="space-y-4">
      {sched.printers.map((pr) => {
        const slots = pr.slots.filter((s) => !hidden.has(s.projectId));
        const shown = all.has(pr.id) ? slots : slots.slice(0, FIRST);
        return (
          <Panel key={pr.id} title={pr.name} right={<span className="text-xs text-fg-muted">{laneState(pr)}</span>}>
            {pr.printing && (
              <PlateLink plate={pr.printing} className="flex items-center gap-3 border-b border-edge px-5 py-3 text-sm">
                <LaneRow projectId={pr.printing.projectId} project={pr.printing.project} seq={pr.printing.seq} hex={pr.printing.hex} sub={`${pr.printing.filament} · on the bed until ${dayTime(pr.freeAt)}`} />
              </PlateLink>
            )}
            {shown.length === 0 && !pr.printing && <p className="px-5 py-4 text-sm text-fg-muted">{pr.slots.length ? "Only plates from projects you've hidden." : "Nothing queued."}</p>}
            <ul className="divide-y divide-edge">
              {shown.map((s) => (
                <li key={s.id}>
                  <PlateLink plate={s} className="flex items-center gap-3 px-5 py-3 text-sm">
                    <LaneRow
                      projectId={s.projectId}
                      project={s.project}
                      seq={s.seq}
                      hex={s.hex}
                      sub={`${dayTime(s.start)} · ${hours(s.hours)}`}
                      first={s.materialChange ? `Change material, load ${s.filament}` : s.swap ? `Load ${s.filament}` : undefined}
                    />
                  </PlateLink>
                </li>
              ))}
            </ul>
            {slots.length > FIRST && (
              <button className="w-full border-t border-edge px-5 py-3 text-left text-sm font-medium text-accent-teal" aria-expanded={all.has(pr.id)} onClick={() => setAll((a) => (a.has(pr.id) ? new Set([...a].filter((x) => x !== pr.id)) : new Set([...a, pr.id])))}>
                {all.has(pr.id) ? "Show fewer" : `${slots.length - FIRST} more`}
              </button>
            )}
          </Panel>
        );
      })}
    </div>
  );
}

function LaneRow({ projectId, project, seq, hex, sub, first }: { projectId: number; project: string; seq: number; hex: string; sub: string; first?: string }) {
  return (
    <>
      <span className="w-1 shrink-0 self-stretch rounded-full" style={{ background: projectColour(projectId) }} />
      <span className="min-w-0 flex-1">
        <span className="flex gap-1.5 font-medium">
          <span className="truncate">{project}</span>
          <span className="tabular">{plateNo(seq)}</span>
        </span>
        <span className="block truncate text-xs text-fg-muted tabular">{sub}</span>
        {first && <span className="block truncate text-xs text-accent-ginger">{first}</span>}
      </span>
      <span className="h-3 w-3 shrink-0 rounded-full filament-edge" style={{ background: hex }} />
    </>
  );
}

const JOB_ICON: Record<ScheduleView["jobs"][number]["kind"], IconName> = { start: "play", clear: "hand", swap: "swap", material: "drop" };

/** "4:16 PM" today, "Tue 4:16 PM" after. */
const dayTime = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: new Date(iso).toDateString() === new Date().toDateString() ? undefined : "short", hour: "numeric", minute: "2-digit" });
const jobTime = (j: ScheduleJob) => (j.overdue ? "Now" : dayTime(j.at));

export function Schedule() {
  const { can } = useSession();
  const [days, setDays] = useState(7);
  const [hidden, setHidden] = useState<Set<number>>(new Set());
  const s = useSchedule(days);
  if (!s.data) return <Loading q={s} what="the schedule" />;
  const sched = s.data;
  const sub = "Every plate from every project on your printers, in the order they'll print.";
  if (!sched.printers.length)
    return (
      <div className="space-y-5">
        <PageHead title="Schedule" sub={sub} />
        <Empty title="No printers yet" action={can("printers.manage") ? <Link className="btn-primary" to="/printers#add-printer">Add a printer</Link> : undefined}>
          {can("printers.manage") ? "The schedule shows what each printer prints next, and when." : "The schedule fills in when someone shares a printer with you."}
        </Empty>
      </div>
    );
  const first = new Date(sched.from);
  const last = new Date(first.getTime() + (days - 1) * 86400_000);
  const waiting = sched.printers.flatMap((pr) => pr.waiting.map((w) => ({ ...w, printer: pr.name })));
  const queued = sched.projects.filter((p) => sched.printers.some((pr) => pr.slots.some((x) => x.projectId === p.id)));
  const toggle = (id: number) => setHidden((h) => (h.has(id) ? new Set([...h].filter((x) => x !== id)) : new Set([...h, id])));
  return (
    <div className="space-y-5">
      <PageHead title="Schedule" sub={sub}>
        <span className="self-center px-1 text-sm text-fg-secondary">{days === 1 ? dayMonth(sched.from) : `${dayMonth(first.toISOString())} – ${dayMonth(last.toISOString())}`}</span>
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
      </PageHead>
      {queued.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-fg-muted">Show</span>
          {queued.map((p) => (
            <button key={p.id} onClick={() => toggle(p.id)} aria-pressed={!hidden.has(p.id)} className={`flex items-center gap-1.5 rounded-full border px-3 py-1 ${hidden.has(p.id) ? "border-edge text-fg-muted line-through" : "border-edge bg-surface-raised text-fg"}`}>
              <ProjectDot id={p.id} />
              {p.name}
              {p.late && <span className="text-xs text-status-warn">late</span>}
            </button>
          ))}
          <Link to="/projects" className="ml-auto text-sm text-accent-teal">
            Change the order
          </Link>
        </div>
      )}
      <div className="hidden md:block">
        <Timeline sched={sched} days={days} hidden={hidden} />
      </div>
      <div className="md:hidden">
        <Lanes sched={sched} hidden={hidden} />
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Panel title="Hands-on jobs · next 24 h" right={<span className="hidden text-xs text-fg-muted sm:block">What to physically do, and when</span>}>
          {sched.jobs.length === 0 ? (
            <p className="px-5 py-4 text-sm text-fg-muted">Nothing to do in the next day.</p>
          ) : (
            <ul className="divide-y divide-edge">
              {sched.jobs.map((j, i) => {
                const row = (
                  <>
                    <span className={`hidden w-20 shrink-0 whitespace-nowrap tabular text-xs sm:block ${j.overdue ? "text-status-warn" : "text-fg"}`}>{jobTime(j)}</span>
                    <span className="hidden w-28 shrink-0 truncate text-fg-muted sm:block" title={j.printer}>
                      {j.printer}
                    </span>
                    <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-md ${JOB_TILE[j.kind]}`}>
                      <Icon name={JOB_ICON[j.kind]} className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      {/* On a phone the time and the printer share a line above the job, which needs the width. */}
                      <div className="truncate text-xs text-fg-muted sm:hidden">
                        <span className={`tabular ${j.overdue ? "text-status-warn" : "text-fg"}`}>{jobTime(j)}</span> · {j.printer}
                      </div>
                      <div className="font-medium sm:truncate">{j.title}</div>
                      <div className="truncate text-xs text-fg-muted">{j.detail}</div>
                    </div>
                  </>
                );
                const look = "flex items-center gap-3 px-5 py-2.5 text-sm";
                return (
                  <li key={i}>
                    {j.plate?.slug ? (
                      <Link to={`/p/${j.plate.slug}/plates/${j.plate.id}`} className={`${look} outline-offset-[-2px] transition hover:bg-surface-sunken`}>
                        {row}
                        <Icon name="chevron" className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                      </Link>
                    ) : (
                      <div className={look}>{row}</div>
                    )}
                  </li>
                );
              })}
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
                  <span className="h-3 w-3 shrink-0 rounded-full filament-edge" style={{ background: w.hex }} />
                  <div className="min-w-0 flex-1">
                    <PlateLink plate={w} className="flex gap-1.5 font-medium hover:underline">
                      <span className="truncate">{w.project}</span>
                      <span className="tabular">{plateNo(w.seq)}</span>
                    </PlateLink>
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

/** Drop-off links for every project you own, in one place (PARSEC-REQ-032, PARSEC-T-16.7). /s/:token is unchanged. */
export function DropOffs() {
  const projects = useProjects();
  if (!projects.data) return <Loading q={projects} what="your projects" />;
  const owned = projects.data.filter((p) => p.role === "owner" && !p.archivedAt && p.kind !== "falcon");
  return (
    <div className="space-y-6">
      <PageHead title="Drop-offs" sub="Links for people without an account: they send .stl and .3mf files, pick a colour and how many, and the parts go into that project's queue under a step with their name. The same link shows them what has printed." />
      {owned.length === 0 ? (
        <Empty title="No project to drop off into" action={<Link className="btn-primary" to="/projects">Projects</Link>}>
          Drop-off links belong to a project you own. Start one, and make its links here.
        </Empty>
      ) : (
        owned.map((p) => (
          <section key={p.id} id={p.slug} className="card scroll-mt-20 overflow-hidden">
            <div className="flex items-center gap-3 border-b border-edge px-5 py-3.5">
              <ProjectDot id={p.id} />
              <Link to={`/p/${p.slug}`} className="min-w-0 flex-1 truncate font-semibold hover:underline">
                {p.name}
              </Link>
              <span className="text-xs text-fg-muted">{p.public ? "public" : "private"}</span>
            </div>
            <DropOffLinks base={`/api/p/${p.slug}`} bare />
          </section>
        ))
      )}
      <p className="text-xs text-fg-muted">Anyone with a link can send files into that project, so send it only to the person it's for. Turn it off any time; what they sent stays.</p>
    </div>
  );
}
