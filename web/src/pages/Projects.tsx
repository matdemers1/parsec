import { closestCenter, DndContext, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type DragEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { Bar, Loading } from "../components/bits.tsx";
import { Icon, useProjects } from "../components/Layout.tsx";
import { dayMonth, PageHead, Panel, ProjectDot, StatusPill, Tabs } from "../components/ui.tsx";
import { api, type SetupProject, type WorkspaceProject } from "../lib/api.ts";
import { holdFiles } from "../lib/newProject.ts";
import { filesFromDrop } from "../lib/upload.ts";
import { int } from "../lib/format.ts";
import { projectColour } from "../lib/projectColour.ts";
import { useSession } from "../lib/session.tsx";
import { useToast } from "../lib/toast.tsx";
import { useWorkspace } from "../lib/workspace.ts";
import { DueDateInput, usePatchProject } from "../components/projectFields.tsx";
import { materialLabel } from "../lib/materials.ts";
import { useAsk } from "../components/dialog.tsx";

/**
 * Every project in one ranked list (PARSEC-T-16.4): the order is the priority, so drag a project up to print it sooner
 * (the Schedule mixes plates onto shared printers in this order). Set due dates in place, archive finished ones, start
 * new ones. High/normal/low priority went on 7 Dec 2026: the owner wanted to rack and stack instead.
 */

type Tab = "active" | "archived" | "shared";

const usePatch = usePatchProject;

// Grid columns: grip, place, project, status, progress, due, finish, archive. Below md the same cells stack into a card:
// the project and its archive button, then status and finish, then progress, then due.
const COLS = "grid items-center gap-x-3 md:grid-cols-[18px_20px_minmax(160px,1fr)_140px_110px_116px_64px_28px]";

function DueDate({ p, onChange }: { p: WorkspaceProject; onChange: (v: string | null) => void }) {
  return <DueDateInput value={p.dueDate} late={p.late} label={`Due date for ${p.name}`} onChange={onChange} />;
}

function Row({ p, n, owner }: { p: WorkspaceProject; n: number; owner: boolean }) {
  const patch = usePatch();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: p.id, disabled: !owner });
  const pc = p.progress.percent;
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`${COLS} grid-cols-[18px_20px_minmax(0,1fr)_auto_28px] gap-y-2 border-b border-edge px-4 py-3 text-sm last:border-b-0 ${isDragging ? "relative z-10 bg-surface-sunken shadow-lg" : "bg-surface-raised"}`}
    >
      <button className={`text-fg-muted ${owner ? "cursor-grab touch-none hover:text-fg" : "invisible"}`} aria-label={`Move ${p.name}`} {...attributes} {...listeners}>
        <Icon name="grip" className="h-4 w-4" />
      </button>
      <span className="text-right tabular text-sm text-fg-muted" aria-label={`Number ${n}`}>
        {n}
      </span>
      <Link to={`/p/${p.slug}`} className="col-span-2 min-w-0 hover:underline md:col-span-1">
        <div className="flex items-center gap-2">
          <ProjectDot id={p.id} />
          <span className="truncate font-medium">{p.name}</span>
        </div>
        <div className="truncate pl-4 text-xs text-fg-muted">
          {materialLabel(p.material)} · {p.public ? "public page" : "private"}
        </div>
      </Link>
      <div className="col-start-3 row-start-2 md:col-start-auto md:row-start-auto">
        <StatusPill project={p} />
      </div>
      <div className="col-span-3 col-start-3 row-start-3 flex items-center gap-2 md:col-span-1 md:col-start-auto md:row-start-auto">
        <Bar value={pc} of={100} colour={projectColour(p.id)} className="h-1.5" />
        <span className="w-12 shrink-0 text-right tabular text-xs text-fg-secondary">{p.progress.of ? `${pc.toFixed(pc > 0 && pc < 10 ? 1 : 0)}%` : "—"}</span>
      </div>
      <div className="col-span-3 col-start-3 row-start-4 flex items-center gap-2 md:col-span-1 md:col-start-auto md:row-start-auto md:block">
        <span className="text-xs text-fg-muted md:hidden">Due</span>
        {owner ? (
          <DueDate p={p} onChange={(v) => patch.mutate({ slug: p.slug, body: { dueDate: v } })} />
        ) : (
          <span className="tabular text-xs text-fg-secondary">{p.dueDate ? dayMonth(p.dueDate) : "—"}</span>
        )}
      </div>
      <div className="col-span-2 col-start-4 row-start-2 justify-self-end tabular text-xs text-fg-secondary md:col-span-1 md:col-start-auto md:row-start-auto md:justify-self-auto">
        {p.eta && <span className="font-sans text-fg-muted md:hidden">Finish </span>}
        {p.eta ? dayMonth(p.eta) : <span className="hidden md:inline">—</span>}
      </div>
      <div className="col-start-5 row-start-1 md:col-start-auto md:row-start-auto">
        {owner && (
          <button className="grid h-7 w-7 place-items-center rounded-md text-fg-muted hover:bg-surface-sunken hover:text-fg" title="Archive: put it away, keeping its files and history" aria-label={`Archive ${p.name}`} onClick={() => patch.mutate({ slug: p.slug, body: { archived: true } })}>
            <Icon name="archive" className="h-4 w-4" />
          </button>
        )}
      </div>
    </li>
  );
}

