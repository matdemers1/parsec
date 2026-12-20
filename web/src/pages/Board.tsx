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
import { Bar, Empty, Loading, PartThumb } from "../components/bits.tsx";
import { api, ApiError, type Board as BoardData, type BoardPart, type BoardStep, type StageSummary } from "../lib/api.ts";
import { int } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import { useToast } from "../lib/toast.tsx";
import { Dialog, useAsk } from "../components/dialog.tsx";

/**
 * The steps board (PARSEC-T-7.2): sections and steps in build order, each step holding some of a part's pieces.
 * Drag the grips to reorder sections and steps; drag a part (long-press on a phone) to another step or back to
 * Unassigned; or switch to Select, tick several parts and move or advance them together. The queue re-plans to
 * follow. Tapping a part opens its stage counts (PARSEC-T-7.4).
 */

type Arrangement = { id: number; steps: number[] }[];
type Chip = { step: number | null; elem: string };
type MoveAsk = { elem: string; from: number | null; to: number | null; max: number };

const chipKey = (c: Chip) => `${c.step ?? "u"}:${c.elem}`;
const num = (id: string) => Number(id.split(":")[1]);

export default function Board() {
  const { confirm } = useAsk();
  const { base, canEdit, isOwner, info } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: [base, "board"], queryFn: () => api<BoardData>(`${base}/board`) });
  const [layout, setLayout] = useState<Arrangement | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Map<string, Chip>>(new Map());
  const [ask, setAsk] = useState<MoveAsk | null>(null);
  const [sheet, setSheet] = useState<Chip | null>(null);
  const [newSection, setNewSection] = useState("");

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: [base] });
  };
  const onError = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const replanned = (r: { plates?: number }) => r.plates !== undefined && toast({ text: `Queue re-planned: ${r.plates} plates`, tone: "good" });
  const arrange = useMutation({
    mutationFn: (sections: Arrangement) => api<{ plates: number }>(`${base}/board/arrange`, { method: "PUT", json: { sections } }),
    onSuccess: replanned,
    onError,
    onSettled: async () => {
      await refresh();
      setLayout(null);
    },
  });
  const move = useMutation({
    mutationFn: (moves: { elem: string; from: number | null; to: number | null; qty?: number }[]) => api<{ plates: number }>(`${base}/board/move`, { method: "POST", json: { moves } }),
    onSuccess: (r) => {
      replanned(r);
      setSelected(new Map());
    },
    onError,
    onSettled: refresh,
  });
  const call = useMutation({
    mutationFn: ({ path, method, json }: { path: string; method: string; json?: unknown }) => api<{ plates?: number }>(`${base}${path}`, { method, json }),
    onSuccess: replanned,
    onError,
    onSettled: refresh,
  });

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // Long-press to pick up on a phone, so a swipe still scrolls.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const d = q.data;
  const server: Arrangement = useMemo(() => d?.sections.map((s) => ({ id: s.id, steps: s.steps.map((x) => x.id) })) ?? [], [d]);
  const steps = useMemo(() => new Map(d?.sections.flatMap((s) => s.steps.map((x) => [x.id, x] as const)) ?? []), [d]);
  const sections = useMemo(() => new Map(d?.sections.map((s) => [s.id, s]) ?? []), [d]);
  const parts = useMemo(() => new Map(d?.parts.map((p) => [p.elem, p]) ?? []), [d]);
  if (!d || !info) return <Loading q={q} what="the steps" />;
  const arr = layout ?? server;
  const edit = canEdit && d.editable;

  const collide: CollisionDetection = (args) => {
    const kind = String(args.active.id).split(":")[0];
    const only = (...pfx: string[]) => args.droppableContainers.filter((c) => pfx.some((p) => String(c.id).startsWith(p)));
    if (kind === "chip") return pointerWithin({ ...args, droppableContainers: only("step:", "drop:") });
    if (kind === "sec") return closestCenter({ ...args, droppableContainers: only("sec:") });
    return closestCenter({ ...args, droppableContainers: only("step:", "list:") });
  };

  const onStart = (e: DragStartEvent) => {
    setDragging(String(e.active.id));
    if (!String(e.active.id).startsWith("chip:")) setLayout(arr);
  };

  // A step dragged over another section moves into it straight away, so the list opens up where it'll land.
  const onOver = (e: DragOverEvent) => {
    const a = String(e.active.id);
    const o = e.over ? String(e.over.id) : null;
    if (!a.startsWith("step:") || !o) return;
    const id = num(a);
    setLayout((prev) => {
      const cur = prev ?? arr;
      const from = cur.find((s) => s.steps.includes(id));
      const to = o.startsWith("list:") ? cur.find((s) => s.id === num(o)) : cur.find((s) => s.steps.includes(num(o)));
      if (!from || !to || from.id === to.id) return cur;
      const at = o.startsWith("list:") ? to.steps.length : to.steps.indexOf(num(o));
      return cur.map((s) => (s.id === from.id ? { ...s, steps: s.steps.filter((x) => x !== id) } : s.id === to.id ? { ...s, steps: [...s.steps.slice(0, at), id, ...s.steps.slice(at)] } : s));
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
      const chip: Chip = { step: from === "u" ? null : Number(from), elem };
      const to = o === "drop:u" ? null : num(o);
      return dropChip(chip, to);
    }
    let next = layout ?? arr;
    if (a.startsWith("sec:") && o && a !== o) {
      const ids = next.map((s) => s.id);
      next = arrayMove(next, ids.indexOf(num(a)), ids.indexOf(num(o)));
    } else if (a.startsWith("step:") && o?.startsWith("step:") && a !== o) {
      const sec = next.find((s) => s.steps.includes(num(a)) && s.steps.includes(num(o)));
      if (sec) next = next.map((s) => (s.id === sec.id ? { ...s, steps: arrayMove(s.steps, s.steps.indexOf(num(a)), s.steps.indexOf(num(o))) } : s));
    }
    if (JSON.stringify(next) === JSON.stringify(server)) return setLayout(null);
    setLayout(next);
    arrange.mutate(next);
  };

  function dropChip(chip: Chip, to: number | null) {
    if (chip.step === to) return;
    const key = chipKey(chip);
    // Dragging one of several ticked parts moves all of them, every piece.
    if (selected.has(key) && selected.size > 1) return move.mutate([...selected.values()].filter((c) => c.step !== to).map((c) => ({ elem: c.elem, from: c.step, to })));
    const max = chip.step === null ? d!.unassigned.find((u) => u.elem === chip.elem)?.qty ?? 0 : steps.get(chip.step)?.parts.find((p) => p.elem === chip.elem)?.qty ?? 0;
    if (max > 1) setAsk({ elem: chip.elem, from: chip.step, to, max });
    else move.mutate([{ elem: chip.elem, from: chip.step, to }]);
  }

  const toggle = (c: Chip) =>
    setSelected((m) => {
      const n = new Map(m);
      if (n.has(chipKey(c))) n.delete(chipKey(c));
      else n.set(chipKey(c), c);
      return n;
    });
  // An unassigned part tapped offers to take those pieces out of the project (a group's leftovers, say).
  const dropUnassigned = async (c: Chip) => {
    const n = d!.unassigned.find((u) => u.elem === c.elem)?.qty ?? 0;
    if (edit && n > 0 && (await confirm({ title: `Remove the ${n} unassigned ${parts.get(c.elem)?.name ?? c.elem}?`, body: "They come out of this project and the queue. Pieces already printing or printed stay.", action: "Remove", bad: true })))
      call.mutate({ path: `/board/unassigned/${encodeURIComponent(c.elem)}`, method: "DELETE" });
  };
  const tap = (c: Chip) => (selecting ? toggle(c) : c.step !== null ? setSheet(c) : void dropUnassigned(c));

  const chipFor = (c: Chip, p?: BoardPart, qty?: number) => (
    <PartChip key={chipKey(c)} chip={c} part={parts.get(c.elem)!} qty={qty ?? p?.qty ?? 0} reached={p?.reached} stages={d.stages} draggable={edit} selected={selected.has(chipKey(c))} onTap={() => tap(c)} />
  );
  const activeChip = dragging?.startsWith("chip:") ? dragging.match(/^chip:([^:]+):(.*)$/) : null;

  return (
    <div className="space-y-4 pb-24">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="title-tab">Steps</h2>
          <p className="text-sm text-fg-muted">
            {d.editable
              ? edit
                ? "Build order: the queue prints for the first steps first. Drag the grips to reorder; long-press a part to move it."
                : "Build order, and how far each step has got."
              : "The v1 build follows its instruction booklet; its steps are on the Build page."}
          </p>
        </div>
        {edit && (
          <button className={selecting ? "btn-primary" : "btn-ghost"} onClick={() => (setSelecting(!selecting), setSelected(new Map()))}>
            {selecting ? "Done selecting" : "Select"}
          </button>
        )}
      </div>

      <StageSummaryBar stages={d.stages} pieces={d.pieces} steps={d.steps} falcon={!d.editable} />
      <KitGroupsCard canEdit={canEdit} />
      {isOwner && <StageEditor stages={d.stages} />}

      <DndContext sensors={sensors} collisionDetection={collide} onDragStart={onStart} onDragOver={onOver} onDragEnd={onEnd} onDragCancel={() => (setDragging(null), setLayout(null))}>
        {(d.unassigned.length > 0 || dragging?.startsWith("chip:")) && (
          <Tray id="drop:u" title={`Unassigned · ${int(d.unassigned.reduce((a, u) => a + u.qty, 0))} pieces`} hint={edit ? "Printed after every step · tap one to remove it" : "Printed after every step"}>
            {d.unassigned.map((u) => chipFor({ step: null, elem: u.elem }, undefined, u.qty))}
            {d.unassigned.length === 0 && <span className="text-xs text-fg-muted">Drop here to take parts out of a step</span>}
          </Tray>
        )}
        <SortableContext items={arr.map((s) => `sec:${s.id}`)} strategy={verticalListSortingStrategy}>
          {arr.map((sa, si) => {
            const s = sections.get(sa.id);
            if (!s) return null;
            return (
              <SectionCard key={s.id} id={s.id} name={s.name} index={si} edit={edit} onRename={(name) => call.mutate({ path: `/board/sections/${s.id}`, method: "PATCH", json: { name } })}
                onRemove={async () => (await confirm({ title: `Remove ${s.name}?`, body: "Its steps go too, and their parts go back to Unassigned.", action: "Remove section", bad: true })) && call.mutate({ path: `/board/sections/${s.id}`, method: "DELETE" })}
                onAddStep={() => call.mutate({ path: `/board/sections/${s.id}/steps`, method: "POST", json: {} })}>
                <SortableContext items={sa.steps.map((id) => `step:${id}`)} strategy={verticalListSortingStrategy}>
                  <StepList sectionId={s.id}>
                    {sa.steps.map((id) => {
                      const st = steps.get(id);
                      if (!st) return null;
                      return (
                        <StepCard key={id} step={st} stages={d.stages} edit={edit} canMark={canEdit}
                          onRename={(name) => call.mutate({ path: `/board/steps/${id}`, method: "PATCH", json: { name } })}
                          onRemove={async () => (await confirm({ title: `Remove ${st.name}?`, body: "Its parts go back to Unassigned.", action: "Remove step", bad: true })) && call.mutate({ path: `/board/steps/${id}`, method: "DELETE" })}>
                          {st.parts.map((p) => chipFor({ step: id, elem: p.elem }, p))}
                        </StepCard>
                      );
                    })}
                  </StepList>
                </SortableContext>
              </SectionCard>
            );
          })}
        </SortableContext>
        <DragOverlay>{activeChip && <ChipBody part={parts.get(activeChip[2])!} qty={0} lifted />}</DragOverlay>
      </DndContext>

      {d.sections.length === 0 && <Empty title="No sections yet">Import parts, or add a section below and drag parts into it.</Empty>}
      {edit && (
        <form className="flex gap-2" onSubmit={(e) => (e.preventDefault(), newSection.trim() && call.mutate({ path: "/board/sections", method: "POST", json: { name: newSection.trim() } }), setNewSection(""))}>
          <input className="input" placeholder="New section, e.g. Trench segment 3" value={newSection} onChange={(e) => setNewSection(e.target.value)} maxLength={80} />
          <button className="btn-ghost shrink-0" disabled={!newSection.trim()}>
            Add section
          </button>
        </form>
      )}

      {selecting && selected.size > 0 && <SelectionBar selected={[...selected.values()]} board={d} arr={arr} onMove={(to) => move.mutate([...selected.values()].filter((c) => c.step !== to).map((c) => ({ elem: c.elem, from: c.step, to })))} onClear={() => setSelected(new Map())} />}
      {ask && <MoveSheet ask={ask} part={parts.get(ask.elem)!} board={d} onClose={() => setAsk(null)} onMove={(qty) => (move.mutate([{ elem: ask.elem, from: ask.from, to: ask.to, qty }]), setAsk(null))} />}
      {sheet && steps.get(sheet.step!) && <PartSheet step={steps.get(sheet.step!)!} elem={sheet.elem} part={parts.get(sheet.elem)!} stages={d.stages} canEdit={canEdit} onClose={() => setSheet(null)} />}
    </div>
  );
}

