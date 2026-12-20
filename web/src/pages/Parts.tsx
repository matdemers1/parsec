import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Bar, Loading, PartThumb, Swatch } from "../components/bits.tsx";
import { api, type Part } from "../lib/api.ts";
import { hours, int, kg } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import { useToast } from "../lib/toast.tsx";
import { Menu, MenuItem, useAsk } from "../components/dialog.tsx";

type Filter = "all" | "strength" | "standard" | "limited" | "split" | "todo" | "flagged";

export default function Parts() {
  const { base, falcon } = useProject();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<Filter>("all");
  const [colour, setColour] = useState("");
  const q = useQuery({ queryKey: [base, "parts"], queryFn: () => api<{ scale: number; printers: { id: number; code: string; name: string }[]; parts: Part[]; unprintable: string[] }>(`${base}/parts`) });
  const nPrinters = q.data?.printers.length ?? 0;
  const search = params.get("q") ?? "";
  const colours = useMemo(() => [...new Set(q.data?.parts.map((p) => p.colour) ?? [])], [q.data]);
  const list = useMemo(() => {
    if (!q.data) return [];
    return q.data.parts.filter((p) => {
      // A deleted part that old plates still list stays as a row with no pieces.
      if (p.qty === 0) return false;
      if (search && !`${p.elem} ${p.name}`.toLowerCase().includes(search.trim().toLowerCase())) return false;
      if (colour && p.colour !== colour) return false;
      switch (filter) {
        case "strength":
        case "standard":
          return p.preset === filter;
        case "limited":
          return !p.needsSplit && p.printers.length < nPrinters;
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
  }, [q.data, search, colour, filter, nPrinters]);
  if (!q.data) return <Loading q={q} what="the parts" />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="title-tab">Parts</h2>
        <div className="text-sm text-fg-muted tabular">
          {int(list.length)} of {int(q.data.parts.filter((p) => p.qty > 0).length)} types · {int(list.reduce((a, p) => a + p.qty, 0))} pieces
        </div>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input className="input sm:max-w-xs" inputMode={falcon ? "numeric" : "text"} placeholder={falcon ? "Element ID" : "Part name"} value={search} onChange={(e) => setParams(e.target.value ? { q: e.target.value } : {})} />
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
          {nPrinters > 1 && <option value="limited">Fits only some printers</option>}
          <option value="split">Needs splitting</option>
          {falcon && <option value="flagged">Page number uncertain</option>}
        </select>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {list.slice(0, 300).map((p) => (
          <PartCard key={p.elem} part={p} nPrinters={nPrinters} />
        ))}
      </ul>
      {list.length > 300 && <p className="text-center text-sm text-fg-muted">Showing the first 300 — narrow the filters to see the rest.</p>}
      {q.data.unprintable.length > 0 && (
        <details className="card p-4 text-sm">
          <summary className="cursor-pointer font-semibold">{q.data.unprintable.length} elements in the inventory with no STL (never queued)</summary>
          <p className="mt-2 font-mono text-xs text-fg-muted">{q.data.unprintable.join(", ")}</p>
        </details>
      )}
    </div>
  );
}

function PartCard({ part: p, nPrinters }: { part: Part; nPrinters: number }) {
  const { confirm } = useAsk();
  const { canEdit, base, files, falcon } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const [editFit, setEditFit] = useState(false);
  const flip = useMutation({
    mutationFn: (preset: "strength" | "standard" | null) => api<{ plates: number }>(`${base}/parts/${p.elem}`, { method: "PATCH", json: { preset } }),
    onSuccess: (r) => {
      toast({ text: `${p.elem} preset changed; re-planned into ${r.plates} plates`, tone: "good" });
      void qc.invalidateQueries();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const brim = useMutation({
    mutationFn: (noBrim: boolean) => api(`${base}/parts/${p.elem}`, { method: "PATCH", json: { noBrim } }),
    onSuccess: (_r, noBrim) => {
      toast({ text: `${p.elem} prints ${noBrim ? "with no brim" : "with Bambu's auto brim"}`, tone: "good" });
      void qc.invalidateQueries();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const sup = useMutation({
    mutationFn: (supports: boolean) => api(`${base}/parts/${p.elem}`, { method: "PATCH", json: { supports } }),
    onSuccess: (_r, supports) => {
      toast({ text: `${p.elem} prints ${supports ? "with Bambu's tree supports where it overhangs" : "without supports"}`, tone: "good" });
      void qc.invalidateQueries();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const del = useMutation({
    mutationFn: () => api<{ plates: number; removed: number; kept: number }>(`${base}/parts/${encodeURIComponent(p.elem)}`, { method: "DELETE" }),
    onSuccess: (r) => {
      const name = p.name || p.elem;
      toast({ text: r.kept ? `${name}: ${r.removed} came out; the ${r.kept} printing or printed stay` : `${name} deleted; re-planned into ${r.plates} plates`, tone: "good" });
      void qc.invalidateQueries();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const fit = useMutation({
    mutationFn: (json: { fitScale?: [number, number, number] | null; fitNote?: string; holeMm?: number }) => api<{ plates?: number }>(`${base}/parts/${p.elem}`, { method: "PATCH", json }),
    onSuccess: (r) => {
      toast({ text: r.plates === undefined ? `${p.elem} fit changed; its plates' files follow` : `${p.elem} fit changed; re-planned into ${r.plates} plates`, tone: "good" });
      setEditFit(false);
      void qc.invalidateQueries();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return (
    <li className="card flex gap-3 p-3">
      <PartThumb elem={p.elem} size={84} v={falcon ? "" : `${p.filament}`} />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center gap-2">
          <span className={`truncate text-sm font-semibold ${falcon ? "font-mono" : ""}`}>{falcon ? p.elem : p.name || p.elem}</span>
          <Swatch hex={p.hex} label={p.colour} size="h-3 w-3" />
          <span className="min-w-0 flex-1 truncate text-xs text-fg-muted">{p.colour}</span>
          {canEdit && (
            <Menu label={`Change ${p.name || p.elem}`} trigger="Change">
              <MenuItem disabled={flip.isPending} onClick={() => flip.mutate(p.preset === "strength" ? "standard" : "strength")} hint={p.preset === "strength" ? "Faster, fewer walls" : "More walls and infill"}>
                Use {p.preset === "strength" ? "Standard" : "Strength"}
              </MenuItem>
              {p.presetOverridden && (
                <MenuItem disabled={flip.isPending} onClick={() => flip.mutate(null)} hint={p.presetRule}>
                  Back to the project's preset
                </MenuItem>
              )}
              <MenuItem onClick={() => setEditFit((v) => !v)} hint="Print it, or its holes, a little off size">
                Fit…
              </MenuItem>
              <MenuItem disabled={brim.isPending} onClick={() => brim.mutate(!p.noBrim)}>
                {p.noBrim ? "Use auto brim" : "Print without a brim"}
              </MenuItem>
              <MenuItem disabled={sup.isPending} onClick={() => sup.mutate(!p.supports)}>
                {p.supports ? "Print without supports" : "Print with supports"}
              </MenuItem>
              <MenuItem href={`${files}/stl/${p.elem}.stl`}>Download STL</MenuItem>
              {falcon && <MenuItem href={`${files}/thumbs/${p.elem}.png`}>Booklet image</MenuItem>}
              {!falcon && p.printed < p.qty && (
                <MenuItem
                  bad
                  disabled={del.isPending}
                  onClick={async () =>
                    (await confirm({
                      title: `Delete ${p.name || p.elem}?`,
                      body: p.printed
                        ? `The ${p.qty - p.printed} not printed yet leave its steps and the queue. What's already printed stays.`
                        : `${p.qty === 1 ? "It comes" : `All ${p.qty} come`} out of its steps and the queue, and the project re-plans.`,
                      action: "Delete part",
                      bad: true,
                    })) && del.mutate()
                  }
                >
                  Delete…
                </MenuItem>
              )}
            </Menu>
          )}
        </div>
        <div className="text-xs text-fg-muted tabular">
          ×{p.qty}
          {falcon && ` · p.${p.page}`}
          {p.confidence && <span className="text-status-warn"> {p.confidence}</span>} · {p.size.map((v) => Math.round(v)).join("×")} mm
        </div>
        <div className="text-xs text-fg-muted tabular">
          {kg(p.grams)} · {hours(p.hours)} each{p.estSource !== "sliced" && <span title="estimated, not sliced"> ≈</span>}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <span className={`chip ${p.presetOverridden ? "border-accent-teal/60 text-accent-teal" : ""}`} title={p.presetRule}>
            {p.preset === "strength" ? "Strength" : "Standard"}
          </span>
          {p.fitScale && (
            <span className="chip border-accent-teal/60 text-accent-teal tabular" title={p.fitNote || "Printed smaller than the project scale so it fits"}>
              Fit {p.fitScale.map((v) => Math.round(v * 1000) / 10).join(" · ")}%
            </span>
          )}
          {p.fitZones && (
            <span className="chip border-accent-teal/60 text-accent-teal tabular" title={p.fitNote || "Some of it (its pins) printed smaller across; the rest at the project scale"}>
              {p.fitZones.length === 1 ? "1 zone" : `${p.fitZones.length} zones`} {[...new Set(p.fitZones.map((z) => Math.round(z.across * 1000) / 10))].join(" · ")}%
            </span>
          )}
          {p.holeMm !== 0 && (
            <span className="chip border-accent-teal/60 text-accent-teal tabular" title="Holes printed this much bigger per side: an axle hole is cut wider its whole length, other holes get Bambu's hole compensation; the outside is unchanged">
              Holes {p.holeMm > 0 ? "+" : ""}
              {p.holeMm} mm
            </span>
          )}
          {p.noBrim && (
            <span className="chip" title="Printed without a brim: Bambu's auto brim would leave a lip on a pin's end">
              No brim
            </span>
          )}
          {p.supports && (
            <span className="chip" title="Printed with Bambu's tree supports, placed by the slicer wherever it overhangs">
              Supports
            </span>
          )}
          {p.needsSplit ? (
            <span className="chip border-status-bad/50 text-status-bad">needs split</span>
          ) : (
            p.printers.length < nPrinters && <span className="chip">{p.printers.map((c) => c.toUpperCase()).join(", ")} only</span>
          )}
        </div>
        <Bar value={p.printed} of={p.qty} className="h-1.5" />
        {canEdit && editFit && <FitEditor part={p} busy={fit.isPending} onSave={(json) => fit.mutate(json)} />}
      </div>
    </li>
  );
}

type FitChange = { fitScale?: [number, number, number] | null; fitNote?: string; holeMm?: number };

/**
 * Clearance fit: print this part a little smaller than the project scale, per axis of its own STL, and/or its holes a
 * little bigger. Only what changed is sent: a hole change alone rewrites the part's 3MFs without re-planning.
 */
function FitEditor({ part: p, busy, onSave }: { part: Part; busy: boolean; onSave: (change: FitChange) => void }) {
  const [pct, setPct] = useState(() => (p.fitScale ?? [1, 1, 1]).map((v) => String(Math.round(v * 1000) / 10)));
  const [note, setNote] = useState(p.fitNote);
  const [hole, setHole] = useState(String(p.holeMm));
  const vals = pct.map(Number);
  const holeMm = Number(hole);
  const ok = vals.every((v) => v >= 50 && v <= 150) && hole.trim() !== "" && holeMm >= -1 && holeMm <= 1;
  return (
    <form
      className="space-y-2 rounded-lg border border-edge p-2 text-xs"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ok) return;
        const fitScale = vals.every((v) => v === 100) ? null : (vals.map((v) => v / 100) as [number, number, number]);
        const change: FitChange = {};
        if (JSON.stringify(fitScale) !== JSON.stringify(p.fitScale)) change.fitScale = fitScale;
        if (note !== p.fitNote) change.fitNote = note;
        if (holeMm !== p.holeMm) change.holeMm = holeMm;
        if (Object.keys(change).length) onSave(change);
      }}
    >
      <div className="text-fg-muted">% of the project scale along the STL&apos;s own axes. A pin standing on Z: shrink X and Y, keep Z.</div>
      <div className="flex gap-2">
        {"XYZ".split("").map((a, i) => (
          <label key={a} className="flex items-center gap-1">
            {a}
            <input
              className="input w-16 tabular"
              inputMode="decimal"
              value={pct[i]}
              onChange={(e) => setPct(pct.map((v, j) => (j === i ? e.target.value : v)))}
            />
          </label>
        ))}
      </div>
      <label className="flex flex-wrap items-center gap-1">
        Holes
        <input className="input w-16 tabular" inputMode="decimal" aria-label="Hole allowance in mm" value={hole} onChange={(e) => setHole(e.target.value)} />
        <span className="text-fg-muted">mm bigger per side, at print size; the outside stays (for a shrunk part that takes an axle: its axle hole is cut wider its whole length)</span>
      </label>
      <input className="input w-full" placeholder="Why (e.g. fit test result)" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="flex gap-2">
        <button className="btn-primary" disabled={!ok || busy}>
          Save
        </button>
        {p.fitScale && (
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => onSave({ fitScale: null })}>
            Reset to 100%
          </button>
        )}
      </div>
    </form>
  );
}
