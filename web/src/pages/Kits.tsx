import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { FAMILIES, fillName, fillsFor, heightsFor, roofsFor, type DrawerRoof, type RecipeOptions, type Role } from "../../../src/domain/vault.ts";
import { Empty, Loading, Spinner, Swatch } from "../components/bits.tsx";
import { ModelDialog } from "../components/ModelView.tsx";
import { FillDrawer } from "./Gridfinity.tsx";
import { GridPlanner, PlanMap, type GridPlan } from "./GridPlanner.tsx";
import { api, type ProjectListItem } from "../lib/api.ts";
import { useToast } from "../lib/toast.tsx";
import type { LibraryData, LibFile } from "./Library.tsx";
import { mb } from "./Library.tsx";
import { Check, useAsk } from "../components/dialog.tsx";

/**
 * Kits (PARSEC-REQ-031, PARSEC-T-10.5): one container's worth of library files. "Make a kit" builds any size from the
 * library's recipe and shows exactly what one container takes and why; saving it makes an editable grouping. Saved kits
 * open in an editor: counts, colour roles, files, hardware, and the checks the recipe couldn't settle.
 */

export interface RecipeItem {
  fileId: number;
  title: string;
  qty: number;
  role: Role;
  why?: string;
}
export interface Recipe {
  name: string;
  items: RecipeItem[];
  hardware: { item: string; qty: number }[];
  checks: string[];
  missing: string[];
}
interface KitSummary {
  id: number;
  name: string;
  recipe: string | null;
  parts: number;
  pieces: number;
  checks: number;
  mine: boolean;
  owner: string;
}
export interface Kit {
  id: number;
  name: string;
  recipe: string | null;
  options: RecipeOptions | null;
  notes: string;
  checks: string[];
  mine: boolean;
  owner: string;
  items: (RecipeItem & { path: string; supports: boolean; size: [number, number, number] | null; bytes: number })[];
  hardware: { item: string; qty: number }[];
}
interface Filament {
  code: string;
  name: string;
  hex: string;
}

const ROLES: [Role, string][] = [
  ["body", "Body"],
  ["dark", "Drawers & hardware"],
  ["accent", "Accents"],
];
const ROOF_NAMES: Record<DrawerRoof, string> = { grid: "Grid roof (with handle)", table: "Table roof", bowl: "Bowl roof", heavyweight: "Heavyweight roof", "under-table": "Under-table mount", none: "No roof (stacks under another)" };

// Colour roles are PLA Basic, the designer's; a PETG HF project prints the same colours in PETG HF.
const useFilaments = () => useQuery({ queryKey: ["filaments-pla"], queryFn: () => api<Filament[]>("/api/filaments?material=pla-basic"), staleTime: Infinity });

export function Thumb({ slug, id, size = 44 }: { slug: string; id: number; size?: number }) {
  return (
    <img src={`/api/libraries/${slug}/files/${id}/thumb.png`} alt="" loading="lazy" width={size} height={size} className="shrink-0 rounded-lg bg-surface-sunken object-contain" style={{ width: size, height: size }} onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
  );
}

/** A thumbnail that opens the 3D view (PARSEC-T-10.4), in the colour it'll print in. */
function ViewThumb({ slug, file, hex }: { slug: string; file: { id: number; title: string; size: [number, number, number] | null }; hex?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="shrink-0 rounded-lg hover:ring-2 hover:ring-accent-teal/40" onClick={() => setOpen(true)} aria-label={`See ${file.title} in 3D`} title="See it in 3D">
        <Thumb slug={slug} id={file.id} />
      </button>
      {open && <ModelDialog slug={slug} file={file} colour={hex} onClose={() => setOpen(false)} />}
    </>
  );
}

function RoleSwatch({ role, colours, filaments }: { role: Role; colours: Record<Role, string>; filaments: Filament[] }) {
  const f = filaments.find((x) => x.code === colours[role]);
  return <Swatch hex={f?.hex ?? "#888888"} label={f ? `${ROLES.find(([r]) => r === role)![1]}: PLA Basic ${f.name}` : role} />;
}

const MADE_BY: Record<string, string> = { "vault-ussa": "Made from the VAULT recipe", "gridfinity-fill": "Bins to fill a VAULT drawer", "gridfinity-plan": "Laid out in the grid planner" };

