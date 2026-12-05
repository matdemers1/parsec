import { closestCenter, DndContext, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Bar, Spinner } from "../components/bits.tsx";
import { Icon, useProjects } from "../components/Layout.tsx";
import { dayMonth, PageHead, Panel, PRIORITY_LABEL, ProjectDot, Segmented, StatusPill } from "../components/ui.tsx";
import { api, MATERIALS, type Material, type MyPrinter, type Priority, type WorkspaceProject } from "../lib/api.ts";
import { int } from "../lib/format.ts";
import { projectColour } from "../lib/projectColour.ts";
import { useSession } from "../lib/session.tsx";
import { useToast } from "../lib/toast.tsx";
import { useWorkspace } from "./Workspace.tsx";

/**
 * Every project in one list, in priority order (PARSEC-T-16.4): drag to reorder (the Schedule mixes plates in this
 * order), set priority and due dates in place, archive finished ones, start new ones.
 */

type Tab = "active" | "archived" | "shared";

function usePatch() {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ slug, body }: { slug: string; body: Record<string, unknown> }) => api(`/api/p/${slug}/project`, { method: "PATCH", json: body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["workspace"] });
      void qc.invalidateQueries({ queryKey: ["projects"] });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
}

// Grid columns: grip, project, status, progress, due, finish, priority, archive.
const COLS = "grid grid-cols-[18px_minmax(160px,1fr)_140px_110px_116px_64px_86px_28px] items-center gap-3";
// With the New project panel open: progress as a number, no finish column.
const COLS_COMPACT = "grid grid-cols-[18px_minmax(160px,1fr)_140px_48px_116px_86px_28px] items-center gap-3";

/** A due date you can set in place; empty, it's a quiet "Set date" instead of the browser's mm/dd/yyyy. */
function DueDate({ p, onChange }: { p: WorkspaceProject; onChange: (v: string | null) => void }) {
  const [editing, setEditing] = useState(false);
  if (!p.dueDate && !editing)
    return (
      <button className="rounded-md px-1 py-0.5 text-xs text-fg-muted hover:bg-surface-sunken hover:text-fg" onClick={() => setEditing(true)}>
        Set date
      </button>
    );
  return (
    <input
      type="date"
      aria-label={`Due date for ${p.name}`}
      value={p.dueDate ?? ""}
      autoFocus={editing}
      onFocus={(e) => editing && !p.dueDate && e.currentTarget.showPicker?.()}
      onBlur={() => setEditing(false)}
      onChange={(e) => {
        onChange(e.target.value || null);
        setEditing(false);
      }}
      className={`w-full rounded-md border border-transparent bg-transparent px-1 py-0.5 font-mono text-xs hover:border-edge focus:border-accent-teal focus:outline-none ${p.late ? "text-status-warn" : "text-fg-secondary"}`}
    />
  );
}

