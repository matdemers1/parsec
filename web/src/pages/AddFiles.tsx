import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Empty, Loading } from "../components/bits.tsx";
import { Dialog, DialogActions, useAsk } from "../components/dialog.tsx";
import { FileDrop, FilesFailed, OTHER_WAY, OtherWay, PickFiles, ReadingCard } from "../components/FileDrop.tsx";
import { Icon } from "../components/icons.tsx";
import { PageHead } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { useDraft } from "../lib/draft.ts";
import { int } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import { useReadFiles } from "../lib/readFiles.ts";
import { daysUntil } from "../lib/road.ts";
import { useToast } from "../lib/toast.tsx";
import type { PickedFile } from "../lib/upload.ts";
import { Review } from "./review/Review.tsx";

/** More files for a project that's going (PARSEC-REQ-022, PARSEC-T-42.3): read, look over, add. */

const BackToProject = () => {
  const { info, to } = useProject();
  return (
    <Link to={to("/")} className="-mb-3 inline-flex items-center gap-1 text-sm text-fg-secondary hover:text-fg">
      <Icon name="left" className="h-4 w-4" />
      {info?.name}
    </Link>
  );
};

/** /p/<slug>/import */
export function AddFiles() {
  const { base, to, canEdit, isOwner, falcon, info } = useProject();
  const nav = useNavigate();
  const [list, setList] = useState(false);
  const read = useReadFiles(base, (id) => nav(to(`/import/${id}`)));
  const drafts = useQuery({ queryKey: [base, "imports"], queryFn: () => api<{ id: number; parts: number; createdAt: string }[]>(`${base}/imports`), enabled: canEdit && !falcon });
  const libs = useQuery({ queryKey: ["libraries"], queryFn: () => api<{ files: number }[]>("/api/libraries"), staleTime: 5 * 60_000 }).data ?? [];
  if (!info) return null;
  if (falcon || !canEdit)
    return (
      <div className="space-y-6">
        <BackToProject />
        <PageHead title={`Add files to ${info.name}`} sub={falcon ? "Its pieces come from the booklet's print order, which is kept on the server." : "Only people who can change this project can add files to it."} />
      </div>
    );
  const models = libs.reduce((a, l) => a + l.files, 0);
  return (
    <div className="space-y-6">
      <BackToProject />
      <PageHead title={`Add files to ${info.name}`} sub="Look them over first. Nothing changes until you add them." />
      <FilesFailed failed={read.failed} />
      {read.reading ? (
        <ReadingCard reading={read.reading} />
      ) : (
        <>
          <FileDrop title="Drop files or a folder here" onFiles={(f) => void read.start(f)}>
            A 3MF, STLs or a zip. A file called wall_x12.stl comes in as 12 walls, and each folder becomes a group.
          </FileDrop>
          {(drafts.data ?? []).length > 0 && (
            <section className="space-y-3">
              <h2 className="section">Read, but not added yet</h2>
              <ul className="space-y-2.5">
                {drafts.data!.map((d) => (
                  <Waiting key={d.id} draft={d} />
                ))}
              </ul>
            </section>
          )}
          <section className="space-y-3">
            <h2 className="section">Or add from</h2>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {models > 0 && (
                <li>
                  <Link to="/library" className={OTHER_WAY}>
                    <OtherWay icon="library" title="Your library" sub={`${int(models)} models`} />
                  </Link>
                </li>
              )}
              {isOwner && (
                <li>
                  <Link to={to("/settings#dropoffs")} className={OTHER_WAY}>
                    <OtherWay icon="link" title="A drop-off link" sub="Someone else sends you the files" />
                  </Link>
                </li>
              )}
              <li>
                <button className={OTHER_WAY} onClick={() => setList(true)}>
                  <OtherWay icon="list" title="A list" sub="A CSV with names, amounts, filament" />
                </button>
              </li>
            </ul>
          </section>
        </>
      )}
      {list && <ListWindow onClose={() => setList(false)} onFiles={(f) => (setList(false), void read.start(f))} />}
    </div>
  );
}

