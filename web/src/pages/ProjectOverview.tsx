import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Bar, Loading, PartThumb, Spinner } from "../components/bits.tsx";
import { Icon } from "../components/Layout.tsx";
import { Panel, Pill, type Tone } from "../components/ui.tsx";
import { api, type Board, type Part, type ScheduleView, type WorkspaceProject } from "../lib/api.ts";
import { ago, int, kg, plateNo } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import { projectColour } from "../lib/projectColour.ts";
import { useSchedule, useWorkspace } from "../lib/workspace.ts";
import PublicProgress from "./PublicProgress.tsx";

/**
 * A project's Overview tab (PARSEC-T-16.6): what blocks it, how far each step has come, its parts, where its plates
 * sit on the shared printer queues and when they print, and what happened lately. Visitors to a public project see its
 * progress page instead.
 */
export default function ProjectOverview() {
  const { info } = useProject();
  if (!info) return <Spinner />;
  if (!info.role) return <PublicProgress />;
  return <MemberOverview />;
}

function MemberOverview() {
  const { info, base, to } = useProject();
  const ws = useWorkspace();
  const sched = useSchedule(7);
  const card = ws.data?.projects.find((p) => p.id === info!.id);
  if (!ws.data) return <Loading q={ws} what="this project" />;
  if (!card)
    return (
      <Panel>
        <p className="px-5 py-6 text-sm text-fg-muted">
          This project is archived. <Link to="/projects" className="text-accent-teal">Restore it from Projects</Link> to see it here.
        </p>
      </Panel>
    );
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0 space-y-5">
        <Blockers card={card} to={to} />
        <Steps base={base} to={to} card={card} />
        <Parts base={base} to={to} />
      </div>
      <div className="space-y-5">
        {sched.data && <OnThePrinters sched={sched.data} card={card} to={to} />}
        <Activity base={base} to={to} />
      </div>
    </div>
  );
}

function Blockers({ card, to }: { card: WorkspaceProject; to: (p: string) => string }) {
  const items: { title: string; detail: string; action: { label: string; to: string } }[] = [];
  for (const s of card.short)
    items.push({
      title: `Blocked: ${s.name}`,
      detail: s.ahead
        ? `Its next plates need ${kg(s.need)}, after ${kg(s.ahead)} for projects above it on your list; the shelf has ${kg(s.onHand)}. Plates in ${s.name} wait until there's enough.`
        : `Its next plates need ${kg(s.need)}; the shelf has ${kg(s.onHand)}. Plates in ${s.name} wait until there's enough.`,
      action: { label: "Open the shelf", to: "/filament" },
    });
  if (card.status === "paused") items.push({ title: "Paused on every printer", detail: "None of its plates will print until you resume a printer for it.", action: { label: "Resume on Plates", to: to("/queues") } });
  if (card.tooBig > 0) items.push({ title: `${card.tooBig} ${card.tooBig === 1 ? "part is" : "parts are"} too big for any printer`, detail: "Split them, or mark them bought, so the project can finish.", action: { label: "Open parts", to: to("/parts") } });
  if (card.late && card.dueDate) items.push({ title: "Finishes after it's due", detail: "It goes first on the printers until it's back on track. Move it up your list to keep it there.", action: { label: "Projects order", to: "/projects" } });
  if (!items.length) return null;
  return (
    <div className="space-y-3">
      {items.map((b) => (
        <section key={b.title} className="rounded-xl border border-callout-warn-border bg-callout-warn-bg p-4">
          <div className="flex flex-wrap items-start gap-3">
            <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0 text-callout-warn-text" />
            <div className="min-w-[min(100%,16rem)] flex-1 space-y-1">
              <div className="font-semibold text-callout-warn-text">{b.title}</div>
              <p className="text-sm text-callout-warn-text/90">{b.detail}</p>
            </div>
            <Link to={b.action.to} className="btn-primary btn-sm ml-7 shrink-0 sm:ml-0">
              {b.action.label}
            </Link>
          </div>
        </section>
      ))}
    </div>
  );
}

