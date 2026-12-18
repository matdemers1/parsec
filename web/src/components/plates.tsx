import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, type Plate, type PlateLive, type Queue, type ReplanResult } from "../lib/api.ts";
import { hours, kg, plateName } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import { useToast } from "../lib/toast.tsx";
import { PartThumb, PlateFilaments } from "./bits.tsx";

export function usePlateAction() {
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ plate, action }: { plate: Plate; action: "start" | "done" | "failed" }) =>
      api<{ plate: Plate; eventId: number }>(`${base}/plates/${plate.id}/${action}`, { method: "POST" }).then((r) => ({ ...r, action })),
    onSuccess: ({ plate, eventId, action }) => {
      void qc.invalidateQueries();
      const verb = action === "start" ? "started" : action === "done" ? `done — ${plate.pieces} pieces credited` : "failed — back to the front of the queue";
      toast(
        {
          text: `${plateName(plate)} ${verb}`,
          tone: action === "failed" ? "bad" : "good",
          action: {
            label: "Undo",
            run: async () => {
              try {
                await api(`${base}/events/${eventId}/undo`, { method: "POST" });
                toast({ text: "Undone", tone: "info" });
              } catch (e) {
                toast({ text: (e as Error).message, tone: "bad" });
              }
              void qc.invalidateQueries();
            },
          },
        },
        30_000,
      );
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
}