function ActiveList({ projects }: { projects: WorkspaceProject[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [order, setOrder] = useState(projects.map((p) => p.id));
  useEffect(() => setOrder(projects.map((p) => p.id)), [projects]);
  const byId = new Map(projects.map((p) => [p.id, p]));
  const save = useMutation({
    mutationFn: (ids: number[]) => api("/api/projects/order", { method: "PUT", json: { ids } }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["workspace"] });
      void qc.invalidateQueries({ queryKey: ["projects"] });
      void qc.invalidateQueries({ queryKey: ["schedule"] });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 4 } }), useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const next = arrayMove(order, order.indexOf(Number(e.active.id)), order.indexOf(Number(e.over.id)));
    setOrder(next);
    save.mutate(next.filter((id) => byId.get(id)?.role === "owner"));
  };
  return (
    <Panel>
      <div className="overflow-x-auto">
        <div className="md:min-w-[840px]">
          <div className={`${COLS} hidden md:grid border-b border-edge bg-surface-sunken px-4 py-2 text-xs font-medium text-fg-muted`}>
            <span />
            <span className="text-right">#</span>
            <span>Project</span>
            <span>Status</span>
            <span>Progress</span>
            <span>Due</span>
            <span>Finish</span>
            <span />
          </div>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={order} strategy={verticalListSortingStrategy}>
              <ul>
                {order
                  .filter((id) => byId.has(id))
                  .map((id, i) => {
                    const p = byId.get(id)!;
                    return <Row key={id} p={p} n={i + 1} owner={p.role === "owner"} />;
                  })}
              </ul>
            </SortableContext>
          </DndContext>
          {projects.length === 0 && <p className="px-5 py-6 text-center text-sm text-fg-muted">No projects here.</p>}
        </div>
      </div>
    </Panel>
  );
}