/** Printed pieces per step (or per section, for a build with many steps), from the steps board. */
function Steps({ base, to, card }: { base: string; to: (p: string) => string; card: WorkspaceProject }) {
  const q = useQuery({ queryKey: [base, "board"], queryFn: () => api<Board>(`${base}/board`) });
  if (!q.data) return null;
  const steps = q.data.sections.flatMap((s) => s.steps.map((st) => ({ ...st, section: s.name })));
  if (!steps.length) return null;
  const sum = (list: typeof steps) => {
    let of = 0;
    let done = 0;
    for (const st of list)
      for (const p of st.parts) {
        of += p.qty;
        done += Math.min(p.qty, p.reached[0] ?? 0);
      }
    return { of, done };
  };
  // Few steps: one row each. Many steps in a few sections (the booklet build): bands of consecutive steps. Otherwise sections.
  const banded = steps.length > 8 && q.data.sections.length < 4;
  const bySection = steps.length > 8 && !banded;
  const BANDS = 8;
  const per = Math.ceil(steps.length / BANDS);
  const rows = banded
    ? Array.from({ length: Math.ceil(steps.length / per) }, (_, b) => {
        const band = steps.slice(b * per, (b + 1) * per);
        const pages = band.map((x) => x.page).filter((x): x is number => x !== null);
        return { key: `b${b}`, name: `Steps ${b * per + 1}–${b * per + band.length}`, sub: pages.length ? `pages ${Math.min(...pages)}–${Math.max(...pages)}` : `${band.length} steps`, ...sum(band) };
      })
    : bySection
      ? q.data.sections.map((s) => ({ key: `s${s.id}`, name: s.name, sub: `${s.steps.length} ${s.steps.length === 1 ? "step" : "steps"}`, ...sum(steps.filter((x) => x.section === s.name)) }))
      : steps.map((st) => ({ key: `t${st.id}`, name: st.name, sub: st.section, ...sum([st]) }));
  const tone = (r: { of: number; done: number }): [string, Tone] => (r.of === 0 ? ["No parts", "muted"] : r.done >= r.of ? ["Printed", "good"] : r.done > 0 ? ["Printing", "teal"] : ["Queued", "muted"]);
  return (
    <Panel title={bySection ? "Progress by section" : "Progress by step"} right={<span className="text-xs text-fg-muted">{int(card.progress.pieces)} of {int(card.progress.of)} pieces</span>}>
      <ul className="divide-y divide-edge">
        {rows.map((r, i) => {
          const [label, t] = tone(r);
          return (
            // Name takes what's left and truncates; the bar keeps some room; the pill is never cut off.
            <li key={r.key} className="grid grid-cols-[1.5rem_minmax(0,1fr)_2.5rem_auto] items-center gap-3 px-5 py-3 sm:grid-cols-[1.5rem_minmax(6.5rem,1fr)_minmax(2.5rem,8rem)_auto] sm:gap-4">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-edge text-xs text-fg-secondary">{i + 1}</span>
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{r.name}</div>
                <div className="truncate text-xs text-fg-muted">
                  {int(r.of)} pieces · {r.sub}
                </div>
              </div>
              <Bar value={r.done} of={r.of || 1} colour={projectColour(card.id)} className="h-1.5" />
              <span className="text-right">
                <Pill tone={t} dot>
                  {label}
                </Pill>
              </span>
            </li>
          );
        })}
      </ul>
      <div className="border-t border-edge px-5 py-2.5">
        <Link to={to(card.kind === "falcon" ? "/build" : "/steps")} className="text-sm text-accent-teal">
          Open the steps board
        </Link>
      </div>
    </Panel>
  );
}

