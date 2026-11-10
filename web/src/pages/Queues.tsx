import { useQuery } from "@tanstack/react-query";
import { Spinner } from "../components/bits.tsx";
import { PlateActions, PlateSummary } from "../components/plates.tsx";
import { api, type Printer, type Queue } from "../lib/api.ts";
import { printerName } from "../lib/format.ts";
import { useState } from "react";

export default function Queues() {
  const [limit, setLimit] = useState(30);
  const q = useQuery({ queryKey: ["queues", limit], queryFn: () => api<Record<Printer, Queue>>(`/api/queues?limit=${limit}`) });
  if (!q.data) return <Spinner />;
  return (
    <div className="space-y-4">
      <h1 className="font-display text-3xl font-bold">Queues</h1>
      <p className="text-sm text-muted">Each plate is one filament and one preset. Order follows the booklet, batching nearby same-colour parts. A failed plate goes back to the front.</p>
      <div className="grid gap-4 lg:grid-cols-2">
        {(["x1c", "h2s"] as const).map((pr) => (
          <section key={pr} id={pr} className="card">
            <h2 className="border-b border-line px-4 py-3 font-display text-lg font-bold">{printerName(pr)}</h2>
            <ol className="divide-y divide-line">
              {[...q.data[pr].printing, ...q.data[pr].queued].map((p) => (
                <li key={p.id} className="space-y-2 px-4 py-3">
                  <PlateSummary plate={p} />
                  {p.status === "printing" && <div className="chip border-good/50 text-good">● printing</div>}
                  <PlateActions plate={p} />
                </li>
              ))}
            </ol>
            {q.data[pr].recent.length > 0 && (
              <div className="border-t border-line px-4 py-3">
                <div className="label mb-2">Recently done</div>
                {q.data[pr].recent.map((p) => (
                  <div key={p.id} className="py-1 opacity-70">
                    <PlateSummary plate={p} compact />
                  </div>
                ))}
              </div>
            )}
          </section>
        ))}
      </div>
      <button className="btn-ghost w-full" onClick={() => setLimit((l) => l + 50)}>
        Show more
      </button>
    </div>
  );
}
