import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, type Overview, type Plate, type ReplanResult } from "../lib/api.ts";
import { hours, kg, plateName } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import { useToast } from "../lib/toast.tsx";
import { PartThumb } from "./bits.tsx";

/**
 * After a plate comes off the bed (print check-in): a well done, then how did it come out? All good, or some pieces
 * failed, and those print again. The project's "Ask how each print went" setting turns the question off.
 */

type Failed = { elem: string; count: number }[];

const CHEERS = ["Nice print!", "Another one off the bed.", "Plate done. Nice work.", "That's a wrap for this plate.", "Fresh off the printer.", "Good going."];
/** The same cheer every time for a plate, so it doesn't change as the page refreshes. */
const cheer = (id: number) => CHEERS[id % CHEERS.length];

const total = (f: Failed) => f.reduce((a, x) => a + x.count, 0);
const pieces = (n: number) => `${n} ${n === 1 ? "piece" : "pieces"}`;

export function useCheckIn(plate: Pick<Plate, "id" | "printer" | "seq">) {
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (v: { outcome: "good" | "some"; failed?: Failed }) =>
      api<{ outcome: string; replan: ReplanResult | null }>(`${base}/plates/${plate.id}/check-in`, { method: "POST", json: { outcome: v.outcome, failed: v.failed ?? [] } }),
    onSuccess: (_r, v) => {
      const n = total(v.failed ?? []);
      toast({ text: v.outcome === "good" ? `${plateName(plate)}: all good. On to the next one.` : `${plateName(plate)}: ${pieces(n)} queued to print again.`, tone: "good" });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
    onSettled: () => qc.invalidateQueries({ queryKey: [base] }),
  });
}