function Waiting({ draft: d }: { draft: { id: number; parts: number; createdAt: string } }) {
  const { base, to } = useProject();
  const { confirm } = useAsk();
  const qc = useQueryClient();
  const toast = useToast();
  const drop = useMutation({
    mutationFn: () => api(`${base}/imports/${d.id}/discard`, { method: "POST" }),
    onSettled: () => qc.invalidateQueries({ queryKey: [base, "imports"] }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const n = -daysUntil(d.createdAt);
  return (
    <li className="card flex flex-wrap items-center gap-x-4 gap-y-2 !rounded-2xl py-3 pl-5 pr-3">
      <div className="min-w-0 flex-1 basis-40">
        <div className="text-[15px] font-semibold">
          {int(d.parts)} {d.parts === 1 ? "kind" : "kinds"} of piece
        </div>
        <div className="text-[13px] text-fg-secondary">Read {n <= 0 ? "today" : n === 1 ? "yesterday" : new Date(d.createdAt).toLocaleDateString(undefined, { month: "long", day: "numeric" })}</div>
      </div>
      <button className="btn-quiet" disabled={drop.isPending} onClick={async () => (await confirm({ title: "Throw these files away?", body: "Nothing in them is in the project yet. To use them you'd add them again.", action: "Throw them away", cancel: "Keep them", bad: true })) && drop.mutate()}>
        Throw away
      </button>
      <Link className="btn-ghost" to={to(`/import/${d.id}`)}>
        Look them over
      </Link>
    </li>
  );
}

/** What a list can say, for people who keep one. */
function ListWindow({ onClose, onFiles }: { onClose: () => void; onFiles: (f: PickedFile[]) => void }) {
  const { info } = useProject();
  const rows = [
    ["file", "Which file the row is about. The only one it has to have.", "wall.stl"],
    ["qty", "How many", "12"],
    ["name", "What to call it", "Side wall"],
    ["section", "Which part of the project", "Frame"],
    ["filament", `A ${info?.materialName} color, by name or code`, "Black"],
    ["preset", "strength or standard", "strength"],
  ];
  return (
    <Dialog title="Files with a list" sub="A spreadsheet saved as CSV, with a row for each file. Pick it together with the files it's about." width="md" onClose={onClose}>
      <dl className="divide-y divide-edge text-sm">
        {rows.map(([col, what, eg]) => (
          <div key={col} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 py-2">
            <dt className="w-20 font-mono text-[13px] font-semibold">{col}</dt>
            <dd className="min-w-0 flex-1 basis-40 text-fg-secondary">{what}</dd>
            <dd className="font-mono text-[13px] text-fg-muted">{eg}</dd>
          </div>
        ))}
      </dl>
      <DialogActions>
        <button className="btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <PickFiles className="btn-primary" onFiles={onFiles}>
          Choose the list and its files
        </PickFiles>
      </DialogActions>
    </Dialog>
  );
}

/** /p/<slug>/import/<id> */
export function AddReview() {
  const id = Number(useParams().id);
  const { base, to, info, canEdit } = useProject();
  const { confirm } = useAsk();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useDraft(Number.isInteger(id) && canEdit ? id : null);
  const read = useReadFiles(base, (next) => nav(to(`/import/${next}`), { replace: true }));
  const onError = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const gone = () => {
    qc.removeQueries({ queryKey: [base, "import-plan", id] });
    qc.removeQueries({ queryKey: [base, "import", id] });
  };
  const add = useMutation({
    mutationFn: () => api<{ plates: number }>(`${base}/imports/${id}/commit`, { method: "POST" }),
    onSuccess: (r) => {
      toast({ text: `Added to ${info!.name}. ${int(r.plates)} ${r.plates === 1 ? "plate" : "plates"} to print now.`, tone: "good" });
      nav(to("/"), { replace: true });
      gone();
      void qc.invalidateQueries();
    },
    onError,
  });
  const drop = useMutation({
    mutationFn: () => api(`${base}/imports/${id}/discard`, { method: "POST" }),
    onSuccess: () => {
      nav(to("/import"), { replace: true });
      gone();
      void qc.invalidateQueries({ queryKey: [base, "imports"] });
    },
    onError,
  });
  if (!info) return null;
  if (!canEdit) return <p className="text-sm text-fg-secondary">Only people who can change this project can add files to it.</p>;
  if (add.isSuccess || drop.isSuccess) return null;
  if (!q.data) return <Loading q={q} what="these files" />;
  if (q.data.status !== "draft")
    return (
      <Empty title={q.data.status === "committed" ? "These files are in the project already" : "These files were thrown away"} action={<Link className="btn-ghost" to={to(q.data.status === "committed" ? "/parts" : "/import")}>{q.data.status === "committed" ? "See its pieces" : "Add files"}</Link>} />
    );
  if (read.reading)
    return (
      <div className="space-y-6">
        <BackToProject />
        <PageHead title={`Add files to ${info.name}`} />
        <ReadingCard reading={read.reading} />
      </div>
    );
  return (
    <Review
      key={id}
      importId={id}
      adding
      back={<BackToProject />}
      failed={read.failed}
      busy={add.isPending || drop.isPending}
      onThrowAway={async () => (await confirm({ title: "Throw these files away?", body: "Nothing in them is in the project yet. To use them you'd add them again.", action: "Throw them away", cancel: "Keep them", bad: true })) && drop.mutate()}
      onOtherFile={(f) => void read.start(f, id)}
      onDone={() => add.mutate()}
    />
  );
}
