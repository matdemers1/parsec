import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { ModelDialog } from "../components/ModelView.tsx";
import { api, ApiError } from "../lib/api.ts";
import { useToast } from "../lib/toast.tsx";
import { Num } from "./Gridfinity.tsx";
import { mb, type LibFile, type LibraryData } from "./Library.tsx";
import { BRAND } from "../lib/brand.ts";

/**
 * Gridfinity add-ons (PARSEC-T-11.6): trays and inserts someone else designed, uploaded beside the generated bins.
 * Parsec reads each object's footprint from the feet under it; the planner can then place it like a bin.
 */

export interface Shape {
  w: number | null;
  d: number | null;
  feet: number;
  flipped: boolean;
  height: number;
  units: number;
  how: string;
}

/** An add-on's footprint from its folder (Custom/5x4/…), or null where it has none. */
export const addonCells = (f: Pick<LibFile, "path">): [number, number] | null => {
  const m = /^Custom\/(\d+)x(\d+)\//.exec(f.path);
  return m ? [Number(m[1]), Number(m[2])] : null;
};
export const isAddon = (f: Pick<LibFile, "path">) => f.path.startsWith("Custom/");

/** One upload: the raw file as the body, as the API takes it. */
async function upload(slug: string, file: File, source: string) {
  const q = new URLSearchParams({ name: file.name, ...(source.trim() ? { source: source.trim() } : {}) });
  const res = await fetch(`/api/libraries/${slug}/addons?${q}`, { method: "POST", credentials: "same-origin", body: file });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (body as { error?: string }).error ?? res.statusText, res.headers.get("x-request-id") ?? undefined);
  return body as { files: (LibFile & { shape: Shape })[]; notes: string[] };
}

export function Addons({ lib }: { lib: LibraryData }) {
  const qc = useQueryClient();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [last, setLast] = useState<{ files: (LibFile & { shape: Shape })[]; notes: string[] } | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [view, setView] = useState<LibFile | null>(null);
  const addons = lib.files.filter(isAddon).sort((a, b) => a.title.localeCompare(b.title));

  const send = async (files: FileList | null) => {
    if (!files?.length) return;
    const out: NonNullable<typeof last> = { files: [], notes: [] };
    for (const f of [...files]) {
      setBusy(`Reading ${f.name}…`);
      try {
        const r = await upload(lib.slug, f, source);
        out.files.push(...r.files);
        out.notes.push(...r.notes);
      } catch (e) {
        out.notes.push(`${f.name}: ${(e as Error).message}`);
      }
    }
    setBusy(null);
    setLast(out);
    if (input.current) input.current.value = "";
    void qc.invalidateQueries({ queryKey: ["library", lib.slug] });
    if (out.files.length) toast({ text: `${out.files.length} add-on${out.files.length === 1 ? "" : "s"} added`, tone: "good" });
  };

  return (
    <section className="card space-y-3 p-4">
      <div>
        <h2 className="text-base font-semibold">Add-ons</h2>
        <p className="text-xs text-muted">
          Trays and inserts other people designed for Gridfinity. Upload the .3mf or .stl (or a .zip of them): {BRAND.name} finds the feet under each one to work out how many cells it covers, and the grid planner can then place it like a bin.
        </p>
      </div>
      {lib.mine && (
        <div className="flex flex-wrap items-center gap-2">
          <input ref={input} type="file" accept=".stl,.3mf,.zip" multiple className="hidden" onChange={(e) => void send(e.target.files)} />
          <button className="btn-primary py-1" disabled={!!busy} onClick={() => input.current?.click()}>
            {busy ?? "Upload add-ons"}
          </button>
          <input className="input min-w-0 flex-1 py-1 text-sm" value={source} onChange={(e) => setSource(e.target.value)} placeholder="Where it's from (optional): a link or the designer" aria-label="Where it's from" maxLength={300} />
        </div>
      )}
      {last && (
        <div className="space-y-1 rounded-xl border border-ginger/50 bg-ginger/5 p-2 text-sm">
          {last.files.map((f) => (
            <p key={f.id}>
              <b>{f.title}</b>: {f.shape.w ? `${f.shape.w}×${f.shape.d} cells` : "no footprint"}, {f.shape.height.toFixed(1)} mm tall. <span className="text-muted">{f.shape.how}.</span>
              {!f.shape.w && " Give it one below if it does sit on the grid."}
            </p>
          ))}
          {last.notes.map((n) => (
            <p key={n} className="text-bad">
              {n}
            </p>
          ))}
        </div>
      )}
      {addons.length === 0 ? (
        <p className="text-sm text-muted">None yet.</p>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line">
          {addons.map((f) => (
            <AddonRow key={f.id} lib={lib} f={f} editing={editing === f.id} edit={(on) => setEditing(on ? f.id : null)} onView={() => setView(f)} />
          ))}
        </ul>
      )}
      {view && <ModelDialog slug={lib.slug} file={view} onClose={() => setView(null)} />}
    </section>
  );
}

