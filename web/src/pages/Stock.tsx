import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Bar, FilamentTag, Spinner } from "../components/bits.tsx";
import { api, type StockRow } from "../lib/api.ts";
import { kg } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";

export function useStock() {
  const { base } = useProject();
  return useQuery({ queryKey: [base, "stock"], queryFn: () => api<StockRow[]>(`${base}/stock`) });
}

/** What this project needs of each filament, against its owner's shelf, which all their projects share (PARSEC-T-14.1). */
export default function Stock() {
  const { isOwner } = useProject();
  const q = useStock();
  if (!q.data) return <Spinner />;
  const short = q.data.filter((r) => r.short);
  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-3xl font-bold">Filament</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          What this project needs, against {isOwner ? "your" : "the owner's"} filament shelf, which every project {isOwner ? "you own" : "of theirs"} prints from. Finished
          plates come off the shelf. A colour turns red when the next 8 queued plates of it, in every project, need more than is on hand.
        </p>
        {isOwner && (
          <Link className="btn-ghost mt-3" to="/filament">
            Open your filament shelf
          </Link>
        )}
      </div>
      {short.length > 0 && (
        <div className="rounded-2xl border border-bad/50 bg-bad/10 p-4 text-sm">
          <b className="text-bad">Running short:</b> {short.map((r) => r.name).join(", ")}
        </div>
      )}
      <ul className="grid gap-3 md:grid-cols-2">
        {q.data.map((r) => (
          <StockCard key={r.code} row={r} />
        ))}
      </ul>
    </div>
  );
}

function StockCard({ row: r }: { row: StockRow }) {
  const others = r.needAllProjects - r.needAll;
  return (
    <li className={`card space-y-3 p-4 ${r.short ? "border-bad/60" : ""}`}>
      <div className="flex items-center justify-between gap-2">
        <FilamentTag name={r.name} hex={r.hex} />
        <span className="text-xs text-muted">#{r.code}</span>
      </div>
      <div className="flex items-end justify-between gap-2 tabular">
        <div>
          <div className="label">On the shelf</div>
          <div className={`font-display text-2xl font-bold ${r.short ? "text-bad" : ""}`}>{r.tracked ? kg(Math.max(0, r.onHand)) : "—"}</div>
        </div>
        <div className="text-right text-xs text-muted">
          next {r.nextPlates} plates need <b className="text-ink">{kg(r.needNext)}</b>
          <br />
          the rest of this project needs {kg(r.needAll)}
          {others > 0.5 && (
            <>
              <br />
              other projects need {kg(others)}
            </>
          )}
        </div>
      </div>
      {r.tracked && <Bar value={Math.max(0, r.onHand)} of={Math.max(r.needAllProjects, r.onHand, 1)} colour={r.short ? "rgb(var(--bad))" : "rgb(var(--good))"} />}
      {!r.tracked && <p className="text-xs text-muted">No spools of it on the shelf.</p>}
    </li>
  );
}
