import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { Loading, Spinner } from "../components/bits.tsx";
import { Dialog, DialogActions, Field, useAsk } from "../components/dialog.tsx";
import { FileDrop, FilesFailed, OTHER_WAY, OtherWay, ReadingCard } from "../components/FileDrop.tsx";
import { Icon } from "../components/icons.tsx";
import { MaterialPicker } from "../components/MaterialPicker.tsx";
import { BeingSetUp, SavedCopy } from "../components/setup.tsx";
import { PageHead } from "../components/ui.tsx";
import { api, type ProjectInfo } from "../lib/api.ts";
import { BRAND } from "../lib/brand.ts";
import { int } from "../lib/format.ts";
import { holdFiles, nameFromFiles, takeFiles } from "../lib/newProject.ts";
import { useProject } from "../lib/project.tsx";
import { useReadFiles } from "../lib/readFiles.ts";
import { useSession } from "../lib/session.tsx";
import { useToast } from "../lib/toast.tsx";
import type { PickedFile } from "../lib/upload.ts";
import { useWorkspace } from "../lib/workspace.ts";
import { Review } from "./review/Review.tsx";

/**
 * New project (PARSEC-T-6.7, PARSEC-T-42.2): drop the file, look over what's in it, create it. Dropping makes the
 * project straight away, hidden and named after the file, so nothing is lost to a reload; the review is where it gets
 * its real name, filament, printers and colours. Until it's created nothing prints and nobody else sees it.
 */

const SUB = "Nothing prints and nobody else sees it until you create it.";

const Back = ({ to, children }: { to: string; children: string }) => (
  <Link to={to} className="-mb-3 inline-flex items-center gap-1 text-sm text-fg-secondary hover:text-fg">
    <Icon name="left" className="h-4 w-4" />
    {children}
  </Link>
);

/** What the last project they made prints in: most people stay with one filament. */
function useUsualMaterial() {
  const ws = useWorkspace().data;
  const mine = [...(ws?.projects ?? []), ...(ws?.archived ?? [])].filter((p) => p.role === "owner").sort((a, b) => b.id - a.id);
  return mine[0]?.material ?? "pla-basic";
}

/** /projects/new */
export function NewProjectStart() {
  const nav = useNavigate();
  const toast = useToast();
  const { session, can } = useSession();
  const material = useUsualMaterial();
  const [empty, setEmpty] = useState(false);
  const libs = useQuery({ queryKey: ["libraries"], queryFn: () => api<{ slug: string; files: number; profile: string }[]>("/api/libraries"), staleTime: 5 * 60_000 }).data ?? [];
  const grid = libs.find((l) => l.profile === "gridfinity");
  const create = useMutation({
    mutationFn: (files: PickedFile[]) => api<{ slug: string }>("/api/projects", { method: "POST", json: { name: nameFromFiles(files.map((f) => f.path)), material, setup: true } }),
    onSuccess: (r) => nav(`/p/${r.slug}/setup`, { replace: true }),
    onError: (e) => {
      holdFiles([]);
      toast({ text: (e as Error).message, tone: "bad" });
    },
  });
  const begin = (files: PickedFile[]) => {
    if (!files.length) return toast({ text: "There's no 3MF, STL, zip or CSV in that.", tone: "bad" });
    holdFiles(files);
    create.mutate(files);
  };
  // Dropped on the projects list: straight in.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const held = takeFiles();
    if (held.length) begin(held);
  });
  if (session && !session.canCreateProjects) return <p className="text-sm text-fg-secondary">Your account can't create projects. Ask an admin to make you a Maker.</p>;
  if (create.isPending || create.isSuccess) return <Spinner />;
  const models = libs.reduce((a, l) => a + l.files, 0);
  return (
    <div className="space-y-6">
      <Back to="/projects">Projects</Back>
      <PageHead title="New project" sub={SUB} />
      <FileDrop title="Drop your Bambu Studio 3MF here" onFiles={begin}>
        Every piece comes in the way the designer laid it out, with its color and supports. STLs, a folder or a zip work too.
      </FileDrop>
      <BeingSetUp />
      <section className="space-y-3">
        <h2 className="section">Or start from</h2>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-4">
          {models > 0 && (
            <li>
              <Link to="/library" className={OTHER_WAY}>
                <OtherWay icon="library" title="Your library" sub={`${int(models)} models`} />
              </Link>
            </li>
          )}
          {grid && can("projects.create") && (
            <li>
              <Link to={`/library/${grid.slug}/plan`} className={OTHER_WAY}>
                <OtherWay icon="grid" title="A drawer organizer" sub="Measure and fill it" />
              </Link>
            </li>
          )}
          <li>
            <SavedCopy className={OTHER_WAY}>
              <OtherWay icon="swap" title={`Another ${BRAND.name}`} sub="A project copy, zipped" />
            </SavedCopy>
          </li>
          <li>
            <button className={OTHER_WAY} onClick={() => setEmpty(true)}>
              <OtherWay icon="plus" title="Nothing yet" sub="Add files later" />
            </button>
          </li>
        </ul>
      </section>
      {empty && <EmptyProject material={material} onClose={() => setEmpty(false)} />}
    </div>
  );
}

