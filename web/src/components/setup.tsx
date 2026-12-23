import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type SetupProject } from "../lib/api.ts";
import { pieces } from "../lib/format.ts";
import { daysUntil } from "../lib/road.ts";
import { useToast } from "../lib/toast.tsx";
import { PartThumb } from "./bits.tsx";
import { useAsk } from "./dialog.tsx";
import { Icon } from "./icons.tsx";

/** "today", "yesterday", "Sunday", "December 3". */
function since(at: string) {
  const n = -daysUntil(at);
  return n <= 0 ? "today" : n === 1 ? "yesterday" : new Date(at).toLocaleDateString(undefined, n < 7 ? { weekday: "long" } : { month: "long", day: "numeric" });
}

/** Opens a project somebody downloaded, from here or another install (PARSEC-T-36.5): it comes in as a new one of yours. */
export function SavedCopy({ className = "btn-ghost", children }: { className?: string; children: ReactNode }) {
  const toast = useToast();
  const qc = useQueryClient();
  const nav = useNavigate();
  const pick = useRef<HTMLInputElement>(null);
  const open = useMutation({
    mutationFn: (file: File) => api<{ slug: string; rows: Record<string, number> }>("/api/projects/import", { method: "POST", body: file, headers: { "Content-Type": "application/zip" } }),
    onSuccess: async (r) => {
      toast({ text: "It's here, as a new project of yours. Its plates are planned for your printers.", tone: "good" });
      await qc.invalidateQueries();
      nav(`/p/${r.slug}`);
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  return (
    <>
      <button className={className} disabled={open.isPending} title="A copy downloaded from a project, here or on another server" onClick={() => pick.current?.click()}>
        {open.isPending ? "Opening it" : children}
      </button>
      <input
        ref={pick}
        type="file"
        accept=".zip,application/zip"
        aria-label="A saved copy of a project"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) open.mutate(file);
        }}
      />
    </>
  );
}

/** New projects somebody hasn't created yet (PARSEC-T-6.7): carry on, or throw away. */
export function BeingSetUp() {
  const { confirm } = useAsk();
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: ["projects-setup"], queryFn: () => api<SetupProject[]>("/api/projects/setup") });
  const drop = useMutation({
    mutationFn: (slug: string) => api(`/api/p/${slug}/setup`, { method: "DELETE" }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["projects-setup"] }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (!list.data?.length) return null;
  return (
    <section className="space-y-2">
      <h2 className="section">Not finished yet</h2>
      <ul className="space-y-2.5">
        {list.data.map((p) => (
          <li key={p.id} className="card flex flex-wrap items-center gap-x-4 gap-y-2 !rounded-2xl py-3 pl-4 pr-3">
            {p.picture ? <PartThumb elem={p.picture} name="" size={48} base={`/api/p/${p.slug}`} /> : <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-surface-control"><Icon name="box" className="h-5 w-5 text-fg-muted" /></span>}
            <div className="min-w-0 flex-1 basis-40">
              <div className="truncate text-[15px] font-semibold">{p.name}</div>
              <div className="text-[13px] text-fg-secondary">{p.imports ? `File read, ${pieces(p.pieces)}. ` : "No files yet. "}Started {since(p.createdAt)}.</div>
            </div>
            <button
              className="btn-quiet"
              onClick={async () => (await confirm({ title: `Throw ${p.name} away?`, body: "The project and the files you gave it are deleted. This can't be undone.", action: "Throw it away", cancel: "Keep it", bad: true })) && drop.mutate(p.slug)}
            >
              Throw away
            </button>
            <Link className="btn-ghost" to={`/p/${p.slug}/setup`}>
              <Icon name="right" className="h-4 w-4" />
              Carry on
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