/** A library's kits: its recipe up top (or, for Gridfinity, the grid planner or a VAULT drawer's bins), saved kits below. */
export function KitsTab({ lib, planner = false }: { lib: LibraryData; planner?: boolean }) {
  const kits = useQuery({ queryKey: ["kits", lib.slug], queryFn: () => api<KitSummary[]>(`/api/libraries/${lib.slug}/kits`) });
  return (
    <div className="space-y-4">
      {lib.recipes ? <MakeKit lib={lib} /> : lib.generated ? planner ? <GridPlanner lib={lib} /> : <FillDrawer lib={lib} /> : <Empty>This library has no recipes; build kits by hand from its files.</Empty>}
      <section className="space-y-2">
        <h2 className="label">Saved kits</h2>
        {!kits.data ? (
          <Spinner />
        ) : kits.data.length === 0 ? (
          <p className="text-sm text-fg-muted">None yet. Make one above and save it, or save any size you'll print more than once.</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {kits.data.map((k) => (
              <li key={k.id}>
                <Link to={`/library/${lib.slug}/kits/${k.id}`} className="card block space-y-1 p-3 hover:border-accent-teal/60">
                  <div className="font-semibold">{k.name}</div>
                  <div className="flex flex-wrap gap-2 text-xs text-fg-muted">
                    <span>
                      {k.parts} files · {k.pieces} pieces
                    </span>
                    {k.checks > 0 && <span className="text-status-warn">{k.checks} to check</span>}
                    {!k.mine && <span>by {k.owner}</span>}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      {lib.mine && <ColoursCard lib={lib} />}
    </div>
  );
}

function Chips<T extends string | number>({ label, values, value, onChange, show = (v) => String(v) }: { label: string; values: readonly T[]; value: T; onChange: (v: T) => void; show?: (v: T) => string }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="label w-16">{label}</span>
      {values.map((v) => (
        <button key={String(v)} className="chip" aria-pressed={v === value} onClick={() => onChange(v)}>
          {show(v)}
        </button>
      ))}
    </div>
  );
}

function MakeKit({ lib }: { lib: LibraryData }) {
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const filaments = useFilaments();
  const [o, setO] = useState<RecipeOptions>({ type: "drawer", family: "S", depth: 3, height: "1F", roof: "grid", baseplate: "none", rails: false, interior: "flat", dividers: false, split: "auto" });
  const set = (p: Partial<RecipeOptions>) => setO((cur) => {
    const n = { ...cur, ...p };
    // Keep choices valid for the size: XL comes in 1F, sustainers have no L²/XL², heavyweight roofs are L/XL only.
    if (!FAMILIES[n.type].includes(n.family)) n.family = "S";
    if (!heightsFor(n.family).includes(n.height)) n.height = "1F";
    // A new height (or type, or size) starts again from one box that fills the module.
    if (n.height !== cur.height || n.type !== cur.type || n.family !== cur.family) delete n.drawers;
    if (n.roof && !roofsFor(n.family).includes(n.roof)) n.roof = "grid";
    return n;
  });
  const recipe = useQuery({
    queryKey: ["recipe", lib.slug, o],
    queryFn: () => api<Recipe>(`/api/libraries/${lib.slug}/recipe`, { method: "POST", json: o }),
    placeholderData: (prev) => prev,
  });
  const [name, setName] = useState("");
  const r = recipe.data;
  useEffect(() => setName(r?.name ?? ""), [r?.name]);
  const save = useMutation({
    // `then`: "print" goes on to the kit's Add to a project panel.
    mutationFn: (_then: "view" | "print") => api<{ id: number }>(`/api/libraries/${lib.slug}/kits`, { method: "POST", json: { name: name.trim() || r!.name, recipe: "vault-ussa", options: o, checks: r!.checks, items: r!.items.map(({ fileId, qty, role }) => ({ fileId, qty, role })), hardware: r!.hardware } }),
    onSuccess: (k, then) => {
      toast({ text: "Kit saved", tone: "good" });
      void qc.invalidateQueries({ queryKey: ["kits", lib.slug] });
      nav(`/library/${lib.slug}/kits/${k.id}${then === "print" ? "#print" : ""}`);
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const files = new Map(lib.files.map((f) => [f.id, f]));
  const big = o.family === "L" || o.family === "XL";
  return (
    <section className="card space-y-3 p-4">
      <h2 className="text-base font-semibold">Make a kit</h2>
      <Chips label="Type" values={["drawer", "sustainer"] as const} value={o.type} onChange={(type) => set({ type })} show={(v) => (v === "drawer" ? "Drawer" : "Sustainer (lidded box)")} />
      <Chips label="Size" values={FAMILIES[o.type]} value={o.family} onChange={(family) => set({ family })} />
      <Chips label="Depth" values={[3, 4, 5, 6, 7] as const} value={o.depth} onChange={(depth) => set({ depth })} />
      <Chips label="Height" values={heightsFor(o.family)} value={o.height} onChange={(height) => set({ height })} />
      {o.type === "drawer" && !o.family.startsWith("XL") && fillsFor(o.height).length > 1 && (
        <Chips
          label="Boxes"
          values={fillsFor(o.height).map(fillName)}
          value={fillName(o.drawers ?? [o.height])}
          onChange={(v) => set({ drawers: fillsFor(o.height).find((f) => fillName(f) === v) })}
          show={(v) => (v === o.height ? `One ${v}` : v)}
        />
      )}
      <div className="flex flex-wrap gap-2">
        {o.type === "drawer" ? (
          <>
            <select className="input input-sm w-auto" value={o.roof} onChange={(e) => set({ roof: e.target.value as DrawerRoof })} aria-label="Roof">
              {roofsFor(o.family).map((v) => (
                <option key={v} value={v}>
                  {ROOF_NAMES[v]}
                </option>
              ))}
            </select>
            <select className="input input-sm w-auto" value={o.baseplate} onChange={(e) => set({ baseplate: e.target.value as RecipeOptions["baseplate"] })} aria-label="Baseplate">
              <option value="none">No baseplate</option>
              <option value="plain">Gridfinity baseplate</option>
              <option value="1 handle">Baseplate, 1 handle</option>
              <option value="2 handles">Baseplate, 2 handles</option>
            </select>
            {/* Several boxes in one module always get the rails (the designer's advice). */}
            <Check checked={!!o.rails || (o.drawers?.length ?? 1) > 1} disabled={(o.drawers?.length ?? 1) > 1} onChange={(rails) => set({ rails })} label="Geared rails" />
          </>
        ) : (
          <>
            {big && (
              <select className="input input-sm w-auto" value={o.interior} onChange={(e) => set({ interior: e.target.value as RecipeOptions["interior"] })} aria-label="Inside">
                <option value="flat">Flat inside</option>
                <option value="dividers">With divider slots</option>
                <option value="sealed">Sealed compartments</option>
              </select>
            )}
            <select className="input input-sm w-auto" value={o.baseplate} onChange={(e) => set({ baseplate: e.target.value as RecipeOptions["baseplate"] })} aria-label="Baseplate">
              <option value="none">No baseplate</option>
              <option value="plain">Gridfinity baseplate</option>
            </select>
            <Check checked={!!o.dividers} onChange={(dividers) => set({ dividers })} label="Dividers" />
          </>
        )}
        <select className="input input-sm w-auto" value={o.split} onChange={(e) => set({ split: e.target.value as RecipeOptions["split"] })} aria-label="Whole or in parts" title="Some big parts come whole or in two halves">
          <option value="auto">Big parts: whole if a printer fits it</option>
          <option value="whole">Big parts: always whole</option>
          <option value="parts">Big parts: always in halves</option>
        </select>
      </div>

      {r && (
        <div className={`space-y-3 border-t border-edge pt-3 ${recipe.isFetching ? "opacity-60" : ""}`}>
          <div className="flex flex-wrap items-center gap-2">
            <input className="input input-sm min-w-0 flex-1 font-semibold" value={name} onChange={(e) => setName(e.target.value)} aria-label="Kit name" maxLength={120} />
            <a className="btn-ghost btn-sm" href={`/api/libraries/${lib.slug}/zip?ids=${r.items.map((i) => i.fileId).join(",")}&name=${encodeURIComponent(r.name)}`} download>
              Download files
            </a>
            <button className="btn-ghost btn-sm" disabled={save.isPending || r.items.length === 0} onClick={() => save.mutate("view")}>
              Save kit
            </button>
            <button className="btn-primary btn-sm" disabled={save.isPending || r.items.length === 0} onClick={() => save.mutate("print")}>
              Save and add to a project
            </button>
          </div>
          <ItemList slug={lib.slug} items={r.items} files={files} colours={lib.colours} filaments={filaments.data ?? []} />
          <Hardware hardware={r.hardware} />
          <Checks checks={r.checks} />
          {r.missing.length > 0 && <p className="text-sm text-status-bad">Not in this library: {r.missing.join(", ")}</p>}
        </div>
      )}
    </section>
  );
}

export function ItemList({ slug, items, files, colours, filaments, edit }: { slug: string; items: RecipeItem[]; files: Map<number, LibFile>; colours: Record<Role, string>; filaments: Filament[]; edit?: { qty: (id: number, n: number) => void; role: (id: number, r: Role) => void; remove: (id: number) => void } }) {
  const pieces = items.reduce((a, i) => a + i.qty, 0);
  return (
    <div className="space-y-1">
      <div className="text-xs text-fg-muted">
        One container: {items.length} files, {pieces} pieces. Counts are per container.
      </div>
      <ul className="divide-y divide-edge rounded-xl border border-edge">
        {items.map((i) => {
          const f = files.get(i.fileId);
          return (
            <li key={i.fileId} className="flex items-center gap-3 px-2 py-1.5 text-sm">
              <ViewThumb slug={slug} file={{ id: i.fileId, title: i.title, size: f?.size ?? null }} hex={filaments.find((x) => x.code === colours[i.role])?.hex} />
              {edit ? (
                <input className="input input-sm w-16 tabular" type="number" min={1} max={999} value={i.qty} onChange={(e) => Number(e.target.value) >= 1 && edit.qty(i.fileId, Number(e.target.value))} aria-label={`How many ${i.title}`} />
              ) : (
                <b className="w-8 shrink-0 text-right tabular">{i.qty}×</b>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold">
                  {i.title} {f?.supports && <span className="chip ml-1 border-status-warn/50 text-status-warn">supports</span>}
                </div>
                <div className="truncate text-xs text-fg-muted">
                  {i.why ?? f?.path}
                  {f?.size && ` · ${f.size.map((v) => Math.round(v)).join("×")} mm`}
                </div>
              </div>
              {edit ? (
                <select className="input input-sm w-auto text-xs" value={i.role} onChange={(e) => edit.role(i.fileId, e.target.value as Role)} aria-label="Colour role">
                  {ROLES.map(([r, label]) => (
                    <option key={r} value={r}>
                      {label}
                    </option>
                  ))}
                </select>
              ) : (
                <RoleSwatch role={i.role} colours={colours} filaments={filaments} />
              )}
              {edit && (
                <button className="px-1 text-fg-muted hover:text-status-bad" onClick={() => edit.remove(i.fileId)} aria-label={`Remove ${i.title}`}>
                  ×
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Hardware({ hardware }: { hardware: { item: string; qty: number }[] }) {
  if (!hardware.length) return null;
  return (
    <div className="text-sm">
      <span className="label mr-2">Hardware</span>
      {hardware.map((h) => `${h.qty} × ${h.item}`).join(" · ")}
    </div>
  );
}

export function Checks({ checks, onDone }: { checks: string[]; onDone?: (i: number) => void }) {
  if (!checks.length) return null;
  return (
    <div className="space-y-1 rounded-xl border border-status-warn/40 bg-status-warn/10 p-2 text-sm">
      <div className="font-semibold">Worth checking (the manuals don't settle these)</div>
      <ul className="space-y-1">
        {checks.map((c, i) => (
          <li key={i} className="flex gap-2">
            <span className="flex-1">{c}</span>
            {onDone && (
              <button className="btn-quiet btn-sm shrink-0" onClick={() => onDone(i)}>
                Checked
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ColoursCard({ lib }: { lib: LibraryData }) {
  const filaments = useFilaments();
  const qc = useQueryClient();
  const toast = useToast();
  const save = useMutation({
    mutationFn: (c: Record<Role, string>) => api(`/api/libraries/${lib.slug}/colours`, { method: "PUT", json: c }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["library", lib.slug] }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return (
    <section className="card space-y-2 p-4 text-sm">
      <h2 className="text-base font-semibold">Kit colours</h2>
      <p className="text-fg-muted">Each kit part has a colour role; printing a kit uses these filaments (PLA Basic; a PETG HF project takes the same colour in PETG HF). The defaults are the designer's.</p>
      <div className="grid gap-2 sm:grid-cols-3">
        {ROLES.map(([role, label]) => (
          <label key={role} className="space-y-1">
            <span className="label">{label}</span>
            <select className="input input-sm" value={lib.colours[role]} onChange={(e) => save.mutate({ ...lib.colours, [role]: e.target.value })}>
              {(filaments.data ?? []).map((f) => (
                <option key={f.code} value={f.code}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
    </section>
  );
}

/** One saved kit, to read or (for its maker and the library's owner) edit. */
export function KitPage() {
  const { confirm } = useAsk();
  const { slug, id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const filaments = useFilaments();
  const lib = useQuery({ queryKey: ["library", slug], queryFn: () => api<LibraryData>(`/api/libraries/${slug}`), staleTime: 60_000 });
  const kit = useQuery({ queryKey: ["kit", slug, id], queryFn: () => api<Kit>(`/api/libraries/${slug}/kits/${id}`) });
  const [draft, setDraft] = useState<Kit | null>(null);
  const [adding, setAdding] = useState("");
  useEffect(() => setDraft(kit.data ?? null), [kit.data]);
  const files = useMemo(() => new Map((lib.data?.files ?? []).map((f) => [f.id, f])), [lib.data]);
  const save = useMutation({
    mutationFn: (k: Kit) =>
      api(`/api/libraries/${slug}/kits/${id}`, { method: "PUT", json: { name: k.name, notes: k.notes, checks: k.checks, items: k.items.map(({ fileId, qty, role }) => ({ fileId, qty, role })), hardware: k.hardware } }),
    onSuccess: () => {
      toast({ text: "Kit saved", tone: "good" });
      void qc.invalidateQueries({ queryKey: ["kit", slug, id] });
      void qc.invalidateQueries({ queryKey: ["kits", slug] });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const remove = useMutation({
    mutationFn: () => api(`/api/libraries/${slug}/kits/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["kits", slug] });
      nav(`/library/${slug}?tab=kits`);
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (!lib.data || !draft) return <Loading q={[lib, kit]} what="this kit" />;
  const canEdit = draft.mine || lib.data.mine;
  const dirty = JSON.stringify(draft) !== JSON.stringify(kit.data);
  const patchItems = (f: (items: Kit["items"]) => Kit["items"]) => setDraft({ ...draft, items: f(draft.items) });
  const matches = adding.trim().length >= 2 ? lib.data.files.filter((f) => f.type === "stl" && !draft.items.some((i) => i.fileId === f.id) && `${f.title} ${f.path}`.toLowerCase().includes(adding.toLowerCase())).slice(0, 8) : [];
  return (
    <div className="max-w-3xl space-y-4 pb-16">
      <Link to={`/library/${slug}?tab=${draft.recipe === "gridfinity-plan" ? "plan" : "kits"}`} className="text-sm text-accent-teal">
        ← {lib.data.name} {draft.recipe === "gridfinity-plan" ? "grid planner" : "kits"}
      </Link>
      <div className="flex flex-wrap items-center gap-2">
        {canEdit ? (
          <input className="input min-w-0 flex-1 text-2xl font-semibold" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} aria-label="Kit name" maxLength={120} />
        ) : (
          <h1 className="flex-1 title">{draft.name}</h1>
        )}
        <a className="btn-ghost" href={`/api/libraries/${slug}/zip?ids=${draft.items.map((i) => i.fileId).join(",")}&name=${encodeURIComponent(draft.name)}`} download>
          Download files ({mb(draft.items.reduce((a, i) => a + i.bytes, 0))})
        </a>
      </div>
      <p className="text-sm text-fg-muted">
        {MADE_BY[draft.recipe ?? ""] ?? "Put together by hand"}
        {!draft.mine && ` by ${draft.owner}`}.
      </p>
      {draft.recipe === "gridfinity-plan" && draft.options && (
        <div className="card flex flex-wrap items-end gap-4 p-3">
          <PlanMap plan={draft.options as unknown as GridPlan} titles={new Map(draft.items.map((i) => [i.fileId, i.title]))} />
          {canEdit && (
            <Link className="btn-ghost" to={`/library/${slug}?tab=plan&kit=${draft.id}`}>
              Lay it out again
            </Link>
          )}
        </div>
      )}
      <PrintKit slug={slug!} kit={draft} dirty={dirty} ownLibrary={!!lib.data?.mine} />
      <Checks checks={draft.checks} onDone={canEdit ? (i) => setDraft({ ...draft, checks: draft.checks.filter((_, k) => k !== i) }) : undefined} />
      <ItemList
        slug={slug!}
        items={draft.items}
        files={files}
        colours={lib.data.colours}
        filaments={filaments.data ?? []}
        edit={
          canEdit
            ? {
                qty: (fid, n) => patchItems((its) => its.map((i) => (i.fileId === fid ? { ...i, qty: n } : i))),
                role: (fid, role) => patchItems((its) => its.map((i) => (i.fileId === fid ? { ...i, role } : i))),
                remove: (fid) => patchItems((its) => its.filter((i) => i.fileId !== fid)),
              }
            : undefined
        }
      />
      {canEdit && (
        <div className="space-y-1">
          <input className="input input-sm" placeholder="Add a file: type part of its name" value={adding} onChange={(e) => setAdding(e.target.value)} />
          {matches.length > 0 && (
            <ul className="divide-y divide-edge rounded-xl border border-edge text-sm">
              {matches.map((f) => (
                <li key={f.id}>
                  <button
                    className="flex w-full items-center gap-2 px-2 py-1 text-left hover:bg-surface-sunken"
                    onClick={() => (patchItems((its) => [...its, { fileId: f.id, title: f.title, path: f.path, qty: 1, role: "body", supports: f.supports, size: f.size, bytes: f.bytes }]), setAdding(""))}
                  >
                    <Thumb slug={slug!} id={f.id} size={32} />
                    <span className="flex-1 truncate">{f.title}</span>
                    <span className="truncate text-xs text-fg-muted">{f.path.split("/").slice(0, -1).join(" › ")}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <section className="space-y-1 text-sm">
        <h2 className="label">Hardware per container</h2>
        {draft.hardware.map((h, i) => (
          <div key={i} className="flex items-center gap-2">
            {canEdit ? (
              <>
                <input className="input input-sm w-20 tabular" type="number" min={1} value={h.qty} onChange={(e) => setDraft({ ...draft, hardware: draft.hardware.map((x, k) => (k === i ? { ...x, qty: Math.max(1, Number(e.target.value)) } : x)) })} aria-label={`How many ${h.item}`} />
                <input className="input input-sm" value={h.item} onChange={(e) => setDraft({ ...draft, hardware: draft.hardware.map((x, k) => (k === i ? { ...x, item: e.target.value } : x)) })} aria-label="Hardware item" />
                <button className="px-1 text-fg-muted hover:text-status-bad" onClick={() => setDraft({ ...draft, hardware: draft.hardware.filter((_, k) => k !== i) })} aria-label={`Remove ${h.item}`}>
                  ×
                </button>
              </>
            ) : (
              <span>
                {h.qty} × {h.item}
              </span>
            )}
          </div>
        ))}
        {canEdit && (
          <button className="btn-quiet btn-sm" onClick={() => setDraft({ ...draft, hardware: [...draft.hardware, { item: "M4 × 14 mm bolt", qty: 1 }] })}>
            + Hardware
          </button>
        )}
      </section>
      <label className="block space-y-1 text-sm">
        <span className="label">Notes</span>
        {canEdit ? <textarea className="input min-h-[80px] py-2" value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} /> : <p>{draft.notes || "—"}</p>}
      </label>
      {canEdit && (
        <div className="flex gap-2">
          <button className="btn-bad" onClick={async () => (await confirm({ title: `Delete ${draft.name}?`, body: "Projects it was added to keep their pieces. This can't be undone.", action: "Delete kit", bad: true })) && remove.mutate()}>
            Delete kit
          </button>
          <span className="flex-1" />
          <button className="btn-ghost" disabled={!dirty} onClick={() => setDraft(kit.data!)}>
            Undo changes
          </button>
          <button className="btn-primary" disabled={!dirty || save.isPending || !draft.name.trim() || draft.items.length === 0} onClick={() => save.mutate(draft)}>
            Save
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Print N of this kit into a project (PARSEC-T-10.3): one board section per container, parts kept as modelled with
 * supports where needed, in the kit's colours, then the queue re-plans. The project has to use this library.
 */
/**
 * Add N of this kit to a project as a group (PARSEC-T-10.6): an existing one, or a new one made here with the library
 * attached. Groups wait until they're started, so a project can hold every preset you plan and print them in turn.
 */
function PrintKit({ slug, kit, dirty, ownLibrary }: { slug: string; kit: Kit; dirty: boolean; ownLibrary: boolean }) {
  const toast = useToast();
  const qc = useQueryClient();
  const nav = useNavigate();
  const projects = useQuery({ queryKey: ["projects", true], queryFn: () => api<ProjectListItem[]>("/api/projects") });
  const mine = (projects.data ?? []).filter((p) => (p.role === "owner" || p.role === "edit") && p.kind !== "falcon");
  // Usable: the library is attached, or you own both (it's attached on the way).
  const usable = (p: ProjectListItem) => p.libraries.includes(slug) || (ownLibrary && p.role === "owner");
  const [target, setTarget] = useState("");
  const [newName, setNewName] = useState("");
  const [count, setCount] = useState(1);
  const fresh = target === "+new" || (target === "" && ownLibrary && !mine.some(usable));
  const chosen = fresh ? undefined : (mine.find((p) => p.slug === target) ?? mine.find((p) => p.libraries.includes(slug)) ?? mine.find(usable));
  const add = useMutation({
    mutationFn: (start: boolean) =>
      fresh
        ? api<{ project: { slug: string; name: string }; sections: number }>(`/api/libraries/${slug}/kits/${kit.id}/new-project`, { method: "POST", json: { name: newName.trim(), count, start } })
        : api<{ sections: number }>(`/api/p/${chosen!.slug}/kits/print`, { method: "POST", json: { library: slug, kitId: kit.id, count, start } }).then((r) => ({ ...r, project: chosen! })),
    onSuccess: (r, start) => {
      toast({ text: `${count} × ${kit.name} added to ${r.project.name}${start ? " and queued" : ", waiting to start"}`, tone: "good" });
      void qc.invalidateQueries();
      nav(`/p/${r.project.slug}/steps`);
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  // Arriving from "Save and add to a project".
  useEffect(() => {
    if (projects.data && window.location.hash === "#print") document.getElementById("print")?.scrollIntoView({ behavior: "smooth" });
  }, [projects.data]);
  if (!projects.data) return null;
  const ready = !dirty && !add.isPending && (fresh ? newName.trim().length > 0 : !!chosen && usable(chosen));
  return (
    <section id="print" className="card scroll-mt-20 space-y-2 p-4 text-sm">
      <h2 className="text-base font-semibold">Add to a project</h2>
      {mine.length === 0 && !ownLibrary ? (
        <p className="text-fg-muted">Kits go into a project of their own, with this library attached. Ask the library's owner to attach it to one of your projects.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <input className="input input-sm w-20 tabular" type="number" min={1} max={50} value={count} onChange={(e) => setCount(Math.max(1, Math.min(50, Number(e.target.value))))} aria-label="How many containers" />
            <span>× this kit into</span>
            <select className="input input-sm w-auto min-w-0 flex-1" value={fresh ? "+new" : (chosen?.slug ?? "")} onChange={(e) => setTarget(e.target.value)} aria-label="Project">
              {mine.map((p) => (
                <option key={p.slug} value={p.slug} disabled={!usable(p)}>
                  {p.name}
                  {usable(p) ? "" : " (library not attached)"}
                </option>
              ))}
              {ownLibrary && <option value="+new">A new project…</option>}
            </select>
          </div>
          {fresh && <input className="input input-sm" placeholder="New project's name, e.g. Print office storage" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={80} autoFocus aria-label="New project's name" />}
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary btn-sm" disabled={!ready} onClick={() => add.mutate(true)}>
              {add.isPending ? "Adding…" : "Add and start printing"}
            </button>
            <button className="btn-ghost btn-sm" disabled={!ready} onClick={() => add.mutate(false)}>
              Add, start later
            </button>
          </div>
          {dirty && <p className="text-xs text-status-warn">Save your changes first: the project gets the saved kit.</p>}
          <p className="text-xs text-fg-muted">
            It becomes a group in the project: {count} container{count === 1 ? "" : "s"}, {kit.items.reduce((a, i) => a + i.qty, 0) * count} pieces, each container a section on the Steps board.
            Started groups print in the order you start them, never sharing a plate; the rest wait.
            {kit.hardware.length > 0 && ` Hardware: ${kit.hardware.map((h) => `${h.qty * count} × ${h.item}`).join(", ")}.`}
          </p>
        </>
      )}
    </section>
  );
}
