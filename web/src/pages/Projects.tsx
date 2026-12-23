import { closestCenter, DndContext, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { Bar, Empty, Loading, PlatePicture } from "../components/bits.tsx";
import { Dialog, DialogActions, Field, Menu, MenuItem, useAsk } from "../components/dialog.tsx";
import { Icon } from "../components/icons.tsx";
import { usePatchProject } from "../components/projectFields.tsx";
import { PageHead, SearchField, Tabs } from "../components/ui.tsx";
import { api, type ProjectFace, type Role, type SetupProject, type Workspace, type WorkspaceProject } from "../lib/api.ts";
import { int, kg, pieces } from "../lib/format.ts";
import { materialLabel } from "../lib/materials.ts";
import { holdFiles } from "../lib/newProject.ts";
import { daysUntil } from "../lib/road.ts";
import { useSession } from "../lib/session.tsx";
import { soft } from "../lib/today.ts";
import { useToast } from "../lib/toast.tsx";
import { filesFromDrop } from "../lib/upload.ts";
import { useWorkspace } from "../lib/workspace.ts";

/**
 * Every project in one list (PARSEC-T-16.4, PARSEC-T-41.6): the order is the priority, so move a project up to print it
 * sooner. Finished ones, and ones you put away, are on their own tab.
 */

type Tab = "going" | "finished" | "shared";
type Archived = Workspace["archived"][number];

const longDay = (at: string) => new Date(at.length === 10 ? `${at}T12:00:00` : at).toLocaleDateString(undefined, { month: "long", day: "numeric" });
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** When it's done, or what it waits for; then how that sits with its due date. */
function when(p: WorkspaceProject): { main: string; sub: string; warn: boolean } {
  const due = p.dueDate ? `Due ${longDay(p.dueDate)}` : "No due date";
  const n = p.eta ? daysUntil(p.eta) : 0;
  const time = p.eta ? new Date(p.eta).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "";
  const done = !p.eta ? "" : n <= 0 ? `today, ${time}` : n === 1 ? `tomorrow, ${time}` : n < 7 ? `${new Date(p.eta).toLocaleDateString(undefined, { weekday: "long" })}, ${time}` : `around ${longDay(p.eta)}`;
  if (p.status === "waiting") return { main: "Waiting for files", sub: due, warn: true };
  if (p.status === "paused") return { main: "Paused on every printer", sub: due, warn: true };
  if (p.status === "blocked") return { main: `Needs ${soft(p.short[0].name)}${p.short.length > 1 ? ` and ${p.short.length - 1} more` : ""}`, sub: done ? `Done ${done} at best` : due, warn: true };
  if (!done) return { main: "Nothing planned yet", sub: due, warn: false };
  const off = p.dueDate ? daysUntil(p.dueDate) - n : null;
  return { main: `Done ${done}`, sub: off === null ? due : off === 0 ? "On the day it's due" : off > 0 ? `${days(off)} before it's due` : `${days(-off)} after it's due`, warn: off !== null && off < 0 };
}

const seenBy = (p: { public?: boolean; people: number }) => (p.public ? "public page" : p.people > 1 ? `shared with ${p.people - 1}` : "only you");

/** Its last printed plate and the next ones, which are dashed until they're printed. */
function Pictures({ p, max = 3 }: { p: { slug: string } & Pick<ProjectFace, "pictures">; max?: number }) {
  if (!p.pictures.length)
    return (
      <span className="grid h-11 w-11 place-items-center rounded-[11px] border-[1.5px] border-dashed border-edge-strong text-fg-muted">
        <Icon name="plus" className="h-4 w-4" />
      </span>
    );
  return (
    <span className="flex gap-1.5">
      {p.pictures.slice(0, max).map((x, i) => (
        <PlatePicture key={x.id} plate={{ id: x.id, slug: p.slug, hex: x.hex }} dim={!x.printed} className={`h-11 w-11 rounded-[11px] ${x.printed ? "" : "!bg-transparent outline-dashed outline-[1.5px] -outline-offset-[1.5px] outline-edge-strong"} ${i > 1 ? "hidden sm:grid lg:hidden xl:grid" : ""}`} />
      ))}
    </span>
  );
}

/** What you can do with a project from the list. */
function More({ p, onMove, place, of }: { p: { slug: string; name: string; dueDate: string | null; role: Role | null; kind?: string; archivedAt?: string }; onMove?: (to: number) => void; place?: number; of?: number }) {
  const patch = usePatchProject();
  const nav = useNavigate();
  const toast = useToast();
  const [dating, setDating] = useState(false);
  if (p.role !== "owner") return <span className="w-9" />;
  const put = (archived: boolean) => patch.mutate({ slug: p.slug, body: { archived } }, { onSuccess: () => toast({ text: archived ? `${p.name} is put away, under Finished.` : `${p.name} is back in the list.`, tone: "good" }) });
  return (
    <>
      <Menu label={`More for ${p.name}`} className="icon-btn" trigger={<Icon name="more" className="h-[18px] w-[18px]" />}>
        {onMove && place! > 0 && <MenuItem onClick={() => onMove(0)}>Print it first</MenuItem>}
        {onMove && place! > 1 && <MenuItem onClick={() => onMove(place! - 1)}>Move up</MenuItem>}
        {onMove && place! < of! - 1 && <MenuItem onClick={() => onMove(place! + 1)}>Move down</MenuItem>}
        {!p.archivedAt && <MenuItem onClick={() => setDating(true)}>{p.dueDate ? "Change the due date" : "Set a due date"}</MenuItem>}
        <MenuItem onClick={() => nav(`/p/${p.slug}/settings#people`)}>Share it</MenuItem>
        <MenuItem onClick={() => nav(`/p/${p.slug}/settings`)}>Settings</MenuItem>
        {p.kind !== "falcon" && <MenuItem href={`/api/p/${p.slug}/project/export`}>Download a copy</MenuItem>}
        <MenuItem hint={p.archivedAt ? undefined : "Keeps its files and history"} onClick={() => put(!p.archivedAt)}>
          {p.archivedAt ? "Bring it back" : "Put it away"}
        </MenuItem>
      </Menu>
      {dating && <DueDate p={p} onClose={() => setDating(false)} />}
    </>
  );
}

function DueDate({ p, onClose }: { p: { slug: string; name: string; dueDate: string | null }; onClose: () => void }) {
  const patch = usePatchProject();
  const [day, setDay] = useState(p.dueDate ?? "");
  const save = (dueDate: string | null) => patch.mutate({ slug: p.slug, body: { dueDate } }, { onSuccess: onClose });
  return (
    <Dialog title={`When is ${p.name} due?`} width="sm" busy={patch.isPending} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (day) save(day);
        }}
      >
        <Field label="Due date">
          <input type="date" className="input" value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <DialogActions>
          {p.dueDate && (
            <button type="button" className="btn-ghost" onClick={() => save(null)}>
              No due date
            </button>
          )}
          <button className="btn-primary" disabled={!day || patch.isPending}>
            Save
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

const ROW = "card relative grid items-center gap-x-4 !rounded-2xl";

function Row({ p, n, of, drag, onMove }: { p: WorkspaceProject; n: number; of: number; drag: boolean; onMove?: (to: number) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: p.id, disabled: !drag });
  const w = when(p);
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`${ROW} grid-cols-[minmax(0,1fr)_auto_auto] gap-y-3 py-3.5 pl-4 pr-2 lg:py-3 lg:pr-3 ${drag ? "lg:grid-cols-[18px_18px_94px_minmax(0,1.3fr)_minmax(110px,1fr)_185px_36px] xl:grid-cols-[18px_18px_144px_minmax(0,1fr)_minmax(150px,230px)_190px_36px]" : "lg:grid-cols-[94px_minmax(0,1.3fr)_minmax(110px,1fr)_185px_36px] xl:grid-cols-[144px_minmax(0,1fr)_minmax(150px,230px)_190px_36px]"} ${isDragging ? "z-10 shadow-pop" : ""}`}
    >
      {drag && (
        <>
          <button className="hidden cursor-grab touch-none text-fg-muted hover:text-fg lg:block" aria-label={`Move ${p.name}`} {...attributes} {...listeners}>
            <Icon name="grip" className="h-[18px] w-[18px]" />
          </button>
          <span className="hidden text-center text-sm font-semibold text-fg-secondary tabular lg:block">{n + 1}</span>
        </>
      )}
      <span className="col-start-2 row-start-1 lg:col-auto lg:row-auto">
        <Pictures p={p} />
      </span>
      <div className="col-start-1 row-start-1 min-w-0 lg:col-auto lg:row-auto">
        <Link to={`/p/${p.slug}`} className="block truncate text-[15px] font-semibold after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-accent-teal">
          {p.name}
        </Link>
        <div className="hidden truncate text-[13px] text-fg-secondary lg:block">
          {materialLabel(p.material)}, {p.owner ? `${p.owner}'s, ${p.role === "edit" ? "you can print on it" : "you can look"}` : seenBy(p)}
        </div>
        <div className={`truncate text-[13px] lg:hidden ${w.warn ? "text-status-warn" : "text-fg-secondary"}`}>{w.main}</div>
      </div>
      <div className={`col-span-3 pr-2 lg:col-span-1 lg:pr-0 ${p.progress.of ? "" : "hidden lg:block"}`}>
        {p.progress.of ? (
          <div className="flex items-center gap-3 lg:block">
            <div className="hidden justify-between text-[13px] lg:flex">
              <span className="font-semibold">{p.progress.percent > 0 && p.progress.percent < 1 ? "Under 1%" : `${Math.floor(p.progress.percent)}%`}</span>
              <span className="whitespace-nowrap text-fg-secondary tabular">
                {int(p.progress.pieces)} of {int(p.progress.of)}
                <span className="hidden xl:inline"> {p.progress.of === 1 ? "piece" : "pieces"}</span>
              </span>
            </div>
            <Bar value={p.progress.pieces} of={p.progress.of} className="h-1.5 lg:mt-1.5" />
            <span className="shrink-0 text-[13px] text-fg-secondary tabular lg:hidden">
              {int(p.progress.pieces)} of {pieces(p.progress.of)}
            </span>
          </div>
        ) : (
          <span className="text-[13px] text-fg-secondary">No pieces yet</span>
        )}
      </div>
      <div className="hidden min-w-0 lg:block">
        <div className={`truncate text-sm font-semibold ${w.warn ? "text-status-warn" : ""}`}>{w.main}</div>
        <div className="truncate text-[13px] text-fg-secondary">{w.sub}</div>
      </div>
      <span className="relative col-start-3 row-start-1 lg:col-auto lg:row-auto">
        <More p={p} onMove={onMove} place={n} of={of} />
      </span>
    </li>
  );
}

