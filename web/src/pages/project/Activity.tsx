import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ACTIVITY_KINDS, type ActivityItem, type ActivityKind } from "../../../../src/shared/activity.ts";
import { Avatar } from "../../components/Account.tsx";
import { Bar, Empty, Loading, PlatePicture, Swatch } from "../../components/bits.tsx";
import { useFlow } from "../../components/CheckIn.tsx";
import { Dialog, DialogActions, Field, Menu, MenuItem, useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { Segmented } from "../../components/ui.tsx";
import { api, type Overview, type StepsReport } from "../../lib/api.ts";
import { int, kg, pct, pieces } from "../../lib/format.ts";
import { useProject } from "../../lib/project.tsx";
import { useToast } from "../../lib/toast.tsx";

/**
 * What happened on a project (PARSEC-REQ-009, PARSEC-T-41.5): prints, photos and notes, and changes, by day. Visitors
 * of a public project see the notes and how much was printed each day.
 */

type Day = { day: string; plates: number; pieces: number; grams: number };
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const LABEL: Record<ActivityKind, string> = { all: "Everything", prints: "Prints", posts: "Photos and notes", changes: "Changes" };

/** The day something happened here, as YYYY-MM-DD. */
const dayOf = (at: string | Date) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
function dayName(day: string) {
  const ago = Math.round((new Date(`${dayOf(new Date())}T12:00:00`).getTime() - new Date(`${day}T12:00:00`).getTime()) / 86_400_000);
  const d = new Date(`${day}T12:00:00`);
  if (ago === 0) return "Today";
  if (ago === 1) return "Yesterday";
  if (ago < 7) return d.toLocaleDateString(undefined, { weekday: "long" });
  return d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
}
const plates = (n: number) => `${int(n)} ${n === 1 ? "plate" : "plates"}`;

export default function Activity() {
  const { canEdit, base } = useProject();
  const [params, setParams] = useSearchParams();
  const asked = params.get("show") as ActivityKind | null;
  const kind = canEdit && asked && ACTIVITY_KINDS.includes(asked) ? asked : "all";
  const [writing, setWriting] = useState(false);
  const [open, setOpen] = useState<Map<string, boolean>>(new Map());
  const [n, setN] = useState(14);
  const q = useInfiniteQuery({
    queryKey: [base, "activity", kind],
    queryFn: ({ pageParam }) => api<{ items: ActivityItem[]; more: string | null }>(`${base}/activity?kind=${kind}${pageParam ? `&before=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.more ?? undefined,
  });
  const tl = useQuery({ queryKey: [base, "timeline"], queryFn: () => api<{ days: Day[] }>(`${base}/timeline?tz=${encodeURIComponent(TZ)}`) });
  const items = useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data]);
  if (!q.data || !tl.data) return <Loading q={[q, tl]} what="the activity" />;

  const by = new Map<string, ActivityItem[]>();
  for (const x of items) by.set(dayOf(x.at), [...(by.get(dayOf(x.at)) ?? []), x]);
  const counted = new Map(tl.data.days.map((d) => [d.day, d]));
  // Days with prints but nothing loaded for them yet wait for "Show older"; for a visitor they're all there is.
  const oldest = q.hasNextPage && items.length ? dayOf(items.at(-1)!.at) : "";
  const days = [...new Set([...by.keys(), ...(kind === "all" ? tl.data.days.map((d) => d.day).filter((d) => d >= oldest) : [])])].sort().reverse();
  const shown = days.slice(0, n);
  const older = days.length > shown.length || q.hasNextPage;
  return (
    <div className="flex flex-col items-start gap-5 lg:flex-row">
      <div className="w-full min-w-0 flex-1">
        {canEdit && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="-mx-1 max-w-full overflow-x-auto px-1">
              <Segmented label="What to show" value={kind} onChange={(v) => setParams(v === "all" ? {} : { show: v }, { replace: true })} options={ACTIVITY_KINDS.map((id) => ({ id, label: LABEL[id] }))} />
            </div>
            <button className="btn-ghost" onClick={() => setWriting(true)}>
              <Icon name="plus" className="h-4 w-4" />
              Add a photo or note
            </button>
          </div>
        )}
        {!days.length && <Empty title={kind === "posts" ? "No photos or notes yet" : "Nothing has happened yet"}>{kind === "all" ? "Plates show up here as they come off the bed." : kind === "posts" ? "Add one when something comes out well, or doesn't." : ""}</Empty>}
        <div className="space-y-4">
          {shown.map((day, i) => {
            const list = by.get(day) ?? [];
            const c = kind === "all" || kind === "prints" ? counted.get(day) : undefined;
            const posts = list.some((x) => x.kind === "post");
            // The last two days are open; an older one opens when it's short or somebody wrote something.
            const isOpen = open.get(day) ?? (i < 2 || kind !== "all" || list.length <= 4 || posts);
            const text = c ? `${plates(c.plates)}, ${pieces(c.pieces)}` : "";
            const heading = (
              <>
                <span className="text-[17px] font-semibold">{dayName(day)}</span>
                {text && <span className="text-[13px] text-fg-secondary">{text}</span>}
              </>
            );
            return (
              <section key={day} aria-label={dayName(day)}>
                {!list.length ? (
                  <div className="flex items-baseline gap-3 px-3 py-1 sm:px-4">{heading}</div>
                ) : i < 2 || kind !== "all" ? (
                  <h2 className="flex items-baseline gap-3 px-3 py-1 sm:px-4">{heading}</h2>
                ) : (
                  <h2>
                    <button className="flex w-full items-baseline gap-3 rounded-lg px-3 py-1 text-left sm:px-4" aria-expanded={isOpen} onClick={() => setOpen(new Map(open).set(day, !isOpen))}>
                      <Icon name="chevron" className={`h-4 w-4 shrink-0 self-center text-fg-muted transition-transform ${isOpen ? "rotate-90" : ""}`} />
                      {heading}
                      {!text && !isOpen && <span className="text-[13px] text-fg-secondary">{list.length} {list.length === 1 ? "thing" : "things"}</span>}
                    </button>
                  </h2>
                )}
                {isOpen && list.length > 0 && <ul className="mt-1 space-y-0.5">{list.map((x) => (x.kind === "post" ? <Post key={x.key} x={x} /> : <Line key={x.key} x={x} />))}</ul>}
              </section>
            );
          })}
        </div>
        {older && (
          <button className="btn-ghost ml-3 mt-4 sm:ml-4" disabled={q.isFetchingNextPage} onClick={() => (setN(n + 14), q.hasNextPage && void q.fetchNextPage())}>
            Show older
          </button>
        )}
      </div>
      <Summary days={tl.data.days} />
      {writing && <Write onClose={() => setWriting(false)} />}
    </div>
  );
}

