import { ImportSteps } from "../components/ui.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Empty, Loading, PartThumb } from "../components/bits.tsx";
import { api, type Filament } from "../lib/api.ts";
import { hours, int, kg } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import { useToast } from "../lib/toast.tsx";
import { useAsk } from "../components/dialog.tsx";

interface DraftPart {
  elem: string;
  name: string;
  stl: string;
  section: string;
  qty: number;
  size: number[];
  down: string;
  preset: "strength" | "standard";
  filament: string | null;
  /** A multi-colour piece's filaments, slot 1 = filament (PARSEC-T-22.4). */
  palette?: { code: string; name: string; hex: string }[] | null;
  printers: string[];
  needsSplit: boolean;
  grams: number;
  hours: number;
  estSource: string;
  slicing: "slicing" | "done" | "failed" | "none";
}
interface Draft {
  id: number;
  status: string;
  importer: string;
  warnings: string[];
  source: ModelSource | null;
  printers: string[];
  scale: number;
  parts: DraftPart[];
}

const DOWNS: [string, string][] = [
  ["-z", "as modelled (−Z down)"],
  ["+z", "upside down (+Z down)"],
  ["-y", "on its front (−Y down)"],
  ["+y", "on its back (+Y down)"],
  ["-x", "on its left (−X down)"],
  ["+x", "on its right (+X down)"],
];

