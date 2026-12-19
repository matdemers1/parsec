import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ModelDialog } from "../components/ModelView.tsx";
import { api } from "../lib/api.ts";
import { useSession } from "../lib/session.tsx";
import { useToast } from "../lib/toast.tsx";
import { Checks, ItemList, type Recipe } from "./Kits.tsx";
import type { LibFile, LibraryData, LibrarySummary } from "./Library.tsx";
import { mb } from "./Library.tsx";

/**
 * A generated Gridfinity library (PARSEC-P-11): make a bin or a baseplate of any size (T-11.3), the bins that fill a
 * VAULT drawer (T-11.4), or any layout in the grid planner (T-11.5, GridPlanner.tsx). Files are made by OpenSCAD on Nebula the first time anyone asks for them, then kept.
 */

export type Holes = "refined" | "magnets" | "none";

export function Num({ label, value, onChange, min, max, step = 1, suffix }: { label: string; value: number; onChange: (n: number) => void; min: number; max: number; step?: number; suffix?: string }) {
  return (
    <label className="flex items-center gap-1.5 text-sm">
      <span className="label">{label}</span>
      <input className="input !w-20 py-1 tabular" type="number" min={min} max={max} step={step} value={value} onChange={(e) => Number.isFinite(Number(e.target.value)) && onChange(Math.max(min, Math.min(max, Number(e.target.value))))} />
      {suffix && <span className="text-xs text-muted">{suffix}</span>}
    </label>
  );
}

export function Tick({ label, on, set }: { label: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" className="h-4 w-4" checked={on} onChange={(e) => set(e.target.checked)} /> {label}
    </label>
  );
}

export const HOLES: [Holes, string][] = [
  ["refined", "Refined holes (no magnets needed)"],
  ["magnets", "Magnet holes (6 × 2 mm)"],
  ["none", "Plain base"],
];

