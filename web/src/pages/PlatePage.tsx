import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { LoadError, PartThumb, Spinner } from "../components/bits.tsx";
import { CheckInCard } from "../components/CheckIn.tsx";
import { ModelView } from "../components/ModelView.tsx";
import { PlateEditor } from "../components/PlateEditor.tsx";
import { Switch } from "../components/printerControls.tsx";
import { PlateSendPanel } from "../components/printerJobs.tsx";
import { PlateActions, PlatePrinting, PlateSummary } from "../components/plates.tsx";
import { api, ApiError, type Plate, type PlateLive, type Queue, type ReplanResult } from "../lib/api.ts";
import { date } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import { useToast } from "../lib/toast.tsx";

export default function PlatePage() {
  const { id } = useParams();
  // ?failed=1 (from "Some failed" on Queues): open the check-in on the failed pieces.
  const [params] = useSearchParams();
  const { base, to, canEdit, falcon, info, slug } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({
    queryKey: [base, "plate", id],
    queryFn: () => api<Plate & { live?: PlateLive | null }>(`${base}/plates/${id}`),
    // Follow a print as it goes.
    // A plate that's gone stays gone: say so at once.
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 1,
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
    mutationFn: (v: { elem: string; name: string; on: boolean }) => api(`${base}/parts/${encodeURIComponent(v.elem)}`, { method: "PATCH", json: { supports: v.on } }),
    onSuccess: (_r, v) => toast({ text: `${v.name} prints ${v.on ? "with supports" : "without supports"}`, tone: "good" }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
    onSettled: () => qc.invalidateQueries({ queryKey: [base] }),
  });
  // The project's other printers, to move a queued plate to (PARSEC-T-8.5).
  const queues = useQuery({ queryKey: [base, "queues", 1], queryFn: () => api<{ printers: Queue[] }>(`${base}/queues?limit=1`), enabled: canEdit && q.data?.status === "queued" });
  if (q.error instanceof ApiError && q.error.status === 404)
    return (
      <div className="card mx-auto max-w-xl space-y-3 p-6 text-center">
        <h2 className="text-lg font-semibold">This plate isn't in the plan any more</h2>
        <p className="text-sm text-fg-secondary">It was re-planned or removed. Its pieces that still need printing are on the project's other plates.</p>
        <Link className="btn-primary" to={to("/queues")}>
          See the plates
        </Link>
      </div>
    );
  if (!q.data) return q.isError ? <LoadError what="this plate" error={q.error} retry={() => void q.refetch()} /> : <Spinner />;
  const p = q.data;
  // The freighter's parts are known by their element number; everyone else's by name.
  const nameOf = (i: Plate["items"][number]) => (falcon ? i.elem : i.name || i.elem);
  const moveTo = (queues.data?.printers ?? []).filter((x) => x.id !== p.printerId && !x.paused).map((x) => ({ id: x.id, name: x.name }));
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link to={to("/queues")} className="text-sm text-teal">
        ← Plates
      </Link>
      <div className="card space-y-3 p-4">
        <PlateSummary plate={p} compact />
        {canEdit && p.checkIn && <CheckInCard key={`${p.id}-${p.checkIn}`} plate={p} openFailed={params.get("failed") === "1"} />}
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
        <PlateActions plate={p} big moveTo={moveTo} />
        {canEdit && p.status === "queued" && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--teal))]" checked={p.pinned} disabled={pin.isPending} onChange={(e) => pin.mutate(e.target.checked)} />
            Pinned: re-planning leaves this plate as it is
          </label>
        )}
      </div>
      {p.bed && <PlateView plate={p} />}
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-sm font-semibold">Pieces on this plate</h2>
        {canEdit && p.status === "queued" && (
          <p className="text-xs text-muted">Supports are off unless you turn them on. Turned on, Bambu adds tree supports wherever that part overhangs.</p>
        )}
      </div>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {p.items.map((i) => (
          <li key={i.elem} className="card flex items-center gap-3 p-2">
            <PartThumb elem={i.elem} name={nameOf(i)} size={56} />
            <div className="min-w-0 text-sm">
              <Link to={to(`/parts?q=${encodeURIComponent(i.elem)}`)} className={`font-semibold hover:text-ginger ${falcon ? "font-mono" : "break-words"}`}>
                {nameOf(i)}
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
                    label={`Supports for ${nameOf(i)}`}
                    onChange={(on) => supports.mutate({ elem: i.elem, name: nameOf(i), on })}
                  />
                  Supports
                </label>
              )}
              {canEdit && p.status !== "queued" && (
                <select
                  className={`mt-1 rounded border border-line bg-bg px-1 text-xs ${i.reprint ? "text-ginger" : "text-muted"}`}
                  aria-label={`Reprint ${nameOf(i)}`}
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

/** A short key for what a plate's 3D view shows, so an edited layout loads afresh rather than from the browser's cache. */
function viewKey(p: Plate) {
  const s = JSON.stringify([p.layout, p.filaments?.map((f) => f.code) ?? p.filament.code]);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/**
 * The plate in 3D, in its filaments, on its printer's bed (PARSEC-T-22.7), or seen from above to move pieces about.
 * 3D first: it's what will print; the layout view is for editing.
 */
function PlateView({ plate: p }: { plate: Plate }) {
  const [view, setView] = useState<"3d" | "layout">("3d");
  const { base } = useProject();
  const tower = p.tower ?? null;
  const zones = (p.exclude ?? []).filter((e) => !(tower && e.x === tower.x && e.y === tower.y && e.w === tower.w && e.h === tower.h));
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="Plate view" className="inline-flex rounded-xl border border-line bg-bg2 p-0.5 text-sm">
          {(
            [
              ["3d", "3D"],
              ["layout", "Layout"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} role="tab" aria-selected={view === k} className={`rounded-lg px-3 py-1 ${view === k ? "bg-card font-medium shadow-sm" : "text-muted hover:text-ink"}`} onClick={() => setView(k)}>
              {label}
            </button>
          ))}
        </div>
        {view === "3d" && (
          <span className="text-xs text-muted">
            Drag to turn · scroll or pinch to zoom · double-click to reset{tower ? " · amber: the prime tower's corner" : ""}
          </span>
        )}
      </div>
      {view === "3d" ? (
        <ModelView
          url={`${base}/plates/${p.id}/preview.bin?v=${viewKey(p)}`}
          colour={p.filament.hex}
          bed={p.bed}
          zones={zones}
          tower={tower}
          label={`Plate ${p.seq} in 3D`}
          className="h-[52vh] max-h-[560px] min-h-[300px] rounded-2xl bg-surface-sunken"
        />
      ) : (
        <PlateEditor plate={p} />
      )}
    </div>
  );
}