function Parts({ base, to }: { base: string; to: (p: string) => string }) {
  const q = useQuery({ queryKey: [base, "parts"], queryFn: () => api<{ parts: Part[] }>(`${base}/parts`) });
  const parts = q.data?.parts ?? [];
  if (!parts.length) return null;
  const shown = [...parts].sort((a, b) => b.qty * b.grams - a.qty * a.grams).slice(0, 6);
  return (
    <Panel title="Parts" right={<Link to={to("/parts")} className="text-sm text-accent-teal">View all {int(parts.length)}</Link>}>
      <ul className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3 xl:grid-cols-6">
        {shown.map((p) => (
          <li key={p.elem} className="min-w-0 space-y-1.5">
            <div className="grid aspect-square place-items-center rounded-lg bg-surface-sunken">
              <PartThumb elem={p.elem} size={88} v={p.hex} className="bg-transparent" />
            </div>
            <div className="flex items-baseline justify-between gap-1">
              <span className="truncate text-sm font-medium">{p.name || p.elem}</span>
              <span className="shrink-0 tabular text-xs text-fg-muted">×{p.qty}</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-fg-muted">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full filament-edge" style={{ background: p.hex }} />
              <span className="truncate">{p.colour}</span>
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Where this project's plates sit on the shared printer queues (PARSEC-T-16.5), and when they print. */
function OnThePrinters({ sched, card, to }: { sched: ScheduleView; card: WorkspaceProject; to: (p: string) => string }) {
  const mine = sched.printers.flatMap((pr) => pr.slots.filter((s) => s.projectId === card.id).map((s) => ({ ...s, printer: pr.name })));
  const byPrinter = sched.printers
    .map((pr) => {
      const i = pr.slots.findIndex((s) => s.projectId === card.id);
      return { pr, i, slot: i >= 0 ? pr.slots[i] : null, before: i > 0 ? pr.slots.slice(0, i) : [] };
    })
    .filter((x) => x.slot || card.printers.some((p) => p.id === x.pr.id));
  const days = new Map<string, typeof mine>();
  for (const s of mine) {
    const d = new Date(s.start);
    const key = d.toDateString();
    days.set(key, [...(days.get(key) ?? []), s]);
  }
  const today = new Date().toDateString();
  const label = (k: string) => (k === today ? "Today" : new Date(k).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }));
  return (
    <Panel title="On the printers" right={<Link to="/schedule" className="text-sm text-accent-teal">Schedule</Link>}>
      <ul className="divide-y divide-edge">
        {byPrinter.map(({ pr, slot, before }) => {
          const others = [...new Set(before.map((b) => b.project))];
          return (
            <li key={pr.id} className="space-y-0.5 px-5 py-3 text-sm">
              <div className="flex items-center gap-2">
                <Icon name="printer" className="h-4 w-4 text-fg-muted" />
                <span className="font-medium">{pr.name}</span>
                {pr.printing?.projectId === card.id && <Pill tone="good" dot>Printing {plateNo(pr.printing.seq)}</Pill>}
              </div>
              <p className="text-fg-muted">
                {slot ? (
                  <>
                    Next:{" "}
                    <Link to={to(`/plates/${slot.id}`)} className="text-fg hover:underline">
                      {plateNo(slot.seq)} in {slot.filament}
                    </Link>
                    , {new Date(slot.start).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}
                    {before.length > 0 && `, after ${before.length} ${before.length === 1 ? "plate" : "plates"} from ${others.join(", ")}`}
                  </>
                ) : (
                  "Nothing of this project on it this week"
                )}
              </p>
            </li>
          );
        })}
      </ul>
      {days.size > 0 && (
        <div className="space-y-1.5 border-t border-edge px-5 py-3 text-sm">
          {[...days.entries()].map(([k, list]) => (
            <div key={k} className="flex gap-3">
              <span className="w-24 shrink-0 font-medium">{label(k)}</span>
              <span className="min-w-0 text-fg-secondary">
                {list.length} {list.length === 1 ? "plate starts" : "plates start"} · {[...new Set(list.map((s) => s.filament))].join(", ")}
              </span>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

interface EventRow {
  id: number;
  at: string;
  action: string;
  plate_id: number | null;
  printer: string | null;
  seq: number | null;
  by: string | null;
  undone_at: string | null;
  after?: Record<string, unknown> | null;
}

const ofPlate = (e: EventRow) => (e.seq !== null ? ` ${plateNo(e.seq)}` : "");
const onPrinter = (e: EventRow) => (e.printer ? ` on ${e.printer.toUpperCase()}` : "");
const ACTION: Record<string, (e: EventRow) => string> = {
  done: (e) => `Printed plate${ofPlate(e)}${onPrinter(e)}`,
  start: (e) => `Started plate${ofPlate(e)}${onPrinter(e)}`,
  failed: (e) => `Plate${ofPlate(e)} failed and went back in the queue`,
  reprint: (e) => `Queued a reprint${e.seq !== null ? ` from plate ${plateNo(e.seq)}` : ""}`,
  check_in: (e) => {
    const a = e.after ?? {};
    const n = Array.isArray(a.failed) ? (a.failed as { count: number }[]).reduce((t, f) => t + f.count, 0) : 0;
    return `Checked in plate${typeof a.plate === "number" ? ` #${a.plate}` : ""}: ${a.outcome === "some" ? `${n} ${n === 1 ? "piece" : "pieces"} to print again` : "all good"}`;
  },
  import: () => "Imported files",
  project_created: () => "Made the project",
  project_updated: () => "Changed the project's details",
  kit_print: () => "Added a kit to print",
  kit_start: () => "Started printing a kit",
  stage_advance: () => "Moved pieces to the next stage",
  stages: () => "Changed the stages",
  libraries: () => "Changed the model libraries",
  share_link_created: () => "Made a drop-off link",
  drop_off: () => "Files arrived through a drop-off link",
  undo: () => "Undid an action",
  materials: () => "Changed the material",
};

function Activity({ base, to }: { base: string; to: (p: string) => string }) {
  const q = useQuery({ queryKey: [base, "events", "quiet"], queryFn: () => api<EventRow[]>(`${base}/events?quiet=1`) });
  return (
    <Panel title="Activity" right={<Link to={to("/log")} className="text-sm text-accent-teal">All</Link>}>
      {!q.data ? (
        <p className="px-5 py-4 text-sm text-fg-muted">Loading…</p>
      ) : q.data.length === 0 ? (
        <p className="px-5 py-4 text-sm text-fg-muted">Nothing yet.</p>
      ) : (
        <ul className="space-y-3 px-5 py-4">
          {q.data.slice(0, 8).map((e) => (
            <li key={e.id} className={`flex gap-3 text-sm ${e.undone_at ? "opacity-50" : ""}`}>
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-edge-strong" />
              <div className="min-w-0">
                <div className="truncate">{(ACTION[e.action] ?? ((x: EventRow) => x.action.replaceAll("_", " ")))(e)}</div>
                <div className="text-xs text-fg-muted">{ago(e.at)}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** On a project's Plates tab: where its next plate sits on each shared printer queue (PARSEC-T-16.5, T-16.6). */
export function SharedQueueNote() {
  const { info, to } = useProject();
  const sched = useSchedule(7, !!info?.role);
  if (!info?.role || !sched.data) return null;
  const mine = new Set(info.printers.map((p) => p.id));
  const rows = sched.data.printers
    .filter((pr) => mine.has(pr.id))
    .map((pr) => {
      const i = pr.slots.findIndex((s) => s.projectId === info.id);
      return { pr, i, slot: i >= 0 ? pr.slots[i] : null };
    })
    .filter((r) => r.i !== 0 && (r.slot || r.pr.slots.length));
  if (!rows.length) return null;
  return (
    <div className="rounded-xl border border-edge bg-surface-sunken px-4 py-3 text-sm">
      <div className="mb-1 font-medium">Printers are shared with your other projects</div>
      <ul className="space-y-0.5 text-fg-secondary">
        {rows.map(({ pr, i, slot }) => (
          <li key={pr.id}>
            {pr.name}:{" "}
            {slot ? (
              <>
                {i} {i === 1 ? "plate" : "plates"} from {[...new Set(pr.slots.slice(0, i).map((s) => s.project))].join(", ")} first, then{" "}
                <Link to={to(`/plates/${slot.id}`)} className="text-fg hover:underline">
                  {plateNo(slot.seq)}
                </Link>{" "}
                ({new Date(slot.start).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })})
              </>
            ) : (
              "busy with other projects all week"
            )}
            .
          </li>
        ))}
      </ul>
      <Link to="/schedule" className="mt-1 inline-block text-accent-teal">
        See the schedule
      </Link>
    </div>
  );
}
