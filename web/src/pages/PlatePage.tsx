import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { PartThumb, Spinner } from "../components/bits.tsx";
import { PlateEditor } from "../components/PlateEditor.tsx";
import { PlateActions, PlatePrinting, PlateSummary } from "../components/plates.tsx";
import { api, type Plate, type PlateLive, type Queue, type ReplanResult } from "../lib/api.ts";
import { date } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";

export default function PlatePage() {
  const { id } = useParams();
  const { base, to, canEdit } = useProject();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: [base, "plate", id],
    queryFn: () => api<Plate & { live?: PlateLive | null }>(`${base}/plates/${id}`),
    // Follow a print as it goes.
    refetchInterval: (q) => (q.state.data?.status === "printing" ? 15_000 : false),
  });
  const pin = useMutation({
    mutationFn: (pinned: boolean) => api(`${base}/plates/${id}/pin`, { method: "POST", json: { pinned } }),
    onSettled: () => qc.invalidateQueries({ queryKey: [base] }),
  });
  // Pieces that came out unusable go back in the queue; the plate keeps them as printed.
  const reprint = useMutation({
    mutationFn: (v: { elem: string; count: number }) => api<ReplanResult>(`${base}/plates/${id}/reprint`, { method: "POST", json: v }),
    onSettled: () => qc.invalidateQueries({ queryKey: [base] }),
  });
  // The project's other printers, to move a queued plate to (PARSEC-T-8.5).
  const queues = useQuery({ queryKey: [base, "queues", 1], queryFn: () => api<{ printers: Queue[] }>(`${base}/queues?limit=1`), enabled: canEdit && q.data?.status === "queued" });
  if (!q.data) return <Spinner />;
  const p = q.data;
  const moveTo = (queues.data?.printers ?? []).filter((x) => x.id !== p.printerId && !x.paused).map((x) => ({ id: x.id, name: x.name }));
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link to={to("/queues")} className="text-sm text-teal">
        ← Queues
      </Link>
      <div className="card space-y-3 p-4">
        <PlateSummary plate={p} compact />
        {p.status === "printing" && <PlatePrinting printerName={p.printerName} live={p.live ?? null} />}
        <div className="text-xs text-muted">
          {p.printerName} · {p.status}
          {p.startedAt && ` · started ${date(p.startedAt)}`}
          {p.doneAt && ` · done ${date(p.doneAt)}`}
        </div>
        <PlateActions plate={p} big moveTo={moveTo} />
        {canEdit && p.status === "queued" && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--teal))]" checked={p.pinned} disabled={pin.isPending} onChange={(e) => pin.mutate(e.target.checked)} />
            Pinned: re-planning leaves this plate as it is
          </label>
        )}
      </div>
      {p.bed && <PlateEditor plate={p} />}
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {p.items.map((i) => (
          <li key={i.elem} className="card flex items-center gap-3 p-2">
            <PartThumb elem={i.elem} size={56} />
            <div className="text-sm">
              <Link to={to(`/parts?q=${i.elem}`)} className="font-mono font-semibold hover:text-ginger">
                {i.elem}
              </Link>
              <div className="text-xs text-muted">×{i.count}</div>
              {canEdit && p.status !== "queued" && (
                <select
                  className={`mt-1 rounded border border-line bg-bg px-1 text-xs ${i.reprint ? "text-ginger" : "text-muted"}`}
                  aria-label={`Reprint ${i.elem}`}
                  value={i.reprint ?? 0}
                  disabled={reprint.isPending}
                  onChange={(e) => reprint.mutate({ elem: i.elem, count: Number(e.target.value) })}
                >
                  <option value={0}>{reprint.isPending && reprint.variables?.elem === i.elem ? "Re-planning…" : "Reprint…"}</option>
                  {Array.from({ length: i.count }, (_, n) => (
                    <option key={n} value={n + 1}>
                      Reprint {n + 1 === i.count ? `all ${i.count}` : n + 1}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
