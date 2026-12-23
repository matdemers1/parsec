import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Loading } from "../../components/bits.tsx";
import { Switch } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { ModelView } from "../../components/ModelView.tsx";
import { FilterSelect, PageHead, Segmented, SettingRow, SettingsCard, Stepper } from "../../components/ui.tsx";
import { api, type CommonItem, type CommonView } from "../../lib/api.ts";
import { binCost, binFile, CELL, floorCost, floorPieces, HOLES, tallMm } from "../../lib/bins.ts";
import { addBin, addFloor, MeshBuilder } from "../../lib/drawerMesh.ts";
import { hours, kg } from "../../lib/format.ts";
import { count, printersFor, rawOf, sizeMm, useKitActs, useLibrary, type Holes, type LibFile, type LibraryData } from "../../lib/library.ts";
import { useSession } from "../../lib/session.tsx";
import { useToast } from "../../lib/toast.tsx";
import { Fact, Facts, Thumb } from "./bits.tsx";
import { useRoleFilaments } from "./KitParts.tsx";
import { ModelWindow } from "./ModelWindow.tsx";

type Style = "thin" | "weighted" | "skeletonized";
type Made = { files: (LibFile & { qty: number })[]; note: string | null };
type Then = "print" | "keep" | "download" | "project";

/** Any bin or grid floor, made when it's asked for (PARSEC-T-44.4). It's drawn here first, so nothing's made while choosing. */
export function MakeBin() {
  const { slug } = useParams();
  const { can } = useSession();
  const lib = useLibrary(slug);
  if (!lib.data) return <Loading q={lib} what="this model set" />;
  if (!lib.data.generated || !can("library.edit")) return <Navigate to={`/library/${slug}`} replace />;
  return <Make lib={lib.data} />;
}