/** Finished projects: every piece printed. They leave the ranked list (nothing left to print) until archived. */
function DoneList({ projects }: { projects: WorkspaceProject[] }) {
  const patch = usePatch();
  if (!projects.length) return null;
  return (
    <Panel title={`Done · ${projects.length}`}>
      <ul className="divide-y divide-edge">
        {projects.map((p) => (
          <li key={p.id} className="flex items-center gap-3 px-5 py-3 text-sm">
            <ProjectDot id={p.id} />
            <Link to={`/p/${p.slug}`} className="min-w-0 flex-1 truncate font-medium hover:underline">
              {p.name}
            </Link>
            <span className="text-xs text-fg-muted">{int(p.progress.of)} pieces printed</span>
            {p.role === "owner" && (
              <button className="btn-ghost btn-sm" title="Archive: put it away, keeping its files and history" onClick={() => patch.mutate({ slug: p.slug, body: { archived: true } })}>
                <Icon name="archive" className="h-3.5 w-3.5" />
                Archive
              </button>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function ArchivedList() {
  const patch = usePatch();
  const all = useProjects();
  const list = (all.data ?? []).filter((p) => p.role && p.archivedAt);
  return (
    <Panel>
      {list.length === 0 ? (
        <p className="px-5 py-6 text-center text-sm text-fg-muted">Nothing archived. Finished projects you archive land here, files and history kept.</p>
      ) : (
        <ul className="divide-y divide-edge">
          {list.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-5 py-3 text-sm">
              <ProjectDot id={p.id} />
              <Link to={`/p/${p.slug}`} className="min-w-0 flex-1 truncate font-medium hover:underline">
                {p.name}
              </Link>
              <span className="text-xs text-fg-muted">
                {int(p.pieces)} pieces · archived {dayMonth(p.archivedAt!)}
              </span>
              {p.role === "owner" && (
                <button className="btn-ghost btn-sm" onClick={() => patch.mutate({ slug: p.slug, body: { archived: false } })}>
                  <Icon name="restore" className="h-3.5 w-3.5" />
                  Restore
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Bring in a project exported from here or another install (PARSEC-T-36.5): it comes in as a new project of yours. */
function ImportProject() {
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  return (
    <label className={`btn-ghost cursor-pointer ${busy ? "pointer-events-none opacity-60" : ""}`} title="A project exported from Settings, here or on another server">
      <Icon name="import" className="h-4 w-4" />
      {busy ? "Importing…" : "Import"}
      <input
        type="file"
        accept=".zip,application/zip"
        className="sr-only"
        disabled={busy}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          setBusy(true);
          try {
            const r = await api<{ slug: string; rows: Record<string, number> }>("/api/projects/import", { method: "POST", body: file, headers: { "Content-Type": "application/zip" } });
            toast({ text: `Imported, with ${r.rows.parts ?? 0} parts. It plans on your printers now.`, tone: "good" });
            await qc.invalidateQueries();
            navigate(`/p/${r.slug}`);
          } catch (err) {
            toast({ text: (err as Error).message, tone: "bad" });
          } finally {
            setBusy(false);
          }
        }}
      />
    </label>
  );
}

/** Projects still in the guided New project flow (PARSEC-T-6.7): carry on, or throw away. */
function BeingSetUp() {
  const { confirm } = useAsk();
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: ["projects-setup"], queryFn: () => api<SetupProject[]>("/api/projects/setup") });
  const drop = useMutation({
    mutationFn: (slug: string) => api(`/api/p/${slug}/setup`, { method: "DELETE" }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["projects-setup"] }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (!list.data?.length) return null;
  return (
    <Panel title="Still being set up">
      <ul className="divide-y divide-edge">
        {list.data.map((p) => (
          <li key={p.id} className="flex items-center gap-3 px-5 py-3 text-sm">
            <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
            <span className="text-xs text-fg-muted">{p.imports ? "file read" : "no file yet"} · started {dayMonth(p.createdAt)}</span>
            <Link className="btn-ghost btn-sm" to={`/p/${p.slug}/setup`}>
              Continue
            </Link>
            <button className="icon-btn" aria-label={`Cancel ${p.name}`} title="Cancel: delete it and its upload" onClick={async () => (await confirm({ title: `Cancel ${p.name}?`, body: "The project and its upload are deleted. This can't be undone.", action: "Delete project", cancel: "Keep it", bad: true })) && drop.mutate(p.slug)}>
              <Icon name="close" className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export default function Projects() {
  const { session } = useSession();
  const ws = useWorkspace();
  const all = useProjects();
  const nav = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const [tab, setTab] = useState<Tab>("active");
  const [over, setOver] = useState(false);
  const canCreate = !!session?.canCreateProjects;
  // Old links (?new=1) open the guided flow.
  if (params.has("new")) return <Navigate to="/projects/new" replace />;
  if (!ws.data || !all.data) return <Loading q={[ws, all]} what="your projects" />;
  const mine = ws.data.projects;
  // Done projects (every piece printed) sit in their own section under the ranked list.
  const owned = mine.filter((p) => p.role === "owner" && p.status !== "done");
  const shared = mine.filter((p) => p.role !== "owner" && p.status !== "done");
  const done = mine.filter((p) => p.status === "done");
  const doneOwned = done.filter((p) => p.role === "owner");
  const doneShared = done.filter((p) => p.role !== "owner");
  const archived = all.data.filter((p) => p.role && p.archivedAt);
  const tabs: { id: Tab; label: string; n: number }[] = [
    { id: "active", label: "Active", n: owned.length },
    { id: "archived", label: "Archived", n: archived.length },
    ...(shared.length + doneShared.length ? [{ id: "shared" as const, label: "Shared with you", n: shared.length + doneShared.length }] : []),
  ];
  // A 3MF (or STLs) dropped anywhere on the page starts a new project with it (PARSEC-T-6.7).
  const fileDrag = (e: DragEvent) => canCreate && [...e.dataTransfer.types].includes("Files");
  const onDrop = async (e: DragEvent) => {
    if (!fileDrag(e)) return;
    e.preventDefault();
    setOver(false);
    const files = await filesFromDrop(e.dataTransfer);
    if (!files.length) return toast({ text: "Drop a .3mf, .stl or .zip to start a project with it", tone: "bad" });
    holdFiles(files);
    nav("/projects/new");
  };
  return (
    <div
      className="relative space-y-5"
      onDragOver={(e) => {
        if (!fileDrag(e)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
      onDrop={onDrop}
    >
      {over && (
        <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center rounded-xl border-2 border-dashed border-accent-teal bg-surface-canvas/85">
          <div className="text-center">
            <Icon name="import" className="mx-auto h-8 w-8 text-accent-teal" />
            <div className="mt-2 font-semibold">Drop to start a new project with it</div>
          </div>
        </div>
      )}
      <PageHead title="Projects" sub={`${owned.length} active${doneOwned.length ? ` · ${doneOwned.length} done` : ""}${archived.length ? ` · ${archived.length} archived` : ""}. Drag to rank them: the top project prints first, and the Schedule mixes plates onto your printers in this order.`}>
        {canCreate && <ImportProject />}
        {canCreate && (
          <Link className="btn-primary" to="/projects/new">
            <Icon name="plus" className="h-4 w-4" />
            New project
          </Link>
        )}
      </PageHead>
      {canCreate && <BeingSetUp />}
      <Tabs label="Which projects" value={tab} onChange={setTab} tabs={tabs.map((t) => ({ id: t.id, label: `${t.label} (${t.n})` }))} />
      <div className="min-w-0 space-y-5">
        {tab === "active" ? (
          <>
            <ActiveList projects={owned} />
            <DoneList projects={doneOwned} />
          </>
        ) : tab === "shared" ? (
          <>
            <ActiveList projects={shared} />
            <DoneList projects={doneShared} />
          </>
        ) : (
          <ArchivedList />
        )}
      </div>
      {canCreate ? (
        <p className="text-sm text-fg-muted">Tip: drop a Bambu Studio 3MF anywhere on this page to start a project with it.</p>
      ) : (
        <p className="text-sm text-fg-muted">Starting your own project needs an invite from the admin.</p>
      )}
    </div>
  );
}
