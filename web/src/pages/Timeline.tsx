import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Bar, Empty, Loading, Swatch } from "../components/bits.tsx";
import { api, type Overview, type Post, type StepsReport } from "../lib/api.ts";
import { date, int, kg, pct } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import { useToast } from "../lib/toast.tsx";
import { useAsk } from "../components/dialog.tsx";

type Day = { day: string; plates: number; pieces: number; grams: number };

/** The public build log (PARSEC-REQ-009): progress, ETA, running weight and the owner's photo posts. */
export default function Timeline() {
  const { canEdit, base, falcon } = useProject();
  const ov = useQuery({ queryKey: [base, "overview"], queryFn: () => api<Overview>(`${base}/overview`) });
  const posts = useQuery({ queryKey: [base, "posts"], queryFn: () => api<Post[]>(`${base}/posts`) });
  const tl = useQuery({ queryKey: [base, "timeline"], queryFn: () => api<{ days: Day[] }>(`${base}/timeline`) });
  const steps = useQuery({ queryKey: [base, "steps"], queryFn: () => api<StepsReport>(`${base}/steps`) });
  if (!ov.data || !posts.data || !tl.data) return <Loading q={[ov, posts, tl]} what="the activity" />;
  const o = ov.data;
  // Interleave posts and printing days, newest first.
  const items = [
    ...posts.data.map((p) => ({ kind: "post" as const, at: p.at, post: p })),
    ...tl.data.days.map((d) => ({ kind: "day" as const, at: `${d.day}T23:59:00`, day: d })),
  ].sort((a, b) => (a.at < b.at ? 1 : -1));
  return (
    <div className="max-w-3xl space-y-5">
      <h2 className="title-tab">Activity</h2>
      <section className="card space-y-4 p-4 sm:p-5">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Fig label="Printed" value={pct(o.progress.percent)} sub={`${int(o.progress.pieces)} / ${int(o.progress.of)} pcs`} />
          <Fig label="Weight so far" value={kg(o.progress.gramsDone)} sub={`of ~${kg(o.progress.gramsTotal)}`} />
          <Fig label="ETA" value={date(o.eta.date)} sub={`${Math.round(o.eta.days)} ${Math.round(o.eta.days) === 1 ? "day" : "days"}`} />
          {falcon && <Fig label="Glued" value={steps.data?.total ? pct((100 * steps.data.glued) / steps.data.total) : "—"} sub={steps.data ? `${steps.data.glued} / ${steps.data.total} steps` : ""} />}
        </div>
        <Bar value={o.progress.pieces} of={o.progress.of} className="h-3" />
        <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {o.byColour.slice(0, 10).map((c) => (
            <li key={c.colour} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5">
                  <Swatch hex={c.hex} size="h-3 w-3" /> {c.colour}
                </span>
                <span className="text-fg-muted tabular">{pct(c.pieces ? (100 * c.done) / c.pieces : 0, 0)}</span>
              </div>
              <Bar value={c.done} of={c.pieces} colour={c.hex} className="h-1.5" />
            </li>
          ))}
        </ul>
      </section>
      {canEdit && <Composer />}
      {items.length === 0 && <Empty title="Nothing printed yet">Plates show up here as they come off the bed.</Empty>}
      <ol className="space-y-4">
        {items.map((it) =>
          it.kind === "post" ? (
            <PostCard key={`p${it.post.id}`} post={it.post} canEdit={canEdit} />
          ) : (
            <li key={`d${it.day.day}`} className="flex items-center gap-3 px-1 text-sm text-fg-secondary">
              <span className="h-2 w-2 rounded-full bg-accent-teal" />
              <span>
                <b className="text-fg">{date(`${it.day.day}T12:00:00`)}</b> · {it.day.plates} plate{it.day.plates === 1 ? "" : "s"} off the bed, {int(it.day.pieces)} pieces, {kg(it.day.grams)}
              </span>
            </li>
          ),
        )}
      </ol>
    </div>
  );
}

function Fig({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div>
      <div className="label">{label}</div>
      <div className="text-2xl font-semibold tabular">{value}</div>
      <div className="text-xs text-fg-muted">{sub}</div>
    </div>
  );
}

function PostCard({ post, canEdit }: { post: Post; canEdit: boolean }) {
  const { confirm } = useAsk();
  const { base } = useProject();
  const qc = useQueryClient();
  return (
    <li className="card overflow-hidden">
      {post.photos.length > 0 && (
        <div className={`grid gap-0.5 ${post.photos.length > 1 ? "grid-cols-2" : ""}`}>
          {post.photos.map((ph) => (
            <a key={ph.file} href={`${base}/photos/${ph.file}`} target="_blank" rel="noreferrer">
              <img src={`${base}/photos/${ph.thumb}`} alt={post.title || "Build photo"} loading="lazy" className="aspect-[4/3] w-full bg-surface-sunken object-cover" />
            </a>
          ))}
        </div>
      )}
      <div className="space-y-1 p-4">
        <div className="text-xs text-fg-muted">{date(post.at)}</div>
        {post.title && <h2 className="text-lg font-semibold">{post.title}</h2>}
        {post.body && <p className="whitespace-pre-line text-sm text-fg-secondary">{post.body}</p>}
        {canEdit && (
          <button
            className="btn-quiet btn-sm -ml-2 text-status-bad"
            onClick={async () => {
              if (!(await confirm({ title: "Delete this post?", body: "Its words and photos go. This can't be undone.", action: "Delete post", bad: true }))) return;
              await api(`${base}/posts/${post.id}`, { method: "DELETE" });
              void qc.invalidateQueries({ queryKey: [base, "posts"] });
            }}
          >
            Delete post
          </button>
        )}
      </div>
    </li>
  );
}

function Composer() {
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const send = useMutation({
    mutationFn: (fd: FormData) => fetch(`${base}/posts`, { method: "POST", body: fd, credentials: "same-origin" }).then(async (r) => (r.ok ? r.json() : Promise.reject(new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? r.statusText)))),
    onSuccess: () => {
      toast({ text: "Posted. Photos were resized and their location data removed.", tone: "good" });
      setOpen(false);
      void qc.invalidateQueries({ queryKey: [base, "posts"] });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  if (!open)
    return (
      <button className="btn-primary w-full" onClick={() => setOpen(true)}>
        New post
      </button>
    );
  return (
    <form
      className="card space-y-3 p-4"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        send.mutate(new FormData(e.currentTarget));
      }}
    >
      <input className="input" name="title" placeholder="Title" maxLength={200} />
      <textarea className="input min-h-[96px] py-2" name="body" placeholder="What happened?" maxLength={5000} />
      <input className="block w-full text-sm text-fg-secondary file:mr-3 file:rounded-lg file:border-0 file:bg-surface-raised file:px-3 file:py-2 file:text-fg" type="file" name="photos" accept="image/*" multiple />
      <p className="text-xs text-fg-muted">Photos are re-encoded on upload: resized, turned upright, and stripped of EXIF and GPS before anyone can see them.</p>
      <div className="flex gap-2">
        <button className="btn-primary flex-1" disabled={send.isPending}>
          {send.isPending ? "Uploading…" : "Post"}
        </button>
        <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
