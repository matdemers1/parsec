import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { PartThumb, Spinner } from "../components/bits.tsx";
import { PlateEditor } from "../components/PlateEditor.tsx";
import { Switch } from "../components/printerControls.tsx";
import { PlateSendPanel } from "../components/printerJobs.tsx";
import { PlateActions, PlatePrinting, PlateSummary } from "../components/plates.tsx";
import { api, type Plate, type PlateLive, type Queue, type ReplanResult } from "../lib/api.ts";
import { date } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import { useToast } from "../lib/toast.tsx";

export default function PlatePage() {
  const { id } = useParams();
  const { base, to, canEdit, info, slug } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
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
  // Bambu's tree supports, per part: changes what the plate's file prints, never where the pieces sit.
  const supports = useMutation({
    mutationFn: (v: { elem: string; on: boolean }) => api(`${base}/parts/${encodeURIComponent(v.elem)}`, { method: "PATCH", json: { supports: v.on } }),
    onSuccess: (_r, v) => toast({ text: `${v.elem} prints ${v.on ? "with supports" : "without supports"}`, tone: "good" }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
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
        {canEdit && p.status === "queued" && slug && (
          <PlateSendPanel
            printer={{ id: p.printerId, code: p.printer, name: p.printerName }}
            plate={{ id: p.id, slug, seq: p.seq, project: info?.name ?? slug, filament: p.filaments ? p.filaments.map((f) => f.name).join(" + ") : p.filament.name, hex: p.filament.hex, slots: p.filaments ?? null, pieces: p.pieces, hours: p.hours, supports: p.items.filter((i) => i.supports).map((i) => i.elem) }}
          />
        )}
        <PlateActions plate={p} big moveTo={moveTo} byHand={!!slug} />
        {canEdit && p.status === "queued" && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--teal))]" checked={p.pinned} disabled={pin.isPending} onChange={(e) => pin.mutate(e.target.checked)} />
            Pinned: re-planning leaves this plate as it is
          </label>
        )}
      </div>
      {p.bed && <PlateEditor plate={p} />}
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-sm font-semibold">Pieces on this plate</h2>
        {canEdit && p.status === "queued" && (
          <p className="text-xs text-muted">Supports are off unless you turn them on. Turned on, Bambu adds tree supports wherever that part overhangs.</p>
        )}
      </div>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {p.items.map((i) => (
          <li key={i.elem} className="card flex items-center gap-3 p-2">
            <PartThumb elem={i.elem} size={56} />
            <div className="text-sm">
              <Link to={to(`/parts?q=${i.elem}`)} className="font-mono font-semibold hover:text-ginger">
                {i.elem}
              </Link>
              <div className="text-xs text-muted">
                ×{i.count}
                {i.supports && !(canEdit && p.status === "queued") && " · supports"}
              </div>
              {canEdit && p.status === "queued" && (
                <label className="mt-1 flex items-center gap-2 text-xs text-muted">
                  <Switch
                    on={(supports.isPending && supports.variables?.elem === i.elem ? supports.variables.on : i.supports) ?? false}
                    disabled={supports.isPending}
                    label={`Supports for ${i.elem}`}
                    onChange={(on) => supports.mutate({ elem: i.elem, on })}
                  />
                  Supports
                </label>
              )}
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
