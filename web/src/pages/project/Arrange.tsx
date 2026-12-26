import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Loading, PartThumb, PlatePicture } from "../../components/bits.tsx";
import { useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { Bed, reachWords, round, useOutlines, useProblems, type Item } from "../../components/PlateEditor.tsx";
import { ReplanDialog } from "../../components/plates.tsx";
import { Segmented } from "../../components/ui.tsx";
import { api, ApiError, type Plate } from "../../lib/api.ts";
import { BRAND } from "../../lib/brand.ts";
import { hours, kg, pieces } from "../../lib/format.ts";
import { usePlates } from "../../lib/plates.ts";
import { useProject } from "../../lib/project.tsx";
import { useRoadPlates } from "../../lib/road.ts";
import { useToast } from "../../lib/toast.tsx";
import { atWhen, soft } from "../../lib/today.ts";
import { Plate3D, PlateGone, usePlate } from "./PlatePage.tsx";

/** Move the pieces on a plate about (PARSEC-T-41.7), over the whole window: by mouse, finger or keyboard. */
export default function Arrange() {
  const { id } = useParams();
  const { to, canEdit } = useProject();
  const nav = useNavigate();
  const q = usePlate(id);
  if (q.error instanceof ApiError && q.error.status === 404) return <PlateGone />;
  if (!q.data) return <Loading q={q} what="this plate" />;
  const p = q.data;
  if (!canEdit || p.status !== "queued" || !p.bed || !p.footprints)
    return (
      <div className="card mx-auto max-w-md space-y-3 p-6 text-center">
        <h1 className="section">Plate {p.seq} can't be rearranged</h1>
        <p className="text-sm text-fg-secondary">{!canEdit ? "Only people on this project can change its plates." : p.status === "printing" ? "It's printing now." : p.status === "done" ? "It's printed already." : "Its pieces have no outlines yet. Try again once the files are ready."}</p>
        <button className="btn-primary" onClick={() => nav(to(`/plates/${p.id}`))}>
          Open the plate
        </button>
      </div>
    );
  return <Editor key={p.id} plate={p} />;
}

function Editor({ plate: p }: { plate: Plate }) {
  const { base, to, info, slug, falcon } = useProject();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { confirm } = useAsk();
  const at = useRoadPlates();
  const plates = usePlates();
  const layout = useMemo(() => p.layout ?? [], [p.layout]);
  const saved = useMemo<Item[]>(() => layout.map((l) => ({ x: l.x, y: l.y, rot: l.rot })), [layout]);
  const [items, setItems] = useState(saved);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [several, setSeveral] = useState(false);
  const [view, setView] = useState<"layout" | "3d">("layout");
  const [planning, setPlanning] = useState(false);
  useEffect(() => {
    setItems(saved);
    setSel(new Set());
  }, [saved]);
  const outlines = useOutlines(p, items);
  const { hard, bad, close, tight } = useProblems(p, outlines);
  const dirty = useMemo(() => JSON.stringify(items) !== JSON.stringify(saved), [items, saved]);
  useEffect(() => {
    if (!dirty) return;
    const stay = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", stay);
    return () => removeEventListener("beforeunload", stay);
  }, [dirty]);

  const names = new Map(p.items.map((i) => [i.elem, falcon ? i.elem : i.name || i.elem]));
  const nameAt = (i: number) => names.get(layout[i]?.elem) ?? "A piece";
  const fail = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const refresh = () => qc.invalidateQueries({ queryKey: [base] });
  const save = useMutation({
    mutationFn: () => api(`${base}/plates/${p.id}/layout`, { method: "PUT", json: { items: items.map((it, i) => ({ i, ...it })) } }),
    onSuccess: () => toast({ text: `Plate ${p.seq} is saved, and stays like this.`, tone: "good" }),
    onError: fail,
    onSettled: refresh,
  });
  const queue = (plates.data?.printers ?? []).find((x) => x.id === p.printerId)?.queued ?? [];
  const others = (plates.data?.printers ?? []).flatMap((x) => x.queued).filter((x) => x.id !== p.id && x.filament.code === p.filament.code && x.preset === p.preset && !x.filaments?.length === !p.filaments?.length);
  const move = useMutation({
    mutationFn: (target: number | null) => api<{ from: number | null; to: number }>(`${base}/plates/${p.id}/move`, { method: "POST", json: { pieces: [...sel], to: target } }),
    onSuccess: (r) => {
      const seq = others.find((x) => x.id === r.to)?.seq;
      toast({ text: `${pieces(sel.size)} moved to ${seq ? `plate ${seq}` : "a new plate"}. Both plates stay as they are now.`, tone: "good" });
      if (r.from === null) nav(to(`/plates/${r.to}/arrange`), { replace: true });
    },
    onError: fail,
    onSettled: refresh,
  });
  const leave = async (path: string) => {
    if (dirty && !(await confirm({ title: "Leave without saving?", body: `Plate ${p.seq} goes back to how it was.`, action: "Leave it" }))) return;
    nav(path);
  };

  const turn = (by: number) => setItems((its) => its.map((it, i) => (sel.has(i) ? { ...it, rot: (((it.rot + by) % 360) + 360) % 360 } : it)));
  const nudge = (dx: number, dy: number) => setItems((its) => its.map((it, i) => (sel.has(i) ? { ...it, x: round(it.x + dx), y: round(it.y + dy) } : it)));
  const key = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 1;
    // Without a mouse: N and P go through the pieces.
    const go = (d: number) => setSel((s) => new Set([((Math.max(...s, d > 0 ? -1 : 0) + d) % items.length + items.length) % items.length]));
    const k: Record<string, (() => void) | undefined> = {
      n: () => go(1),
      p: () => go(-1),
      a: e.metaKey || e.ctrlKey ? () => setSel(new Set(items.keys())) : undefined,
      ...(sel.size && { ArrowLeft: () => nudge(-step, 0), ArrowRight: () => nudge(step, 0), ArrowUp: () => nudge(0, step), ArrowDown: () => nudge(0, -step), r: () => turn(15), R: () => turn(-15), Escape: () => setSel(new Set()) }),
    };
    const f = k[e.key];
    if (!f || (e.key !== "a" && (e.metaKey || e.ctrlKey))) return;
    e.preventDefault();
    e.stopPropagation();
    f();
  };
  const one = sel.size === 1 ? [...sel][0] : null;
  const picked = [...sel];
  const kinds = [...new Set(picked.map((i) => layout[i]?.elem))];
  const pickedName = sel.size === 1 ? nameAt(picked[0]) : kinds.length === 1 ? `${sel.size} × ${names.get(kinds[0])}` : `${sel.size} pieces`;
  const start = at.get(p.id)?.start;
  const far = [...new Set(hard.flatMap((x) => (x.kind === "reach" ? [nameAt(x.i)] : [])))];
  const why = [
    ...(far.length ? [reachWords(p, far)] : []),
    ...new Set(hard.flatMap((x) => (x.kind === "reach" ? [] : x.kind === "overlap" ? (nameAt(x.i) === nameAt(x.j) ? `Two of ${nameAt(x.i)} touch` : `${nameAt(x.i)} touches ${nameAt(x.j)}`) : x.kind === "edge" ? `${nameAt(x.i)} is over the edge of the bed` : `${nameAt(x.i)} is in the corner the printer needs`))),
  ];
  const strip = queue.slice(0, 40);
  const card = "rounded-[22px] bg-surface-raised p-[18px]";
  return (
    <div className="fixed inset-0 z-[45] flex flex-col overflow-y-auto bg-surface-canvas lg:overflow-hidden" role="region" aria-label={`Rearrange plate ${p.seq}`}>
      <header className="sticky top-0 z-10 flex flex-wrap items-center gap-x-3 gap-y-2 bg-surface-canvas px-4 py-3 lg:px-6 lg:py-4">
        <button className="icon-btn -ml-2" aria-label="Close" onClick={() => void leave(to(`/plates/${p.id}`))}>
          <Icon name="close" className="h-5 w-5" />
        </button>
        <h1 className="min-w-0 truncate text-lg font-semibold">
          Plate {p.seq}, {info?.name}
        </h1>
        <p className="hidden min-w-0 flex-1 truncate text-sm text-fg-secondary md:block">
          {p.printerName}
          {start && `, ${atWhen(start)}`}. {dirty ? "Not saved yet." : ""}
        </p>
        <div className="ml-auto flex gap-2">
          <button className="btn-ghost" disabled={!dirty} onClick={() => setItems(saved)}>
            <Icon name="undo" className="h-4 w-4" />
            Put it back
          </button>
          <button className="btn-primary" disabled={!dirty || bad.size > 0 || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? "Saving…" : "Save layout"}
          </button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3.5 px-3 pb-4 lg:flex-row lg:px-5 lg:pb-5">
        <aside className={`${card} order-3 flex shrink-0 flex-col lg:order-1 lg:w-[270px] lg:overflow-y-auto`} aria-label="On this plate">
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="text-base font-semibold">On this plate</h2>
            <span className="text-[13px] text-fg-secondary">{pieces(p.pieces)}</span>
          </div>
          <ul className="-mx-2 space-y-0.5">
            {p.items.map((i) => {
              const mine = layout.flatMap((l, n) => (l.elem === i.elem ? [n] : []));
              const n = mine.filter((x) => sel.has(x)).length;
              return (
                <li key={i.elem}>
                  <button className="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left hover:bg-surface-sunken" aria-pressed={n === mine.length} title="Pick them all" onClick={() => setSel(n === mine.length ? new Set() : new Set(mine))}>
                    <PartThumb elem={i.elem} size={40} v={p.filament.hex} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{names.get(i.elem)}</span>
                      <span className="block text-[13px] text-fg-secondary">
                        {i.count}
                        {n ? `, ${n} picked` : ""}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <dl className="mt-3 space-y-2 border-t border-edge pt-3.5 text-sm">
            {[[p.filaments?.length ? `${p.filaments.length} colors` : p.filament.name, kg(p.grams)], ["Time", hours(p.hours)], ["Supports", p.items.filter((i) => i.supports).map((i) => names.get(i.elem)).join(", ") || "None"]].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3">
                <dt className="shrink-0 text-fg-secondary">{k}</dt>
                <dd className="text-right font-medium">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-auto hidden pt-5 text-[13px] leading-normal text-fg-muted lg:block">Drag to move, Shift-click to pick more. Arrow keys move 1 mm (10 with Shift), R turns 15°, N picks the next piece.</p>
        </aside>
        <section className="order-1 flex min-w-0 shrink-0 flex-col rounded-[22px] lg:min-h-0 lg:shrink lg:flex-1 bg-surface-raised lg:order-2" aria-label="The bed">
          <div className="flex items-center gap-3 px-3 pt-3 lg:px-4">
            <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto pb-1" role="group" aria-label={`${p.printerName}'s plates`}>
              {strip.map((x) => (
                <button key={x.id} aria-current={x.id === p.id || undefined} aria-label={`Plate ${x.seq}`} className={`flex shrink-0 items-center gap-2 rounded-[10px] py-1 pl-1.5 pr-3 text-[13px] font-semibold ${x.id === p.id ? "bg-surface-selected" : "bg-surface-sunken hover:bg-surface-control"}`} onClick={() => x.id !== p.id && void leave(to(`/plates/${x.id}/arrange`))}>
                  <PlatePicture plate={{ id: x.id, slug: slug!, hex: x.filament.hex }} className="h-7 w-7 !bg-transparent" />
                  {x.seq}
                </button>
              ))}
            </div>
            <Segmented label="View" value={view} onChange={setView} options={[{ id: "layout", label: "Layout" }, { id: "3d", label: "3D" }]} />
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center p-3 lg:p-5">
            {view === "3d" ? (
              <div className="flex h-full min-h-[50vh] w-full flex-col gap-2">
                {dirty && <p className="text-center text-[13px] text-fg-muted">The layout as it was last saved.</p>}
                <Plate3D plate={p} className="min-h-0 w-full flex-1 rounded-2xl bg-surface-viewer" />
              </div>
            ) : (
              <Bed
                plate={p}
                items={items}
                outlines={outlines}
                bad={bad}
                tight={tight}
                sel={sel}
                label="The plate seen from above. Arrow keys move the picked pieces, R turns them, N picks the next piece."
                className="max-h-full w-full lg:h-full"
                edit={{
                  pick: (i, more) => {
                    let next = sel;
                    if (more || several) {
                      next = new Set(sel);
                      if (!next.delete(i)) next.add(i);
                    } else if (!sel.has(i)) next = new Set([i]);
                    setSel(next);
                    return next;
                  },
                  clear: () => !several && setSel(new Set()),
                  move: (ids, from, dx, dy) => setItems(from.map((it, i) => (ids.has(i) ? { ...it, x: round(it.x + dx), y: round(it.y + dy) } : it))),
                  key,
                }}
              />
            )}
          </div>
        </section>
        <aside className="order-2 flex shrink-0 flex-col gap-3.5 lg:order-3 lg:w-[290px] lg:overflow-y-auto" aria-label="What's picked">
          <div className={card}>
            <div className="mb-3 flex items-start gap-2">
              <h2 className="min-w-0 flex-1 text-base font-semibold">{sel.size ? `${pickedName} picked` : "Pick a piece"}</h2>
              {sel.size > 0 && (
                <button className="icon-btn -my-1.5 -mr-1.5" aria-label="Pick nothing" onClick={() => setSel(new Set())}>
                  <Icon name="close" className="h-4 w-4" />
                </button>
              )}
            </div>
            {sel.size === 0 ? (
              <p className="text-[13px] text-fg-secondary">Tap one to move it, turn it, or send it to another plate.</p>
            ) : (
              <>
                {/* Angles count anticlockwise seen from above, as in the 3MF. */}
                <div className="flex flex-wrap items-center gap-2">
                  <button className="btn-ghost" onClick={() => turn(90)}>
                    90°
                  </button>
                  <button className="btn-ghost" aria-label="Turn 15° clockwise" onClick={() => turn(-15)}>
                    −15°
                  </button>
                  <button className="btn-ghost" aria-label="Turn 15° counterclockwise" onClick={() => turn(15)}>
                    +15°
                  </button>
                  {one !== null && (
                    <span className="flex items-center gap-1 text-sm">
                      <input className="input w-[72px] tabular" type="number" step={1} value={items[one].rot} aria-label="Angle in degrees" onChange={(e) => setItems(items.map((it, i) => (i === one ? { ...it, rot: ((Number(e.target.value) % 360) + 360) % 360 } : it)))} />°
                    </span>
                  )}
                </div>
                <label className="mt-4 block text-[13px] text-fg-secondary">
                  Move {sel.size === 1 ? "it" : "them"} to
                  <select className="input mt-1.5" value="" disabled={dirty || move.isPending} onChange={(e) => e.target.value && move.mutate(e.target.value === "new" ? null : Number(e.target.value))}>
                    <option value="">{dirty ? "Save the layout first" : move.isPending ? "Moving…" : "Choose a plate"}</option>
                    <option value="new">A new plate after this one</option>
                    {others.map((x) => (
                      <option key={x.id} value={x.id}>
                        Plate {x.seq} on {x.printerName}, {pieces(x.pieces)}
                      </option>
                    ))}
                  </select>
                </label>
                {!others.length && plates.data && <p className="mt-2 text-[13px] text-fg-muted">They can also join a waiting plate in {soft(p.filament.name)}. There isn't one now.</p>}
              </>
            )}
            <button className="chip mt-3 lg:hidden" aria-pressed={several} onClick={() => setSeveral((v) => !v)}>
              Pick several
            </button>
          </div>
          {(why.length > 0 || close.length > 0) && (
            <div className={`${card} flex gap-3`} role="status">
              <Icon name="alert" className={`mt-0.5 h-[18px] w-[18px] shrink-0 ${why.length ? "text-status-bad" : "text-status-warn"}`} />
              <div className="min-w-0 space-y-1 text-[13px] text-fg-secondary">
                <h2 className="text-sm font-semibold text-fg">{why.length ? "It can't print like this" : `${tight.size} pieces are close together`}</h2>
                {why.length ? (
                  why.slice(0, 5).map((w) => <p key={w}>{w}.</p>)
                ) : (
                  <p>Less than the {p.spacing} mm you asked for. It'll still print.</p>
                )}
                {why.length > 5 && <p>And {why.length - 5} more.</p>}
              </div>
            </div>
          )}
          <div className={card}>
            <h2 className="text-sm font-semibold">Saving keeps this layout</h2>
            <p className="mt-1 text-[13px] text-fg-secondary">When {BRAND.name} plans again, it leaves this plate as you made it.</p>
            <button className="mt-3 text-[13px] font-semibold hover:underline" onClick={() => setPlanning(true)}>
              Plan all the plates again
            </button>
          </div>
        </aside>
      </div>
      {planning && <ReplanDialog onClose={() => setPlanning(false)} />}
    </div>
  );
}
