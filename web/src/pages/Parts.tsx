import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Bar, PartThumb, Spinner, Swatch } from "../components/bits.tsx";
import { api, type Part } from "../lib/api.ts";
import { hours, int, kg } from "../lib/format.ts";
import { useSession } from "../lib/session.tsx";
import { useToast } from "../lib/toast.tsx";

type Filter = "all" | "strength" | "standard" | "h2s" | "split" | "todo" | "flagged";

export default function Parts() {
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<Filter>("all");
  const [colour, setColour] = useState("");
  const q = useQuery({ queryKey: ["parts"], queryFn: () => api<{ scale: number; parts: Part[]; unprintable: string[] }>("/api/parts") });
  const search = params.get("q") ?? "";
  const colours = useMemo(() => [...new Set(q.data?.parts.map((p) => p.colour) ?? [])], [q.data]);
  const list = useMemo(() => {
    if (!q.data) return [];
    return q.data.parts.filter((p) => {
      if (search && !p.elem.includes(search.trim())) return false;
      if (colour && p.colour !== colour) return false;
      switch (filter) {
        case "strength":
        case "standard":
          return p.preset === filter;
        case "h2s":
          return p.printers.length === 1 && p.printers[0] === "h2s";
        case "split":
          return p.needsSplit;
        case "todo":
          return p.printed < p.qty;
        case "flagged":
          return p.confidence !== "";
        default:
          return true;
      }
    });
  }, [q.data, search, colour, filter]);
  if (!q.data) return <Spinner />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="font-display text-3xl font-bold">Parts</h1>
        <div className="text-sm text-muted tabular">
          {int(list.length)} of {int(q.data.parts.length)} types · {int(list.reduce((a, p) => a + p.qty, 0))} pieces
        </div>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input className="input sm:max-w-xs" inputMode="numeric" placeholder="Element ID" value={search} onChange={(e) => setParams(e.target.value ? { q: e.target.value } : {})} />
        <select className="input sm:max-w-xs" value={colour} onChange={(e) => setColour(e.target.value)}>
          <option value="">All colours</option>
          {colours.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <select className="input sm:max-w-xs" value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
          <option value="all">Everything</option>
          <option value="todo">Not finished</option>
          <option value="strength">Strength preset</option>
          <option value="standard">Standard preset</option>
          <option value="h2s">H2S only (too big for the X1C)</option>
          <option value="split">Needs splitting</option>
          <option value="flagged">Page number uncertain</option>
        </select>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {list.slice(0, 300).map((p) => (
          <PartCard key={p.elem} part={p} />
        ))}
      </ul>
      {list.length > 300 && <p className="text-center text-sm text-muted">Showing the first 300 — narrow the filters to see the rest.</p>}
      {q.data.unprintable.length > 0 && (
        <details className="card p-4 text-sm">
          <summary className="cursor-pointer font-semibold">{q.data.unprintable.length} elements in the inventory with no STL (never queued)</summary>
          <p className="mt-2 font-mono text-xs text-muted">{q.data.unprintable.join(", ")}</p>
        </details>
      )}
    </div>
  );
}

function PartCard({ part: p }: { part: Part }) {
  const { owner } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const flip = useMutation({
    mutationFn: (preset: "strength" | "standard" | null) => api<{ plates: number }>(`/api/parts/${p.elem}`, { method: "PATCH", json: { preset } }),
    onSuccess: (r) => {
      toast({ text: `${p.elem} preset changed; re-planned into ${r.plates} plates`, tone: "good" });
      void qc.invalidateQueries();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return (
    <li className="card flex gap-3 p-3">
      <PartThumb elem={p.elem} size={84} />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center gap-2">
          <span className="font-mono text-sm font-semibold">{p.elem}</span>
          <Swatch hex={p.hex} label={p.colour} size="h-3 w-3" />
          <span className="truncate text-xs text-muted">{p.colour}</span>
        </div>
        <div className="text-xs text-muted tabular">
          ×{p.qty} · p.{p.page}
          {p.confidence && <span className="text-warn"> {p.confidence}</span>} · {p.size.map((v) => Math.round(v)).join("×")} mm
        </div>
        <div className="text-xs text-muted tabular">
          {kg(p.grams)} · {hours(p.hours)} each{p.estSource !== "sliced" && <span title="estimated, not sliced"> ≈</span>}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <span className={`chip ${p.presetOverridden ? "border-ginger/60 text-ginger" : ""}`} title={p.presetRule}>
            {p.preset === "strength" ? "Strength" : "Standard"}
          </span>
          {p.needsSplit ? <span className="chip border-bad/50 text-bad">needs split</span> : p.printers.length === 1 && <span className="chip">{p.printers[0] === "h2s" ? "H2S only" : "X1C only"}</span>}
        </div>
        <Bar value={p.printed} of={p.qty} className="h-1.5" />
        {owner && (
          <div className="flex flex-wrap gap-2 pt-1 text-xs">
            <button className="font-semibold text-teal" disabled={flip.isPending} onClick={() => flip.mutate(p.preset === "strength" ? "standard" : "strength")}>
              Use {p.preset === "strength" ? "Standard" : "Strength"}
            </button>
            {p.presetOverridden && (
              <button className="text-muted" onClick={() => flip.mutate(null)}>
                Reset to rule
              </button>
            )}
            <a className="text-muted" href={`/files/stl/${p.elem}.stl`}>
              STL
            </a>
            <a className="text-muted" href={`/files/thumbs/${p.elem}.png`} target="_blank" rel="noreferrer">
              Booklet image
            </a>
          </div>
        )}
        <div className="text-[11px] leading-snug text-muted">{p.presetRule}</div>
      </div>
    </li>
  );
}