function Row({ p, owner, compact }: { p: WorkspaceProject; owner: boolean; compact: boolean }) {
  const patch = usePatch();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: p.id, disabled: !owner });
  const pc = p.progress.percent;
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`${compact ? COLS_COMPACT : COLS} border-b border-edge px-4 py-3 text-sm last:border-b-0 ${isDragging ? "relative z-10 bg-surface-sunken shadow-lg" : "bg-surface-raised"}`}
    >
      <button className={`text-fg-muted ${owner ? "cursor-grab touch-none hover:text-fg" : "invisible"}`} aria-label={`Move ${p.name}`} {...attributes} {...listeners}>
        <Icon name="grip" className="h-4 w-4" />
      </button>
      <Link to={`/p/${p.slug}`} className="min-w-0 hover:underline">
        <div className="flex items-center gap-2">
          <ProjectDot id={p.id} />
          <span className="truncate font-medium">{p.name}</span>
        </div>
        <div className="truncate pl-4 text-xs text-fg-muted">
          {MATERIALS.find((m) => m.id === p.material)?.name} · {p.public ? "public page" : "private"}
        </div>
      </Link>
      <div>
        <StatusPill project={p} />
      </div>
      <div className="flex items-center gap-2">
        {!compact && <Bar value={pc} of={100} colour={projectColour(p.id)} className="h-1.5" />}
        <span className="w-12 shrink-0 text-right font-mono text-xs text-fg-secondary">{p.progress.of ? `${pc.toFixed(pc > 0 && pc < 10 ? 1 : 0)}%` : "—"}</span>
      </div>
      <div>
        {owner ? (
          <DueDate p={p} onChange={(v) => patch.mutate({ slug: p.slug, body: { dueDate: v } })} />
        ) : (
          <span className="font-mono text-xs text-fg-secondary">{p.dueDate ? dayMonth(p.dueDate) : "—"}</span>
        )}
      </div>
      {!compact && <div className="font-mono text-xs text-fg-secondary">{p.eta ? dayMonth(p.eta) : "—"}</div>}
      <div>
        {owner ? (
          <select
            aria-label={`Priority for ${p.name}`}
            value={p.priority}
            onChange={(e) => patch.mutate({ slug: p.slug, body: { priority: e.target.value } })}
            className={`w-full rounded-md border border-edge bg-surface-sunken px-1.5 py-1 text-xs font-medium focus:border-accent-teal focus:outline-none ${p.priority === "high" ? "text-accent-ginger" : "text-fg-secondary"}`}
          >
            {(["high", "normal", "low"] as Priority[]).map((x) => (
              <option key={x} value={x}>
                {PRIORITY_LABEL[x]}
              </option>
            ))}
          </select>
        ) : (
          <span className="text-xs text-fg-secondary">{PRIORITY_LABEL[p.priority]}</span>
        )}
      </div>
      <div>
        {owner && (
          <button className="grid h-7 w-7 place-items-center rounded-md text-fg-muted hover:bg-surface-sunken hover:text-fg" title="Archive: put it away, keeping its files and history" aria-label={`Archive ${p.name}`} onClick={() => patch.mutate({ slug: p.slug, body: { archived: true } })}>
            <Icon name="archive" className="h-4 w-4" />
          </button>
        )}
      </div>
    </li>
  );
}