function Line({ x }: { x: ActivityItem }) {
  const { base, slug, to, info } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const flow = useFlow();
  const send = useMutation({
    mutationFn: (v: { path: string; json?: unknown; say: string }) => api(`${base}${v.path}`, { method: "POST", json: v.json }),
    onSuccess: (_r, v) => toast({ text: v.say, tone: "good" }),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
    onSettled: () => qc.invalidateQueries(),
  });
  const time = new Date(x.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const some = () => flow.check([{ ...x.plate!, slug: slug!, project: info!.name, doneAt: x.at }], null);
  return (
    <li className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[14px] px-3 py-2 hover:bg-surface-raised sm:gap-x-4 sm:px-4 ${x.undone ? "opacity-55" : ""}`}>
      {x.plate && x.kind === "print" ? <PlatePicture plate={{ id: x.plate.id, slug: slug!, hex: x.plate.hex ?? "#888888" }} className="h-9 w-9 !bg-transparent" /> : <Avatar name={x.by ?? "?"} className="h-9 w-9 text-xs" />}
      <div className="min-w-0 flex-1">
        <div className={`text-[15px] font-medium ${x.action === "failed" && !x.undone ? "text-status-bad" : ""}`}>{x.plate ? <Link to={to(`/plates/${x.plate.id}`)}>{x.title}</Link> : x.title}</div>
        {(x.detail || x.undone) && <div className="text-[13px] text-fg-secondary">{x.undone ? "Undone" : x.detail}</div>}
      </div>
      {x.ask && x.plate && (
        <div className="order-last flex w-full items-center gap-2 pl-12 sm:order-none sm:w-auto sm:pl-0">
          <span className="mr-1 text-[13px] text-status-warn">How did it come out?</span>
          <button className="btn-ghost btn-sm" disabled={send.isPending} onClick={() => send.mutate({ path: `/plates/${x.plate!.id}/check-in`, json: { outcome: "good" }, say: `Plate ${x.plate!.seq} came out good.` })}>
            <Icon name="check" className="h-4 w-4" />
            Good
          </button>
          <button className="btn-ghost btn-sm" onClick={some}>
            Some failed
          </button>
        </div>
      )}
      {x.undoable && (
        <button className="btn-quiet btn-sm" disabled={send.isPending} onClick={() => send.mutate({ path: `/events/${x.id}/undo`, say: "Undone." })}>
          Undo
        </button>
      )}
      <time dateTime={x.at} className="w-[68px] shrink-0 text-right text-[13px] text-fg-muted tabular">
        {time}
      </time>
    </li>
  );
}

function Post({ x }: { x: ActivityItem }) {
  const { confirm } = useAsk();
  const { base, canEdit, info } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const photos = x.photos ?? [];
  const time = new Date(x.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const remove = async () => {
    if (!(await confirm({ title: photos.length ? "Delete this and its photos?" : "Delete this note?", body: "It can't be brought back.", action: "Delete it", bad: true }))) return;
    await api(`${base}/posts/${x.id}`, { method: "DELETE" }).catch((e: Error) => toast({ text: e.message, tone: "bad" }));
    void qc.invalidateQueries({ queryKey: [base] });
  };
  return (
    <li className="card my-2 flex flex-col gap-4 p-3 sm:flex-row sm:p-4">
      {photos.length > 0 && (
        <div className={`grid shrink-0 gap-1.5 sm:w-52 ${photos.length > 1 ? "grid-cols-2" : ""}`}>
          {photos.map((p) => (
            <a key={p.file} href={`${base}/photos/${p.file}`} target="_blank" rel="noreferrer" className="overflow-hidden rounded-xl">
              <img src={`${base}/photos/${p.thumb}`} alt={x.title || "Photo"} loading="lazy" className="aspect-[4/3] w-full bg-surface-sunken object-cover" />
            </a>
          ))}
        </div>
      )}
      <div className="min-w-0 flex-1 px-1">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1 pt-1">
            {x.title && <h3 className="text-base font-semibold">{x.title}</h3>}
            {x.detail && <p className="mt-1 whitespace-pre-line text-sm text-fg-secondary">{x.detail}</p>}
          </div>
          {canEdit && (
            <Menu label="More" className="icon-btn" trigger={<Icon name="more" className="h-[18px] w-[18px]" />}>
              <MenuItem bad onClick={() => void remove()}>
                Delete it
              </MenuItem>
            </Menu>
          )}
        </div>
        <p className="mt-2 text-[13px] text-fg-muted">
          {x.by ? `${x.by}, ${time}` : time}.{canEdit && info?.public && " Anyone who opens the public page sees this too."}
        </p>
      </div>
    </li>
  );
}

/** Beside the list: the last week, and how far each colour is. */
function Summary({ days }: { days: Day[] }) {
  const { base, falcon } = useProject();
  const o = useQuery({ queryKey: [base, "overview"], queryFn: () => api<Overview>(`${base}/overview`) }).data;
  const steps = useQuery({ queryKey: [base, "steps"], queryFn: () => api<StepsReport>(`${base}/steps`), enabled: falcon }).data;
  const [every, setEvery] = useState(false);
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    const day = dayOf(d);
    return { ...(days.find((x) => x.day === day) ?? { day, plates: 0, pieces: 0, grams: 0 }), name: i === 6 ? "Today" : d.toLocaleDateString(undefined, { weekday: "short" }) };
  });
  const sum = (k: "plates" | "pieces" | "grams") => week.reduce((a, d) => a + d[k], 0);
  const top = Math.max(1, ...week.map((d) => d.plates));
  const colours = o?.byColour ?? [];
  return (
    <aside aria-label="In short" className="w-full shrink-0 space-y-5 lg:sticky lg:top-6 lg:w-[340px]">
      {sum("plates") > 0 && (
        <section className="card p-6">
          <h2 className="text-xl font-semibold">{plates(sum("plates"))} in 7 days</h2>
          <p className="text-sm text-fg-secondary">
            {pieces(sum("pieces"))}, {kg(sum("grams"))}
          </p>
          <div className="mt-4 flex h-28 items-end gap-2" role="img" aria-label={week.map((d) => `${d.name}: ${d.plates}`).join(", ")}>
            {week.map((d) => (
              <div key={d.day} className="flex flex-1 flex-col items-center justify-end gap-1" title={`${d.name}: ${plates(d.plates)}, ${pieces(d.pieces)}`}>
                {d.plates > 0 && <span className="text-xs font-semibold tabular">{d.plates}</span>}
                <span className={`w-full max-w-8 rounded-t-[4px] ${d.plates ? "bg-status-good" : "bg-surface-control"} ${d.name === "Today" ? "opacity-60" : ""}`} style={{ height: d.plates ? `${8 + (68 * d.plates) / top}px` : "3px" }} />
                <span className="text-xs text-fg-muted">{d.name}</span>
              </div>
            ))}
          </div>
        </section>
      )}
      {o && o.progress.of > 0 && (
        <section className="card p-6">
          <h2 className="text-xl font-semibold">
            {int(o.progress.pieces)} of {pieces(o.progress.of)}
          </h2>
          <p className="text-sm text-fg-secondary">
            {kg(o.progress.gramsDone)} of about {kg(o.progress.gramsTotal)}
            {steps?.total ? `, ${pct((100 * steps.glued) / steps.total)} glued` : ""}
          </p>
          <ul className="mt-4 space-y-3.5">
            {colours.slice(0, every ? undefined : 8).map((c) => (
              <li key={c.colour}>
                <div className="flex items-center gap-2 text-sm">
                  <Swatch hex={c.hex} size="h-3 w-3" />
                  <span className="min-w-0 flex-1 truncate">{c.colour}</span>
                  <span className="text-fg-secondary tabular">
                    {int(c.done)} of {int(c.pieces)}
                  </span>
                </div>
                <Bar value={c.done} of={c.pieces} className="mt-1.5 h-1" />
              </li>
            ))}
          </ul>
          {colours.length > 8 && !every && (
            <button className="mt-3 text-sm text-fg-secondary hover:text-fg" onClick={() => setEvery(true)}>
              {colours.length - 8} more colours
            </button>
          )}
        </section>
      )}
    </aside>
  );
}

function Write({ onClose }: { onClose: () => void }) {
  const { base, info } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const [files, setFiles] = useState<File[]>([]);
  const [text, setText] = useState({ title: "", body: "" });
  const urls = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  const send = useMutation({
    mutationFn: async () => {
      const fd = new FormData();
      fd.set("title", text.title.trim());
      fd.set("body", text.body.trim());
      for (const f of files) fd.append("photos", f);
      const r = await fetch(`${base}/posts`, { method: "POST", body: fd, credentials: "same-origin" });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? r.statusText);
    },
    onSuccess: () => {
      toast({ text: "Added.", tone: "good" });
      void qc.invalidateQueries({ queryKey: [base] });
      onClose();
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const empty = !text.title.trim() && !text.body.trim() && !files.length;
  return (
    <Dialog title="Add a photo or note" sub={info?.public ? "Anyone who opens the public page sees it too." : "People on the project see it."} busy={send.isPending} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e: FormEvent) => (e.preventDefault(), !empty && send.mutate())}>
        <div className="grid grid-cols-3 gap-2">
          {files.map((f, i) => (
            <div key={urls[i]} className="relative overflow-hidden rounded-xl">
              <img src={urls[i]} alt={f.name} className="aspect-[4/3] w-full object-cover" />
              <button type="button" className="absolute right-1.5 top-1.5 grid h-7 w-7 place-items-center rounded-full bg-black/60 text-white" aria-label={`Take ${f.name} off`} onClick={() => setFiles(files.filter((_, k) => k !== i))}>
                <Icon name="close" className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
          {files.length < 6 && (
            <label className={`flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-edge-strong text-sm text-fg-secondary hover:text-fg ${files.length ? "aspect-[4/3]" : "col-span-3 py-8"}`}>
              <Icon name="plus" className="h-5 w-5" />
              {files.length ? "Add more" : "Add photos, up to 6"}
              <input
                type="file"
                accept="image/*"
                multiple
                className="sr-only"
                onChange={(e) => {
                  setFiles([...files, ...(e.target.files ?? [])].slice(0, 6));
                  e.target.value = "";
                }}
              />
            </label>
          )}
        </div>
        <Field label="Title">
          <input className="input" value={text.title} maxLength={200} onChange={(e) => setText({ ...text, title: e.target.value })} />
        </Field>
        <Field label="What happened" hint="Photos lose their location before anyone sees them.">
          <textarea className="input min-h-28" value={text.body} maxLength={5000} onChange={(e) => setText({ ...text, body: e.target.value })} />
        </Field>
        <DialogActions>
          <button type="button" className="btn-ghost" disabled={send.isPending} onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={empty || send.isPending}>
            {send.isPending ? "Adding it" : "Add it"}
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