function Make({ lib }: { lib: LibraryData }) {
  const { can } = useSession();
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const kits = useKitActs(lib.slug);
  const [params, setParams] = useSearchParams();
  const what = params.get("floor") !== null ? "floor" : "bin";
  const [bin, setBin] = useState({ w: 2, d: 3, h: 6, divx: 2, divy: 1, scoop: true, tabs: true, lip: true, holes: "refined" as Holes });
  const [floor, setFloor] = useState({ w: 6, d: 4, mm: null as [number, number] | null, style: "thin" as Style, magnets: false });
  const setB = (p: Partial<typeof bin>) => setBin((x) => ({ ...x, ...p }));
  const setF = (p: Partial<typeof floor>) =>
    setFloor((x) => {
      const n = { ...x, ...p };
      // A size in mm takes as many whole squares as fit.
      return n.mm ? { ...n, w: Math.max(1, Math.min(40, Math.floor(n.mm[0] / CELL))), d: Math.max(1, Math.min(40, Math.floor(n.mm[1] / CELL))) } : n;
    });
  const [view, setView] = useState<LibFile | null>(null);
  const [all, setAll] = useState(false);
  const hex = useRoleFilaments(lib).body.hex;
  const mesh = useMemo(() => {
    const m = new MeshBuilder().colour(hex);
    if (what === "bin") addBin(m, 0, 0, bin);
    else addFloor(m, floor.w, floor.d);
    return m.done();
  }, [what, bin, floor.w, floor.d, hex]);

  const pieces = what === "floor" ? floorPieces(floor.w, floor.d, lib.printers) : 1;
  const cost = what === "bin" ? binCost(bin, lib.files) : floor.style === "thin" ? floorCost(floor.w, floor.d) : null;
  const made = what === "bin" ? binFile(bin, lib.files) : undefined;
  const size: [number, number, number] = what === "bin" ? [bin.w * CELL - 0.5, bin.d * CELL - 0.5, tallMm(bin.h, bin.lip)] : [floor.mm?.[0] ?? floor.w * CELL, floor.mm?.[1] ?? floor.d * CELL, 5];
  const fits = printersFor({ size }, lib.printers);

  const make = useMutation({
    mutationFn: async (then: Then) => {
      const r = await api<Made>(`/api/libraries/${lib.slug}/generate`, { method: "POST", json: what === "bin" ? { bin } : { plate: { w: floor.w, d: floor.d, style: floor.style, magnets: floor.magnets, ...(floor.mm ? { fit: floor.mm } : {}) } } });
      const [f] = r.files;
      if (then === "project" || (then !== "download" && (r.files.length > 1 || f.qty > 1))) {
        const name = what === "bin" ? f.title : `Drawer floor, ${floor.w} by ${floor.d}`;
        const k = await kits.make.mutateAsync({ name, items: r.files.map((x) => ({ fileId: x.id, qty: x.qty, role: "body" })) });
        return { go: `/library/${lib.slug}/kits/${k.id}#project` };
      }
      if (then === "download") return { files: r.files, note: r.note };
      // Print again keeps files of its own, so it's copied there once.
      const file = f.path.split("/").pop()!;
      const was = (await api<CommonView>("/api/common")).items.find((i) => i.files.includes(file));
      if (was) return then === "print" ? { go: `/library?print=${was.id}` } : { say: `${was.title} is already in Print again` };
      const stl = await fetch(rawOf(lib.slug, f.id), { credentials: "same-origin" });
      if (!stl.ok) throw new Error("Couldn't get the file that was made. Try again.");
      const item = await api<CommonItem>(`/api/common/items?name=${encodeURIComponent(file)}`, { method: "POST", body: await stl.blob() });
      return then === "print" ? { go: `/library?print=${item.id}` } : { say: `${item.title} is in Print again now` };
    },
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["library", lib.slug] });
      void qc.invalidateQueries({ queryKey: ["common"] });
      if (r.go) nav(r.go);
      if (r.say) toast({ text: r.say, tone: "good" });
      for (const f of r.files ?? []) {
        const a = document.createElement("a");
        a.href = rawOf(lib.slug, f.id);
        a.download = "";
        a.click();
      }
      if (r.note) toast({ text: r.note, tone: "good" });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const before = lib.files.filter((f) => f.kind === "bin" || f.kind === "baseplate").reverse();
  const some = all ? before : before.slice(0, 4);
  const busy = make.isPending;
  const mm = (at: 0 | 1, label: string) => (
    <input className="input input-sm w-24 text-right tabular" inputMode="numeric" aria-label={`${label} in mm`} defaultValue={floor.mm![at]} onChange={(e) => ((v) => v >= CELL && v <= 2000 && setF({ mm: at ? [floor.mm![0], v] : [v, floor.mm![1]] }))(Number(e.target.value))} />
  );
  return (
    <div className="space-y-5">
      <PageHead back={{ to: "/library", label: "Library" }} title={what === "bin" ? "Make a bin" : "Make a drawer floor"} sub="Made in a few seconds when you press a button, then kept with your drawer bins.">
        <Segmented label="What to make" value={what} onChange={(v) => setParams(v === "floor" ? { floor: "1" } : {}, { replace: true })} options={[{ id: "bin", label: "Bin" }, { id: "floor", label: "Drawer floor" }]} />
      </PageHead>
      <Facts>
        <Fact label="Outside">{sizeMm(size)}</Fact>
        <Fact label="Printing">{cost ? `${made?.sliced ? "" : "About "}${hours(cost.hours)}` : "Known once it's made"}</Fact>
        <Fact label="Filament">{cost ? `${made?.sliced ? "" : "About "}${kg(cost.grams)}` : "Known once it's made"}</Fact>
        {lib.printers.length > 0 && <Fact label="Fits">{pieces > 1 ? `In ${pieces} pieces, on ${lib.printers.length > 1 ? "your biggest printer" : lib.printers[0].name}` : fits.length === lib.printers.length ? "Every printer" : fits.length ? fits.map((p) => p.name).join(" and ") : "None of your printers"}</Fact>}
      </Facts>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="min-w-0 space-y-4">
          <ModelView mesh={mesh} steady label={what === "bin" ? `A bin, ${bin.w} by ${bin.d} squares` : `A drawer floor, ${floor.w} by ${floor.d} squares`} className="h-[44vh] min-h-[280px] rounded-[20px] bg-surface-viewer lg:h-[52vh] lg:max-h-[560px]" />
          {before.length > 0 && (
            <section className="card px-6 pb-3 pt-5" aria-label="Made before">
              <h2 className="section mb-2">Made before</h2>
              <ul className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                {some.map((f) => (
                  <li key={f.id}>
                    <button type="button" className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-1.5 text-left hover:bg-surface-control" onClick={() => setView(f)}>
                      <Thumb slug={lib.slug} id={f.id} className="h-11 w-11 rounded-[11px]" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{f.title}</span>
                        <span className="block text-[13px] text-fg-secondary">{lib.uses[f.id]?.length ? `In ${count(lib.uses[f.id].length, "kit")}` : sizeMm(f.size)}</span>
                      </span>
                      <Icon name="chevron" className="h-4 w-4 text-fg-muted" />
                    </button>
                  </li>
                ))}
              </ul>
              {before.length > some.length && (
                <button type="button" className="btn-quiet btn-sm -ml-2 mt-1 !text-fg" onClick={() => setAll(true)}>
                  All {before.length}
                </button>
              )}
            </section>
          )}
        </div>
        <div className="space-y-4">
          {what === "bin" ? (
            <SettingsCard title="The bin">
              <SettingRow title="Wide" note={`${bin.w * CELL} mm`}>
                <Stepper value={bin.w} min={1} max={12} label="squares wide" onChange={(w) => setB({ w })} />
              </SettingRow>
              <SettingRow title="Deep" note={`${bin.d * CELL} mm`}>
                <Stepper value={bin.d} min={1} max={12} label="squares deep" onChange={(d) => setB({ d })} />
              </SettingRow>
              <SettingRow title="Tall">
                <Stepper value={bin.h} min={1} max={30} step={0.5} label="Height" show={(v) => `${tallMm(v, bin.lip)} mm`} onChange={(h) => setB({ h })} />
              </SettingRow>
              <SettingRow title="Compartments across">
                <Stepper value={bin.divx} max={12} label="compartments across" onChange={(divx) => setB({ divx })} />
              </SettingRow>
              <SettingRow title="Front to back" note={!bin.divx || !bin.divy ? "None: it's a solid block" : undefined}>
                <Stepper value={bin.divy} max={12} label="compartments front to back" onChange={(divy) => setB({ divy })} />
              </SettingRow>
              <SettingRow title="Finger scoop">
                <Switch label="Finger scoop" on={bin.scoop} onChange={(scoop) => setB({ scoop })} />
              </SettingRow>
              <SettingRow title="Label tab">
                <Switch label="Label tab" on={bin.tabs} onChange={(tabs) => setB({ tabs })} />
              </SettingRow>
              <SettingRow title="Stacking lip">
                <Switch label="Stacking lip" on={bin.lip} onChange={(lip) => setB({ lip })} />
              </SettingRow>
              <SettingRow title="Underneath">
                <FilterSelect setting label="Underneath" value={bin.holes} onChange={(v) => setB({ holes: v as Holes })} options={HOLES.map((h) => ({ id: h.id, label: h.label.split(",")[0] }))} />
              </SettingRow>
            </SettingsCard>
          ) : (
            <SettingsCard title="The floor">
              <SettingRow title="Size by">
                <Segmented label="Size by" value={floor.mm ? "mm" : "squares"} onChange={(v) => setF({ mm: v === "mm" ? [floor.w * CELL, floor.d * CELL] : null })} options={[{ id: "squares", label: "Squares" }, { id: "mm", label: "mm" }]} />
              </SettingRow>
              <SettingRow title="Wide" note={floor.mm ? count(floor.w, "square") : `${floor.w * CELL} mm`}>
                {floor.mm ? mm(0, "Width") : <Stepper value={floor.w} min={1} max={40} label="squares wide" onChange={(w) => setF({ w })} />}
              </SettingRow>
              <SettingRow title="Deep" note={floor.mm ? count(floor.d, "square") : `${floor.d * CELL} mm`}>
                {floor.mm ? mm(1, "Depth") : <Stepper value={floor.d} min={1} max={40} label="squares deep" onChange={(d) => setF({ d })} />}
              </SettingRow>
              <SettingRow title="Kind" note={floor.style === "thin" ? "The least plastic" : floor.style === "weighted" ? "Stays put" : "Open underneath"}>
                <FilterSelect setting label="Kind" value={floor.style} onChange={(v) => setF({ style: v as Style })} options={[{ id: "thin", label: "Thin" }, { id: "weighted", label: "Weighted" }, { id: "skeletonized", label: "Skeleton" }]} />
              </SettingRow>
              <SettingRow title="Magnet holes">
                <Switch label="Magnet holes" on={floor.magnets} onChange={(magnets) => setF({ magnets })} />
              </SettingRow>
              {pieces > 1 && <p className="py-3 text-[13px] text-fg-secondary">It's bigger than your biggest bed, so it's cut into {pieces} pieces that go side by side.</p>}
            </SettingsCard>
          )}
          <section className="card space-y-2.5 p-5" aria-label="What to do with it">
            {pieces === 1 && can("common.print") && (
              <>
                <button type="button" className="btn-primary btn-lg w-full" disabled={busy} onClick={() => make.mutate("print")}>
                  <Icon name="next" className="h-5 w-5" />
                  {busy && make.variables === "print" ? "Making it…" : "Print it"}
                </button>
                <button type="button" className="btn-ghost w-full" disabled={busy} onClick={() => make.mutate("keep")}>
                  <Icon name="repeat" className="h-4 w-4" />
                  {busy && make.variables === "keep" ? "Making it…" : "Keep it in Print again"}
                </button>
              </>
            )}
            {can("projects.edit") && can("kits.edit") && (
              <button type="button" className={pieces > 1 ? "btn-primary btn-lg w-full" : "btn-ghost w-full"} disabled={busy} onClick={() => make.mutate("project")}>
                <Icon name="projects" className="h-4 w-4" />
                {busy && make.variables === "project" ? "Making it…" : "Put it in a project"}
              </button>
            )}
            <button type="button" className="btn-ghost w-full" disabled={busy} onClick={() => make.mutate("download")}>
              <Icon name="download" className="h-4 w-4" />
              {busy && make.variables === "download" ? "Making it…" : pieces > 1 ? "Download the STLs" : "Download the STL"}
            </button>
          </section>
          <p className="px-1 text-[13px] text-fg-secondary">
            For a whole drawer at once, <Link className="link" to={`/library/${lib.slug}/plan`}>plan it</Link>.
          </p>
        </div>
      </div>
      {view && <ModelWindow slug={lib.slug} f={view} printers={lib.printers} kits={lib.uses[view.id]} onClose={() => setView(null)} />}
    </div>
  );
}