function ActiveList({ projects, compact }: { projects: WorkspaceProject[]; compact: boolean }) {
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
        <div className={compact ? "min-w-[700px]" : "min-w-[840px]"}>
          <div className={`${compact ? COLS_COMPACT : COLS} border-b border-edge bg-surface-sunken px-4 py-2 text-xs font-medium text-fg-muted`}>
            <span />
            <span>Project</span>
            <span>Status</span>
            <span>{compact ? "Done" : "Progress"}</span>
            <span>Due</span>
            {!compact && <span>Finish</span>}
            <span>Priority</span>
            <span />
          </div>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={order} strategy={verticalListSortingStrategy}>
              <ul>
                {order.map((id) => {
                  const p = byId.get(id);
                  return p ? <Row key={id} p={p} owner={p.role === "owner"} compact={compact} /> : null;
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
                <button className="btn-ghost min-h-[30px] px-3 text-xs" onClick={() => patch.mutate({ slug: p.slug, body: { archived: false } })}>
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

function NewProject({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const printers = useQuery({ queryKey: ["printers"], queryFn: () => api<MyPrinter[]>("/api/printers") });
  const [name, setName] = useState("");
  const [material, setMaterial] = useState<Material>("pla-basic");
  const [picked, setPicked] = useState<number[] | null>(null);
  const [due, setDue] = useState("");
  const [priority, setPriority] = useState<Priority>("normal");
  const [visibility, setVisibility] = useState<"private" | "public">("private");
  const ids = picked ?? (printers.data ?? []).map((p) => p.id);
  const create = useMutation({
    mutationFn: () => api<{ slug: string }>("/api/projects", { method: "POST", json: { name, public: visibility === "public", printerIds: ids, material, priority, dueDate: due || null } }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["projects"] });
      void qc.invalidateQueries({ queryKey: ["workspace"] });
      nav(`/p/${r.slug}/import`);
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const label = "mb-1.5 block text-xs font-medium text-fg-muted";
  return (
    <Panel
      title="New project"
      right={
        <button className="grid h-7 w-7 place-items-center rounded-md text-fg-muted hover:bg-surface-sunken hover:text-fg" onClick={onClose} aria-label="Close">
          <Icon name="close" className="h-4 w-4" />
        </button>
      }
    >
      <form
        className="space-y-4 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) create.mutate();
        }}
      >
        <label className="block">
          <span className={label}>Name</span>
          <input className="input" placeholder="e.g. Trench run board" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        <div>
          <span className={label}>Material</span>
          <Segmented label="Material" options={MATERIALS.map((m) => ({ id: m.id, label: m.name }))} value={material} onChange={setMaterial} />
        </div>
        <div>
          <span className={label}>Prints on</span>
          {printers.data?.length === 0 ? (
            <p className="text-sm text-fg-muted">
              No printers yet:{" "}
              <Link className="text-accent-teal" to="/account#printers">
                add one
              </Link>{" "}
              first, or add them to the project later.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {(printers.data ?? []).map((p) => {
                const on = ids.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setPicked(on ? ids.filter((x) => x !== p.id) : [...ids, p.id])}
                    className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm font-medium ${on ? "border-accent-teal bg-accent-teal/10 text-fg" : "border-edge text-fg-muted hover:text-fg"}`}
                  >
                    {on && <Icon name="check" className="h-3.5 w-3.5 text-accent-teal" />}
                    {p.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <label className="block">
          <span className={label}>Due date (optional)</span>
          <input type="date" className="input font-mono text-sm" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
        <div>
          <span className={label}>Priority</span>
          <Segmented
            label="Priority"
            options={[
              { id: "low", label: "Low" },
              { id: "normal", label: "Normal" },
              { id: "high", label: "High" },
            ]}
            value={priority}
            onChange={setPriority}
          />
          <p className="mt-1.5 text-xs text-fg-muted">High goes ahead of other projects on the printers.</p>
        </div>
        <div>
          <span className={label}>Who can see it</span>
          <Segmented
            label="Who can see it"
            options={[
              { id: "private", label: "Only members" },
              { id: "public", label: "Public progress page" },
            ]}
            value={visibility}
            onChange={setVisibility}
          />
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={!name.trim() || create.isPending}>
            Create project
          </button>
        </div>
        <p className="text-xs text-fg-muted">Next: import its files, or share a drop-off link so someone can send them.</p>
      </form>
    </Panel>
  );
}

export default function Projects() {
  const { session } = useSession();
  const ws = useWorkspace();
  const all = useProjects();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>("active");
  const showNew = params.has("new");
  const setNew = (on: boolean) => setParams(on ? { new: "1" } : {}, { replace: true });
  if (!ws.data || !all.data) return <Spinner />;
  const mine = ws.data.projects;
  const owned = mine.filter((p) => p.role === "owner");
  const shared = mine.filter((p) => p.role !== "owner");
  const archived = all.data.filter((p) => p.role && p.archivedAt);
  const tabs: { id: Tab; label: string; n: number }[] = [
    { id: "active", label: "Active", n: owned.length },
    { id: "archived", label: "Archived", n: archived.length },
    ...(shared.length ? [{ id: "shared" as const, label: "Shared with you", n: shared.length }] : []),
  ];
  return (
    <div className="space-y-5">
      <PageHead title="Projects" sub={`${owned.length} active${archived.length ? ` · ${archived.length} archived` : ""}. Drag to set priority: the Schedule mixes plates onto your printers in this order.`}>
        {session?.canCreateProjects && !showNew && (
          <button className="btn-primary" onClick={() => setNew(true)}>
            <Icon name="plus" className="h-4 w-4" />
            New project
          </button>
        )}
      </PageHead>
      <div className="flex gap-1.5" role="tablist">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-medium ${tab === t.id ? "border-edge bg-surface-raised text-fg" : "border-transparent text-fg-muted hover:text-fg"}`}>
            {t.label}
            <span className="font-mono text-xs text-fg-muted">{t.n}</span>
          </button>
        ))}
      </div>
      <div className={`grid items-start gap-5 ${showNew ? "lg:grid-cols-[minmax(0,1fr)_320px]" : ""}`}>
        <div className="min-w-0">{tab === "active" ? <ActiveList projects={owned} compact={showNew} /> : tab === "shared" ? <ActiveList projects={shared} compact={showNew} /> : <ArchivedList />}</div>
        {showNew && <NewProject onClose={() => setNew(false)} />}
      </div>
      {!session?.canCreateProjects && <p className="text-sm text-fg-muted">Starting your own project needs an invite from the admin.</p>}
    </div>
  );
}
