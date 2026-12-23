import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Navigate, useParams } from "react-router-dom";
import { Loading } from "../../components/bits.tsx";
import { Dialog, DialogActions, Field, Menu, MenuItem, Switch, useAsk } from "../../components/dialog.tsx";
import { FileDrop, PickFiles } from "../../components/FileDrop.tsx";
import { Icon } from "../../components/icons.tsx";
import { PageHead, SettingRow, Stepper } from "../../components/ui.tsx";
import { api } from "../../lib/api.ts";
import { count, insertCells, inserts, rawOf, useLibrary, type LibFile, type LibraryData } from "../../lib/library.ts";
import type { PickedFile } from "../../lib/upload.ts";
import { useToast } from "../../lib/toast.tsx";
import { useSession } from "../../lib/session.tsx";
import { Thumb } from "./bits.tsx";
import { ModelWindow } from "./ModelWindow.tsx";

interface Shape {
  w: number | null;
  d: number | null;
  height: number;
  how: string;
}
type Added = LibFile & { shape: Shape };

/** Trays other people designed for a drawer's squares (PARSEC-T-44.4): the feet under each say how many it covers. */
export function Inserts() {
  const { slug } = useParams();
  const { can } = useSession();
  const lib = useLibrary(slug);
  if (!lib.data) return <Loading q={lib} what="your inserts" />;
  if (!lib.data.generated || !lib.data.mine || !can("library.edit")) return <Navigate to={`/library/${slug}`} replace />;
  return <Page lib={lib.data} />;
}

