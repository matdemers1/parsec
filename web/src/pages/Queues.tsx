import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Empty, Spinner } from "../components/bits.tsx";
import { PauseButton, PlateActions, PlatePrinting, PlateSummary, PrinterLive, ReplanButton } from "../components/plates.tsx";
import { api, type Queue } from "../lib/api.ts";
import { useProject } from "../lib/project.tsx";
import { SharedQueueNote } from "./ProjectOverview.tsx";

export default function Queues() {
  const { base, falcon, canEdit } = useProject();
  const [limit, setLimit] = useState(30);
  const q = useQuery({ queryKey: [base, "queues", limit], queryFn: () => api<{ printers: Queue[] }>(`${base}/queues?limit=${limit}`),
    refetchInterval: (q) => (q.state.data?.printers.some((p) => p.live?.connected) ? 15_000 : false),
  });
  if (!q.data) return <Spinner />;
  const printers = q.data.printers;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="text-[28px] font-semibold leading-tight">Queues</h1>
        {canEdit && <ReplanButton />}
      </div>
      <p className="text-sm text-muted">
        Each plate is one filament (or one set of them, for multi-colour parts) and one preset. Order follows {falcon ? "the booklet" : "the build order"}, batching nearby same-colour parts. A failed plate goes back to the front. Open a plate to rearrange it or move pieces between plates; edited and pinned
        plates stay put when the queue is re-planned.
      </p>
      <SharedQueueNote />
      {printers.length === 0 && <Empty>This project has no printers yet. The owner adds them in Settings.</Empty>}
      <div className={`grid gap-4 ${printers.length > 1 ? "lg:grid-cols-2" : ""} ${printers.length > 2 ? "xl:grid-cols-3" : ""}`}>
        {printers.map((pr) => (
          <section key={pr.id} id={pr.code} className="card">
            <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
              <h2 className="text-base font-semibold">{pr.name}</h2>
              <PauseButton printerId={pr.id} />
            </div>
            {pr.paused && <p className="border-b border-line bg-warn/10 px-4 py-2 text-xs">Paused for this project. It keeps what it's printing; new plates go to the other printers.</p>}
            {pr.unable && <p className="border-b border-line bg-warn/10 px-4 py-2 text-xs">Left out of the plan: {pr.unable}.</p>}
            {pr.live && (
              <div className="border-b border-line px-4 py-2">
                <PrinterLive queue={pr} />
              </div>
            )}
            {pr.busyElsewhere && (
              <p className="border-b border-line bg-warn/10 px-4 py-2 text-xs">
                Busy with {pr.busyElsewhere.project} plate #{pr.busyElsewhere.seq}.
              </p>
            )}
            <ol className="divide-y divide-line">
              {[...pr.printing, ...pr.queued].map((p) => (
                <li key={p.id} className="space-y-2 px-4 py-3">
                  <PlateSummary plate={p} />
                  {p.status === "printing" && <PlatePrinting printerName={pr.name} live={pr.live && pr.live.plateId === p.id ? pr.live : null} />}
                  <PlateActions plate={p} moveTo={printers.filter((x) => x.id !== pr.id && !x.paused).map((x) => ({ id: x.id, name: x.name }))} />
                </li>
              ))}
              {pr.printing.length + pr.queued.length === 0 && <li className="px-4 py-3 text-sm text-muted">Nothing queued.</li>}
            </ol>
            {pr.recent.length > 0 && (
              <div className="border-t border-line px-4 py-3">
                <div className="label mb-2">Recently done</div>
                {pr.recent.map((p) => (
                  <div key={p.id} className="py-1 opacity-70">
                    <PlateSummary plate={p} compact />
                  </div>
                ))}
              </div>
            )}
          </section>
        ))}
      </div>
      {printers.length > 0 && (
        <button className="btn-ghost w-full" onClick={() => setLimit((l) => l + 50)}>
          Show more
        </button>
      )}
    </div>
  );
}
