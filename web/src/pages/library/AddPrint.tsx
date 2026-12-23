import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { Loading, PartThumb, Spinner } from "../../components/bits.tsx";
import { Dialog, DialogActions, Field } from "../../components/dialog.tsx";
import { FileDrop, PickFiles } from "../../components/FileDrop.tsx";
import { Icon, type IconName } from "../../components/icons.tsx";
import { PageHead, SearchField } from "../../components/ui.tsx";
import { api, type CommonItem, type Part, type ProjectListItem } from "../../lib/api.ts";
import { BRAND } from "../../lib/brand.ts";
import { useCommonActions } from "../../lib/common.ts";
import { mb, useLibraries } from "../../lib/library.ts";
import type { PartsReport } from "../../lib/plates.ts";
import { useSession } from "../../lib/session.tsx";
import { useToast } from "../../lib/toast.tsx";
import type { PickedFile } from "../../lib/upload.ts";

const nameOf = (file: string) => file.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());

/** Something to print again (PARSEC-T-44.1): one thing, in as many files as it comes in. Nothing's sent until it's added. */
export function AddPrint() {
  const { can, hosted } = useSession();
  const nav = useNavigate();
  const toast = useToast();
  const a = useCommonActions();
  const libs = useLibraries();
  const [files, setFiles] = useState<File[]>([]);
  const [typed, setTyped] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<"set" | "piece" | null>(null);
  if (!can("common.print")) return <Navigate to="/library" replace />;
  const grid = libs.data?.find((l) => l.profile === "gridfinity" && l.mine);
  const take = (picked: PickedFile[]) => {
    const good = picked.map((p) => p.file).filter((f) => /\.(stl|3mf|zip)$/i.test(f.name));
    if (!good.length) return toast({ text: "There's no 3MF, STL or zip in that.", tone: "bad" });
    setFiles((was) => [...was, ...good.filter((f) => !was.some((w) => w.name === f.name && w.size === f.size))]);
  };
  const name = typed ?? (files[0] ? nameOf(files[0].name) : "");
  const add = async () => {
    try {
      setBusy(files[0].name);
      const item = await a.add.mutateAsync(files[0]);
      if (name.trim() && name.trim() !== item.title) await a.rename.mutateAsync({ id: item.id, title: name.trim() });
      for (const f of files.slice(1)) {
        setBusy(f.name);
        // One that can't be read doesn't undo the rest: the toast says which.
        await a.addFile.mutateAsync({ id: item.id, f }).catch(() => {});
      }
      nav(`/library?print=${item.id}`);
    } catch {
      // It's said why already; the files are still here to try again.
      setBusy(null);
    }
  };
  const way = (icon: IconName, title: string, sub: string, onClick: () => void) => (
    <button key={title} type="button" className="card flex items-center gap-4 px-5 py-4 text-left hover:bg-surface-control" onClick={onClick}>
      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-surface-control">
        <Icon name={icon} className="h-5 w-5 text-fg-secondary" />
      </span>
      <span className="min-w-0">
        <span className="block text-[15px] font-semibold">{title}</span>
        <span className="block text-[13px] text-fg-secondary">{sub}</span>
      </span>
    </button>
  );
  return (
    <div className="space-y-5">
      <PageHead back={{ to: "/library", label: "Library" }} title="Add a print" sub="Something you'll want again. It's one button to print from then on.">
        {files.length > 0 && (
          <>
            <button type="button" className="btn-ghost" disabled={!!busy} onClick={() => (setFiles([]), setTyped(null))}>
              Throw away
            </button>
            <button type="button" className="btn-primary" disabled={!!busy || !name.trim()} onClick={() => void add()}>
              <Icon name="plus" className="h-4 w-4" />
              {busy ? "Adding…" : "Add it"}
            </button>
          </>
        )}
      </PageHead>
      {files.length ? (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <section className="card space-y-4 px-6 py-5">
            <Field label="What it's called">
              <input className="input" value={name} maxLength={120} autoFocus onChange={(e) => setTyped(e.target.value)} />
            </Field>
            <p className="text-sm text-fg-secondary">It's sliced in PLA and in PETG HF after you add it, so you'll see how long it takes, what it weighs and which printers it fits.</p>
          </section>
          <section className="card px-6 pb-4 pt-5" aria-label="Its files">
            <div className="mb-1 flex items-center justify-between gap-3">
              <h2 className="section">{files.length === 1 ? "1 file" : `${files.length} files`}</h2>
              <PickFiles className="btn-quiet btn-sm -mr-2 !text-fg" disabled={!!busy} onFiles={take}>
                Add another file
              </PickFiles>
            </div>
            <ul className="divide-y divide-edge">
              {files.map((f) => (
                <li key={f.name + f.size} className="flex items-center gap-3 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{f.name}</span>
                    <span className="block text-[13px] text-fg-secondary">{busy === f.name ? "Reading it…" : mb(f.size)}</span>
                  </span>
                  {busy === f.name ? (
                    <Spinner inline />
                  ) : (
                    <button type="button" className="btn-quiet btn-sm !text-fg" disabled={!!busy} onClick={() => setFiles(files.filter((x) => x !== f))}>
                      Leave it out
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </div>
      ) : (
        <>
          <FileDrop title="Drop a 3MF or an STL here" onFiles={take}>
            One thing can be more than one file, like a tray and its lid. A zip works too.
          </FileDrop>
          <section className="space-y-3" aria-label="Or add">
            <h2 className="section">Or add</h2>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {way("projects", "A piece from a project", "Something you've already printed", () => setAsking("piece"))}
              {grid && can("library.edit") && way("grid", "Inserts for a drawer", "Trays that sit on the squares", () => nav(`/library/${grid.slug}/inserts`))}
              {!hosted && way("library", "A whole model set", "Put on the server, not through here", () => setAsking("set"))}
            </div>
          </section>
        </>
      )}
      {asking === "piece" && <Piece onClose={() => setAsking(null)} />}
      {asking === "set" && (
        <Dialog title="Add a whole model set" onClose={() => setAsking(null)}>
          <p className="text-sm text-fg-secondary">A set can be thousands of files, so it's copied to the server instead of sent through the page. Whoever runs {BRAND.name} puts its folder in the library folder there and adds it with two commands:</p>
          <pre className="overflow-x-auto rounded-xl bg-surface-sunken px-4 py-3 text-[13px]">
            {"parsec library add <short name> <folder> <kind> <name>\nparsec library index <short name>"}
          </pre>
          <p className="text-sm text-fg-secondary">Only people on a project that uses the set can see its files.</p>
          <DialogActions>
            <button type="button" className="btn-ghost" onClick={() => setAsking(null)}>
              Close
            </button>
          </DialogActions>
        </Dialog>
      )}
    </div>
  );
}

/** Picks one of a project's pieces; its file is copied, at the size it prints there. */
function Piece({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const projects = useQuery({ queryKey: ["projects", true], queryFn: () => api<ProjectListItem[]>("/api/projects") });
  const mine = (projects.data ?? []).filter((p) => (p.role === "owner" || p.role === "edit") && p.kind !== "falcon" && p.parts > 0);
  const [slug, setSlug] = useState("");
  const [find, setFind] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const from = slug || mine[0]?.slug || "";
  const parts = useQuery({ queryKey: [`/api/p/${from}`, "parts"], queryFn: () => api<PartsReport>(`/api/p/${from}/parts`), enabled: !!from });
  const want = find.trim().toLowerCase();
  const list = (parts.data?.parts ?? []).filter((p) => p.name.toLowerCase().includes(want));
  const take = async (p: Part) => {
    setBusy(p.elem);
    try {
      const r = await api<Pick<CommonItem, "id">>(`/api/p/${from}/parts/${encodeURIComponent(p.elem)}/common`, { method: "POST", json: {} });
      toast({ text: `${p.name} is in Print again now`, tone: "good" });
      nav(`/library?print=${r.id}`);
    } catch (e) {
      toast({ text: (e as Error).message, tone: "bad" });
      setBusy(null);
    }
  };
  return (
    <Dialog title="Add a piece from a project" busy={!!busy} onClose={onClose}>
      {!projects.data ? (
        <Loading q={projects} what="your projects" inline />
      ) : !mine.length ? (
        <p className="text-sm text-fg-secondary">None of your projects has pieces to take yet.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2.5">
            <select className="input input-sm min-w-0 flex-1 basis-40" aria-label="Project" value={from} onChange={(e) => (setSlug(e.target.value), setFind(""))}>
              {mine.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.name}
                </option>
              ))}
            </select>
            <SearchField className="min-w-0 flex-1 basis-40" value={find} onChange={setFind} placeholder="Find a piece" />
          </div>
          <ul className="-mx-2 max-h-[46vh] overflow-y-auto">
            {parts.isPending && <Spinner inline />}
            {list.slice(0, 60).map((p) => (
              <li key={p.elem}>
                <button type="button" disabled={!!busy} className="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left hover:bg-surface-control" onClick={() => void take(p)}>
                  <PartThumb elem={p.elem} name="" size={44} base={`/api/p/${from}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{p.name}</span>
                    <span className="block text-[13px] text-fg-secondary tabular">{p.size.map((v) => Math.round(v)).join(" × ")} mm</span>
                  </span>
                  {busy === p.elem ? <Spinner inline /> : <Icon name="plus" className="mr-1 h-4 w-4 text-fg-muted" />}
                </button>
              </li>
            ))}
            {parts.data && !list.length && <li className="px-2 py-3 text-sm text-fg-secondary">No piece called that.</li>}
          </ul>
          {list.length > 60 && <p className="text-[13px] text-fg-secondary">{list.length - 60} more: type part of its name.</p>}
        </>
      )}
    </Dialog>
  );
}
