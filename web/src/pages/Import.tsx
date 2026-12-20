import { ImportSteps } from "../components/ui.tsx";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type DragEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bar } from "../components/bits.tsx";
import { api } from "../lib/api.ts";
import { useProject } from "../lib/project.tsx";
import { useToast } from "../lib/toast.tsx";
import { filesFromDrop, filesFromInput, uploadFile, type PickedFile } from "../lib/upload.ts";

type Row = PickedFile & { sent: number; state: "waiting" | "sending" | "done" | "same" | "failed"; error?: string; stored?: string };

/** Bring in STLs (PARSEC-REQ-022): drop a folder or zip, watch it upload, then read it into a draft to review. */
export default function Import() {
  const { base, to, canEdit, falcon, info } = useProject();
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const folder = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const drafts = useQuery({ queryKey: [base, "imports"], queryFn: () => api<{ id: number; importer: string; parts: number; createdAt: string }[]>(`${base}/imports`), enabled: canEdit && !falcon });

  if (info && falcon) return <p className="text-sm text-fg-muted">The v1 build imports from its Print Order.md on the server.</p>;
  if (info && !canEdit) return <p className="text-sm text-fg-muted">Only the project's editors can import.</p>;

  const add = (picked: PickedFile[]) => {
    if (!picked.length) return toast({ text: "No .stl, .zip, .3mf or .csv files in that", tone: "bad" });
    setRows((r) => [...r, ...picked.filter((p) => !r.some((x) => x.path === p.path && x.file.size === p.file.size)).map((p) => ({ ...p, sent: 0, state: "waiting" as const }))]);
  };
  const patch = (path: string, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.path === path ? { ...r, ...p } : r)));

  async function send() {
    setBusy(true);
    const stored: string[] = [];
    // Three at a time: enough to fill the pipe without hashing everything at once.
    const queue = rows.filter((r) => r.state !== "done" && r.state !== "same");
    await Promise.all(
      Array.from({ length: 3 }, async () => {
        for (let r = queue.shift(); r; r = queue.shift()) {
          patch(r.path, { state: "sending", error: undefined });
          try {
            const res = await uploadFile(base, r, (sent) => patch(r!.path, { sent }));
            patch(r.path, { state: res.duplicate ? "same" : "done", stored: res.path, sent: r.file.size });
            stored.push(res.path);
          } catch (e) {
            patch(r.path, { state: "failed", error: (e as Error).message });
          }
        }
      }),
    );
    const all = [...rows.filter((r) => r.stored).map((r) => r.stored!), ...stored];
    setBusy(false);
    if (stored.length + rows.filter((r) => r.stored).length < rows.length) return toast({ text: "Some files didn't upload; send again to retry them", tone: "bad" });
    try {
      const d = await api<{ id: number }>(`${base}/imports`, { method: "POST", json: { paths: [...new Set(all)] } });
      void qc.invalidateQueries({ queryKey: [base] });
      nav(to(`/import/${d.id}`));
    } catch (e) {
      toast({ text: (e as Error).message, tone: "bad" });
    }
  }

  const total = rows.reduce((a, r) => a + r.file.size, 0);
  const sent = rows.reduce((a, r) => a + r.sent, 0);
  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    add(await filesFromDrop(e.dataTransfer));
  };
  return (
    <div className="max-w-3xl space-y-4">
      <ImportSteps step={1} />
      <h2 className="title-tab">Import parts</h2>
      <p className="text-sm text-fg-muted">
        Drop a folder of STLs, a zip, or a 3MF project. <code>wall_x12.stl</code> means 12 of <code>wall</code>; subfolders become sections; a CSV with
        columns like <code>file, qty, name, section, filament, preset</code> overrides any of that.
      </p>
      {(drafts.data ?? []).length > 0 && (
        <div className="card space-y-1 p-3 text-sm">
          <div className="label">Waiting for review</div>
          {drafts.data!.map((d) => (
            <Link key={d.id} to={to(`/import/${d.id}`)} className="block text-accent-teal">
              Import #{d.id}: {d.parts} parts ({d.importer}) →
            </Link>
          ))}
        </div>
      )}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={`card flex flex-col items-center gap-3 border-2 border-dashed p-8 text-center ${over ? "border-accent-teal bg-accent-teal/5" : ""}`}
      >
        <div className="text-base font-semibold">Drop a folder or files here</div>
        <div className="flex flex-wrap justify-center gap-2">
          <button className="btn-ghost" onClick={() => folder.current?.click()}>
            Choose a folder
          </button>
          <button className="btn-ghost" onClick={() => files.current?.click()}>
            Choose files
          </button>
        </div>
        <input ref={folder} type="file" className="hidden" multiple {...({ webkitdirectory: "" } as object)} onChange={(e) => e.target.files && add(filesFromInput(e.target.files))} />
        <input ref={files} type="file" className="hidden" multiple accept=".stl,.3mf,.zip,.csv" onChange={(e) => e.target.files && add(filesFromInput(e.target.files))} />
        <p className="text-xs text-fg-muted">If the page reloads mid-upload, pick the same files again: each carries on where it stopped.</p>
      </div>
      {rows.length > 0 && (
        <section className="card space-y-3 p-4">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span>
              {rows.length} files · {(total / 2 ** 20).toFixed(1)} MB
            </span>
            <button className="btn-primary" disabled={busy} onClick={send}>
              {busy ? "Uploading…" : rows.some((r) => r.state === "failed") ? "Retry and read" : "Upload and read"}
            </button>
          </div>
          <Bar value={sent} of={total} />
          <ul className="max-h-80 divide-y divide-edge overflow-y-auto text-sm">
            {rows.map((r) => (
              <li key={r.path} className="flex items-center justify-between gap-2 py-1.5">
                <span className="min-w-0 truncate font-mono text-xs">{r.path}</span>
                <span className={`shrink-0 text-xs ${r.state === "failed" ? "text-status-bad" : "text-fg-muted"}`} title={r.error}>
                  {r.state === "sending" ? `${Math.round((100 * r.sent) / Math.max(1, r.file.size))}%` : r.state === "same" ? "already here" : r.state === "failed" ? `failed: ${r.error}` : r.state}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
