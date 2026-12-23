import { arrayMove } from "@dnd-kit/sortable";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Bar, PartThumb } from "../../components/bits.tsx";
import { Dialog, DialogActions, Field, useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { api, type Board, type BoardStep, type StageSummary } from "../../lib/api.ts";
import { int } from "../../lib/format.ts";
import { useProject } from "../../lib/project.tsx";
import { useToast } from "../../lib/toast.tsx";

/** The build steps' windows (PARSEC-T-41.4). */

/** A section's or a step's name, and what to remember when building it. */
export function NameWindow({ title, label, placeholder, value, note, action, onSave, onClose }: { title: string; label: string; placeholder?: string; value: string; note?: string; action: string; onSave: (name: string, note: string) => void; onClose: () => void }) {
  const [name, setName] = useState(value);
  const [text, setText] = useState(note ?? "");
  return (
    <Dialog title={title} width="sm" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), name.trim() && onSave(name.trim(), text.trim()))}>
        <Field label={label}>
          <input className="input" value={name} placeholder={placeholder} maxLength={80} autoFocus onChange={(e) => setName(e.target.value)} />
        </Field>
        {note !== undefined && (
          <Field label="Then" hint="Shown to people on the project when the step is ready.">
            <textarea className="input min-h-24" value={text} maxLength={1000} placeholder="Clean up the seams, then two M3 × 12 screws" onChange={(e) => setText(e.target.value)} />
          </Field>
        )}
        <DialogActions>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={!name.trim()}>
            {action}
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

export interface MoveAsk {
  elem: string;
  from: number | null;
  to: number | null;
  max: number;
}