/** A project with nothing in it: just a name and a filament, on every printer they have. */
function EmptyProject({ material: usual, onClose }: { material: string; onClose: () => void }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState("");
  const [material, setMaterial] = useState(usual);
  const create = useMutation({
    mutationFn: () => api<{ slug: string }>("/api/projects", { method: "POST", json: { name: name.trim(), material } }),
    onSuccess: async (r) => {
      await Promise.all([qc.invalidateQueries({ queryKey: ["projects"] }), qc.invalidateQueries({ queryKey: ["workspace"] })]);
      nav(`/p/${r.slug}`);
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return (
    <Dialog title="A project with nothing in it yet" sub="Add files, or models from your library, whenever you have them. Its printers and the rest are in its settings." width="sm" busy={create.isPending} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), name.trim() && create.mutate())}>
        <Field label="Name">
          <input className="input" autoFocus maxLength={80} placeholder="Desk organizer" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Prints in">
          <MaterialPicker value={material} onChange={setMaterial} label="Filament" />
        </Field>
        <DialogActions>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={!name.trim() || create.isPending}>
            Create project
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/** /p/<slug>/setup: reading the file, then looking it over. */
export default function ProjectSetup() {
  const { base, info, isOwner, missing } = useProject();
  const { confirm } = useAsk();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const drafts = useQuery({ queryKey: [base, "imports"], queryFn: () => api<{ id: number }[]>(`${base}/imports`), enabled: !!info?.setup });
  const importId = drafts.data?.[0]?.id ?? null;
  const read = useReadFiles(base, () => undefined);
  const drop = useMutation({
    mutationFn: () => api(`${base}/setup`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["projects-setup"] });
      nav("/projects/new");
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const create = useMutation({
    mutationFn: () => api<{ slug: string; plates: number }>(`${base}/setup/finish`, { method: "POST", json: { importId } }),
    onSuccess: async (r) => {
      toast({ text: r.plates ? `${info!.name} is created, with ${int(r.plates)} ${r.plates === 1 ? "plate" : "plates"} to print.` : `${info!.name} is created. Nothing in it fits a printer yet.`, tone: "good" });
      // The draft is gone: asking for it again would only answer that. And this page mustn't read the project as one
      // still being set up.
      qc.removeQueries({ queryKey: [base, "import-plan", importId] });
      qc.removeQueries({ queryKey: [base, "import", importId] });
      qc.setQueryData<ProjectInfo>([base, "project"], (old) => (old ? { ...old, setup: false } : old));
      nav(`/p/${r.slug}`, { replace: true });
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== base });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  // The files dropped on the page before this one.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !info?.setup || !isOwner) return;
    started.current = true;
    const held = takeFiles();
    if (held.length) void read.start(held);
  });

  if (missing) return <p className="text-sm text-fg-secondary">There's no such project. It may have been thrown away.</p>;
  if (!info) return <Spinner />;
  if (create.isSuccess) return <Spinner />;
  // Created already, or an old link.
  if (!info.setup) return <Navigate to={`/p/${info.slug}`} replace />;
  if (!isOwner) return <p className="text-sm text-fg-secondary">Only the person setting {info.name} up can finish it.</p>;
  if (!drafts.data) return <Loading q={drafts} what="the file" />;

  const away = async () =>
    (await confirm({ title: `Throw ${info.name} away?`, body: "The project and the files you gave it are deleted. This can't be undone.", action: "Throw it away", cancel: "Keep it", bad: true })) && drop.mutate();
  if (read.reading || importId === null)
    return (
      <div className="space-y-6">
        <Back to="/projects">Projects</Back>
        <PageHead title={read.reading ? "New project" : info.name} sub={SUB}>
          <button className="btn-quiet" disabled={drop.isPending} onClick={away}>
            Throw away
          </button>
        </PageHead>
        <FilesFailed failed={read.failed} />
        {read.reading ? (
          <ReadingCard reading={read.reading} />
        ) : (
          <FileDrop title="Drop its files here" onFiles={(f) => void read.start(f)}>
            A Bambu Studio 3MF, STLs, a folder or a zip. If an upload was cut off, drop the same file again and it carries on where it stopped.
          </FileDrop>
        )}
      </div>
    );
  return (
    <Review
      importId={importId}
      back={<Back to="/projects/new">New project</Back>}
      failed={read.failed}
      busy={create.isPending || drop.isPending}
      onThrowAway={away}
      onOtherFile={(f) => void read.start(f, importId)}
      onDone={() => create.mutate()}
    />
  );
}