function Going({ projects, drag }: { projects: WorkspaceProject[]; drag: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [order, setOrder] = useState(projects.map((p) => p.id));
  useEffect(() => setOrder(projects.map((p) => p.id)), [projects]);
  const byId = new Map(projects.map((p) => [p.id, p]));
  const save = useMutation({
    mutationFn: (ids: number[]) => api("/api/projects/order", { method: "PUT", json: { ids } }),
    onSettled: () => {
      for (const k of ["workspace", "projects", "schedule", "today"]) void qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 4 } }), useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const move = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0) return;
    const next = arrayMove(order, from, to);
    setOrder(next);
    save.mutate(next);
  };
  const onDragEnd = (e: DragEndEvent) => e.over && move(order.indexOf(Number(e.active.id)), order.indexOf(Number(e.over.id)));
  const shown = order.filter((id) => byId.has(id));
  const name = (id: unknown) => byId.get(Number(id))?.name ?? "It";
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[({ transform }) => ({ ...transform, x: 0 })]}
      onDragEnd={onDragEnd}
      accessibility={{
        announcements: {
          onDragStart: ({ active }) => `Picked up ${name(active.id)}.`,
          onDragOver: ({ active, over }) => (over ? `${name(active.id)} is now number ${shown.indexOf(Number(over.id)) + 1}.` : ""),
          onDragEnd: ({ active, over }) => (over ? `${name(active.id)} is number ${shown.indexOf(Number(over.id)) + 1}.` : ""),
          onDragCancel: ({ active }) => `${name(active.id)} stays where it was.`,
        },
      }}
    >
      <SortableContext items={shown} strategy={verticalListSortingStrategy}>
        <ul className="space-y-2.5">
          {shown.map((id, i) => (
            <Row key={id} p={byId.get(id)!} n={i} of={shown.length} drag={drag} onMove={drag ? (to) => move(i, to) : undefined} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

/** Every piece is printed, or it was put away. */
function Finished({ done, away }: { done: WorkspaceProject[]; away: Archived[] }) {
  const patch = usePatchProject();
  const list = [
    ...done.map((p) => ({ ...p, of: p.progress.of, archivedAt: undefined as string | undefined, at: p.lastDoneAt })),
    ...away.map((p) => ({ ...p, of: p.pieces, at: p.archivedAt })),
  ].sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
  if (!list.length) return <Empty title="Nothing finished yet">Projects land here when every piece is printed, or when you put one away.</Empty>;
  return (
    <>
      <ul className="space-y-2.5">
        {list.map((p) => {
          const due = p.dueDate && p.lastDoneAt ? Math.round((new Date(`${p.dueDate}T12:00:00`).getTime() - new Date(p.lastDoneAt).getTime()) / 86_400_000) : null;
          const lines = [p.lastDoneAt && `${p.archivedAt ? "Last printed" : "Finished"} ${longDay(p.lastDoneAt)}`, p.archivedAt ? `Put away ${longDay(p.archivedAt)}` : due === null ? null : due === 0 ? "On the day it was due" : due > 0 ? `${days(due)} before it was due` : `${days(-due)} after it was due`].filter(Boolean) as string[];
          return (
            <li key={p.id} className={`${ROW} grid-cols-[auto_minmax(0,1fr)_auto] gap-y-3 py-3.5 pl-4 pr-2 lg:grid-cols-[94px_minmax(0,1fr)_minmax(0,260px)_150px_36px] xl:grid-cols-[144px_minmax(0,1fr)_minmax(0,260px)_150px_36px] lg:py-3 lg:pr-3`}>
              <Pictures p={p} />
              <div className="min-w-0">
                <Link to={`/p/${p.slug}`} className="block truncate text-[15px] font-semibold after:absolute after:inset-0">
                  {p.name}
                </Link>
                <div className="truncate text-[13px] text-fg-secondary">
                  {p.owner && `${p.owner}'s, `}
                  {materialLabel(p.material)}, {pieces(p.of)}
                  {p.grams > 0 && `, ${kg(p.grams)}`}
                </div>
                <div className="truncate text-[13px] text-fg-secondary lg:hidden">{lines[0]}</div>
              </div>
              <div className="hidden min-w-0 lg:block">
                <div className="truncate text-sm font-semibold">{lines[0]}</div>
                <div className="truncate text-[13px] text-fg-secondary">{lines[1]}</div>
              </div>
              <span className="relative hidden justify-self-end lg:block">
                {p.role === "owner" && p.archivedAt && (
                  <button className="btn-ghost" disabled={patch.isPending} onClick={() => patch.mutate({ slug: p.slug, body: { archived: false } })}>
                    <Icon name="restore" className="h-4 w-4" />
                    Bring it back
                  </button>
                )}
                {p.role === "owner" && !p.archivedAt && (
                  <button className="btn-ghost" disabled={patch.isPending} onClick={() => patch.mutate({ slug: p.slug, body: { archived: true } })}>
                    Put it away
                  </button>
                )}
              </span>
              <span className="relative">
                <More p={p} />
              </span>
            </li>
          );
        })}
      </ul>
      <p className="px-1 text-[13px] text-fg-secondary">Finished projects keep their files, plates and history. Add files or pieces to one to print more of it.</p>
    </>
  );
}

/** Opens a project somebody downloaded, from here or another install (PARSEC-T-36.5): it comes in as a new one of yours. */
function SavedCopy({ className = "btn-ghost", children }: { className?: string; children: ReactNode }) {
  const toast = useToast();
  const qc = useQueryClient();
  const nav = useNavigate();
  const pick = useRef<HTMLInputElement>(null);
  const open = useMutation({
    mutationFn: (file: File) => api<{ slug: string; rows: Record<string, number> }>("/api/projects/import", { method: "POST", body: file, headers: { "Content-Type": "application/zip" } }),
    onSuccess: async (r) => {
      toast({ text: "It's here, as a new project of yours. Its plates are planned for your printers.", tone: "good" });
      await qc.invalidateQueries();
      nav(`/p/${r.slug}`);
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return (
    <>
      <button className={className} disabled={open.isPending} title="A copy downloaded from a project, here or on another server" onClick={() => pick.current?.click()}>
        {open.isPending ? "Opening it" : children}
      </button>
      <input
        ref={pick}
        type="file"
        accept=".zip,application/zip"
        aria-label="A saved copy of a project"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) open.mutate(file);
        }}
      />
    </>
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
    <section className="space-y-2">
      <h2 className="px-1 text-sm font-medium text-fg-secondary">Still being set up</h2>
      <ul className="space-y-2.5">
        {list.data.map((p) => (
          <li key={p.id} className="card flex flex-wrap items-center gap-x-4 gap-y-2 !rounded-2xl py-3 pl-4 pr-3">
            <div className="min-w-0 flex-1 basis-40">
              <div className="truncate text-[15px] font-semibold">{p.name}</div>
              <div className="text-[13px] text-fg-secondary">{p.imports ? `File read ${longDay(p.createdAt)}` : `Started ${longDay(p.createdAt)}, no files yet`}</div>
            </div>
            <button
              className="btn-quiet"
              onClick={async () => (await confirm({ title: `Delete ${p.name}?`, body: "The project and the files you gave it are deleted. This can't be undone.", action: "Delete it", cancel: "Keep it", bad: true })) && drop.mutate(p.slug)}
            >
              Delete it
            </button>
            <Link className="btn-ghost" to={`/p/${p.slug}/setup`}>
              <Icon name="right" className="h-4 w-4" />
              Carry on
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function Projects() {
  const { session } = useSession();
  const ws = useWorkspace();
  const nav = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [over, setOver] = useState(false);
  const [find, setFind] = useState("");
  const canCreate = !!session?.canCreateProjects;
  // Old links (?new=1) open the guided flow.
  if (params.has("new")) return <Navigate to="/projects/new" replace />;
  if (!ws.data) return <Loading q={ws} what="your projects" />;
  const { projects, archived } = ws.data;
  const going = projects.filter((p) => p.role === "owner" && p.status !== "done");
  const shared = projects.filter((p) => p.role !== "owner" && p.status !== "done");
  const done = projects.filter((p) => p.status === "done");
  const finished = done.length + archived.length;
  const tab: Tab = params.get("show") === "finished" ? "finished" : params.get("show") === "shared" && shared.length ? "shared" : "going";
  const has = (p: { name: string }) => !find.trim() || p.name.toLowerCase().includes(find.trim().toLowerCase());
  const many = projects.length + archived.length > 12;
  const list = (tab === "shared" ? shared : going).filter(has);
  // A 3MF (or STLs) dropped anywhere on the page starts a new project with it (PARSEC-T-6.7).
  const fileDrag = (e: DragEvent) => canCreate && [...e.dataTransfer.types].includes("Files");
  const onDrop = async (e: DragEvent) => {
    if (!fileDrag(e)) return;
    e.preventDefault();
    setOver(false);
    const files = await filesFromDrop(e.dataTransfer);
    if (!files.length) return toast({ text: "Drop a .3mf, .stl or .zip to start a project with it.", tone: "bad" });
    holdFiles(files);
    nav("/projects/new");
  };
  return (
    <div
      className="relative min-h-[60vh] space-y-5"
      onDragOver={(e) => {
        if (!fileDrag(e)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
      onDrop={(e) => void onDrop(e)}
    >
      {over && (
        <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center rounded-3xl border-2 border-dashed border-accent-teal bg-surface-canvas/85">
          <div className="text-center">
            <Icon name="import" className="mx-auto h-8 w-8 text-accent-teal" />
            <div className="mt-2 font-semibold">Drop it to start a new project</div>
          </div>
        </div>
      )}
      <PageHead title="Projects" sub={going.length > 1 ? "The top one prints first. Drag to change the order." : undefined}>
        <Link className="btn-ghost sm:hidden" to="/library">
          <Icon name="library" className="h-4 w-4" />
          Library
        </Link>
        {canCreate && (
          <span className="hidden sm:inline">
            <SavedCopy>
              <Icon name="import" className="h-4 w-4" />
              Open a saved copy
            </SavedCopy>
          </span>
        )}
        {canCreate && (
          <Link className="btn-primary" to="/projects/new">
            <Icon name="plus" className="h-4 w-4" />
            New project
          </Link>
        )}
      </PageHead>
      <div className="flex flex-wrap items-center gap-3">
        <Tabs
          label="Which projects"
          value={tab}
          onChange={(t) => setParams(t === "going" ? {} : { show: t }, { replace: true })}
          tabs={[
            { id: "going" as Tab, label: `In progress ${going.length}` },
            { id: "finished" as Tab, label: `Finished ${finished}` },
            ...(shared.length ? [{ id: "shared" as Tab, label: `Shared with you ${shared.length}` }] : []),
          ]}
        />
        {many && <SearchField value={find} onChange={setFind} placeholder="Find a project" className="ml-auto w-full sm:w-64" />}
      </div>
      {tab === "finished" ? (
        <Finished done={done.filter(has)} away={archived.filter(has)} />
      ) : list.length ? (
        <Going projects={list} drag={tab === "going" && !find.trim() && list.length > 1} />
      ) : find.trim() ? (
        <Empty title={`No project called ${find.trim()}`} />
      ) : (
        <Empty title="Nothing in progress" action={canCreate ? <Link className="btn-primary" to="/projects/new">New project</Link> : undefined}>
          {canCreate ? "Drop a Bambu Studio 3MF or some STLs here, or start a new project." : "Ask an admin to make you a Maker to start projects of your own."}
        </Empty>
      )}
      {tab === "going" && canCreate && <BeingSetUp />}
      {canCreate && (
        <p className="px-1 text-[13px] text-fg-secondary sm:hidden">
          Got a copy of a project? <SavedCopy className="link">Open it</SavedCopy>
        </p>
      )}
    </div>
  );
}