/** The review screen (PARSEC-T-6.3): fix anything the importer guessed before the parts go into the plan. */
export default function ImportReview() {
  const { confirm } = useAsk();
  const { id } = useParams();
  const { base, to, info } = useProject();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({
    queryKey: [base, "import", id],
    queryFn: () => api<Draft>(`${base}/imports/${id}`),
    // Grams and hours fill in as Nebula slices.
    refetchInterval: (query) => (query.state.data?.parts.some((p) => p.slicing === "slicing") ? 3000 : false),
  });
  const filaments = useQuery({ queryKey: [base, "filaments", info?.material], queryFn: () => api<{ filaments: Filament[] }>(`${base}/colours`).then((r) => r.filaments), staleTime: Infinity });
  const refresh = () => void qc.invalidateQueries({ queryKey: [base, "import", id] });
  const onError = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const edit = useMutation({ mutationFn: ({ elem, ...body }: { elem: string } & Record<string, unknown>) => api(`${base}/imports/${id}/parts/${encodeURIComponent(elem)}`, { method: "PATCH", json: body }), onSuccess: refresh, onError });
  const drop = useMutation({ mutationFn: (elems: string[]) => api(`${base}/imports/${id}/drop`, { method: "POST", json: { elems } }), onSuccess: refresh, onError });
  const commit = useMutation({
    mutationFn: () => api<{ plates: number }>(`${base}/imports/${id}/commit`, { method: "POST" }),
    onSuccess: (r) => {
      toast({ text: `Imported and planned: ${r.plates} plates`, tone: "good" });
      void qc.invalidateQueries();
      nav(to("/"));
    },
    onError,
  });
  const discard = useMutation({
    mutationFn: () => api(`${base}/imports/${id}/discard`, { method: "POST" }),
    onSuccess: () => {
      void qc.invalidateQueries();
      nav(to("/import"));
    },
    onError,
  });
  const [allFilament, setAllFilament] = useState("");
  if (!q.data) return <Loading q={q} what="this import" />;
  const d = q.data;
  if (d.status !== "draft") return <Empty title={`This import was already ${d.status}`} action={<Link className="btn-primary" to={to("/queues")}>Plates</Link>} />;
  const pieces = d.parts.reduce((a, p) => a + p.qty, 0);
  const grams = d.parts.reduce((a, p) => a + p.qty * p.grams, 0);
  const slicing = d.parts.filter((p) => p.slicing === "slicing").length;
  const sections = [...new Set(d.parts.map((p) => p.section))];
  const fil = filaments.data ?? [];
  return (
    <div className="space-y-4">
      <ImportSteps step={2} />
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="title-tab">Review import #{d.id}</h2>
          <p className="text-sm text-fg-muted tabular">
            {d.parts.length} parts · {int(pieces)} pieces · ~{kg(grams)} · {d.scale * 100}% scale
            {slicing > 0 ? ` · slicing ${slicing} on the server…` : " · all sliced"}
          </p>
          {d.source && <SourceLine source={d.source} />}
        </div>
        <div className="flex gap-2">
          <button className="btn-ghost" disabled={discard.isPending} onClick={async () => (await confirm({ title: "Throw this import away?", body: "Nothing from it is in the project yet. You'd upload the files again.", action: "Discard import", bad: true })) && discard.mutate()}>
            Discard
          </button>
          <button className="btn-primary" disabled={commit.isPending || d.parts.length === 0} onClick={() => commit.mutate()}>
            Add {d.parts.length} parts and plan
          </button>
        </div>
      </div>
      {d.warnings.length > 0 && (
        <details className="card p-3 text-sm" open={d.warnings.length < 4}>
          <summary className="cursor-pointer font-semibold text-status-warn">{d.warnings.length} notes from reading the files</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-fg-muted">
            {d.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </details>
      )}
      {d.printers.length === 0 && <p className="rounded-xl border border-status-warn/50 bg-status-warn/10 p-3 text-sm">This project has no printers yet, so nothing fits. Add some in Settings.</p>}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="label">Everything in</span>
        <select className="input w-auto" value={allFilament} onChange={(e) => setAllFilament(e.target.value)}>
          <option value="">filament…</option>
          {fil.map((f) => (
            <option key={f.code} value={f.code}>
              {f.name}
            </option>
          ))}
        </select>
        <button className="btn-ghost" disabled={!allFilament} onClick={() => Promise.all(d.parts.map((p) => edit.mutateAsync({ elem: p.elem, filament: allFilament }))).then(refresh)}>
          Apply
        </button>
      </div>
      {sections.map((s) => (
        <section key={s} className="space-y-2">
          <h2 className="label">{s}</h2>
          <ul className="grid gap-3 lg:grid-cols-2">
            {d.parts
              .filter((p) => p.section === s)
              .map((p) => (
                <li key={p.elem} className={`card flex gap-3 p-3 ${p.needsSplit ? "border-status-bad/60" : ""}`}>
                  <PartThumb elem={p.elem} size={84} v={`${p.down}${p.filament}`} />
                  <div className="min-w-0 flex-1 space-y-2 text-sm">
                    <div className="flex gap-2">
                      <input className="input input-sm min-w-0 flex-1" aria-label="Name" defaultValue={p.name} onBlur={(e) => e.target.value.trim() && e.target.value !== p.name && edit.mutate({ elem: p.elem, name: e.target.value.trim() })} />
                      <input className="input input-sm w-20 tabular" aria-label="Quantity" type="number" min={1} defaultValue={p.qty} onBlur={(e) => Number(e.target.value) >= 1 && Number(e.target.value) !== p.qty && edit.mutate({ elem: p.elem, qty: Number(e.target.value) })} />
                    </div>
                    <div className="text-xs text-fg-muted tabular">
                      {p.size.map((v) => Math.round(v)).join("×")} mm ·{" "}
                      {p.slicing === "slicing" ? (
                        <span className="text-accent-teal">slicing…</span>
                      ) : (
                        <>
                          {kg(p.grams)} · {hours(p.hours)} each{p.estSource !== "sliced" && <span title="estimated from volume"> ≈</span>}
                          {p.slicing === "failed" && <span className="text-status-bad"> · slicing failed</span>}
                        </>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <select className="input input-sm text-xs" aria-label="Orientation" value={p.down} onChange={(e) => edit.mutate({ elem: p.elem, down: e.target.value })}>
                        {DOWNS.map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                      <select className="input input-sm text-xs" aria-label="Preset" value={p.preset} onChange={(e) => edit.mutate({ elem: p.elem, preset: e.target.value })}>
                        <option value="standard">0.20mm Standard</option>
                        <option value="strength">0.20mm Strength</option>
                      </select>
                      <select className="input input-sm col-span-2 text-xs" aria-label="Filament" value={p.filament ?? ""} onChange={(e) => edit.mutate({ elem: p.elem, filament: e.target.value })}>
                        {fil.map((f) => (
                          <option key={f.code} value={f.code}>
                            {info?.materialName ?? "PLA Basic"} {f.name}
                          </option>
                        ))}
                      </select>
                      {p.palette && (
                        <span className="col-span-2 flex flex-wrap items-center gap-1 text-xs text-fg-muted" title="Its other colours; change them on the Materials page once it's in">
                          {p.palette.length} colours:
                          {p.palette.map((f, i) => (
                            <span key={i} className="h-3 w-3 rounded-full border border-edge" style={{ background: f.hex }} title={`${i + 1}. ${f.name}`} />
                          ))}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      {p.needsSplit ? (
                        <span className="chip border-status-bad/50 text-status-bad">fits no printer</span>
                      ) : (
                        p.printers.map((c) => (
                          <span key={c} className="chip">
                            {c.toUpperCase()}
                          </span>
                        ))
                      )}
                      <button className="btn-quiet btn-sm ml-auto text-status-bad" onClick={() => drop.mutate([p.elem])}>
                        Leave out
                      </button>
                    </div>
                    <div className="truncate font-mono text-[11px] text-fg-muted">{p.stl}</div>
                  </div>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Where an import's models came from (PARSEC-T-12.2), kept for credit. */
export interface ModelSource {
  url: string;
  title?: string;
  designer?: string;
  license?: string;
}

export function SourceLine({ source }: { source: ModelSource }) {
  let host = source.url;
  try {
    host = new URL(source.url).hostname.replace(/^www\./, "");
  } catch {
    // Kept as given.
  }
  return (
    <p className="text-sm">
      <a className="text-accent-teal" href={source.url} target="_blank" rel="noreferrer noopener">
        {source.title || host}
      </a>
      {source.designer && <span className="text-fg-muted"> by {source.designer}</span>}
      {source.license && <span className="text-fg-muted"> · {source.license}</span>}
      {source.title && <span className="text-fg-muted"> · {host}</span>}
    </p>
  );
}
