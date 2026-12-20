import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Bar, FilamentTag, Loading } from "../components/bits.tsx";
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
  if (!q.data) return <Loading q={q} what="the filament" />;
  const low = q.data.filter((r) => r.low);
  return (
    <div className="space-y-4">
      <div>
        <h2 className="title-tab">Filament</h2>
        <p className="mt-1 max-w-3xl text-sm text-fg-muted">
          What this project needs, against {isOwner ? "your" : "the owner's"} filament shelf, which every project {isOwner ? "you own" : "of theirs"} prints from. Finished
          plates come off the shelf. A colour turns red when the next 8 queued plates of it, in every project, need more than is on hand, or there are no spools of it at all.
        </p>
        {isOwner && (
          <Link className="btn-ghost mt-3" to="/filament">
            Open your filament shelf
          </Link>
        )}
      </div>
      {low.length > 0 && (
        <div className="rounded-2xl border border-status-bad/50 bg-status-bad/10 p-4 text-sm">
          <b className="text-status-bad">Not enough for the next plates:</b> {low.map((r) => (r.tracked ? r.name : `${r.name} (none on the shelf)`)).join(", ")}
        </div>
      )}
      <ul className="grid gap-3 md:grid-cols-2">
        {q.data.map((r) => (
          <StockCard key={r.code} row={r} mine={isOwner} />
        ))}
      </ul>
    </div>
  );
}

function StockCard({ row: r, mine }: { row: StockRow; mine: boolean }) {
  const others = r.needAllProjects - r.needAll;
  return (
    <li className={`card space-y-3 p-4 ${r.low ? "border-status-bad/60" : ""}`}>
      <div className="flex items-center justify-between gap-2">
        <FilamentTag name={r.name} hex={r.hex} />
        <span className="text-xs text-fg-muted">#{r.code}</span>
      </div>
      <div className="flex items-end justify-between gap-2 tabular">
        <div>
          <div className="label">On the shelf</div>
          <div className={`text-2xl font-semibold ${r.low ? "text-status-bad" : ""}`}>{r.tracked ? kg(Math.max(0, r.onHand)) : "none"}</div>
        </div>
        <div className="text-right text-xs text-fg-muted">
          next {r.nextPlates} plates need <b className="text-fg">{kg(r.needNext)}</b>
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
      {r.tracked && <Bar value={Math.max(0, r.onHand)} of={Math.max(r.needAllProjects, r.onHand, 1)} colour={r.low ? "rgb(var(--status-bad))" : "rgb(var(--status-good))"} />}
      {!r.tracked && (
        <p className="text-xs text-fg-muted">
          No spools of it on the shelf{r.low ? ", so its plates aren't held back" : ""}.{" "}
          {mine && (
            <Link className="text-accent-teal hover:underline" to={`/filament?add=${encodeURIComponent(r.code)}`}>
              Add spools
            </Link>
          )}
        </p>
      )}
    </li>
  );
}
