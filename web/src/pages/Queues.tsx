import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { coverage, plateMatches, SPARE, type PlateFilter } from "../../../src/shared/plateFilter.ts";
import { Empty, Loading } from "../components/bits.tsx";
import { CheckInPrompt } from "../components/CheckIn.tsx";
import { PauseButton, PlateActions, PlatePrinting, PlateSummary, PrinterLive, ReplanButton } from "../components/plates.tsx";
import { api, type Queue } from "../lib/api.ts";
import { useProject } from "../lib/project.tsx";
import { SharedQueueNote } from "./ProjectOverview.tsx";
import { BRAND } from "../lib/brand.ts";
import { plateNo } from "../lib/format.ts";
import { Check } from "../components/dialog.tsx";

export default function Queues() {
  const { base, falcon, canEdit, isOwner, to } = useProject();
  const [limit, setLimit] = useState(30);
  // Filters live in the address, so a phone can keep "black, under 180 g" as a bookmark.
  const [params, setParams] = useSearchParams();
  const filter: PlateFilter = {
    filament: params.get("filament"),
    maxGrams: params.get("max") ? Number(params.get("max")) : null,
    fitsLoaded: params.get("fits") === "1",
  };
  const filtering = !!(filter.filament || filter.maxGrams || filter.fitsLoaded);
  const setFilter = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  // A filter looks through the whole queue, not just the first plates of it.
  const want = filtering ? 500 : limit;
  const q = useQuery({ queryKey: [base, "queues", want], queryFn: () => api<{ printers: Queue[] }>(`${base}/queues?limit=${want}`),
    refetchInterval: (q) => (q.state.data?.printers.some((p) => p.live?.connected) ? 15_000 : false),
  });
  if (!q.data) return <Loading q={q} what="the plates" />;
  const printers = q.data.printers;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="title-tab">Plates</h2>
        {canEdit && <ReplanButton />}
      </div>
      <p className="max-w-3xl text-sm text-fg-secondary">
        Each plate is one filament (or one set of them, for multi-colour parts) and one preset. Order follows {falcon ? "the booklet" : "the build order"}, batching nearby same-colour parts. A failed plate goes back to the front. Open a plate to rearrange it or move pieces between plates; edited and pinned
        plates stay put when the queue is re-planned.
      </p>
      <SharedQueueNote />
      <PlateFilters printers={printers} filter={filter} setFilter={setFilter} filtering={filtering} clear={() => setParams(new URLSearchParams(), { replace: true })} />
      {printers.length === 0 && <Empty title="No printers on this project yet" action={isOwner ? <Link className="btn-primary" to={to("/settings")}>Choose printers</Link> : undefined}>{isOwner ? "Pick which of your printers it may use, and its plates are planned." : "The owner chooses them in Settings."}</Empty>}
      <div className={`grid gap-4 ${printers.length > 1 ? "lg:grid-cols-2" : ""} ${printers.length > 2 ? "xl:grid-cols-3" : ""}`}>
        {printers.map((pr) => (
          <section key={pr.id} id={pr.code} className="card">
            <div className="flex items-center justify-between gap-2 border-b border-edge px-4 py-3">
              <h2 className="text-base font-semibold">{pr.name}</h2>
              <PauseButton printerId={pr.id} />
            </div>
            {pr.paused && <p className="border-b border-edge bg-status-warn/10 px-4 py-2 text-xs">Paused for this project. It keeps what it's printing; new plates go to the other printers.</p>}
            {pr.unable && <p className="border-b border-edge bg-status-warn/10 px-4 py-2 text-xs">Left out of the plan: {pr.unable}.</p>}
            {pr.live && (
              <div className="border-b border-edge px-4 py-2">
                <PrinterLive queue={pr} />
              </div>
            )}
            {pr.busyElsewhere && (
              <p className="border-b border-edge bg-status-warn/10 px-4 py-2 text-xs">
                Busy with {pr.busyElsewhere.project}{pr.busyElsewhere.seq !== null && ` plate ${plateNo(pr.busyElsewhere.seq)}`}.
              </p>
            )}
            {filtering && (
              <p className="border-b border-edge px-4 py-2 text-xs text-fg-muted">
                {pr.loaded?.length
                  ? <>Loaded: {pr.loaded.map((s) => `${s.filament} ${s.grams === null ? "(amount unknown)" : `${s.grams} g`}`).join(" · ")}</>
                  : pr.loaded
                    ? `Nothing ${BRAND.name} can name is loaded.`
                    : "This printer doesn't report its spools, so \"fits what's loaded\" can't match its plates."}
              </p>
            )}
            <ol className="divide-y divide-edge">
              {[...pr.printing, ...(filtering ? pr.queued.filter((p) => plateMatches(p, filter, pr.loaded ?? null)) : pr.queued)].map((p) => (
                <li key={p.id} className="space-y-2 px-4 py-3">
                  <PlateSummary plate={p} />
                  {filtering && p.status === "queued" && pr.loaded && (
                    <FitNote kind={coverage(p, pr.loaded)} position={pr.queued.indexOf(p) + 1} />
                  )}
                  {p.status === "printing" && <PlatePrinting printerName={pr.name} live={pr.live && pr.live.plateId === p.id ? pr.live : null} />}
                  <PlateActions plate={p} moveTo={printers.filter((x) => x.id !== pr.id && !x.paused).map((x) => ({ id: x.id, name: x.name }))} />
                </li>
              ))}
              {pr.printing.length + pr.queued.length === 0 && <li className="px-4 py-3 text-sm text-fg-muted">Nothing queued.</li>}
              {filtering && pr.queued.length > 0 && !pr.queued.some((p) => plateMatches(p, filter, pr.loaded ?? null)) && (
                <li className="px-4 py-3 text-sm text-fg-muted">No queued plate matches.</li>
              )}
            </ol>
            {pr.recent.length > 0 && (
              <div className="border-t border-edge px-4 py-3">
                <div className="label mb-2">Recently done</div>
                {pr.recent.map((p) => (
                  <div key={p.id} className="space-y-2 py-1">
                    <div className="opacity-70">
                      <PlateSummary plate={p} compact />
                    </div>
                    <CheckInPrompt plate={p} />
                  </div>
                ))}
              </div>
            )}
          </section>
        ))}
      </div>
      {printers.length > 0 && !filtering && (
        <button className="btn-ghost w-full" onClick={() => setLimit((l) => l + 50)}>
          Show more
        </button>
      )}
    </div>
  );
}

