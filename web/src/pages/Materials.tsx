import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FilamentTag, Loading, PartThumb } from "../components/bits.tsx";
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
  // One colour of a multi-colour part (PARSEC-T-22.4).
  const slot = useMutation({
    mutationFn: (b: { elem: string; slot: number; code: string }) => api<{ plates: number }>(`${base}/parts/${encodeURIComponent(b.elem)}/palette`, { method: "PUT", json: { slot: b.slot, code: b.code } }),
    onSuccess: (r) => {
      toast({ text: `Colour changed; re-planned into ${r.plates} plates.`, tone: "good" });
      void qc.invalidateQueries();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (info && falcon) return <p className="text-sm text-fg-muted">The v1 build maps LEGO colours on the Colours page.</p>;
  if (!parts.data || !fil.data) return <Loading q={[parts, fil]} what="the materials" />;
  const byCode = new Map(fil.data.map((f) => [f.code, f]));
  const sections = [...new Set(parts.data.parts.map((p) => p.steps))];
  const totals = new Map<string, number>();
  for (const p of parts.data.parts) {
    // A multi-colour part's grams go to each of its filaments by its slice's shares, evenly if not sliced yet (PARSEC-T-22.5).
    const codes = p.palette?.length ? p.palette.map((f) => f.code) : p.filament ? [p.filament] : [];
    codes.forEach((code, i) => totals.set(code, (totals.get(code) ?? 0) + p.grams * p.qty * (p.shares?.[i] ?? 1 / codes.length)));
  }
  const select = (value: string, onChange: (code: string) => void, label: string) => (
    <select className="input input-sm min-w-0 sm:w-auto" aria-label={label} value={value} disabled={!canEdit || set.isPending} onChange={(e) => onChange(e.target.value)}>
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
        <h2 className="title-tab">Materials</h2>
        <p className="mt-1 text-sm text-fg-muted">
          Each plate is one filament, or one set of them for multi-colour parts. Set a whole section (as arranged on the Steps board), or any part on its own; the queue re-plans.
        </p>
      </div>
      <section className="card flex flex-wrap gap-2 p-4">
        {[...totals].sort((a, b) => b[1] - a[1]).map(([code, g]) => (
          <span key={code} className="flex items-center gap-2 rounded-xl bg-surface-sunken px-3 py-1.5 text-sm">
            {byCode.get(code) && <FilamentTag name={byCode.get(code)!.name} hex={byCode.get(code)!.hex} />} <b className="tabular">{kg(g)}</b>
          </span>
        ))}
      </section>
      {canEdit && info && <Colours material={info.material} materialName={material} />}
      {sections.map((s) => {
        const list = parts.data!.parts.filter((p) => p.steps === s);
        const codes = new Set(list.map((p) => p.filament));
        return (
          <section key={s} className="card divide-y divide-edge">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <h2 className="text-base font-semibold">
                {s} <span className="text-sm font-normal text-fg-muted">· {int(list.reduce((a, p) => a + p.qty, 0))} pieces</span>
              </h2>
              {select(codes.size === 1 ? [...codes][0] ?? "" : "", (code) => set.mutate({ code, elems: list.map((p) => p.elem) }), `Filament for ${s}`)}
            </div>
            {list.map((p) => (
              // On a phone the filament goes under the part, so its name has the row to itself.
              <div key={p.elem} className="grid grid-cols-[40px_minmax(0,1fr)] items-center gap-x-3 gap-y-2 px-4 py-2 sm:grid-cols-[40px_minmax(0,1fr)_auto]">
                <PartThumb elem={p.elem} name={p.name || p.elem} size={40} v={p.filament ?? ""} />
                <span className="min-w-0 text-sm sm:truncate">
                  {p.name || p.elem} <span className="text-xs text-fg-muted">×{p.qty}</span>
                </span>
                {p.palette ? (
                  <span className="col-start-2 flex flex-wrap items-center gap-1.5 sm:col-start-3 sm:justify-end">
                    {p.palette.map((f, i) => (
                      <span key={i} className="flex items-center gap-1">
                        <span className="text-xs text-fg-muted">{i + 1}</span>
                        {select(f.code, (code) => slot.mutate({ elem: p.elem, slot: i + 1, code }), `Colour ${i + 1} of ${p.name}`)}
                      </span>
                    ))}
                  </span>
                ) : (
                  <span className="col-start-2 flex sm:col-start-3">{select(p.filament ?? "", (code) => set.mutate({ code, elems: [p.elem] }), `Filament for ${p.name}`)}</span>
                )}
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}

interface MyColour {
  code: string;
  name: string;
  hex: string;
  material: string;
  custom: boolean;
  mine: boolean;
  costPerKg: number | null;
}

/**
 * Colours of the project's filament (PARSEC-T-22.2): Bambu's list for PLA Basic and PETG HF, and the ones you add for
 * anything else (or a colour Bambu doesn't make), with what a kilogram cost you.
 */
function Colours({ material, materialName }: { material: string; materialName: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: ["filament-colours", material], queryFn: () => api<MyColour[]>(`/api/filament-colours?material=${encodeURIComponent(material)}`) });
  const [name, setName] = useState("");
  const [hex, setHex] = useState("#808080");
  const [cost, setCost] = useState("");
  const done = (text: string) => {
    toast({ text, tone: "good" });
    void qc.invalidateQueries();
  };
  const fail = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const add = useMutation({
    mutationFn: () => api<MyColour>("/api/filament-colours", { method: "POST", json: { material, name: name.trim(), hex, costPerKg: cost ? Number(cost) : null } }),
    onSuccess: (c) => {
      setName("");
      setCost("");
      done(`Added ${materialName} ${c.name}.`);
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (code: string) => api(`/api/filament-colours/${encodeURIComponent(code)}`, { method: "DELETE" }),
    onSuccess: () => done("Colour removed."),
    onError: fail,
  });
  const mine = (list.data ?? []).filter((c) => c.mine);
  const bambu = (list.data ?? []).filter((c) => !c.custom).length;
  return (
    <section className="card space-y-3 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">{materialName} colours</h2>
        <span className="text-xs text-fg-muted">
          {bambu ? `${bambu} of Bambu's` : "Bambu's list doesn't come with this filament"}
          {mine.length ? ` · ${mine.length} of yours` : ""}
        </span>
      </div>
      {mine.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {mine.map((c) => (
            <span key={c.code} className="flex items-center gap-2 rounded-xl bg-surface-sunken py-1 pl-3 pr-1 text-sm">
              <FilamentTag name={c.name} hex={c.hex} />
              {c.costPerKg !== null && <span className="text-xs text-fg-muted">${c.costPerKg}/kg</span>}
              <button type="button" className="btn-ghost btn-sm" aria-label={`Remove ${c.name}`} disabled={remove.isPending} onClick={() => remove.mutate(c.code)}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) add.mutate();
        }}
      >
        <label className="flex flex-col gap-1 text-xs text-fg-muted">
          Colour
          <input type="color" className="h-9 w-12 cursor-pointer rounded-lg border border-edge bg-surface p-1" value={hex} onChange={(e) => setHex(e.target.value.toUpperCase())} aria-label="Colour" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-fg-muted">
          Name
          <input className="input input-sm w-44" value={name} maxLength={60} placeholder="e.g. Charcoal" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-fg-muted">
          $ per kg (optional)
          <input className="input input-sm w-28" inputMode="decimal" value={cost} placeholder="19.99" onChange={(e) => setCost(e.target.value.replace(/[^\d.]/g, ""))} />
        </label>
        <button type="submit" className="btn-primary" disabled={!name.trim() || add.isPending}>
          Add colour
        </button>
      </form>
    </section>
  );
}