/** Move a whole queued plate to another of the project's printers (PARSEC-T-8.5). */
function MoveToPrinter({ plate, printers, cls }: { plate: Plate; printers: { id: number; name: string }[]; cls: string }) {
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const move = useMutation({
    mutationFn: (v: { printerId: number; at: "next" | "last" }) => api<{ printer: string; seq: number }>(`${base}/plates/${plate.id}/printer`, { method: "POST", json: v }),
    onSuccess: (r, v) => {
      void qc.invalidateQueries();
      toast({ text: `${plateName(plate)} moved to ${r.printer} as #${String(r.seq).padStart(4, "0")}, ${v.at === "next" ? "next in line" : "at the back of the queue"}. It's pinned there.`, tone: "good" });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return (
    <select
      className={`btn-ghost ${cls} min-w-0 max-w-[11rem] cursor-pointer`}
      aria-label={`Move ${plateName(plate)} to another printer`}
      value=""
      disabled={move.isPending}
      onChange={(e) => {
        const [id, at] = e.target.value.split("|");
        if (id) move.mutate({ printerId: Number(id), at: at as "next" | "last" });
      }}
    >
      <option value="">{move.isPending ? "Moving…" : "Move to…"}</option>
      {printers.map((pr) => [
        <option key={`${pr.id}n`} value={`${pr.id}|next`}>
          {pr.name}, print next
        </option>,
        <option key={`${pr.id}l`} value={`${pr.id}|last`}>
          {pr.name}, end of queue
        </option>,
      ])}
    </select>
  );
}

/** `byHand`: the page also offers Send, so Start reads as what it is: you started it at the printer yourself. */
export function PlateActions({ plate, big = false, moveTo = [], byHand = false }: { plate: Plate; big?: boolean; moveTo?: { id: number; name: string }[]; byHand?: boolean }) {
  const { canEdit, base } = useProject();
  const act = usePlateAction();
  if (!canEdit) return null;
  const cls = big ? "flex-1 text-base" : "flex-1 text-sm";
  return (
    <div className="flex flex-wrap gap-2">
      <a className={`btn-ghost ${cls} whitespace-nowrap`} href={`${base}/plates/${plate.id}/3mf`} download>
        ⤓ 3MF
      </a>
      {plate.status === "queued" && moveTo.length > 0 && <MoveToPrinter plate={plate} printers={moveTo} cls={big ? "text-base" : "text-sm"} />}
      {plate.status === "queued" && (
        <button
          className={`${byHand ? "btn-ghost" : "btn-primary"} ${cls}`}
          disabled={act.isPending}
          title={byHand ? "You started it on the printer yourself (from Bambu Studio, Handy or an SD card): mark it printing" : undefined}
          onClick={() => act.mutate({ plate, action: "start" })}
        >
          {byHand ? "Started it myself" : "Start"}
        </button>
      )}
      {plate.status === "printing" && (
        <>
          <button className={`btn-bad ${cls}`} disabled={act.isPending} onClick={() => act.mutate({ plate, action: "failed" })}>
            Failed
          </button>
          <button className={`btn-good ${cls}`} disabled={act.isPending} onClick={() => act.mutate({ plate, action: "done" })}>
            Done ✓
          </button>
        </>
      )}
    </div>
  );
}

export function PlateSummary({ plate, compact = false }: { plate: Plate; compact?: boolean }) {
  const { to, falcon } = useProject();
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <Link to={to(`/plates/${plate.id}`)} className="font-mono text-sm font-semibold hover:text-ginger">
          {plateName(plate)}
        </Link>
        <PlateFilaments filament={plate.filament} filaments={plate.filaments} />
        <span className="chip">{plate.preset === "strength" ? "Strength" : "Standard"}</span>
        {plate.failCount > 0 && <span className="chip border-bad/50 text-bad">retry ×{plate.failCount}</span>}
        {plate.pinned && plate.status === "queued" && (
          <span className="chip border-teal/50 text-teal" title={plate.editedAt ? "Edited by hand; re-planning leaves it as it is" : "Re-planning leaves it as it is"}>
            pinned
          </span>
        )}
      </div>
      <div className="mt-1 text-xs text-muted tabular">
        {plate.pieces} pcs · {kg(plate.grams)} · {hours(plate.hours)}
        {falcon && ` · needed by p.${plate.minPage}`}
        {plate.step && ` · for ${plate.step.section} › ${plate.step.name}`}
      </div>
      {!compact && (
        <div className="mt-2 flex gap-1.5 overflow-hidden">
          {plate.items.slice(0, 6).map((i) => (
            <div key={i.elem} className="relative">
              <PartThumb elem={i.elem} size={44} />
              <span className="absolute -bottom-1 -right-1 rounded-full bg-bg px-1 text-[10px] font-semibold tabular">×{i.count}</span>
            </div>
          ))}
          {plate.items.length > 6 && <span className="self-center text-xs text-muted">+{plate.items.length - 6}</span>}
        </div>
      )}
    </div>
  );
}

/**
 * Re-plan, after seeing what it changes (PARSEC-T-8.3): the plates that would be replaced and what replaces them, in
 * plates, kilograms and hours. Printed, printing and pinned plates are never touched.
 */
/**
 * Pause a printer for this project, or bring it back (PARSEC-T-13.2): its queued plates move to the other printers, and
 * back again when it resumes. For the owner, who sets the project's printers.
 */
export function PauseButton({ printerId, className = "text-xs text-teal" }: { printerId: number; className?: string }) {
  const { base, info, isOwner } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const printers = info?.printers ?? [];
  const me = printers.find((p) => p.id === printerId);
  const set = useMutation({
    mutationFn: (pause: boolean) =>
      api<ReplanResult>(`${base}/project/printers`, {
        method: "PUT",
        json: { printerIds: printers.map((p) => p.id), paused: printers.filter((p) => (p.id === printerId ? pause : p.paused)).map((p) => p.id) },
      }),
    onSuccess: (r, pause) => {
      const wait = r.waiting?.length ? `; ${r.waiting.length} part types only it takes wait for it` : "";
      toast({ text: `${me?.name} ${pause ? "paused here" : "back on this project"}. Re-planned: ${r.plates} plates${wait}`, tone: "good" });
      void qc.invalidateQueries();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (!isOwner || !me) return null;
  return (
    <button className={className} disabled={set.isPending} onClick={() => set.mutate(!me.paused)}>
      {set.isPending ? "Re-planning…" : me.paused ? "Resume here" : "Pause here"}
    </button>
  );
}

export function ReplanButton({ className = "btn-ghost" }: { className?: string }) {
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const [preview, setPreview] = useState<ReplanResult | null>(null);
  const dry = useMutation({
    mutationFn: () => api<ReplanResult>(`${base}/plan`, { method: "POST", json: { dryRun: true } }),
    onSuccess: setPreview,
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const apply = useMutation({
    mutationFn: () => api<ReplanResult>(`${base}/plan`, { method: "POST", json: {} }),
    onSuccess: (r) => {
      setPreview(null);
      toast({ text: `Re-planned: ${r.plates} new plates${r.kept ? `, ${r.kept} pinned kept` : ""}`, tone: "good" });
      void qc.invalidateQueries({ queryKey: [base] });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const delta = (a: number, b: number, f: (v: number) => string) => {
    const d = b - a;
    return <span className={d > 0.005 ? "text-bad" : d < -0.005 ? "text-good" : "text-muted"}>{Math.abs(d) < 0.005 ? "no change" : `${d > 0 ? "+" : "−"}${f(Math.abs(d))}`}</span>;
  };
  return (
    <>
      <button className={className} disabled={dry.isPending} onClick={() => dry.mutate()}>
        {dry.isPending ? "Working it out…" : "Re-plan…"}
      </button>
      {preview && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center" onClick={() => setPreview(null)}>
          <div role="dialog" aria-modal className="w-full max-w-md space-y-3 rounded-t-3xl border border-line bg-card p-5 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-base font-semibold">Re-plan the queue?</h2>
            <p className="text-sm text-muted">
              {preview.before.plates} queued plates are replaced. Printing, printed{preview.kept ? ` and ${preview.kept} pinned` : " and pinned"} plates stay as they are.
            </p>
            <table className="w-full text-sm tabular">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="font-normal" />
                  <th className="font-normal">Now</th>
                  <th className="font-normal">After</th>
                  <th className="font-normal">Change</th>
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    ["Plates", preview.before.plates, preview.after.plates, (v: number) => String(Math.round(v))],
                    ["Plastic", preview.before.grams, preview.after.grams, kg],
                    ["Printer time", preview.before.hours, preview.after.hours, hours],
                  ] as const
                ).map(([label, a, b, f]) => (
                  <tr key={label} className="border-t border-line">
                    <td className="py-1.5">{label}</td>
                    <td>{f(a)}</td>
                    <td>{f(b)}</td>
                    <td>{delta(a, b, f)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {preview.needsSplit.length > 0 && <p className="text-xs text-muted">{preview.needsSplit.length} part types fit no printer and stay out of the plan.</p>}
            <div className="flex justify-end gap-2">
              <button className="btn-ghost" onClick={() => setPreview(null)}>
                Cancel
              </button>
              <button className="btn-primary" disabled={apply.isPending} onClick={() => apply.mutate()}>
                {apply.isPending ? "Re-planning…" : "Re-plan"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * A printing plate: which printer it's on and, when that printer is watched and its job is this plate, how far along
 * it is. Without a report it still says where it is.
 */
export function PlatePrinting({ printerName, live }: { printerName: string; live: PlateLive | null }) {
  const fresh = !!live?.connected && Date.now() - new Date(live.at).getTime() < 10 * 60_000;
  const pct = fresh && live!.percent !== null ? Math.max(0, Math.min(100, live!.percent)) : null;
  const what = fresh && live!.state && live!.state !== "RUNNING" ? STATE[live!.state] ?? live!.state.toLowerCase() : null;
  return (
    <div className="space-y-1.5 rounded-xl border border-good/40 bg-good/5 px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span className="font-semibold text-good">● Printing</span>
        <span className="text-muted">on {printerName}</span>
        {what && <span className="text-xs text-muted">· {what}</span>}
      </div>
      {pct !== null && (
        <>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-bg2" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full bg-good transition-[width]" style={{ width: `${pct}%` }} />
          </div>
          <div className="flex flex-wrap gap-x-3 text-xs text-muted tabular">
            <span className="font-medium text-fg">{pct}%</span>
            {live!.layers ? (
              <span>
                layer {live!.layer ?? 0}/{live!.layers}
              </span>
            ) : null}
            {live!.remainingMin !== null && live!.remainingMin > 0 && <span>{hours(live!.remainingMin / 60)} left</span>}
          </div>
        </>
      )}
    </div>
  );
}

const STATE: Record<string, string> = { RUNNING: "printing", PREPARE: "getting ready", SLICING: "getting ready", PAUSE: "paused", FINISH: "finished", FAILED: "stopped", IDLE: "idle" };

/**
 * What a watched printer says right now (PARSEC-T-9.2), and when a print stops early, the question: did the plate fail?
 * Parsec never marks a plate failed by itself.
 */
export function PrinterLive({ queue }: { queue: Queue }) {
  const { base, canEdit } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const act = usePlateAction();
  const dismiss = useMutation({
    mutationFn: (id: number) => api(`${base}/plates/${id}/dismiss`, { method: "POST" }),
    onSettled: () => qc.invalidateQueries({ queryKey: [base] }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const l = queue.live;
  if (!l) return null;
  const stale = Date.now() - new Date(l.at).getTime() > 10 * 60_000;
  const plate = l.ask ? queue.printing.find((p) => p.id === l.ask!.plateId) : undefined;
  return (
    <div className="space-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-2 text-muted tabular">
        <span className={l.connected && !stale ? "text-good" : ""}>{l.connected && !stale ? "● watching" : "○ not connected"}</span>
        {l.connected && l.state && <span>{STATE[l.state] ?? l.state.toLowerCase()}</span>}
        {l.connected && l.state === "RUNNING" && l.percent !== null && <span>{l.percent}%</span>}
        {l.connected && l.state === "RUNNING" && l.remainingMin !== null && <span>{hours(l.remainingMin / 60)} left</span>}
        {l.connected && l.state === "RUNNING" && l.layers ? (
          <span>
            layer {l.layer}/{l.layers}
          </span>
        ) : null}
      </div>
      {l.connected && l.state === "RUNNING" && l.percent !== null && (
        <div className="h-1 w-full overflow-hidden rounded-full bg-bg2">
          <div className="h-full rounded-full bg-good" style={{ width: `${l.percent}%` }} />
        </div>
      )}
      {l.ask && (
        <div className="space-y-2 rounded-xl border border-bad/50 bg-bad/10 p-2 text-sm">
          <div>
            The print of plate #{String(l.ask.seq).padStart(4, "0")} stopped before it finished. Did it fail?
          </div>
          {canEdit && plate && (
            <div className="flex gap-2">
              <button className="btn-bad flex-1 py-1" disabled={act.isPending} onClick={() => act.mutate({ plate, action: "failed" })}>
                Yes, mark failed
              </button>
              <button className="btn-ghost flex-1 py-1" disabled={dismiss.isPending} onClick={() => dismiss.mutate(plate.id)}>
                No, leave it
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