function StageSummaryBar({ stages, pieces, steps, falcon }: { stages: StageSummary[]; pieces: number; steps: number; falcon: boolean }) {
  return (
    <div className="card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
      {stages.map((s) => {
        // The booklet's hand-checked stages are per step; everything else counts pieces.
        const bySteps = falcon && s.kind === "manual";
        const [v, of] = bySteps ? [s.steps, steps] : [s.pieces, pieces];
        return (
          <div key={s.id}>
            <div className="flex justify-between gap-2 text-sm">
              <span className="font-semibold">{s.name}</span>
              <span className="text-fg-muted tabular">
                {int(v)}/{int(of)} {bySteps ? "steps" : "pieces"}
              </span>
            </div>
            <Bar value={v} of={of} className="mt-1 h-1.5" colour={s.kind === "print" ? "rgb(var(--accent-teal))" : undefined} />
          </div>
        );
      })}
    </div>
  );
}

/** The pipeline after Printed (PARSEC-T-7.4): rename, reorder, add, remove. */
function StageEditor({ stages }: { stages: StageSummary[] }) {
  const { confirm } = useAsk();
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const [rows, setRows] = useState<{ id?: number; name: string }[] | null>(null);
  const save = useMutation({
    mutationFn: (list: { id?: number; name: string }[]) => api(`${base}/stages`, { method: "PUT", json: { stages: list } }),
    onSuccess: () => {
      setRows(null);
      void qc.invalidateQueries({ queryKey: [base] });
      toast({ text: "Stages saved", tone: "good" });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (!rows)
    return (
      <button className="btn-quiet -ml-4" onClick={() => setRows(stages.map((s) => ({ id: s.id, name: s.name })))}>
        Edit stages ({stages.map((s) => s.name).join(" → ")})
      </button>
    );
  // Whichever way a stage went (× or the preset), its counts go with it: say so before saving.
  const dropped = stages.filter((s) => !rows.some((r) => r.id === s.id));
  const submit = async () => (dropped.length === 0 || (await confirm({ title: `Remove ${dropped.map((s) => s.name).join(", ")}?`, body: "Pieces counted there lose those counts.", action: "Save stages", bad: true }))) && save.mutate(rows.map((r) => ({ ...r, name: r.name.trim() })));
  const swap = (i: number, j: number) => setRows((r) => (j < 1 || j >= r!.length ? r : arrayMove(r!, i, j)));
  return (
    <div className="card space-y-2 p-4">
      <div className="label">Stages, in order</div>
      {rows.map((r, i) => (
        <div key={r.id ?? `new${i}`} className="flex items-center gap-2">
          <input className="input input-sm" value={r.name} aria-label={`Stage ${i + 1}`} maxLength={80} onChange={(e) => setRows(rows.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)))} />
          {i === 0 ? (
            <span className="w-28 shrink-0 text-xs text-fg-muted">from finished plates</span>
          ) : (
            <div className="flex w-28 shrink-0 gap-1">
              <button className="btn-ghost" aria-label="Move up" disabled={i === 1} onClick={() => swap(i, i - 1)}>
                ↑
              </button>
              <button className="btn-ghost" aria-label="Move down" disabled={i === rows.length - 1} onClick={() => swap(i, i + 1)}>
                ↓
              </button>
              <button className="btn-bad" aria-label="Remove" onClick={() => setRows(rows.filter((_, k) => k !== i))}>
                ×
              </button>
            </div>
          )}
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <button className="btn-ghost" onClick={() => setRows([...rows, { name: "" }])}>
          Add a stage
        </button>
        <button className="btn-ghost" onClick={() => setRows([rows[0], { name: "Supports off" }, { name: "Primed" }, { name: "Painted" }, { name: "Placed" }])}>
          Painting preset
        </button>
        <span className="flex-1" />
        <button className="btn-ghost" onClick={() => setRows(null)}>
          Cancel
        </button>
        <button className="btn-primary" disabled={save.isPending || rows.some((r) => !r.name.trim())} onClick={submit}>
          Save
        </button>
      </div>
    </div>
  );
}

function Grip(props: Record<string, unknown>) {
  return (
    <button {...props} className="flex h-9 w-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg text-fg-muted hover:bg-surface-sunken active:cursor-grabbing" aria-label="Drag to reorder">
      <svg viewBox="0 0 10 16" className="h-4 w-2.5" fill="currentColor" aria-hidden>
        {[2, 8].flatMap((x) => [2, 8, 14].map((y) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.5" />))}
      </svg>
    </button>
  );
}

function Name({ value, edit, onSave, className }: { value: string; edit: boolean; onSave: (v: string) => void; className: string }) {
  if (!edit) return <span className={`min-w-0 truncate ${className}`}>{value}</span>;
  return (
    <input
      key={value}
      className={`min-w-0 flex-1 truncate rounded-lg bg-transparent px-1 py-1 hover:bg-surface-sunken focus:bg-surface-sunken focus:outline-none ${className}`}
      defaultValue={value}
      maxLength={80}
      aria-label="Name"
      onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== value && onSave(e.target.value.trim())}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
}

function SectionCard(props: { id: number; name: string; index: number; edit: boolean; onRename: (n: string) => void; onRemove: () => void; onAddStep: () => void; children: ReactNode }) {
  const s = useSortable({ id: `sec:${props.id}`, disabled: !props.edit });
  return (
    <section ref={s.setNodeRef} style={{ transform: CSS.Translate.toString(s.transform), transition: s.transition }} className={`card p-3 ${s.isDragging ? "z-10 opacity-80 shadow-xl" : ""}`}>
      <div className="flex items-center gap-1">
        {props.edit && <Grip {...s.attributes} {...s.listeners} />}
        <span className="label shrink-0 pr-1 tabular">{props.index + 1}</span>
        <Name value={props.name} edit={props.edit} onSave={props.onRename} className="text-base font-semibold" />
        {props.edit && (
          <button className="shrink-0 px-2 text-xs text-status-bad" onClick={props.onRemove}>
            Remove
          </button>
        )}
      </div>
      <div className="mt-2">{props.children}</div>
      {props.edit && (
        <button className="mt-2 text-sm font-semibold text-accent-teal" onClick={props.onAddStep}>
          + Step
        </button>
      )}
    </section>
  );
}

function StepList({ sectionId, children }: { sectionId: number; children: ReactNode }) {
  const drop = useDroppable({ id: `list:${sectionId}` });
  return (
    <ol ref={drop.setNodeRef} className="min-h-[2.5rem] space-y-2">
      {children}
    </ol>
  );
}

function StepCard(props: { step: BoardStep; stages: StageSummary[]; edit: boolean; canMark: boolean; onRename: (n: string) => void; onRemove: () => void; children: ReactNode }) {
  const { step } = props;
  const s = useSortable({ id: `step:${step.id}`, disabled: !props.edit });
  // Highlight when a part is dragged over (a sortable is a drop target too).
  const over = s.isOver && String(s.active?.id).startsWith("chip:");
  return (
    <li ref={s.setNodeRef} style={{ transform: CSS.Translate.toString(s.transform), transition: s.transition }} className={`rounded-xl border bg-surface-sunken/60 p-2 ${over ? "border-accent-teal bg-accent-teal/10" : "border-edge"} ${s.isDragging ? "z-10 opacity-80 shadow-lg" : ""}`}>
      <div className="flex items-center gap-1">
        {props.edit && <Grip {...s.attributes} {...s.listeners} />}
        <Name value={step.name} edit={props.edit} onSave={props.onRename} className="text-sm font-semibold" />
        {props.edit && (
          <button className="icon-btn ml-auto" onClick={props.onRemove} aria-label={`Remove ${step.name}`}>
            ×
          </button>
        )}
      </div>
      <div className="mt-1 flex flex-wrap gap-1.5">{props.children}</div>
      {step.parts.length === 0 && <div className="px-1 py-2 text-xs text-fg-muted">{props.edit ? "No parts: drag some here" : "No parts"}</div>}
      <StagePills step={step} stages={props.stages} canMark={props.canMark} />
    </li>
  );
}

/** Where a step has got to. Tapping a hand-counted stage marks the whole step there (or takes it back off). */
function StagePills({ step, stages, canMark }: { step: BoardStep; stages: StageSummary[]; canMark: boolean }) {
  const { confirm } = useAsk();
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const mark = useMutation({
    mutationFn: async ({ stage, on }: { stage: StageSummary; on: boolean }) => {
      try {
        await api(`${base}/board/steps/${step.id}/mark`, { method: "POST", json: { stageId: stage.id, on } });
      } catch (e) {
        if (e instanceof ApiError && e.status === 409 && (await confirm({ title: `Mark ${step.name} ${stage.name} anyway?`, body: `${e.message}.`, action: `Mark it ${stage.name}` })))
          await api(`${base}/board/steps/${step.id}/mark`, { method: "POST", json: { stageId: stage.id, on, confirm: true } });
        else throw e;
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: [base] }),
    onError: (e) => !(e instanceof ApiError && e.status === 409) && toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (stages.length < 2) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1">
      {stages.map((st, i) => {
        const done = step.complete[i];
        const sum = step.parts.reduce((a, p) => a + p.reached[i], 0);
        const of = step.parts.reduce((a, p) => a + p.qty, 0);
        const label = `${st.name}${of > 0 && !done ? ` ${sum}/${of}` : ""}`;
        const cls = `chip ${done ? "border-status-good/50 bg-status-good/10 text-status-good" : sum > 0 ? "border-accent-teal/50 text-accent-teal" : ""}`;
        if (st.kind === "print" || !canMark) return <span key={st.id} className={cls}>{done ? "✓ " : ""}{label}</span>;
        return (
          <button key={st.id} className={cls} disabled={mark.isPending}
            onClick={async () => (done ? (await confirm({ title: `Take ${step.name} back off ${st.name}?`, body: `Its counts from ${st.name} on are cleared.`, action: "Take it back", bad: true })) && mark.mutate({ stage: st, on: false }) : mark.mutate({ stage: st, on: true }))}>
            {done ? "✓ " : ""}
            {label}
          </button>
        );
      })}
    </div>
  );
}

function Tray({ id, title, hint, children }: { id: string; title: string; hint: string; children: ReactNode }) {
  const drop = useDroppable({ id });
  return (
    <section ref={drop.setNodeRef} className={`card border-dashed p-3 ${drop.isOver ? "border-accent-teal bg-accent-teal/10" : ""}`}>
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-bold">{title}</h2>
        <span className="text-xs text-fg-muted">{hint}</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">{children}</div>
    </section>
  );
}

function ChipBody({ part, qty, reached, stages, selected, lifted }: { part: BoardData["parts"][number]; qty: number; reached?: number[]; stages?: StageSummary[]; selected?: boolean; lifted?: boolean }) {
  const last = reached && stages && stages.length > 1 ? reached[reached.length - 1] : null;
  return (
    <span className={`flex max-w-[15rem] items-center gap-1.5 rounded-xl border bg-surface-raised py-1 pl-1 pr-2 text-left text-xs ${selected ? "border-accent-teal ring-2 ring-accent-teal/40" : "border-edge"} ${lifted ? "shadow-2xl" : ""}`}>
      <PartThumb elem={part.elem} size={32} v={part.hex} />
      <span className="min-w-0">
        <span className="block truncate font-semibold">{part.name}</span>
        <span className="block text-fg-muted tabular">
          {qty > 0 && `×${qty}`}
          {reached && qty > 0 && ` · ${reached[0]} printed`}
          {last !== null && last > 0 && ` · ${last} ${stages![stages!.length - 1].name.toLowerCase()}`}
        </span>
      </span>
    </span>
  );
}

function PartChip({ chip, part, qty, reached, stages, draggable, selected, onTap }: { chip: Chip; part: BoardData["parts"][number]; qty: number; reached?: number[]; stages: StageSummary[]; draggable: boolean; selected: boolean; onTap: () => void }) {
  const drag = useDraggable({ id: `chip:${chipKey(chip)}`, disabled: !draggable });
  if (!part) return null;
  return (
    <button ref={drag.setNodeRef} {...drag.attributes} {...drag.listeners} onClick={onTap} className={`rounded-xl ${drag.isDragging ? "opacity-40" : ""}`} aria-label={`${part.name}, ${qty} pieces`} aria-pressed={selected}>
      <ChipBody part={part} qty={qty} reached={reached} stages={stages} selected={selected} />
    </button>
  );
}

function StepPicker({ board, arr, value, onChange, label }: { board: BoardData; arr: Arrangement; value: string; onChange: (v: string) => void; label: string }) {
  const steps = new Map(board.sections.flatMap((s) => s.steps.map((x) => [x.id, x] as const)));
  return (
    <select className="input input-sm w-auto" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="">{label}</option>
      <option value="u">Unassigned</option>
      {arr.map((sa) => (
        <optgroup key={sa.id} label={board.sections.find((s) => s.id === sa.id)?.name}>
          {sa.steps.map((id) => (
            <option key={id} value={id}>
              {steps.get(id)?.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

function SelectionBar({ selected, board, arr, onMove, onClear }: { selected: Chip[]; board: BoardData; arr: Arrangement; onMove: (to: number | null) => void; onClear: () => void }) {
  const { base, canEdit } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const [stage, setStage] = useState("");
  const inSteps = selected.filter((c) => c.step !== null);
  const advance = useMutation({
    mutationFn: (stageId: number) => api<{ moved: number }>(`${base}/progress/advance`, { method: "POST", json: { stageId, items: inSteps.map((c) => ({ stepId: c.step, elem: c.elem })) } }),
    onSuccess: (r) => toast({ text: `${r.moved} pieces moved on`, tone: "good" }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
    onSettled: () => qc.invalidateQueries({ queryKey: [base] }),
  });
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-edge bg-surface-canvas/95 px-4 py-3 backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 text-sm">
        <b>{selected.length} selected</b>
        <StepPicker board={board} arr={arr} value="" label="Move to…" onChange={(v) => v && onMove(v === "u" ? null : Number(v))} />
        {canEdit && inSteps.length > 0 && board.stages.length > 1 && (
          <>
            <select className="input input-sm w-auto" value={stage} onChange={(e) => setStage(e.target.value)} aria-label="Stage">
              <option value="">Advance to…</option>
              {board.stages.slice(1).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <button className="btn-ghost btn-sm" disabled={!stage || advance.isPending} onClick={() => advance.mutate(Number(stage))}>
              Advance all
            </button>
          </>
        )}
        <button className="btn-quiet btn-sm ml-auto" onClick={onClear}>
          Clear
        </button>
      </div>
    </div>
  );
}

function MoveSheet({ ask, part, board, onClose, onMove }: { ask: MoveAsk; part: BoardData["parts"][number]; board: BoardData; onClose: () => void; onMove: (qty: number) => void }) {
  const [n, setN] = useState(ask.max);
  const target = ask.to === null ? "Unassigned" : board.sections.flatMap((s) => s.steps).find((s) => s.id === ask.to)?.name;
  return (
    <Dialog title={`Move ${part.name} to ${target}`} width="sm" onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), n >= 1 && n <= ask.max && onMove(n))}>
        <label className="block text-sm">
          How many of the {ask.max}?
          <input className="input mt-1 tabular" type="number" min={1} max={ask.max} value={n} onChange={(e) => setN(Number(e.target.value))} autoFocus />
        </label>
        <div className="flex gap-2">
          {[1, Math.ceil(ask.max / 2)].filter((v, i, a) => v < ask.max && a.indexOf(v) === i).map((v) => (
            <button key={v} type="button" className="btn-ghost" onClick={() => setN(v)}>
              {v}
            </button>
          ))}
          <button type="button" className="btn-ghost" onClick={() => setN(ask.max)}>
            All {ask.max}
          </button>
          <span className="flex-1" />
          <button className="btn-primary" disabled={n < 1 || n > ask.max}>
            Move {n}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** One part in one step: how many pieces have reached each stage, with bulk advance (PARSEC-T-7.4). */
function PartSheet({ step, elem, part, stages, canEdit, onClose }: { step: BoardStep; elem: string; part: BoardData["parts"][number]; stages: StageSummary[]; canEdit: boolean; onClose: () => void }) {
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const p = step.parts.find((x) => x.elem === elem);
  const [n, setN] = useState(1);
  const done = () => qc.invalidateQueries({ queryKey: [base] });
  const onError = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const advance = useMutation({ mutationFn: ({ stageId, n }: { stageId: number; n?: number }) => api(`${base}/progress/advance`, { method: "POST", json: { stageId, items: [{ stepId: step.id, elem, n }] } }), onSettled: done, onError });
  const set = useMutation({ mutationFn: ({ stageId, n }: { stageId: number; n: number }) => api(`${base}/progress`, { method: "PUT", json: { stageId, stepId: step.id, elem, n } }), onSettled: done, onError });
  if (!p) return null;
  const busy = advance.isPending || set.isPending;
  return (
    <Dialog
      title={
        <div className="flex items-center gap-3">
          <PartThumb elem={elem} size={48} v={part.hex} />
          <div className="min-w-0">
            <span className="block truncate">{part.name}</span>
            <div className="text-xs font-normal text-fg-muted">
              {p.qty} in {step.name} · {part.colour}
            </div>
          </div>
        </div>
      }
      onClose={onClose}
    >
      {canEdit && stages.length > 1 && (
        <label className="mb-3 flex items-center gap-2 text-sm">
          Advance
          <input className="input input-sm w-20 tabular" type="number" min={1} max={p.qty} value={n} onChange={(e) => setN(Math.max(1, Number(e.target.value)))} aria-label="Pieces to advance" />
          pieces at a time
        </label>
      )}
      <ul className="space-y-3">
        {stages.map((s, i) => {
          const can = i > 0 ? p.reached[i - 1] - p.reached[i] : 0;
          return (
            <li key={s.id}>
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="font-semibold">{s.name}</span>
                <span className="tabular text-fg-muted">
                  {p.reached[i]} / {p.qty}
                </span>
              </div>
              <Bar value={p.reached[i]} of={p.qty} className="mt-1 h-1.5" colour={s.kind === "print" ? "rgb(var(--accent-teal))" : undefined} />
              {s.kind === "print" ? (
                <p className="mt-1 text-xs text-fg-muted">Counted from finished plates.</p>
              ) : (
                canEdit && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <button className="btn-ghost btn-sm" disabled={busy || p.reached[i] === 0} onClick={() => set.mutate({ stageId: s.id, n: p.reached[i] - 1 })} aria-label={`One fewer ${s.name}`}>
                      −1
                    </button>
                    <button className="btn-ghost btn-sm" disabled={busy || can === 0} onClick={() => advance.mutate({ stageId: s.id, n })}>
                      +{Math.min(n, Math.max(can, 1))}
                    </button>
                    <button className="btn-ghost btn-sm" disabled={busy || can === 0} onClick={() => advance.mutate({ stageId: s.id })}>
                      All {can > 0 ? `(+${can})` : ""}
                    </button>
                    {can === 0 && p.reached[i] < p.qty && <span className="self-center text-xs text-fg-muted">waiting on {stages[i - 1].name}</span>}
                  </div>
                )
              )}
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}

/** What the kits printed into this project need from the hardware shop (PARSEC-T-10.3). */
interface KitGroup {
  id: number;
  name: string;
  count: number;
  status: "waiting" | "printing" | "printed";
  order: number | null;
  pieces: number;
  plates: { queued: number; printing: number; done: number };
  removable: boolean;
}

/**
 * The project's kit groups (PARSEC-T-10.6): every preset added from the library, started ones printing in turn on plates
 * of their own, the rest waiting. Start one when you're ready for it; and the hardware all of them need.
 */
function KitGroupsCard({ canEdit }: { canEdit: boolean }) {
  const { confirm } = useAsk();
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const groups = useQuery({ queryKey: [base, "kits"], queryFn: () => api<KitGroup[]>(`${base}/kits`) });
  const hardware = useQuery({ queryKey: [base, "hardware"], queryFn: () => api<{ prints: { id: number }[]; totals: { item: string; qty: number }[] }>(`${base}/hardware`) });
  const act = useMutation({
    mutationFn: ({ id, what }: { id: number; what: "start" | "pause" | "remove" }) =>
      api<{ plates: number | null }>(`${base}/kits/${id}${what === "remove" ? "" : `/${what}`}`, { method: what === "remove" ? "DELETE" : "POST" }),
    onSuccess: (r, { what }) => {
      toast({ text: what === "start" ? `Started: the queue now has ${r.plates} plates` : what === "pause" ? "Back to waiting; its queued plates are out" : "Removed", tone: "good" });
      void qc.invalidateQueries({ queryKey: [base] });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (!groups.data?.length) return null;
  const chip = (g: KitGroup) =>
    g.status === "waiting" ? <span className="chip">Waiting</span> : g.status === "printed" ? <span className="chip border-status-good/50 text-status-good">Printed</span> : <span className="chip border-accent-teal/50 text-accent-teal">Printing · {ordinal(g.order!)}</span>;
  return (
    <section className="card space-y-3 p-4 text-sm">
      <div>
        <h2 className="text-base font-semibold">Kit groups</h2>
        <p className="text-xs text-fg-muted">Started groups print in the order you started them, each on plates of its own. Waiting ones stay out of the queue until you start them.</p>
      </div>
      <ul className="divide-y divide-edge rounded-xl border border-edge">
        {groups.data.map((g) => {
          const total = g.plates.queued + g.plates.printing + g.plates.done;
          return (
            <li key={g.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 font-semibold">
                  {g.count} × {g.name} {chip(g)}
                </div>
                <div className="text-xs text-fg-muted tabular">
                  {int(g.pieces)} pieces
                  {total > 0 && ` · ${g.plates.done} of ${total} plates printed${g.plates.printing ? `, ${g.plates.printing} printing` : ""}`}
                </div>
                {total > 0 && <Bar value={g.plates.done} of={total} className="mt-1 h-1.5" />}
              </div>
              {canEdit && (
                <div className="flex gap-2">
                  {g.status === "waiting" ? (
                    <button className="btn-primary btn-sm" disabled={act.isPending} onClick={() => act.mutate({ id: g.id, what: "start" })}>
                      Start printing
                    </button>
                  ) : (
                    g.status === "printing" &&
                    g.plates.queued > 0 && (
                      <button className="btn-ghost btn-sm" disabled={act.isPending} onClick={() => act.mutate({ id: g.id, what: "pause" })} title="Take its queued plates out; what's printing or printed stays">
                        Put back to waiting
                      </button>
                    )
                  )}
                  {g.removable && (
                    <button className="btn-bad btn-sm" disabled={act.isPending} onClick={async () => (await confirm({ title: `Take ${g.count} × ${g.name} out of the project?`, body: "Its sections and pieces go.", action: "Remove", bad: true })) && act.mutate({ id: g.id, what: "remove" })}>
                      Remove
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {hardware.data && hardware.data.totals.length > 0 && (
        <div className="space-y-1">
          <h3 className="label">Hardware to buy, all groups</h3>
          <ul className="grid gap-1 sm:grid-cols-2">
            {hardware.data.totals.map((h) => (
              <li key={h.item} className="flex justify-between gap-2 rounded-lg bg-surface-sunken px-3 py-1.5">
                <span>{h.item}</span>
                <b className="tabular">{h.qty}</b>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;
