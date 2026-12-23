import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { stepPlates } from "../../../../src/shared/stepPlates.ts";
import { Bar, Empty, Loading, PartThumb, PlatePicture } from "../../components/bits.tsx";
import { Check, Menu, MenuItem, useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { PanelLabel, SidePanel } from "../../components/SidePanel.tsx";
import { api, ApiError, type Board, type BoardStep, type StageSummary } from "../../lib/api.ts";
import { int, pieces } from "../../lib/format.ts";
import { usePlates } from "../../lib/plates.ts";
import { useProject } from "../../lib/project.tsx";
import { inShort, useLit, useRoadPlates, useWide } from "../../lib/road.ts";
import { useToast } from "../../lib/toast.tsx";
import { Kits } from "./Kits.tsx";
import { CountsWindow, MoveWindow, NameWindow, StagesWindow, type MoveAsk } from "./stepWindows.tsx";

/**
 * How the project goes together (PARSEC-T-41.4): its steps in order, which are ready to build, which plates the others
 * wait for. Dragging a grip reorders; dragging a piece from the panel onto a step moves it there, and both have a menu
 * that does the same. The plates follow, as the first steps print first. A section with one step is one row.
 */

type Arrangement = { id: number; steps: number[] }[];
type Chip = { step: number | null; elem: string };
type Section = Board["sections"][number];

const chipKey = (c: Chip) => `${c.step ?? "u"}:${c.elem}`;
const num = (id: string) => Number(id.split(":")[1]);
const plain = (name: string) => /^step \d+$/i.test(name.trim());
const UNPLACED = 0;

export default function Steps() {
  const { confirm } = useAsk();
  const { base, canEdit, isOwner } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const wide = useWide();
  const at = useRoadPlates();
  const plates = usePlates(canEdit).data;
  const q = useQuery({ queryKey: [base, "board"], queryFn: () => api<Board>(`${base}/board`) });
  const [params, setParams] = useSearchParams();
  const [layout, setLayout] = useState<Arrangement | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const [marked, setMarked] = useState<Set<string>>(new Set());
  const [folded, setFolded] = useState<Map<number, boolean>>(new Map());
  const [ask, setAsk] = useState<MoveAsk | null>(null);
  const [win, setWin] = useState<{ kind: "stages" } | { kind: "section"; id: number | null; name: string } | { kind: "step"; id: number; name: string; note: string; section: number | null } | { kind: "add"; section: number } | { kind: "counts"; step: number; elem: string } | null>(null);

  const refresh = () => qc.invalidateQueries({ queryKey: [base] });
  const onError = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const planned = (r: { plates?: number }) => r.plates !== undefined && toast({ text: `Saved. ${int(r.plates)} plates left.`, tone: "good" });
  const arrange = useMutation({
    mutationFn: (sections: Arrangement) => api<{ plates: number }>(`${base}/board/arrange`, { method: "PUT", json: { sections } }),
    onSuccess: planned,
    onError,
    onSettled: async () => {
      await refresh();
      setLayout(null);
    },
  });
  const move = useMutation({
    mutationFn: (moves: { elem: string; from: number | null; to: number | null; qty?: number }[]) => api<{ plates: number }>(`${base}/board/move`, { method: "POST", json: { moves } }),
    onSuccess: (r) => (planned(r), setMarked(new Set())),
    onError,
    onSettled: refresh,
  });
  const call = useMutation({
    mutationFn: ({ path, method, json }: { path: string; method: string; json?: unknown }) => api<{ plates?: number }>(`${base}${path}`, { method, json }),
    onSuccess: planned,
    onError,
    onSettled: refresh,
  });

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // A long press picks up on a phone, so a swipe still scrolls.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const d = q.data;
  const server: Arrangement = useMemo(() => d?.sections.map((s) => ({ id: s.id, steps: s.steps.map((x) => x.id) })) ?? [], [d]);
  const steps = useMemo(() => new Map(d?.sections.flatMap((s) => s.steps.map((x) => [x.id, x] as const)) ?? []), [d]);
  const sections = useMemo(() => new Map<number, Section>(d?.sections.map((s) => [s.id, s]) ?? []), [d]);
  const parts = useMemo(() => new Map(d?.parts.map((p) => [p.elem, p]) ?? []), [d]);
  const coming = useMemo(() => (plates?.printers ?? []).flatMap((p) => [...p.printing, ...p.queued]).sort((a, b) => (at.get(a.id)?.end ?? "9").localeCompare(at.get(b.id)?.end ?? "9")), [plates, at]);
  const needs = useMemo(() => stepPlates((d?.sections ?? []).flatMap((s) => s.steps.map((x) => ({ id: x.id, parts: x.parts.map((p) => ({ elem: p.elem, qty: p.qty, printed: p.reached[0] })) }))), coming), [d, coming]);
  if (!d) return <Loading q={q} what="the build steps" />;

  const arr = layout ?? server;
  const edit = canEdit && d.editable;
  // One step in a section reads as one row, by the section's name.
  const single = (id: number) => sections.get(id)?.steps.length === 1 && arr.find((s) => s.id === id)?.steps.length === 1;
  const sectionOf = (step: number) => d.sections.find((s) => s.steps.some((x) => x.id === step));
  // Unnamed on its own in a section: it goes by the section's name, unless that's the one every project starts with.
  const rowNamed = (sec: Section, st: BoardStep) => single(sec.id) && plain(st.name) && sec.name !== "Main";
  const titleOf = (st: BoardStep) => {
    const sec = sectionOf(st.id);
    return sec && rowNamed(sec, st) ? sec.name : st.name;
  };
  const order = arr.flatMap((s) => s.steps);
  const at0 = (id: number) => order.indexOf(id) + 1;
  const last = d.stages.length - 1;
  const done = (st: BoardStep) => st.complete[last];
  const pick = params.has("step") ? Number(params.get("step")) : null;
  const firstOpen = order.map((id) => steps.get(id)).find((s) => s && !done(s))?.id ?? order[0];
  const pickedId = pick !== null && (steps.has(pick) || (pick === UNPLACED && d.unassigned.length)) ? pick : firstOpen;
  const open = (id: number) => (setAsked(true), setMarked(new Set()), setParams({ step: String(id) }, { replace: true }));
  const close = () => (setAsked(false), setMarked(new Set()), setParams({}, { replace: true }));
  const shown = wide || asked ? pickedId : undefined;

  // ---------- dragging ----------

  const collide: CollisionDetection = (args) => {
    const kind = String(args.active.id).split(":")[0];
    const only = (...pfx: string[]) => args.droppableContainers.filter((c) => pfx.some((p) => String(c.id).startsWith(p)));
    if (kind === "chip") return pointerWithin({ ...args, droppableContainers: only("step:", "drop:") });
    if (kind === "sec") return closestCenter({ ...args, droppableContainers: only("sec:") });
    return closestCenter({ ...args, droppableContainers: only("step:", "list:") });
  };
  const home = (list: Arrangement, o: string) => (o.startsWith("list:") ? list.find((s) => s.id === num(o)) : list.find((s) => s.steps.includes(num(o))));
  const put = (list: Arrangement, id: number, o: string): Arrangement => {
    const from = list.find((s) => s.steps.includes(id));
    const to = home(list, o);
    if (!from || !to || from.id === to.id) return list;
    const i = o.startsWith("list:") ? to.steps.length : to.steps.indexOf(num(o));
    return list.map((s) => (s.id === from.id ? { ...s, steps: s.steps.filter((x) => x !== id) } : s.id === to.id ? { ...s, steps: [...s.steps.slice(0, i), id, ...s.steps.slice(i)] } : s));
  };
  const onStart = (e: DragStartEvent) => {
    setDragging(String(e.active.id));
    if (!String(e.active.id).startsWith("chip:")) setLayout(arr);
  };
  // A step over another section moves in straight away, so the list opens where it'll land. A one-row section waits for
  // the drop: opening it up under the pointer would shake the list.
  const onOver = (e: DragOverEvent) => {
    const a = String(e.active.id);
    const o = e.over ? String(e.over.id) : null;
    if (!a.startsWith("step:") || !o) return;
    setLayout((prev) => {
      const cur = prev ?? arr;
      const to = home(cur, o);
      return to && single(to.id) ? cur : put(cur, num(a), o);
    });
  };
  const onEnd = (e: DragEndEvent) => {
    setDragging(null);
    const a = String(e.active.id);
    const o = e.over ? String(e.over.id) : null;
    if (a.startsWith("chip:")) {
      setLayout(null);
      if (!o) return;
      const [, from, elem] = a.match(/^chip:([^:]+):(.*)$/)!;
      return drop({ step: from === "u" ? null : Number(from), elem }, o === "drop:u" ? null : num(o));
    }
    let next = layout ?? arr;
    if (a.startsWith("sec:") && o && a !== o) {
      const ids = next.map((s) => s.id);
      next = arrayMove(next, ids.indexOf(num(a)), ids.indexOf(num(o)));
    } else if (a.startsWith("step:") && o && a !== o) {
      next = put(next, num(a), o);
      const sec = o.startsWith("step:") ? next.find((s) => s.steps.includes(num(a)) && s.steps.includes(num(o))) : undefined;
      if (sec) next = next.map((s) => (s.id === sec.id ? { ...s, steps: arrayMove(s.steps, s.steps.indexOf(num(a)), s.steps.indexOf(num(o))) } : s));
    }
    save(next);
  };
  const save = (next: Arrangement) => {
    if (JSON.stringify(next) === JSON.stringify(server)) return setLayout(null);
    setLayout(next);
    arrange.mutate(next);
  };
  /** The same as dragging, a place at a time or into another section. */
  const nudge = (step: number, by: number) => {
    const sec = server.find((s) => s.steps.includes(step))!;
    const i = sec.steps.indexOf(step), si = server.indexOf(sec);
    if (sec.steps.length > 1 && i + by >= 0 && i + by < sec.steps.length) return save(server.map((s) => (s === sec ? { ...s, steps: arrayMove(s.steps, i, i + by) } : s)));
    if (si + by >= 0 && si + by < server.length) save(sec.steps.length === 1 ? arrayMove(server, si, si + by) : put(server, step, by < 0 ? `list:${server[si - 1].id}` : `step:${server[si + 1].steps[0]}`));
  };

  const amount = (c: Chip) => (c.step === null ? (d.unassigned.find((u) => u.elem === c.elem)?.qty ?? 0) : (steps.get(c.step)?.parts.find((p) => p.elem === c.elem)?.qty ?? 0));
  function drop(c: Chip, to: number | null) {
    if (c.step === to) return;
    // One of several ticked pieces takes the others with it, all of each.
    if (marked.has(c.elem) && marked.size > 1) return void move.mutate([...marked].map((elem) => ({ elem, from: c.step, to })));
    const max = amount(c);
    if (max > 1) setAsk({ elem: c.elem, from: c.step, to, max });
    else move.mutate([{ elem: c.elem, from: c.step, to }]);
  }
  const dropped = dragging?.startsWith("chip:") ? dragging.match(/^chip:([^:]+):(.*)$/) : null;

  const removeSection = async (s: Section) => (await confirm({ title: `Remove ${s.name}?`, body: "Its steps go too. Their pieces still print, after everything else.", action: "Remove it", bad: true })) && (call.mutate({ path: `/board/sections/${s.id}`, method: "DELETE" }), close());
  const removeStep = async (st: BoardStep) => {
    const sec = sectionOf(st.id)!;
    if (single(sec.id)) return removeSection(sec);
    if (await confirm({ title: `Remove ${st.name}?`, body: "Its pieces still print, after everything else.", action: "Remove it", bad: true })) {
      call.mutate({ path: `/board/steps/${st.id}`, method: "DELETE" });
      close();
    }
  };

  const row = (id: number, grip?: Record<string, unknown>) => {
    const st = steps.get(id);
    if (!st) return null;
    return <Row key={id} n={at0(id)} st={st} title={titleOf(st)} stages={d.stages} plates={needs.get(id) ?? []} seqs={coming} parts={parts} picked={shown === id} grip={grip} onOpen={() => open(id)} />;
  };

  let openSoFar = 0;
  return (
    <div className="space-y-4">
      {canEdit && <Kits />}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <Totals d={d} />
        {canEdit && (
          <div className="ml-auto flex gap-2">
            {isOwner && (
              <button className="btn-ghost" onClick={() => setWin({ kind: "stages" })}>
                After printing
              </button>
            )}
            {edit && d.sections.length > 0 && (
              <button className="btn-ghost" onClick={() => setWin({ kind: "section", id: null, name: "" })}>
                <Icon name="plus" className="h-4 w-4" />
                Add a section
              </button>
            )}
          </div>
        )}
      </div>
      <DndContext sensors={sensors} collisionDetection={collide} onDragStart={onStart} onDragOver={onOver} onDragEnd={onEnd} onDragCancel={() => (setDragging(null), setLayout(null))}>
        <div className="flex items-start gap-5">
          <div className="min-w-0 flex-1 space-y-1">
            {d.sections.length === 0 && (
              <Empty title="No build steps yet" action={edit ? <button className="btn-primary" onClick={() => setWin({ kind: "section", id: null, name: "" })}>Add the first one</button> : undefined}>
                Steps say what goes together in what order, and the first ones print first.
              </Empty>
            )}
            <SortableContext items={arr.map((s) => `sec:${s.id}`)} strategy={verticalListSortingStrategy}>
              {arr.map((sa) => {
                const s = sections.get(sa.id);
                if (!s) return null;
                if (single(s.id))
                  return (
                    <Sortable key={s.id} id={`sec:${s.id}`} on={edit}>
                      {(grip) => <Drop id={`step:${sa.steps[0]}`}>{row(sa.steps[0], edit ? grip : undefined)}</Drop>}
                    </Sortable>
                  );
                const list = sa.steps.map((id) => steps.get(id)).filter((x): x is BoardStep => !!x);
                const allDone = list.length > 0 && list.every(done);
                const isOpen = !(folded.get(s.id) ?? (arr.length > 1 && (allDone || openSoFar >= 12)));
                if (isOpen) openSoFar += list.length;
                return (
                  <Sortable key={s.id} id={`sec:${s.id}`} on={edit}>
                    {(grip) => (
                      <section aria-label={s.name} className="pb-2">
                        {(arr.length > 1 || s.name !== "Main") && (
                          <div className="group flex items-center gap-1 pl-1 pr-3 pt-2">
                            {edit && <Grip {...grip} label={`Move ${s.name}`} />}
                            <button className="flex min-w-0 flex-1 items-center gap-2 rounded-lg py-1.5 text-left" aria-expanded={isOpen} onClick={() => setFolded(new Map(folded).set(s.id, isOpen))}>
                              <Icon name="chevron" className={`h-4 w-4 shrink-0 text-fg-muted transition-transform ${isOpen ? "rotate-90" : ""}`} />
                              <span className="truncate text-[17px] font-semibold">{s.name}</span>
                              <span className="shrink-0 text-[13px] text-fg-secondary">
                                {int(list.length)} {list.length === 1 ? "step" : "steps"}
                                {allDone ? ", done" : ""}
                              </span>
                            </button>
                            {edit && (
                              <Menu label={`More for ${s.name}`} className="icon-btn" trigger={<Icon name="more" className="h-[18px] w-[18px]" />}>
                                <MenuItem onClick={() => setWin({ kind: "add", section: s.id })}>Add a step</MenuItem>
                                <MenuItem onClick={() => setWin({ kind: "section", id: s.id, name: s.name })}>Rename it</MenuItem>
                                <MenuItem bad onClick={() => void removeSection(s)}>
                                  Remove it
                                </MenuItem>
                              </Menu>
                            )}
                          </div>
                        )}
                        {isOpen && (
                          <SortableContext items={sa.steps.map((id) => `step:${id}`)} strategy={verticalListSortingStrategy}>
                            <StepList id={s.id}>
                              {sa.steps.map((id) => (
                                <Sortable key={id} id={`step:${id}`} on={edit} as="li" chips>
                                  {(g) => row(id, edit ? g : undefined)}
                                </Sortable>
                              ))}
                            </StepList>
                            {!list.length && <p className="px-4 py-2 text-sm text-fg-muted">No steps in it.</p>}
                          </SortableContext>
                        )}
                      </section>
                    )}
                  </Sortable>
                );
              })}
            </SortableContext>
            {(d.unassigned.length > 0 || dropped) && (
              <Drop id="drop:u">
                <button className={`flex w-full items-center gap-4 rounded-[14px] px-4 py-3 text-left ${shown === UNPLACED ? "bg-surface-control" : "hover:bg-surface-raised"}`} onClick={() => open(UNPLACED)}>
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 border-dashed border-edge-strong" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold">In no step</span>
                    <span className="block text-[13px] text-fg-secondary">{d.unassigned.length ? `${pieces(d.unassigned.reduce((a, u) => a + u.qty, 0))}, printed after everything else` : "Drop here to take a piece out of its step"}</span>
                  </span>
                  <Icon name="chevron" className="h-4 w-4 text-fg-muted" />
                </button>
              </Drop>
            )}
            {edit && d.sections.length > 0 && (
              <button className="btn-ghost ml-3 mt-3 sm:ml-4" onClick={() => setWin(d.sections.length === 1 ? { kind: "add", section: d.sections[0].id } : { kind: "section", id: null, name: "" })}>
                <Icon name="plus" className="h-4 w-4" />
                Add a step
              </button>
            )}
          </div>
          {pickedId !== undefined && (wide || asked || pick !== null) && (
            <Sheet
              key={pickedId}
              d={d}
              step={steps.get(pickedId) ?? null}
              title={steps.get(pickedId) ? titleOf(steps.get(pickedId)!) : "In no step"}
              n={at0(pickedId)}
              of={order.length}
              needs={needs.get(pickedId) ?? []}
              coming={coming}
              edit={edit}
              asked={asked || pick !== null}
              marked={marked}
              onMark={(e, on) => setMarked((m) => (on ? new Set(m).add(e) : new Set([...m].filter((x) => x !== e))))}
              onClose={close}
              onMove={(elems, to) => (elems.length > 1 ? move.mutate(elems.map((elem) => ({ elem, from: steps.has(pickedId) ? pickedId : null, to }))) : drop({ step: steps.has(pickedId) ? pickedId : null, elem: elems[0] }, to))}
              onCounts={(elem) => setWin({ kind: "counts", step: pickedId, elem })}
              onEdit={(st) => {
                const sec = sectionOf(st.id)!;
                setWin({ kind: "step", id: st.id, name: titleOf(st), note: st.note, section: rowNamed(sec, st) ? sec.id : null });
              }}
              onAddAfter={(st) => setWin({ kind: "add", section: sectionOf(st.id)!.id })}
              onNudge={(st, by) => nudge(st.id, by)}
              onRemove={(st) => void removeStep(st)}
              titleOf={titleOf}
            />
          )}
        </div>
        <DragOverlay>
          {dropped && parts.get(dropped[2]) && (
            <span className="flex items-center gap-2 rounded-xl bg-surface-selected py-1.5 pl-2 pr-4 text-sm font-medium shadow-2xl">
              <PartThumb elem={dropped[2]} size={32} className="!bg-transparent" v={parts.get(dropped[2])!.hex} />
              {marked.has(dropped[2]) && marked.size > 1 ? `${marked.size} kinds` : parts.get(dropped[2])!.name}
            </span>
          )}
        </DragOverlay>
      </DndContext>

      {win?.kind === "stages" && <StagesWindow stages={d.stages} onClose={() => setWin(null)} />}
      {win?.kind === "section" && (
        <NameWindow
          title={win.id === null ? "Add a section" : `Rename ${win.name}`}
          label="Name"
          placeholder="Left wing"
          value={win.name}
          action={win.id === null ? "Add it" : "Save"}
          onClose={() => setWin(null)}
          onSave={(name) => call.mutate(win.id === null ? { path: "/board/sections", method: "POST", json: { name } } : { path: `/board/sections/${win.id}`, method: "PATCH", json: { name } }, { onSuccess: () => setWin(null) })}
        />
      )}
      {win?.kind === "add" && <NameWindow title="Add a step" label="What happens in it" placeholder="Fit the shoulder" value="" action="Add it" onClose={() => setWin(null)} onSave={(name) => call.mutate({ path: `/board/sections/${win.section}/steps`, method: "POST", json: { name } }, { onSuccess: () => setWin(null) })} />}
      {win?.kind === "step" && (
        <NameWindow
          title="Edit this step"
          label="Name"
          value={win.name}
          note={win.note}
          action="Save"
          onClose={() => setWin(null)}
          onSave={(name, note) => {
            // A row that goes by its section's name keeps doing so.
            if (win.section !== null && name !== win.name) call.mutate({ path: `/board/sections/${win.section}`, method: "PATCH", json: { name } });
            call.mutate({ path: `/board/steps/${win.id}`, method: "PATCH", json: { ...(win.section === null ? { name } : {}), note } }, { onSuccess: () => setWin(null) });
          }}
        />
      )}
      {win?.kind === "counts" && steps.get(win.step) && <CountsWindow step={steps.get(win.step)!} title={titleOf(steps.get(win.step)!)} part={parts.get(win.elem)!} stages={d.stages} onClose={() => setWin(null)} />}
      {ask && <MoveWindow ask={ask} name={parts.get(ask.elem)?.name ?? ask.elem} to={ask.to === null ? "no step" : titleOf(steps.get(ask.to)!)} onClose={() => setAsk(null)} onMove={(qty) => (move.mutate([{ elem: ask.elem, from: ask.from, to: ask.to, qty }]), setAsk(null))} />}
    </div>
  );
}

/** How far the whole project is at each stage. */
function Totals({ d }: { d: Board }) {
  return (
    <div className="flex w-full flex-wrap gap-x-7 gap-y-2 px-3 sm:w-auto sm:px-4">
      {d.stages.map((s) => (
        <div key={s.id} className="min-w-[8.5rem] flex-1 sm:w-[10.5rem] sm:flex-none">
          <div className="flex justify-between gap-2 text-[13px]">
            <span className="truncate text-fg-secondary">{s.name}</span>
            <span className="shrink-0 font-medium tabular">
              {int(s.pieces)} of {int(d.pieces)}
            </span>
          </div>
          <Bar value={s.pieces} of={d.pieces} className="mt-1 h-1" />
        </div>
      ))}
    </div>
  );
}

// ---------- rows ----------

function Grip({ label, ...props }: Record<string, unknown> & { label?: string }) {
  return (
    <button type="button" {...props} aria-label={label ?? "Drag to reorder"} className="flex h-9 w-6 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg text-fg-muted hover:text-fg active:cursor-grabbing" onClick={(e) => e.stopPropagation()}>
      <Icon name="grip" className="h-4 w-4" />
    </button>
  );
}

function Sortable({ id, on, as: Tag = "div", chips, children }: { id: string; on: boolean; as?: "div" | "li"; chips?: boolean; children: (grip: Record<string, unknown>) => ReactNode }) {
  const s = useSortable({ id, disabled: !on });
  const over = chips && s.isOver && String(s.active?.id).startsWith("chip:");
  return (
    <Tag ref={s.setNodeRef} style={{ transform: CSS.Translate.toString(s.transform), transition: s.transition }} className={`${s.isDragging ? "relative z-10 rounded-[14px] bg-surface-raised opacity-90 shadow-xl" : ""} ${over ? "rounded-[14px] ring-2 ring-accent-teal" : ""}`}>
      {children({ ...s.attributes, ...s.listeners })}
    </Tag>
  );
}

function Drop({ id, children }: { id: string; children: ReactNode }) {
  const d = useDroppable({ id });
  return (
    <div ref={d.setNodeRef} className={d.isOver ? "rounded-[14px] ring-2 ring-accent-teal" : ""}>
      {children}
    </div>
  );
}

function StepList({ id, children }: { id: number; children: ReactNode }) {
  const d = useDroppable({ id: `list:${id}` });
  return (
    <ol ref={d.setNodeRef} className="min-h-2 space-y-0.5">
      {children}
    </ol>
  );
}

type Need = { id: number; items: { elem: string; count: number }[] };
type Seqs = { id: number; seq: number }[];
type Parts = Map<string, Board["parts"][number]>;

const totals = (st: BoardStep) => ({ of: st.parts.reduce((a, p) => a + p.qty, 0), printed: st.parts.reduce((a, p) => a + p.reached[0], 0) });

function standing(st: BoardStep, stages: StageSummary[], plates: Need[], seqs: Seqs): { text: string; tone: string; ring: string } {
  const last = stages.length - 1;
  const t = totals(st);
  if (last > 0 && st.complete[last]) return { text: stages[last].name, tone: "text-fg-secondary", ring: "bg-status-good text-surface-canvas" };
  if (t.printed >= t.of) {
    // The furthest stage it has all reached, past printed.
    const i = st.complete.lastIndexOf(true);
    return { text: i > 0 ? stages[i].name : t.of || last === 0 ? (last > 0 ? "Ready to build" : "Printed") : "No pieces", tone: t.of ? "text-status-good" : "text-fg-muted", ring: t.of ? "border-2 border-status-good text-status-good" : "border-2 border-edge-strong text-fg-secondary" };
  }
  const n = plates.map((p) => seqs.find((x) => x.id === p.id)?.seq).filter((x): x is number => x !== undefined);
  // Numbers count per printer, so two can be the same.
  if (n.length === 2 && n[0] === n[1]) return { text: "Waiting on 2 plates", tone: "text-fg-secondary", ring: "border-2 border-edge-strong text-fg-secondary" };
  return { text: !n.length ? "Not planned" : n.length === 1 ? `Waiting on plate ${n[0]}` : n.length === 2 ? `Waiting on plates ${n[0]} and ${n[1]}` : `Waiting on ${n.length} plates`, tone: "text-fg-secondary", ring: "border-2 border-edge-strong text-fg-secondary" };
}

/** What's in a step, in a few words: "2 shoulder halves, joint pin". */
const words = (st: BoardStep, parts: Parts) => {
  const names = st.parts.map((p) => (p.qty > 1 ? `${p.qty} × ${parts.get(p.elem)?.name ?? p.elem}` : (parts.get(p.elem)?.name ?? p.elem)));
  return names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more kinds` : names.join(", ") || "No pieces in it";
};

function Row({ n, st, title, stages, plates, seqs, parts, picked, grip, onOpen }: { n: number; st: BoardStep; title: string; stages: StageSummary[]; plates: Need[]; seqs: Seqs; parts: Parts; picked: boolean; grip?: Record<string, unknown>; onOpen: () => void }) {
  const s = standing(st, stages, plates, seqs);
  const t = totals(st);
  const done = stages.length > 1 && st.complete[stages.length - 1];
  return (
    <div className={`flex cursor-pointer items-center gap-2 rounded-[14px] py-2.5 pr-3 sm:pr-4 ${grip ? "pl-1" : "pl-3 sm:pl-4"} ${picked ? "bg-surface-control" : "hover:bg-surface-raised"}`} onClick={onOpen}>
      {grip && <Grip {...grip} label={`Move ${title}`} />}
      <span className={`mr-1.5 grid h-7 w-7 shrink-0 place-items-center rounded-full text-[13px] font-semibold tabular ${s.ring}`}>{done ? <Icon name="check" className="h-4 w-4" /> : n}</span>
      <span className="min-w-0 flex-1">
        <button className="block max-w-full truncate text-left text-[15px] font-semibold" aria-current={picked || undefined} onClick={(e) => (e.stopPropagation(), onOpen())}>
          {title}
        </button>
        <span className="block truncate text-[13px] text-fg-secondary">{words(st, parts)}</span>
        <span className={`block truncate text-[13px] font-medium sm:hidden ${s.tone}`}>{s.text}</span>
      </span>
      <span className="hidden w-32 shrink-0 md:block">
        {t.of > 0 && (
          <>
            <Bar value={t.printed} of={t.of} className="h-1.5" />
            <span className="mt-1 block text-[13px] text-fg-secondary tabular">
              {int(t.printed)} of {int(t.of)} printed
            </span>
          </>
        )}
      </span>
      <span className={`hidden w-48 shrink-0 truncate text-right text-sm font-medium sm:block ${s.tone}`}>{s.text}</span>
    </div>
  );
}

// ---------- the step that's picked ----------

function Sheet(props: {
  d: Board;
  /** Null: the pieces that are in no step. */
  step: BoardStep | null;
  title: string;
  n: number;
  of: number;
  needs: Need[];
  coming: { id: number; seq: number; filament: { hex: string } }[];
  edit: boolean;
  asked: boolean;
  marked: Set<string>;
  onMark: (elem: string, on: boolean) => void;
  onClose: () => void;
  onMove: (elems: string[], to: number | null) => void;
  onCounts: (elem: string) => void;
  onEdit: (st: BoardStep) => void;
  onAddAfter: (st: BoardStep) => void;
  onNudge: (st: BoardStep, by: number) => void;
  onRemove: (st: BoardStep) => void;
  titleOf: (st: BoardStep) => string;
}) {
  const { d, step: st, needs, coming, edit, marked } = props;
  const { to, slug, base, canEdit } = useProject();
  const { confirm } = useAsk();
  const qc = useQueryClient();
  const toast = useToast();
  const wide = useWide();
  const at = useRoadPlates();
  const [every, setEvery] = useState(false);
  useLit(needs.map((n) => n.id));
  const parts = new Map(d.parts.map((p) => [p.elem, p]));
  const list: { elem: string; qty: number; reached?: number[] }[] = st ? st.parts : d.unassigned;
  const biggest = [...list].sort((a, b) => b.qty - a.qty)[0];
  const steps = d.sections.flatMap((s) => s.steps.map((x) => ({ x, sec: s })));
  // An unplaced piece can leave the project from here: a kit's leftovers, say.
  const out = useMutation({
    mutationFn: (elem: string) => api<{ removed: number }>(`${base}/board/unassigned/${encodeURIComponent(elem)}`, { method: "DELETE" }),
    onSuccess: (r) => toast({ text: `${pieces(r.removed)} came out of the project.`, tone: "good" }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
    onSettled: () => qc.invalidateQueries({ queryKey: [base] }),
  });
  const mover = (elems: string[], label: string) => (
    <span className="relative inline-flex">
      <select
        aria-label={label}
        className="h-9 max-w-full cursor-pointer appearance-none truncate rounded-[10px] bg-surface-control py-0 pl-3 pr-8 text-[13px] font-semibold"
        value=""
        onChange={(e) => {
          const v = e.target.value;
          if (v) props.onMove(elems, v === "u" ? null : Number(v));
        }}
      >
        <option value="">Move to…</option>
        {d.sections.map((s) => (
          <optgroup key={s.id} label={s.name}>
            {s.steps.filter((x) => x.id !== st?.id).map((x) => (
              <option key={x.id} value={x.id}>
                {props.titleOf(x)}
              </option>
            ))}
          </optgroup>
        ))}
        {st && <option value="u">No step</option>}
      </select>
      <Icon name="down" className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted" />
    </span>
  );
  return (
    <SidePanel label={props.title} asked={props.asked || !wide} onClose={props.onClose}>
      <div className="flex items-start gap-2 pr-9 lg:pr-0">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-semibold">{props.title}</h2>
          <p className="text-sm text-fg-secondary">{st ? `Step ${int(props.n)} of ${int(props.of)}` : "They print after everything else. Put them in a step to print them sooner."}</p>
        </div>
        {st && edit && (
          <Menu label="More for this step" className="icon-btn -mr-1" trigger={<Icon name="more" className="h-[18px] w-[18px]" />}>
            <MenuItem disabled={props.n === 1} onClick={() => props.onNudge(st, -1)}>
              Move it up
            </MenuItem>
            <MenuItem disabled={props.n === props.of} onClick={() => props.onNudge(st, 1)}>
              Move it down
            </MenuItem>
            <MenuItem onClick={() => props.onAddAfter(st)}>Add a step to its section</MenuItem>
            <MenuItem bad onClick={() => props.onRemove(st)}>
              Remove it
            </MenuItem>
          </Menu>
        )}
      </div>
      {biggest && <PartThumb elem={biggest.elem} name={parts.get(biggest.elem)?.name} size={128} className="mx-auto my-3 !bg-transparent !p-0" v={parts.get(biggest.elem)?.hex} />}

      {list.length > 0 && (
        <>
          <PanelLabel>Pieces</PanelLabel>
          <ul className="space-y-1.5">
            {list.slice(0, every ? undefined : 6).map((p) => (
              <Piece key={p.elem} chip={{ step: st?.id ?? null, elem: p.elem }} drag={edit}>
                {edit && list.length > 1 && <Check checked={marked.has(p.elem)} onChange={(v) => props.onMark(p.elem, v)} label={`Pick ${parts.get(p.elem)?.name}`} hideLabel />}
                <PartThumb elem={p.elem} size={32} className="!bg-transparent !p-0" v={parts.get(p.elem)?.hex} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{parts.get(p.elem)?.name ?? p.elem}</span>
                  <span className="block truncate text-[13px] text-fg-secondary">{countText(p, d.stages)}</span>
                </span>
                {(canEdit || edit) && (
                  <Menu label={`More for ${parts.get(p.elem)?.name}`} className="icon-btn !h-8 !w-8" trigger={<Icon name="more" className="h-4 w-4" />}>
                    <MenuItem href={to(`/parts?piece=${encodeURIComponent(p.elem)}`)}>Open the piece</MenuItem>
                    {st && d.stages.length > 1 && (
                      <MenuItem hint="A few at a time" onClick={() => props.onCounts(p.elem)}>
                        Count what's {d.stages.at(-1)!.name.toLowerCase()}
                      </MenuItem>
                    )}
                    {!st && edit && (
                      <MenuItem
                        bad
                        disabled={out.isPending}
                        onClick={async () => (await confirm({ title: `Take ${pieces(p.qty)} of ${parts.get(p.elem)?.name} out of the project?`, body: "They come off the plates. What's printing or printed stays.", action: "Take them out", bad: true })) && out.mutate(p.elem)}
                      >
                        Take it out of the project
                      </MenuItem>
                    )}
                  </Menu>
                )}
              </Piece>
            ))}
          </ul>
          {list.length > 6 && !every && (
            <button className="px-1 pt-2 text-sm text-fg-secondary hover:text-fg" onClick={() => setEvery(true)}>
              {list.length - 6} more kinds
            </button>
          )}
          {edit && steps.length > (st ? 1 : 0) && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {marked.size > 0 ? (
                <>
                  <span className="text-[13px] text-fg-secondary">{marked.size} picked</span>
                  {mover([...marked], "Move the picked pieces to")}
                  {st && d.stages.length > 1 && <Advance st={st} elems={[...marked]} stages={d.stages} />}
                </>
              ) : list.length === 1 ? (
                mover([list[0].elem], "Move it to")
              ) : (
                <span className="text-[13px] text-fg-muted">{wide ? "Pick some to move them, or drag one onto a step." : "Pick some to move them."}</span>
              )}
            </div>
          )}
        </>
      )}

      {needs.length > 0 && (
        <>
          <PanelLabel>Plates it needs</PanelLabel>
          <div className="space-y-1.5">
            {needs.slice(0, 4).map((n) => {
              const p = coming.find((x) => x.id === n.id)!;
              const end = at.get(n.id)?.end;
              return (
                <Link key={n.id} to={to(`/plates/${n.id}`)} className="flex w-full items-center gap-3 rounded-xl bg-surface-sunken px-3 py-2 hover:bg-surface-control">
                  <PlatePicture plate={{ id: n.id, slug: slug!, hex: p.filament.hex }} className="h-8 w-8 !bg-transparent" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">Plate {p.seq}</span>
                    <span className="block truncate text-[13px] text-fg-secondary">
                      {pieces(n.items.reduce((a, i) => a + i.count, 0))}
                      {at.get(n.id)?.waits ? ", waits for filament" : end ? `, ${inShort(end)}` : ""}
                    </span>
                  </span>
                  <Icon name="chevron" className="h-4 w-4 text-fg-muted" />
                </Link>
              );
            })}
            {needs.length > 4 && <p className="px-1 pt-1 text-[13px] text-fg-secondary">{needs.length - 4} more plates</p>}
          </div>
        </>
      )}
      {st?.note && (
        <>
          <PanelLabel>Then</PanelLabel>
          <p className="whitespace-pre-wrap text-sm text-fg-secondary">{st.note}</p>
        </>
      )}
      {st && canEdit && (
        <>
          <Marks st={st} title={props.title} stages={d.stages} />
          {edit && (
            <button className="btn-ghost mt-3" onClick={() => props.onEdit(st)}>
              <Icon name="edit" className="h-4 w-4" />
              {st.note ? "Edit step" : "Name and note"}
            </button>
          )}
        </>
      )}
    </SidePanel>
  );
}

const countText = (p: { qty: number; reached?: number[] }, stages: StageSummary[]) => {
  if (!p.reached) return pieces(p.qty);
  const last = p.reached.length - 1;
  if (last > 0 && p.reached[last]) return `${int(p.reached[last])} of ${int(p.qty)} ${stages[last].name.toLowerCase()}`;
  return `${int(p.reached[0])} of ${int(p.qty)} printed`;
};

/** A piece in the panel: dragged onto a step, it moves there. */
function Piece({ chip, drag: on, children }: { chip: Chip; drag: boolean; children: ReactNode }) {
  const g = useDraggable({ id: `chip:${chipKey(chip)}`, disabled: !on });
  return (
    <li ref={g.setNodeRef} {...(on ? g.listeners : {})} className={`flex items-center gap-2.5 rounded-xl bg-surface-sunken py-1.5 pl-3 pr-1.5 ${on ? "cursor-grab" : ""} ${g.isDragging ? "opacity-40" : ""}`}>
      {children}
    </li>
  );
}

/** Moves every printed piece of the picked kinds on to a stage. */
function Advance({ st, elems, stages }: { st: BoardStep; elems: string[]; stages: StageSummary[] }) {
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const go = useMutation({
    mutationFn: (stageId: number) => api<{ moved: number }>(`${base}/progress/advance`, { method: "POST", json: { stageId, items: elems.map((elem) => ({ stepId: st.id, elem })) } }),
    onSuccess: (r, id) => toast({ text: `${pieces(r.moved)} ${stages.find((s) => s.id === id)?.name.toLowerCase()}.`, tone: "good" }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
    onSettled: () => qc.invalidateQueries({ queryKey: [base] }),
  });
  return (
    <Menu label="Mark them" className="btn-ghost btn-sm h-9" trigger={<>Mark them</>}>
      {stages.slice(1).map((s) => (
        <MenuItem key={s.id} disabled={go.isPending} onClick={() => go.mutate(s.id)}>
          {s.name}
        </MenuItem>
      ))}
    </Menu>
  );
}

/** Where the whole step has got to after printing: a press marks it there, another takes it back. */
function Marks({ st, title, stages }: { st: BoardStep; title: string; stages: StageSummary[] }) {
  const { confirm } = useAsk();
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const mark = useMutation({
    mutationFn: async ({ stage, on }: { stage: StageSummary; on: boolean }) => {
      const send = (sure?: boolean) => api(`${base}/board/steps/${st.id}/mark`, { method: "POST", json: { stageId: stage.id, on, ...(sure ? { confirm: true } : {}) } });
      try {
        await send();
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 409)) throw e;
        if (await confirm({ title: `Mark it ${stage.name.toLowerCase()} anyway?`, body: `${e.message}.`, action: "Mark it" })) await send(true);
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: [base] }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (stages.length < 2) return null;
  return (
    <div className="mt-5 flex flex-wrap gap-2">
      {stages.slice(1).map((s, i) => {
        const on = st.complete[i + 1];
        return (
          <button
            key={s.id}
            className={on ? "btn-good" : i === 0 && st.complete[0] ? "btn-white" : "btn-ghost"}
            aria-pressed={on}
            disabled={mark.isPending}
            onClick={async () => {
              if (!on) return mark.mutate({ stage: s, on: true });
              if (await confirm({ title: `Take ${title} back?`, body: `It won't count as ${s.name.toLowerCase()} any more, nor anything after it.`, action: "Take it back" })) mark.mutate({ stage: s, on: false });
            }}
          >
            {on && <Icon name="check" className="h-4 w-4" />}
            {on ? s.name : `Mark ${s.name.toLowerCase()}`}
          </button>
        );
      })}
    </div>
  );
}
