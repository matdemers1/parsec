import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Bar, FilamentTag, Spinner } from "../components/bits.tsx";
import { api, type StockRow } from "../lib/api.ts";
import { kg } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import { useToast } from "../lib/toast.tsx";

export function useStock() {
  const { base } = useProject();
  return useQuery({ queryKey: [base, "stock"], queryFn: () => api<StockRow[]>(`${base}/stock`) });
}

export default function Stock() {
  const { canEdit } = useProject();
  const q = useStock();
  if (!q.data) return <Spinner />;
  const short = q.data.filter((r) => r.short);
  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-3xl font-bold">Filament</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Stock counts down by each finished plate's grams. A colour turns red when the next 8 queued plates of it need more than is on hand.
        </p>
      </div>
      {short.length > 0 && (
        <div className="rounded-2xl border border-bad/50 bg-bad/10 p-4 text-sm">
          <b className="text-bad">Running short:</b> {short.map((r) => `${r.name} (${kg(r.needNext - r.onHand)} more needed)`).join(", ")}
        </div>
      )}
      <ul className="grid gap-3 md:grid-cols-2">
        {q.data.map((r) => (
          <StockCard key={r.code} row={r} canEdit={canEdit} />
        ))}
      </ul>
    </div>
  );
}

function StockCard({ row: r, canEdit }: { row: StockRow; canEdit: boolean }) {
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const [count, setCount] = useState("");
  const move = useMutation({
    mutationFn: (body: { kind: "add" | "count"; grams: number; note?: string }) => api<StockRow[]>(`${base}/stock`, { method: "POST", json: { code: r.code, ...body } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: [base, "stock"] });
      toast({ text: `${r.name} updated`, tone: "good" }, 4000);
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return (
    <li className={`card space-y-3 p-4 ${r.short ? "border-bad/60" : ""}`}>
      <div className="flex items-center justify-between gap-2">
        <FilamentTag name={r.name} hex={r.hex} />
        <span className="text-xs text-muted">#{r.code}</span>
      </div>
      <div className="flex items-end justify-between gap-2 tabular">
        <div>
          <div className="label">On hand</div>
          <div className={`font-display text-2xl font-bold ${r.short ? "text-bad" : ""}`}>{r.tracked ? kg(Math.max(0, r.onHand)) : "—"}</div>
        </div>
        <div className="text-right text-xs text-muted">
          next {r.nextPlates} plates need <b className="text-ink">{kg(r.needNext)}</b>
          <br />
          the rest of the build needs {kg(r.needAll)}
        </div>
      </div>
      {r.tracked && <Bar value={Math.max(0, r.onHand)} of={Math.max(r.needNext, r.onHand, 1)} colour={r.short ? "rgb(var(--bad))" : "rgb(var(--good))"} />}
      {!r.tracked && <p className="text-xs text-muted">Not tracked yet: add spools or enter a count.</p>}
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <button className="btn-ghost flex-1 text-sm" disabled={move.isPending} onClick={() => move.mutate({ kind: "add", grams: 1000, note: "1 kg spool" })}>
            +1 spool
          </button>
          <button className="btn-ghost flex-1 text-sm" disabled={move.isPending} onClick={() => move.mutate({ kind: "add", grams: 4000, note: "4 × 1 kg" })}>
            +4 spools
          </button>
          <form
            className="flex w-full gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const g = Number(count) * 1000;
              if (!Number.isFinite(g) || g < 0) return;
              move.mutate({ kind: "count", grams: g, note: "counted" });
              setCount("");
            }}
          >
            <input className="input min-w-0 flex-1 text-sm" inputMode="decimal" placeholder="Counted on hand (kg)" value={count} onChange={(e) => setCount(e.target.value)} />
            <button className="btn-ghost text-sm">Set count</button>
          </form>
        </div>
      )}
    </li>
  );
}