function Page({ lib }: { lib: LibraryData }) {
  const qc = useQueryClient();
  const { confirm } = useAsk();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<{ added: Added[]; bad: string[] } | null>(null);
  const [view, setView] = useState<LibFile | null>(null);
  const [editing, setEditing] = useState<LibFile | null>(null);
  const list = inserts(lib);
  const fresh = () => qc.invalidateQueries({ queryKey: ["library", lib.slug] });
  const send = async (picked: PickedFile[]) => {
    const out = { added: [] as Added[], bad: [] as string[] };
    for (const { file } of picked) {
      setBusy(file.name);
      try {
        const r = await api<{ files: Added[]; notes: string[] }>(`/api/libraries/${lib.slug}/addons?name=${encodeURIComponent(file.name)}`, { method: "POST", body: file });
        out.added.push(...r.files);
        out.bad.push(...r.notes);
      } catch (e) {
        out.bad.push(`${file.name}: ${(e as Error).message}`);
      }
    }
    setBusy(null);
    setNotes(out);
    void fresh();
    if (out.added.length) toast({ text: `${count(out.added.length, "insert")} added`, tone: "good" });
  };
  const remove = useMutation({ mutationFn: (id: number) => api(`/api/libraries/${lib.slug}/addons/${id}`, { method: "DELETE" }), onSuccess: () => (toast({ text: "Taken out", tone: "good" }), void fresh()), onError: (e) => toast({ text: (e as Error).message, tone: "bad" }) });
  return (
    <div className="space-y-5">
      <PageHead back={{ to: `/library/${lib.slug}`, label: lib.name }} title="Inserts" sub="Trays other people designed for a drawer's squares. They go in Plan a drawer beside your bins.">
        {list.length > 0 && (
          <PickFiles className="btn-primary" disabled={!!busy} onFiles={(f) => void send(f)}>
            <Icon name="plus" className="h-4 w-4" />
            {busy ? "Reading…" : "Add inserts"}
          </PickFiles>
        )}
      </PageHead>
      {busy && (
        <p className="text-sm text-fg-secondary" role="status">
          Reading {busy}…
        </p>
      )}
      {notes && (notes.bad.length > 0 || notes.added.some((f) => !f.shape.w)) && (
        <ul className="space-y-1 rounded-[18px] bg-status-warn/10 px-5 py-3 text-sm" aria-label="About the files you added">
          {notes.added.filter((f) => !f.shape.w).map((f) => (
            <li key={f.id}>
              <b>{f.title}</b> has no feet to go by. If it does sit on the squares, say how many it covers.{" "}
              <button type="button" className="link" onClick={() => setEditing(f)}>
                Set its size
              </button>
            </li>
          ))}
          {notes.bad.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      {!list.length && !busy ? (
        <FileDrop title="Drop inserts here" onFiles={(f) => void send(f)}>
          3MF or STL files, or a zip of them. The feet under each one show how many squares it covers.
        </FileDrop>
      ) : (
        <ul className="border-t border-edge pt-2">
          {list.map((f) => {
            const c = insertCells(f);
            return (
              <li key={f.id} className="flex items-center gap-3 rounded-[14px] px-2 py-1.5 hover:bg-surface-raised">
                <button type="button" className="flex min-w-0 flex-1 items-center gap-3.5 text-left" onClick={() => setView(f)}>
                  <Thumb slug={lib.slug} id={f.id} />
                  <span className="min-w-0 flex-1 lg:w-80 lg:flex-none">
                    <span className="block truncate text-[15px] font-semibold">{f.title}</span>
                    <span className="block truncate text-[13px] text-fg-secondary">{f.source || (lib.uses[f.id]?.length ? `In ${count(lib.uses[f.id].length, "kit")}` : "")}</span>
                  </span>
                  <span className={`hidden w-40 shrink-0 text-sm tabular sm:block ${c ? "" : "text-status-warn"}`}>{c ? `${c[0]} × ${c[1]} squares` : "No size in squares"}</span>
                  <span className="hidden min-w-0 flex-1 text-sm text-fg-secondary tabular lg:block">{Math.round(f.size?.[2] ?? 0)} mm tall</span>
                </button>
                <Menu label={`More for ${f.title}`} className="icon-btn" trigger={<Icon name="more" className="h-4 w-4" />}>
                  <MenuItem onClick={() => setEditing(f)}>Change</MenuItem>
                  <MenuItem href={rawOf(lib.slug, f.id)}>Download</MenuItem>
                  <MenuItem bad onClick={async () => (await confirm({ title: `Take ${f.title} out of the Library?`, body: "Kits can't use it any more. Pieces already in a project stay.", action: "Take it out", bad: true })) && remove.mutate(f.id)}>
                    Take it out
                  </MenuItem>
                </Menu>
              </li>
            );
          })}
        </ul>
      )}
      {view && <ModelWindow slug={lib.slug} f={view} printers={lib.printers} kits={lib.uses[view.id]} onClose={() => setView(null)} />}
      {editing && <Change lib={lib} f={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function Change({ lib, f, onClose }: { lib: LibraryData; f: LibFile; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [title, setTitle] = useState(f.title);
  const [source, setSource] = useState(f.source ?? "");
  const guess = (n: number) => Math.max(1, Math.min(12, Math.round(((f.size?.[n] ?? 42) + 0.5) / 42)));
  const [cells, setCells] = useState<[number, number] | null>(insertCells(f));
  const save = useMutation({
    mutationFn: () => api(`/api/libraries/${lib.slug}/addons/${f.id}`, { method: "PATCH", json: { title: title.trim(), w: cells?.[0] ?? null, d: cells?.[1] ?? null, source: source.trim() } }),
    onSuccess: () => (void qc.invalidateQueries({ queryKey: ["library", lib.slug] }), onClose()),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return (
    <Dialog title={f.title} label={`Change ${f.title}`} busy={save.isPending} onClose={onClose}>
      <Field label="Name">
        <input className="input" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <div className="divide-y divide-edge border-y border-edge">
        <SettingRow title="Sits on the squares" note="So Plan a drawer can place it">
          <Switch label="Sits on the squares" on={!!cells} onChange={(on) => setCells(on ? (insertCells(f) ?? [guess(0), guess(1)]) : null)} />
        </SettingRow>
        {cells && (
          <>
            <SettingRow title="Squares across">
              <Stepper value={cells[0]} min={1} max={12} label="squares across" onChange={(w) => setCells([w, cells[1]])} />
            </SettingRow>
            <SettingRow title="Front to back">
              <Stepper value={cells[1]} min={1} max={12} label="squares front to back" onChange={(d) => setCells([cells[0], d])} />
            </SettingRow>
          </>
        )}
      </div>
      <Field label="Where it's from" hint="A link, or who designed it">
        <input className="input" value={source} maxLength={500} onChange={(e) => setSource(e.target.value)} />
      </Field>
      <DialogActions>
        <button type="button" className="btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn-primary" disabled={save.isPending || !title.trim()} onClick={() => save.mutate()}>
          {save.isPending ? "Saving…" : "Save"}
        </button>
      </DialogActions>
    </Dialog>
  );
}
