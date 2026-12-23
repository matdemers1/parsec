import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Dialog, DialogActions, Field } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { api, type Part } from "../../lib/api.ts";
import { int } from "../../lib/format.ts";
import { partName } from "../../lib/plates.ts";
import { useProject } from "../../lib/project.tsx";
import { useToast } from "../../lib/toast.tsx";

/** What can change about how a piece prints; only what's sent changes, and the plates follow when they need to. */
export type PieceChange = Partial<{
  preset: "strength" | "standard" | null;
  fitScale: [number, number, number] | null;
  fitZones: null;
  fitNote: string;
  holeMm: number;
  noBrim: boolean;
  supports: boolean;
  qty: number;
  down: string;
  printerId: number | null;
}>;

export function usePiece() {
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ elem, change }: { elem: string; change: PieceChange; say: string }) => api<{ plates?: number }>(`${base}/parts/${encodeURIComponent(elem)}`, { method: "PATCH", json: change }),
    onSuccess: (r, { say }) => {
      toast({ text: r.plates === undefined ? `${say}.` : `${say}. ${int(r.plates)} plates left.`, tone: "good" });
      void qc.invalidateQueries({ queryKey: [base] });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
}

/** How many to print in all: more, or fewer than are left. */
export function CountWindow({ part: p, onClose }: { part: Part; onClose: () => void }) {
  const save = usePiece();
  const [n, setN] = useState(String(p.qty + 1));
  const v = Number(n);
  const ok = Number.isInteger(v) && v >= Math.max(1, p.printed) && v <= 10_000;
  const step = (d: number) => setN(String(Math.max(Math.max(1, p.printed), (Number.isInteger(v) ? v : p.qty) + d)));
  return (
    <Dialog title={`How many of ${partName(p)}?`} sub={`${int(p.qty)} now, ${p.printed ? `${int(p.printed)} of them printed` : "none printed yet"}.`} width="sm" busy={save.isPending} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), ok && v !== p.qty && save.mutate({ elem: p.elem, change: { qty: v }, say: `${int(v)} of ${partName(p)}` }, { onSuccess: onClose }))}>
        <div className="flex items-center gap-2">
          <button type="button" className="btn-ghost h-12 w-12 !p-0 text-xl" aria-label="One fewer" onClick={() => step(-1)} disabled={v <= Math.max(1, p.printed)}>
            −
          </button>
          <input className="input h-12 w-28 text-center text-xl font-semibold tabular" aria-label="In all" inputMode="numeric" autoFocus onFocus={(e) => e.target.select()} value={n} onChange={(e) => setN(e.target.value.replace(/\D/g, ""))} />
          <button type="button" className="btn-ghost h-12 w-12 !p-0 text-xl" aria-label="One more" onClick={() => step(1)}>
            +
          </button>
          <span className="text-sm text-fg-secondary">in all</span>
        </div>
        {v < p.printed && <p className="text-sm text-status-bad">{int(p.printed)} are printed already.</p>}
        <DialogActions>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={!ok || v === p.qty || save.isPending}>
            {save.isPending ? "Planning…" : ok && v !== p.qty ? (v > p.qty ? `Print ${int(v - p.qty)} more` : `Print ${int(p.qty - v)} fewer`) : "Save"}
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

const SIDES: [string, string][] = [
  ["-z", "As it was drawn"],
  ["+z", "Upside down"],
  ["-y", "On its front"],
  ["+y", "On its back"],
  ["-x", "On its left side"],
  ["+x", "On its right side"],
];
export const sideName = (down: string) => SIDES.find((s) => s[0] === down)?.[1] ?? "As it was drawn";

/** Which side goes on the bed, picked from pictures of it. */
export function SideWindow({ part: p, onClose }: { part: Part; onClose: () => void }) {
  const save = usePiece();
  return <SidePicker elem={p.elem} name={partName(p)} down={p.down} hex={p.hex} busy={save.isPending} onClose={onClose} onPick={(id, name) => save.mutate({ elem: p.elem, change: { down: id }, say: `${partName(p)} prints ${name.toLowerCase()}` }, { onSuccess: onClose })} />;
}

export function SidePicker({ elem, name: piece, down, hex, busy, onPick, onClose }: { elem: string; name: string; down: string; hex: string; busy: boolean; onPick: (down: string, name: string) => void; onClose: () => void }) {
  const { base } = useProject();
  return (
    <Dialog title={`Which way up does ${piece} print?`} sub="It rests on the bed as shown. Flat and wide sticks best, and saves supports." width="md" busy={busy} onClose={onClose}>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {SIDES.map(([id, name]) => (
          <button
            key={id}
            type="button"
            aria-pressed={down === id}
            disabled={busy}
            onClick={() => (down === id ? onClose() : onPick(id, name))}
            className={`rounded-2xl p-3 text-left ${down === id ? "bg-surface-selected" : "bg-surface-sunken hover:bg-surface-control"}`}
          >
            <img src={`${base}/renders/${encodeURIComponent(elem)}.png?down=${encodeURIComponent(id)}&v=${encodeURIComponent(hex)}`} alt="" className="mx-auto h-24 w-24 object-contain" loading="lazy" />
            <span className="mt-2 flex items-center gap-1.5 text-sm font-medium">
              {name}
              {down === id && <Icon name="check" className="h-4 w-4" />}
            </span>
          </button>
        ))}
      </div>
    </Dialog>
  );
}

