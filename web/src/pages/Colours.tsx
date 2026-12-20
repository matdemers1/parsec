import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FilamentTag, Loading, Swatch } from "../components/bits.tsx";
import { api, type ColourReport } from "../lib/api.ts";
import { int, kg } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import { useToast } from "../lib/toast.tsx";

export default function Colours() {
  const { canEdit, base, info, falcon } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: [base, "colours"], queryFn: () => api<ColourReport>(`${base}/colours`) });
  const set = useMutation({
    mutationFn: ({ lego, code }: { lego: string; code: string }) => api<{ plates: number }>(`${base}/colours/${encodeURIComponent(lego)}`, { method: "PUT", json: { code } }),
    onSuccess: (r) => {
      toast({ text: `Mapping saved; re-planned into ${r.plates} plates`, tone: "good" });
      void qc.invalidateQueries();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const confirm = useMutation({
    mutationFn: () => api(`${base}/colours/confirm`, { method: "POST" }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: [base, "colours"] }),
  });
  if (info && !falcon) return <p className="text-sm text-fg-muted">This project picks filament per part, not by LEGO colour.</p>;
  if (!q.data) return <Loading q={q} what="the colours" />;
  const r = q.data;
  const fil = new Map(r.filaments.map((f) => [f.code, f]));
  const totalSpools = r.used.reduce((a, u) => a + u.spools, 0);
  return (
    <div className="space-y-5">
      <div>
        <h2 className="title-tab">Colours</h2>
        <p className="mt-1 max-w-3xl text-sm text-fg-muted">
          Every LEGO colour maps to one Bambu PLA Basic filament, nearest by CIEDE2000. Colours under 0.3 kg join a filament that's already being bought. Plates and stock use this mapping.
        </p>
      </div>
      <section className="card p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold">
            {r.used.length} filaments · {totalSpools} × 1 kg spools
          </h2>
          <span className="text-xs text-fg-muted">kg as planned, spools with 15% spare</span>
        </div>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {r.used.map((u) => {
            const f = fil.get(u.code);
            return (
              <li key={u.code} className="flex items-center justify-between gap-2 rounded-xl bg-surface-sunken px-3 py-2">
                <div className="min-w-0">
                  {f && <FilamentTag name={f.name} hex={f.hex} />}
                  <div className="mt-1 truncate text-xs text-fg-muted">{u.colours.join(", ")}</div>
                </div>
                <div className="text-right text-sm tabular">
                  <b>{kg(u.kg * 1000)}</b>
                  <div className="text-xs text-fg-muted">{u.spools} spools · #{u.code}</div>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
      <section className="card divide-y divide-edge">
        {r.mapping.map((m) => (
          <div key={m.lego} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Swatch hex={m.legoHex} label={m.lego} size="h-6 w-6" />
              <div className="min-w-0">
                <div className="truncate font-medium">{m.lego}</div>
                <div className="text-xs text-fg-muted tabular">
                  {int(m.pieces)} pcs · {kg(m.kg * 1000)}
                  {m.code !== m.autoCode && " · changed by owner"}
                </div>
              </div>
            </div>
            {canEdit ? (
              <select className="input sm:w-64" value={m.code} disabled={set.isPending} onChange={(e) => set.mutate({ lego: m.lego, code: e.target.value })}>
                {r.filaments.map((f) => (
                  <option key={f.code} value={f.code}>
                    {f.name} ({f.hex}){f.code === m.autoCode ? " — suggested" : ""}
                  </option>
                ))}
              </select>
            ) : (
              fil.get(m.code) && <FilamentTag name={fil.get(m.code)!.name} hex={fil.get(m.code)!.hex} />
            )}
          </div>
        ))}
      </section>
      {canEdit && (
        <div className="flex items-center gap-3">
          <button className="btn-primary" disabled={r.confirmed || confirm.isPending} onClick={() => confirm.mutate()}>
            {r.confirmed ? "Mapping confirmed" : "Confirm this mapping"}
          </button>
          {!r.confirmed && <span className="text-sm text-fg-muted">Plates already use it; confirming just marks it reviewed.</span>}
        </div>
      )}
      <p className="text-xs text-fg-muted">Palette source: Bambu Studio's PLA Basic colour list (product codes shown), single-colour spools only.</p>
    </div>
  );
}
