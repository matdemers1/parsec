import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { PartThumb, Spinner } from "../components/bits.tsx";
import { BedDiagram, PlateActions, PlateSummary } from "../components/plates.tsx";
import { api, type Overview, type Plate } from "../lib/api.ts";
import { date, printerName } from "../lib/format.ts";

export default function PlatePage() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ["plate", id], queryFn: () => api<Plate>(`/api/plates/${id}`) });
  const ov = useQuery({ queryKey: ["overview"], queryFn: () => api<Overview>("/api/overview") });
  if (!q.data || !ov.data) return <Spinner />;
  const p = q.data;
  const bed = ov.data.settings.beds[p.printer];
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link to="/queues" className="text-sm text-teal">
        ← Queues
      </Link>
      <div className="card space-y-3 p-4">
        <PlateSummary plate={p} compact />
        <div className="text-xs text-muted">
          {printerName(p.printer)} · {p.status}
          {p.startedAt && ` · started ${date(p.startedAt)}`}
          {p.doneAt && ` · done ${date(p.doneAt)}`}
        </div>
        <PlateActions plate={p} big />
      </div>
      <BedDiagram plate={p} bed={bed} />
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {p.items.map((i) => (
          <li key={i.elem} className="card flex items-center gap-3 p-2">
            <PartThumb elem={i.elem} size={56} />
            <div className="text-sm">
              <Link to={`/parts?q=${i.elem}`} className="font-mono font-semibold hover:text-ginger">
                {i.elem}
              </Link>
              <div className="text-xs text-muted">×{i.count}</div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