/** Clearance: a piece printed a little off full size along its own axes, or with its holes a little wider. */
export function SizeWindow({ part: p, onClose }: { part: Part; onClose: () => void }) {
  const save = usePiece();
  const [pct, setPct] = useState(() => (p.fitScale ?? [1, 1, 1]).map((v) => String(Math.round(v * 1000) / 10)));
  const [each, setEach] = useState(() => new Set(p.fitScale ?? [1]).size > 1);
  const [hole, setHole] = useState(String(p.holeMm));
  const [note, setNote] = useState(p.fitNote);
  const vals = (each ? pct : [pct[0], pct[0], pct[0]]).map(Number);
  const holeMm = Number(hole);
  const okSize = vals.every((v) => v >= 50 && v <= 150);
  const okHole = hole.trim() !== "" && holeMm >= -1 && holeMm <= 1;
  const full = p.size.map((v, i) => v / (p.fitScale?.[i] ?? 1));
  const submit = () => {
    const fitScale = vals.every((v) => v === 100) ? null : (vals.map((v) => v / 100) as [number, number, number]);
    const change: PieceChange = {};
    if (JSON.stringify(fitScale) !== JSON.stringify(p.fitScale)) change.fitScale = fitScale;
    if (note !== p.fitNote) change.fitNote = note;
    if (holeMm !== p.holeMm) change.holeMm = holeMm;
    if (!Object.keys(change).length) return onClose();
    save.mutate({ elem: p.elem, change, say: `${partName(p)}'s size is changed` }, { onSuccess: onClose });
  };
  const box = (i: number, label: string) => (
    <Field label={label} className="w-24">
      <span className="flex items-center gap-1.5">
        <input className="input tabular" inputMode="decimal" value={pct[i]} onChange={(e) => setPct(pct.map((v, j) => (j === i ? e.target.value : v)))} />
        <span className="text-sm text-fg-muted">%</span>
      </span>
    </Field>
  );
  return (
    <Dialog title={`The size of ${partName(p)}`} sub="For pieces that fit into each other too tightly, or not at all." width="md" busy={save.isPending} onClose={onClose}>
      <form className="space-y-5" onSubmit={(e) => (e.preventDefault(), okSize && okHole && submit())}>
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-3">
            {each ? ["X", "Y", "Z"].map((a, i) => <span key={a}>{box(i, a)}</span>) : box(0, "Size")}
            <button type="button" className="btn-quiet mb-0.5" onClick={() => (setEach((v) => !v), setPct([pct[0], pct[0], pct[0]]))}>
              {each ? "The same all round" : "Each way on its own"}
            </button>
          </div>
          <p className="text-[13px] text-fg-secondary">
            {okSize ? `${full.map((v, i) => Math.round(((v * vals[i]) / 100) * 10) / 10).join(" × ")} mm. ` : "Between 50% and 150%. "}
            {each && "X, Y and Z are the model's own. For a pin standing up, shrink X and Y and leave Z."}
          </p>
        </div>
        <Field label="Make holes wider by" hint="On each side, once printed. The outside stays the same." error={okHole ? null : "Between −1 and 1 mm"}>
          <span className="flex items-center gap-2">
            <input className="input w-24 tabular" inputMode="decimal" value={hole} onChange={(e) => setHole(e.target.value)} />
            <span className="text-sm text-fg-muted">mm</span>
          </span>
        </Field>
        <Field label="Why">
          <input className="input" placeholder="95% was right in the fit test" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {p.fitZones && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl bg-surface-sunken px-4 py-3 text-sm">
            <span className="min-w-0 flex-1">
              {p.fitZones.length === 1 ? "One pin prints" : `${p.fitZones.length} pins print`} at {[...new Set(p.fitZones.map((z) => `${Math.round(z.across * 1000) / 10}%`))].join(" and ")} across, the rest as above.
            </span>
            <button type="button" className="btn-ghost btn-sm" disabled={save.isPending} onClick={() => save.mutate({ elem: p.elem, change: { fitZones: null }, say: `${partName(p)}'s pins print like the rest` }, { onSuccess: onClose })}>
              Print them like the rest
            </button>
          </div>
        )}
        <DialogActions>
          {(p.fitScale || p.holeMm !== 0) && (
            <button type="button" className="btn-quiet mr-auto" disabled={save.isPending} onClick={() => save.mutate({ elem: p.elem, change: { fitScale: null, holeMm: 0, fitNote: "" }, say: `${partName(p)} prints at full size` }, { onSuccess: onClose })}>
              Back to full size
            </button>
          )}
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={!okSize || !okHole || save.isPending}>
            Save
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