/** Narrow the queue to plates you can start now: one filament, a weight cap, or what the loaded spools cover. */
function PlateFilters({ printers, filter, setFilter, filtering, clear }: { printers: Queue[]; filter: PlateFilter; setFilter: (k: string, v: string | null) => void; filtering: boolean; clear: () => void }) {
  const filaments = new Map<string, string>();
  for (const pr of printers) for (const p of pr.queued) for (const f of p.filaments?.length ? p.filaments : [p.filament]) filaments.set(f.code, f.name);
  for (const pr of printers) for (const s of pr.loaded ?? []) if (!filaments.has(s.filamentCode)) filaments.set(s.filamentCode, s.filament);
  // A filament from a bookmark that no plate uses (any more) still shows as chosen.
  if (filter.filament && !filaments.has(filter.filament)) filaments.set(filter.filament, filter.filament);
  const reports = printers.some((pr) => pr.loaded);
  const matching = printers.reduce((a, pr) => a + pr.queued.filter((p) => plateMatches(p, filter, pr.loaded ?? null)).length, 0);
  const queued = printers.reduce((a, pr) => a + pr.queued.length, 0);
  return (
    <section className="card space-y-3 p-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="block space-y-1">
          <span className="label">Filament</span>
          <select className="input" value={filter.filament ?? ""} onChange={(e) => setFilter("filament", e.target.value || null)}>
            <option value="">Any</option>
            {[...filaments].sort((a, b) => a[1].localeCompare(b[1])).map(([code, name], _, all) => (
              <option key={code} value={code}>
                {/* Two lines can share a colour name (Mistletoe Green in PLA Matte and PLA-CF): tell them apart by code. */}
                {all.filter(([, n]) => n === name).length > 1 ? `${name} (${code})` : name}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1">
          <span className="label">At most (grams)</span>
          <input className="input w-28" type="number" min={1} step={10} inputMode="numeric" value={filter.maxGrams ?? ""} placeholder="any" onChange={(e) => setFilter("max", e.target.value && Number(e.target.value) > 0 ? String(Math.round(Number(e.target.value))) : null)} />
        </label>
        <Check className="pb-2" checked={!!filter.fitsLoaded} disabled={!reports} onChange={(on) => setFilter("fits", on ? "1" : null)} label="Fits what's loaded" hint={reports ? undefined : "None of these printers reports its spools"} />
        {filtering && (
          <button className="btn-ghost" onClick={clear}>
            Clear
          </button>
        )}
      </div>
      <p className="text-xs text-fg-muted">
        {filtering
          ? `${matching} of ${queued} queued plate${queued === 1 ? "" : "s"} match. They may be out of build order: open one to send it.`
          : `Find a plate you can start without going to the printer: by filament, by weight, or by what's already loaded (a spool of each filament with ${Math.round((SPARE - 1) * 100)}% more than the plate needs).`}
      </p>
    </section>
  );
}

function FitNote({ kind, position }: { kind: "yes" | "unknown" | "no"; position: number }) {
  return (
    <p className={`text-xs ${kind === "yes" ? "text-status-good" : kind === "unknown" ? "text-status-warn" : "text-fg-muted"}`}>
      {kind === "yes" ? "What's loaded covers it." : kind === "unknown" ? "Its filament is loaded, but the spool doesn't say how much is left." : "Not covered by what's loaded."} {position > 1 ? `#${position} in this printer's queue.` : "Next in this printer's queue."}
    </p>
  );
}