function AddonRow({ lib, f, editing, edit, onView }: { lib: LibraryData; f: LibFile; editing: boolean; edit: (on: boolean) => void; onView: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const cells = addonCells(f);
  const [title, setTitle] = useState(f.title);
  const [grid, setGrid] = useState<[number, number] | null>(cells);
  const [source, setSource] = useState(f.source ?? "");
  const done = () => void qc.invalidateQueries({ queryKey: ["library", lib.slug] });
  const save = useMutation({
    mutationFn: () => api(`/api/libraries/${lib.slug}/addons/${f.id}`, { method: "PATCH", json: { title, w: grid?.[0] ?? null, d: grid?.[1] ?? null, source } }),
    onSuccess: () => (edit(false), done()),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const remove = useMutation({
    mutationFn: () => api(`/api/libraries/${lib.slug}/addons/${f.id}`, { method: "DELETE" }),
    onSuccess: done,
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const h = f.size?.[2] ?? 0;
  return (
    <li className="space-y-2 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={onView} className="shrink-0 rounded-lg hover:ring-2 hover:ring-ginger/40" aria-label={`See ${f.title} in 3D`}>
          <img src={`/api/libraries/${lib.slug}/files/${f.id}/thumb.png`} alt="" width={56} height={56} className="rounded-lg bg-bg2" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{f.title}</div>
          <div className="text-xs text-muted tabular">
            {cells ? `${cells[0]}×${cells[1]} cells` : <span className="text-bad">no footprint: the planner can't place it</span>} · {h.toFixed(1)} mm tall ({(h / 7).toFixed(1)} units) · {mb(f.bytes)}
          </div>
          {f.source && <div className="truncate text-xs text-muted">{f.source}</div>}
        </div>
        <a className="btn-ghost min-h-[36px] py-1" href={`/api/libraries/${lib.slug}/files/${f.id}/raw`} download>
          Download
        </a>
        {lib.mine && !editing && (
          <button className="btn-ghost min-h-[36px] py-1" onClick={() => (setTitle(f.title), setGrid(cells), setSource(f.source ?? ""), edit(true))}>
            Edit
          </button>
        )}
      </div>
      {editing && (
        <div className="space-y-2 rounded-xl border border-line bg-bg2 p-2">
          <input className="input py-1 font-semibold" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Name" maxLength={80} />
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4" checked={!!grid} onChange={(e) => setGrid(e.target.checked ? (cells ?? [Math.max(1, Math.round(((f.size?.[0] ?? 42) + 0.5) / 42)), Math.max(1, Math.round(((f.size?.[1] ?? 42) + 0.5) / 42))]) : null)} />
              Sits on the grid
            </label>
            {grid && (
              <>
                <Num label="Across" value={grid[0]} onChange={(w) => setGrid([w, grid[1]])} min={1} max={12} suffix="cells" />
                <Num label="Front to back" value={grid[1]} onChange={(d) => setGrid([grid[0], d])} min={1} max={12} suffix="cells" />
              </>
            )}
          </div>
          <input className="input py-1 text-sm" value={source} onChange={(e) => setSource(e.target.value)} placeholder="Where it's from" aria-label="Where it's from" maxLength={500} />
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary py-1" disabled={save.isPending || !title.trim()} onClick={() => save.mutate()}>
              {save.isPending ? "Saving…" : "Save"}
            </button>
            <button className="btn-ghost py-1" onClick={() => edit(false)}>
              Cancel
            </button>
            <span className="flex-1" />
            <button className="btn-ghost py-1 text-bad" disabled={remove.isPending} onClick={() => confirm(`Take ${f.title} out of the library?`) && remove.mutate()}>
              Remove
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