/** The check-in on the plate page: the whole question, with a count for each part on the plate. */
export function CheckInCard({ plate: p, openFailed = false }: { plate: Plate; openFailed?: boolean }) {
  const { base, falcon } = useProject();
  const nameOf = (i: Plate["items"][number]) => (falcon ? i.elem : i.name || i.elem);
  const ov = useQuery({ queryKey: [base, "overview"], queryFn: () => api<Overview>(`${base}/overview`), enabled: p.checkIn === "pending" });
  const send = useCheckIn(p);
  const [picking, setPicking] = useState(openFailed && p.checkIn === "pending");
  // Start from what's already being reprinted, so changing an answer shows it.
  const [counts, setCounts] = useState<Record<string, number>>(() => Object.fromEntries(p.items.map((i) => [i.elem, i.reprint ?? 0])));
  if (!p.checkIn) return null;

  if (p.checkIn !== "pending" && !picking) {
    const again = p.items.reduce((a, i) => a + (i.reprint ?? 0), 0);
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-edge bg-surface-sunken px-3 py-2 text-sm">
        <span>
          <span className={again ? "text-accent-ginger" : "text-status-good"}>●</span>{" "}
          {again ? `Checked in: ${pieces(again)} printing again.` : "Checked in: every piece came out fine."}
        </span>
        <button className="text-xs text-accent-teal hover:underline" onClick={() => setPicking(true)}>
          {again ? "Change" : "Some failed after all?"}
        </button>
      </div>
    );
  }

  const failed: Failed = p.items.map((i) => ({ elem: i.elem, count: counts[i.elem] ?? 0 })).filter((f) => f.count > 0);
  const n = total(failed);
  const prog = ov.data?.progress;
  return (
    <div className="space-y-3 rounded-2xl border border-status-good/40 bg-status-good/10 p-3">
      {p.checkIn === "pending" && (
        <div>
          <div className="text-base font-semibold">🎉 {cheer(p.id)}</div>
          <div className="text-sm text-fg-secondary">
            {plateName(p)} is off the bed: {pieces(p.pieces)}, {hours(p.hours)}, {kg(p.grams)}.
            {prog && prog.of > 0 && ` The project is ${Math.floor(prog.percent)}% printed (${prog.pieces.toLocaleString()} of ${prog.of.toLocaleString()} pieces).`}
          </div>
        </div>
      )}
      {!picking ? (
        <div className="space-y-2">
          <div className="text-sm font-medium">How did it come out?</div>
          <div className="flex flex-wrap gap-2">
            <button className="btn-good flex-1" disabled={send.isPending} onClick={() => send.mutate({ outcome: "good" })}>
              All good
            </button>
            <button className="btn-bad flex-1" disabled={send.isPending} onClick={() => setPicking(true)}>
              Some pieces failed
            </button>
          </div>
        </div>
      ) : (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (n > 0) send.mutate({ outcome: "some", failed: p.items.map((i) => ({ elem: i.elem, count: counts[i.elem] ?? 0 })) }, { onSuccess: () => setPicking(false) });
          }}
        >
          <div className="text-sm font-medium">Which pieces failed? They go back in the queue; the plate keeps them as printed.</div>
          <ul className="space-y-1">
            {p.items.map((i) => (
              <li key={i.elem} className="flex items-center gap-3 rounded-xl bg-surface-raised p-2">
                <PartThumb elem={i.elem} name={nameOf(i)} size={40} />
                <div className="min-w-0 flex-1">
                  <div className={`truncate text-sm font-semibold ${falcon ? "font-mono" : ""}`}>{nameOf(i)}</div>
                  <div className="text-xs text-fg-muted">{i.count} on the plate</div>
                </div>
                <Stepper value={counts[i.elem] ?? 0} max={i.count} label={nameOf(i)} onChange={(v) => setCounts({ ...counts, [i.elem]: v })} />
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-primary flex-1" disabled={n === 0 || send.isPending}>
              {send.isPending ? "Re-planning…" : n ? `Print ${pieces(n)} again` : "Pick the failed pieces"}
            </button>
            <button type="button" className="btn-ghost" disabled={send.isPending} onClick={() => setPicking(false)}>
              Back
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function Stepper({ value, max, label, onChange }: { value: number; max: number; label: string; onChange: (v: number) => void }) {
  const set = (v: number) => onChange(Math.max(0, Math.min(max, Math.round(v) || 0)));
  return (
    <div className="flex items-center gap-1">
      <button type="button" className="btn-ghost h-8 w-8 p-0" aria-label={`One fewer ${label}`} disabled={value <= 0} onClick={() => set(value - 1)}>
        −
      </button>
      <input
        className="input h-8 w-14 px-1 text-center tabular"
        type="number"
        min={0}
        max={max}
        aria-label={`Failed pieces of ${label}`}
        value={value}
        onChange={(e) => set(Number(e.target.value))}
      />
      <button type="button" className="btn-ghost h-8 w-8 p-0" aria-label={`One more ${label}`} disabled={value >= max} onClick={() => set(value + 1)}>
        +
      </button>
      <button type="button" className="btn-ghost h-8 px-2 text-xs" disabled={value === max} onClick={() => set(max)}>
        All
      </button>
    </div>
  );
}

/** The short version, for a printer's card on Queues: a well done and the two answers, the second on the plate page. */
export function CheckInPrompt({ plate: p }: { plate: Plate }) {
  const { to, canEdit } = useProject();
  const send = useCheckIn(p);
  if (p.checkIn !== "pending" || !canEdit) return null;
  return (
    <div className="space-y-2 rounded-xl border border-status-good/40 bg-status-good/10 p-2 text-sm">
      <div>
        🎉 Plate #{String(p.seq).padStart(4, "0")} is off the bed. How did it come out?
      </div>
      <div className="flex gap-2">
        <button className="btn-good flex-1 py-1" disabled={send.isPending} onClick={() => send.mutate({ outcome: "good" })}>
          All good
        </button>
        <Link className="btn-bad flex-1 py-1 text-center" to={to(`/plates/${p.id}?failed=1`)}>
          Some failed
        </Link>
      </div>
    </div>
  );
}
