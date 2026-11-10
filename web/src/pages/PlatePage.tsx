import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { PartThumb, Spinner } from "../components/bits.tsx";
import { BedDiagram, PlateActions, PlateSummary } from "../components/plates.tsx";
import { api, type Plate } from "../lib/api.ts";
import { date } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";

export default function PlatePage() {
  const { id } = useParams();
  const { base, to } = useProject();
  const q = useQuery({ queryKey: [base, "plate", id], queryFn: () => api<Plate>(`${base}/plates/${id}`) });
  if (!q.data) return <Spinner />;
  const p = q.data;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link to={to("/queues")} className="text-sm text-teal">
        ← Queues
      </Link>
      <div className="card space-y-3 p-4">
        <PlateSummary plate={p} compact />
        <div className="text-xs text-muted">
          {p.printerName} · {p.status}
          {p.startedAt && ` · started ${date(p.startedAt)}`}
          {p.doneAt && ` · done ${date(p.doneAt)}`}
        </div>
        <PlateActions plate={p} big />
      </div>
      {p.bed && <BedDiagram plate={p} bed={p.bed} exclude={p.exclude} />}
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {p.items.map((i) => (
          <li key={i.elem} className="card flex items-center gap-3 p-2">
            <PartThumb elem={i.elem} size={56} />
            <div className="text-sm">
              <Link to={to(`/parts?q=${i.elem}`)} className="font-mono font-semibold hover:text-ginger">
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
