import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FilamentTag, PartThumb, Spinner } from "../components/bits.tsx";
import { api, type ColourReport, type Part } from "../lib/api.ts";
import { int, kg } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import { useToast } from "../lib/toast.tsx";

/** Which filament each part prints in (PARSEC-T-6.5): a whole section at once, or part by part. */
export default function Materials() {
  const { base, canEdit, falcon, info } = useProject();
  const material = info?.materialName ?? "PLA Basic";
  const qc = useQueryClient();
  const toast = useToast();
  const parts = useQuery({ queryKey: [base, "parts"], queryFn: () => api<{ parts: Part[] }>(`${base}/parts`) });
  const fil = useQuery({ queryKey: [base, "filaments", info?.material], queryFn: () => api<ColourReport>(`${base}/colours`).then((r) => r.filaments), staleTime: Infinity });
  const set = useMutation({
    mutationFn: (body: { code: string; elems?: string[]; section?: string }) =>
      api<{ changed: number; plates: number; recoloured: number; unpinned: number; printed: string[] }>(`${base}/materials`, { method: "PUT", json: body }),
    onSuccess: (r) => {
      const pinned = r.recoloured ? ` ${r.recoloured} pinned plate${r.recoloured === 1 ? "" : "s"} switched too.` : "";
      const split = r.unpinned ? ` ${r.unpinned} pinned plate${r.unpinned === 1 ? " now mixes" : "s now mix"} filaments, so ${r.unpinned === 1 ? "it was" : "they were"} unpinned and re-planned.` : "";
      const printed = r.printed.length ? ` Already printed or printing in the old colour: ${r.printed.join(", ")}; reprint from the plate to get the new one.` : "";
      toast({ text: `${r.changed} parts changed; re-planned into ${r.plates} plates.${pinned}${split}${printed}`, tone: "good" }, printed ? 15_000 : undefined);
      void qc.invalidateQueries();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (info && falcon) return <p className="text-sm text-muted">The v1 build maps LEGO colours on the Colours page.</p>;
  if (!parts.data || !fil.data) return <Spinner />;
  const byCode = new Map(fil.data.map((f) => [f.code, f]));
  const sections = [...new Set(parts.data.parts.map((p) => p.steps))];
  const totals = new Map<string, number>();
  for (const p of parts.data.parts) if (p.filament) totals.set(p.filament, (totals.get(p.filament) ?? 0) + p.grams * p.qty);
  const select = (value: string, onChange: (code: string) => void, label: string) => (
    <select className="input !w-auto py-1 text-sm" aria-label={label} value={value} disabled={!canEdit || set.isPending} onChange={(e) => onChange(e.target.value)}>
      {value === "" && <option value="">mixed…</option>}
      {fil.data!.map((f) => (
        <option key={f.code} value={f.code}>
          {material} {f.name}
        </option>
      ))}
    </select>
  );
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[28px] font-semibold leading-tight">Materials</h1>
        <p className="mt-1 text-sm text-muted">Each plate is one filament. Set a whole section (as arranged on the Steps board), or any part on its own; the queue re-plans.</p>
      </div>
      <section className="card flex flex-wrap gap-2 p-4">
        {[...totals].sort((a, b) => b[1] - a[1]).map(([code, g]) => (
          <span key={code} className="flex items-center gap-2 rounded-xl bg-bg2 px-3 py-1.5 text-sm">
            {byCode.get(code) && <FilamentTag name={byCode.get(code)!.name} hex={byCode.get(code)!.hex} />} <b className="tabular">{kg(g)}</b>
          </span>
        ))}
      </section>
      {sections.map((s) => {
        const list = parts.data!.parts.filter((p) => p.steps === s);
        const codes = new Set(list.map((p) => p.filament));
        return (
          <section key={s} className="card divide-y divide-line">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <h2 className="text-base font-semibold">
                {s} <span className="text-sm font-normal text-muted">· {int(list.reduce((a, p) => a + p.qty, 0))} pieces</span>
              </h2>
              {select(codes.size === 1 ? [...codes][0] ?? "" : "", (code) => set.mutate({ code, elems: list.map((p) => p.elem) }), `Filament for ${s}`)}
            </div>
            {list.map((p) => (
              <div key={p.elem} className="flex items-center gap-3 px-4 py-2">
                <PartThumb elem={p.elem} size={40} v={p.filament ?? ""} />
                <span className="min-w-0 flex-1 truncate text-sm">
                  {p.name || p.elem} <span className="text-xs text-muted">×{p.qty}</span>
                </span>
                {select(p.filament ?? "", (code) => set.mutate({ code, elems: [p.elem] }), `Filament for ${p.name}`)}
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