export function MoveWindow({ ask, name, to, onClose, onMove }: { ask: MoveAsk; name: string; to: string; onClose: () => void; onMove: (qty: number) => void }) {
  const [n, setN] = useState(ask.max);
  const ok = Number.isInteger(n) && n >= 1 && n <= ask.max;
  const quick = [1, Math.ceil(ask.max / 2), ask.max].filter((v, i, a) => a.indexOf(v) === i);
  return (
    <Dialog title={`Move ${name} to ${to}`} width="sm" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), ok && onMove(n))}>
        <Field label={`How many of the ${int(ask.max)}`}>
          <input className="input tabular" type="number" min={1} max={ask.max} value={n || ""} onChange={(e) => setN(Number(e.target.value))} autoFocus />
        </Field>
        <div className="flex gap-2">
          {quick.map((v) => (
            <button key={v} type="button" className="chip" aria-pressed={n === v} onClick={() => setN(v)}>
              {v === ask.max ? "All of them" : v}
            </button>
          ))}
        </div>
        <DialogActions>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={!ok}>
            Move {ok ? int(n) : ""}
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/** One kind of piece in one step: how many have been through each stage, a few at a time. */
export function CountsWindow({ step, title, part, stages, onClose }: { step: BoardStep; title: string; part: Board["parts"][number]; stages: StageSummary[]; onClose: () => void }) {
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const p = step.parts.find((x) => x.elem === part.elem);
  const set = useMutation({
    mutationFn: ({ stageId, n }: { stageId: number; n: number }) => api(`${base}/progress`, { method: "PUT", json: { stageId, stepId: step.id, elem: part.elem, n } }),
    onSettled: () => qc.invalidateQueries({ queryKey: [base] }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (!p) return null;
  return (
    <Dialog title={part.name} sub={`${int(p.qty)} in ${title}`} width="sm" onClose={onClose}>
      <PartThumb elem={part.elem} size={96} v={part.hex} className="mx-auto !bg-transparent" />
      <ul className="mt-3 space-y-5">
        {stages.map((s, i) => {
          const now = p.reached[i];
          const top = i ? p.reached[i - 1] : p.qty;
          return (
            <li key={s.id}>
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] font-medium">{s.name}</div>
                  <div className="text-[13px] text-fg-secondary">{i === 0 ? "Counted from finished plates" : now < p.qty && now >= top ? `The rest aren't ${stages[i - 1].name.toLowerCase()} yet` : `${int(now)} of ${int(p.qty)}`}</div>
                </div>
                {i === 0 ? (
                  <span className="text-[15px] font-semibold tabular">
                    {int(now)} of {int(p.qty)}
                  </span>
                ) : (
                  <>
                    <button className="icon-btn text-lg" aria-label={`One fewer ${s.name.toLowerCase()}`} disabled={set.isPending || now === 0} onClick={() => set.mutate({ stageId: s.id, n: now - 1 })}>
                      −
                    </button>
                    <span className="w-8 text-center text-[15px] font-semibold tabular">{int(now)}</span>
                    <button className="icon-btn" aria-label={`One more ${s.name.toLowerCase()}`} disabled={set.isPending || now >= top} onClick={() => set.mutate({ stageId: s.id, n: now + 1 })}>
                      <Icon name="plus" className="h-4 w-4" />
                    </button>
                    <button className="btn-ghost btn-sm" disabled={set.isPending || now >= top} onClick={() => set.mutate({ stageId: s.id, n: top })}>
                      All
                    </button>
                  </>
                )}
              </div>
              <Bar value={now} of={p.qty} className="mt-2 h-1.5" />
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}

/** What happens to pieces once they're printed, for the owner: assembled, primed, painted, glued. */
export function StagesWindow({ stages, onClose }: { stages: StageSummary[]; onClose: () => void }) {
  const { confirm } = useAsk();
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const [rows, setRows] = useState<{ id?: number; key: number; name: string }[]>(stages.map((s) => ({ id: s.id, key: s.id, name: s.name })));
  const [next, setNext] = useState(-1);
  const save = useMutation({
    mutationFn: (list: { id?: number; name: string }[]) => api(`${base}/stages`, { method: "PUT", json: { stages: list } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [base] });
      toast({ text: "Saved.", tone: "good" });
      onClose();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const set = (i: number, name: string) => setRows(rows.map((x, k) => (k === i ? { ...x, name } : x)));
  // Whichever way a stage went, its counts go with it: say so before saving.
  const gone = stages.filter((s) => !rows.some((r) => r.id === s.id));
  const submit = async () => {
    if (gone.length && !(await confirm({ title: `Remove ${gone.map((s) => s.name).join(" and ")}?`, body: "What was counted there is lost.", action: "Remove and save", bad: true }))) return;
    save.mutate(rows.map((r) => ({ ...(r.id ? { id: r.id } : {}), name: r.name.trim() })));
  };
  return (
    <Dialog title="After printing" sub="What happens to a piece before it's done, in order. A step is done once it's through them all." onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), void submit())}>
        <ol className="space-y-2">
          {rows.map((r, i) => (
            <li key={r.key} className="flex items-center gap-1.5">
              <span className="w-5 text-sm text-fg-muted tabular">{i + 1}</span>
              <input className="input flex-1" value={r.name} aria-label={`Stage ${i + 1}`} maxLength={80} onChange={(e) => set(i, e.target.value)} />
              {i === 0 ? (
                <span className="w-[108px] px-2 text-[13px] text-fg-muted">From plates</span>
              ) : (
                <>
                  <button type="button" className="icon-btn" aria-label={`Move ${r.name} up`} disabled={i === 1} onClick={() => setRows(arrayMove(rows, i, i - 1))}>
                    <Icon name="up" className="h-4 w-4" />
                  </button>
                  <button type="button" className="icon-btn" aria-label={`Move ${r.name} down`} disabled={i === rows.length - 1} onClick={() => setRows(arrayMove(rows, i, i + 1))}>
                    <Icon name="down" className="h-4 w-4" />
                  </button>
                  <button type="button" className="icon-btn" aria-label={`Remove ${r.name}`} onClick={() => setRows(rows.filter((_, k) => k !== i))}>
                    <Icon name="close" className="h-4 w-4" />
                  </button>
                </>
              )}
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-ghost btn-sm" disabled={rows.length >= 20} onClick={() => (setRows([...rows, { key: next, name: "" }]), setNext(next - 1))}>
            <Icon name="plus" className="h-4 w-4" />
            Add one
          </button>
          <button type="button" className="btn-ghost btn-sm" onClick={() => (setRows([rows[0], ...["Supports off", "Primed", "Painted", "Placed"].map((name, i) => ({ key: next - i, name }))]), setNext(next - 4))}>
            Use the ones for painting
          </button>
        </div>
        <DialogActions>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={save.isPending || rows.some((r) => !r.name.trim())}>
            Save
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