/** Any bin or baseplate, made to order. */
export function MakeGridfinity({ lib }: { lib: LibraryData }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [what, setWhat] = useState<"bin" | "plate">("bin");
  const [bin, setBin] = useState({ w: 2, d: 2, h: 6, divx: 1, divy: 1, scoop: true, tabs: true, lip: true, holes: "refined" as Holes });
  const [plate, setPlate] = useState({ w: 4, d: 4, fitOn: false, fx: 200, fy: 200, style: "thin" as "thin" | "weighted" | "skeletonized", magnets: false });
  const [made, setMade] = useState<{ files: (LibFile & { qty: number })[]; note: string | null } | null>(null);
  const [view, setView] = useState<LibFile | null>(null);
  const go = useMutation({
    mutationFn: () =>
      api<{ files: (LibFile & { qty: number })[]; note: string | null }>(`/api/libraries/${lib.slug}/generate`, {
        method: "POST",
        json:
          what === "bin"
            ? { bin }
            : { plate: { w: plate.w, d: plate.d, style: plate.style, magnets: plate.magnets, ...(plate.fitOn ? { fit: [plate.fx, plate.fy] } : {}) } },
      }),
    onSuccess: (r) => {
      setMade(r);
      void qc.invalidateQueries({ queryKey: ["library", lib.slug] });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const b = bin;
  const setB = (p: Partial<typeof bin>) => setBin((x) => ({ ...x, ...p }));
  const setP = (p: Partial<typeof plate>) => setPlate((x) => ({ ...x, ...p }));
  // A floor size in mm fills with as many whole cells as fit.
  useEffect(() => {
    if (plate.fitOn) setPlate((x) => ({ ...x, w: Math.max(1, Math.floor(x.fx / 42)), d: Math.max(1, Math.floor(x.fy / 42)) }));
  }, [plate.fitOn, plate.fx, plate.fy]);
  return (
    <section className="card space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Make any size</h2>
        <div className="flex gap-1.5">
          {(["bin", "plate"] as const).map((k) => (
            <button key={k} className={`chip min-h-[30px] ${what === k ? "border-ginger bg-ginger/15 text-ink" : ""}`} aria-pressed={what === k} onClick={() => (setWhat(k), setMade(null))}>
              {k === "bin" ? "Bin" : "Baseplate"}
            </button>
          ))}
        </div>
      </div>
      {what === "bin" ? (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-3">
            <Num label="Wide" value={b.w} onChange={(w) => setB({ w })} min={1} max={12} suffix="cells" />
            <Num label="Deep" value={b.d} onChange={(d) => setB({ d })} min={1} max={12} suffix="cells" />
            <Num label="Tall" value={b.h} onChange={(h) => setB({ h })} min={1} max={30} step={0.5} suffix={`units · ${(b.h * 7 + (b.lip ? 4.4 : 0)).toFixed(1)} mm`} />
          </div>
          <div className="flex flex-wrap gap-3">
            <Num label="Compartments across" value={b.divx} onChange={(divx) => setB({ divx })} min={0} max={12} />
            <Num label="front to back" value={b.divy} onChange={(divy) => setB({ divy })} min={0} max={12} />
            <span className="self-center text-xs text-muted">0 makes a solid block</span>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <Tick label="Finger scoop" on={b.scoop} set={(scoop) => setB({ scoop })} />
            <Tick label="Label tabs" on={b.tabs} set={(tabs) => setB({ tabs })} />
            <Tick label="Stacking lip" on={b.lip} set={(lip) => setB({ lip })} />
            <select className="input !w-auto py-1" value={b.holes} onChange={(e) => setB({ holes: e.target.value as Holes })} aria-label="Base holes">
              {HOLES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <p className="text-xs text-muted">
            {b.w * 42} × {b.d * 42} mm footprint. Cells are 42 mm; a unit of height is 7 mm.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <Tick label="Fill a floor in mm" on={plate.fitOn} set={(fitOn) => setP({ fitOn })} />
            {plate.fitOn ? (
              <>
                <Num label="Width" value={plate.fx} onChange={(fx) => setP({ fx })} min={42} max={2000} suffix="mm" />
                <Num label="Depth" value={plate.fy} onChange={(fy) => setP({ fy })} min={42} max={2000} suffix="mm" />
              </>
            ) : (
              <>
                <Num label="Wide" value={plate.w} onChange={(w) => setP({ w })} min={1} max={40} suffix="cells" />
                <Num label="Deep" value={plate.d} onChange={(d) => setP({ d })} min={1} max={40} suffix="cells" />
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <select className="input !w-auto py-1" value={plate.style} onChange={(e) => setP({ style: e.target.value as typeof plate.style })} aria-label="Style">
              <option value="thin">Thin (least plastic)</option>
              <option value="weighted">Weighted (stays put)</option>
              <option value="skeletonized">Skeletonized</option>
            </select>
            <Tick label="Magnet holes" on={plate.magnets} set={(magnets) => setP({ magnets })} />
          </div>
          <p className="text-xs text-muted">
            {plate.w} × {plate.d} cells ({plate.w * 42} × {plate.d * 42} mm). Bigger than your biggest bed, it's cut into pieces that fit.
          </p>
        </div>
      )}
      <button className="btn-primary" disabled={go.isPending} onClick={() => go.mutate()}>
        {go.isPending ? "Making it…" : what === "bin" ? "Make this bin" : "Make this baseplate"}
      </button>
      {made && (
        <div className="space-y-2 border-t border-line pt-3">
          {made.note && <p className="text-sm text-muted">{made.note}</p>}
          <ul className="divide-y divide-line rounded-xl border border-line">
            {made.files.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                <button onClick={() => setView(f)} className="shrink-0 rounded-lg hover:ring-2 hover:ring-ginger/40" aria-label={`See ${f.title} in 3D`}>
                  <img src={`/api/libraries/${lib.slug}/files/${f.id}/thumb.png`} alt="" width={56} height={56} className="rounded-lg bg-bg2" />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">
                    {f.qty > 1 && `${f.qty} × `}
                    {f.title}
                  </div>
                  <div className="text-xs text-muted tabular">
                    {f.size?.map((v) => Math.round(v)).join(" × ")} mm · {mb(f.bytes)}
                  </div>
                </div>
                <button className="btn-ghost min-h-[36px] py-1" onClick={() => setView(f)}>
                  3D
                </button>
                <a className="btn-ghost min-h-[36px] py-1" href={`/api/libraries/${lib.slug}/files/${f.id}/raw`} download>
                  Download
                </a>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted">It's in the library now: tick it below to download with others, or put it in a kit from the Kits tab.</p>
        </div>
      )}
      {view && <ModelDialog slug={lib.slug} file={view} onClose={() => setView(null)} />}
    </section>
  );
}

type FillLayout = "cells" | "rows" | "columns" | "pairs" | "one";
const LAYOUTS: [FillLayout, string][] = [
  ["cells", "A 1×1 bin in every cell"],
  ["pairs", "2×2 bins, the rest in strips"],
  ["rows", "Rows across the drawer"],
  ["columns", "Columns front to back"],
  ["one", "One bin, the whole drawer"],
];

/** The bins that fill a VAULT drawer, saved as a kit to print as a group next to the drawers. */
export function FillDrawer({ lib }: { lib: LibraryData }) {
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { hosted } = useSession();
  const libs = useQuery({ queryKey: ["libraries"], queryFn: () => api<LibrarySummary[]>("/api/libraries") });
  const vaults = (libs.data ?? []).filter((l) => l.profile === "vault-ussa");
  const filaments = useQuery({ queryKey: ["filaments-pla"], queryFn: () => api<{ code: string; name: string; hex: string }[]>("/api/filaments?material=pla-basic"), staleTime: Infinity });
  const [o, setO] = useState({ family: "S" as "S" | "M" | "L", depth: 3, height: "1F" as "1F" | "2F" | "4F", layout: "pairs" as FillLayout, lip: true, holes: "refined" as Holes, split: 1, h: 0 });
  const set = (p: Partial<typeof o>) => setO((x) => ({ ...x, ...p }));
  const vault = vaults[0]?.slug;
  const recipe = useQuery({
    queryKey: ["fill", lib.slug, vault, o],
    enabled: !!vault,
    queryFn: () => api<Recipe & { grid: [number, number]; units: number }>(`/api/libraries/${lib.slug}/fill`, { method: "POST", json: { vault, ...o, h: o.h || undefined } }),
    placeholderData: (prev) => prev,
  });
  // New files were made: the library's list picks them up.
  useEffect(() => {
    if (recipe.data) void qc.invalidateQueries({ queryKey: ["library", lib.slug] });
  }, [recipe.data, qc, lib.slug]);
  const r = recipe.data;
  const [name, setName] = useState("");
  useEffect(() => setName(r?.name ?? ""), [r?.name]);
  const save = useMutation({
    mutationFn: () => api<{ id: number }>(`/api/libraries/${lib.slug}/kits`, { method: "POST", json: { name: name.trim() || r!.name, recipe: "gridfinity-fill", checks: r!.checks, items: r!.items.map(({ fileId, qty, role }) => ({ fileId, qty, role })), hardware: [] } }),
    onSuccess: (k) => {
      toast({ text: "Kit saved", tone: "good" });
      void qc.invalidateQueries({ queryKey: ["kits", lib.slug] });
      nav(`/library/${lib.slug}/kits/${k.id}#print`);
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  // VAULT is a self-hosted library (PARSEC-T-24.2): hosted Parsec doesn't mention it.
  if (libs.data && !vault && hosted) return null;
  if (libs.data && !vault) return <p className="card p-4 text-sm text-muted">Filling drawers needs the VAULT library: it measures each drawer from VAULT's own files.</p>;
  const chips = <T extends string | number>(label: string, values: readonly T[], value: T, on: (v: T) => void, show = (v: T) => String(v)) => (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="label w-16">{label}</span>
      {values.map((v) => (
        <button key={String(v)} className={`chip min-h-[30px] ${v === value ? "border-ginger bg-ginger/15 text-ink" : ""}`} aria-pressed={v === value} onClick={() => on(v)}>
          {show(v)}
        </button>
      ))}
    </div>
  );
  const files = new Map(lib.files.map((f) => [f.id, f]));
  return (
    <section className="card space-y-3 p-4">
      <div>
        <h2 className="text-base font-semibold">VAULT drawer kit</h2>
        <p className="text-xs text-muted">Bins sized to the drawer's Gridfinity baseplate and as tall as its box takes. Save it, then add it to the same project as the drawers.</p>
      </div>
      {chips("Size", ["S", "M", "L"] as const, o.family, (family) => set({ family }))}
      {chips("Depth", [3, 4, 5, 6, 7] as const, o.depth as 3, (depth) => set({ depth }))}
      {chips("Box", ["1F", "2F", "4F"] as const, o.height, (height) => set({ height, h: 0 }))}
      <div className="flex flex-wrap items-center gap-3">
        <select className="input !w-auto py-1" value={o.layout} onChange={(e) => set({ layout: e.target.value as FillLayout })} aria-label="Layout">
          {LAYOUTS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <Num label="Tall" value={o.h || r?.units || 1} onChange={(h) => set({ h })} min={1} max={30} suffix={r ? `units (most: as shown)` : "units"} />
        <Num label="Split long bins in" value={o.split} onChange={(split) => set({ split })} min={1} max={4} />
        <Tick label="Stacking lip" on={o.lip} set={(lip) => set({ lip, h: 0 })} />
        <select className="input !w-auto py-1" value={o.holes} onChange={(e) => set({ holes: e.target.value as Holes })} aria-label="Base holes">
          {HOLES.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </div>
      {recipe.error && <p className="text-sm text-bad">{(recipe.error as Error).message}</p>}
      {!r && recipe.isFetching && <p className="text-sm text-muted">Measuring the drawer and making the bins (the first time takes a few seconds)…</p>}
      {r && (
        <div className={`space-y-3 border-t border-line pt-3 ${recipe.isFetching ? "opacity-60" : ""}`}>
          <p className="text-sm">
            The {o.family}
            {o.depth} drawer's grid is <b>{r.grid[0]} × {r.grid[1]} cells</b>; bins {r.units} units tall.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input className="input min-w-0 flex-1 py-1 font-semibold" value={name} onChange={(e) => setName(e.target.value)} aria-label="Kit name" maxLength={120} />
            <button className="btn-primary py-1" disabled={save.isPending || r.items.length === 0} onClick={() => save.mutate()}>
              Save and add to a project
            </button>
          </div>
          <ItemList slug={lib.slug} items={r.items} files={files} colours={lib.colours} filaments={filaments.data ?? []} />
          <Checks checks={r.checks} />
        </div>
      )}
    </section>
  );
}
