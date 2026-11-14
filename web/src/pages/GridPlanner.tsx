import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../lib/api.ts";
import { useToast } from "../lib/toast.tsx";
import { addonCells, isAddon } from "./Addons.tsx";
import { HOLES, Num, Tick, type Holes } from "./Gridfinity.tsx";
import { Checks, ItemList, type Kit, type Recipe } from "./Kits.tsx";
import type { LibraryData } from "./Library.tsx";

/**
 * The grid planner (PARSEC-T-11.5): a Gridfinity baseplate of any size, bins drawn, dropped and moved on it by hand,
 * every bin the same height. Uploaded add-ons (PARSEC-T-11.6) go on it too, at their own size and height. Saved as a
 * kit (the files, plus the plan itself so it can be laid out again).
 */

export interface PlanBin {
  x: number;
  y: number;
  w: number;
  d: number;
  divx?: number;
  divy?: number;
  /** An add-on's library file instead of a generated bin; w × d is its footprint, maybe turned. */
  file?: number;
}

export interface GridPlan {
  w: number;
  d: number;
  h: number;
  lip: boolean;
  tabs: boolean;
  scoop: boolean;
  holes: Holes;
  baseplate: boolean;
  magnets: boolean;
  bins: PlanBin[];
}

const BLANK: GridPlan = { w: 5, d: 4, h: 6, lip: true, tabs: true, scoop: true, holes: "refined", baseplate: true, magnets: false, bins: [] };
const PALETTE: [number, number][] = [[1, 1], [1, 2], [2, 1], [2, 2], [1, 3], [3, 1], [2, 3], [3, 2], [3, 3]];
const MAX_BIN = 12;

type Rect = { x: number; y: number; w: number; d: number };
/** What a click or a drop puts down: a bin size, or an add-on. */
type Stamp = { w: number; d: number; file?: number };
type Drag =
  | { kind: "draw"; from: [number, number]; to: [number, number] }
  | { kind: "move"; index: number; grab: [number, number]; at: [number, number]; moved: boolean }
  | null;

const draftKey = (slug: string) => `parsec.gridplan.${slug}`;
function loadDraft(slug: string): GridPlan | null {
  try {
    const raw = localStorage.getItem(draftKey(slug));
    return raw ? { ...BLANK, ...(JSON.parse(raw) as GridPlan) } : null;
  } catch {
    return null;
  }
}

/** Does this rectangle sit on the grid without covering any bin but `skip`? */
function fits(plan: GridPlan, r: Rect, skip = -1) {
  if (r.x < 0 || r.y < 0 || r.x + r.w > plan.w || r.y + r.d > plan.d || r.w > MAX_BIN || r.d > MAX_BIN) return false;
  return plan.bins.every((b, i) => i === skip || b.x >= r.x + r.w || r.x >= b.x + b.w || b.y >= r.y + r.d || r.y >= b.y + b.d);
}

const sameStamp = (a: Stamp, b: Stamp) => a.w === b.w && a.d === b.d && a.file === b.file;

const span = (a: [number, number], b: [number, number]): Rect => ({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]) + 1, d: Math.abs(a[1] - b[1]) + 1 });

export function GridPlanner({ lib }: { lib: LibraryData }) {
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const kitId = Number(params.get("kit")) || null;
  const [plan, setPlanState] = useState<GridPlan>(() => loadDraft(lib.slug) ?? BLANK);
  const planRef = useRef(plan);
  const setPlan = useCallback((f: GridPlan | ((p: GridPlan) => GridPlan)) => {
    planRef.current = typeof f === "function" ? f(planRef.current) : f;
    setPlanState(planRef.current);
  }, []);
  const [selected, setSelected] = useState<number | null>(null);
  const [stamp, setStamp] = useState<Stamp | null>(null);
  const [hover, setHover] = useState<[number, number] | null>(null);
  // Pointer events can outrun renders, so the drag and the plan are read from refs; state is for drawing.
  const [drag, setDragState] = useState<Drag>(null);
  const dragRef = useRef<Drag>(null);
  const setDrag = (d: Drag) => {
    dragRef.current = d;
    setDragState(d);
  };
  const [name, setName] = useState("");
  const [result, setResult] = useState<(Recipe & { grid: [number, number] }) | null>(null);
  // Add-ons that sit on the grid, as modelled; ones without a footprint can't be placed.
  const addons = lib.files.filter(isAddon).flatMap((f) => {
    const c = addonCells(f);
    return c ? [{ f, w: c[0], d: c[1] }] : [];
  });
  const titles = new Map(lib.files.filter(isAddon).map((f) => [f.id, f.title]));

  // Laying out a saved kit again: its plan replaces the draft.
  const kit = useQuery({ queryKey: ["kit", lib.slug, kitId], enabled: !!kitId, queryFn: () => api<Kit>(`/api/libraries/${lib.slug}/kits/${kitId}`) });
  const loaded = useRef<number | null>(null);
  useEffect(() => {
    const k = kit.data;
    // Once per kit: a refetch mustn't throw away changes made since.
    if (k?.recipe === "gridfinity-plan" && k.options && loaded.current !== k.id) {
      loaded.current = k.id;
      setPlan({ ...BLANK, ...(k.options as unknown as GridPlan) });
      setName(k.name);
      setSelected(null);
    }
  }, [kit.data]);
  useEffect(() => {
    try {
      localStorage.setItem(draftKey(lib.slug), JSON.stringify(plan));
    } catch {
      // A private window: the draft just isn't kept.
    }
    setResult(null);
  }, [plan, lib.slug]);

  const set = (p: Partial<GridPlan>) => setPlan((x) => ({ ...x, ...p }));
  const setBins = (f: (bins: PlanBin[]) => PlanBin[]) => setPlan((x) => ({ ...x, bins: f(x.bins) }));
  /** A new baseplate size: bins that no longer fit come off. */
  const resize = (w: number, d: number) => {
    const keep = plan.bins.filter((b) => b.x + b.w <= w && b.y + b.d <= d);
    if (keep.length < plan.bins.length) toast({ text: `${plan.bins.length - keep.length} bin${plan.bins.length - keep.length === 1 ? "" : "s"} no longer fit and came off`, tone: "bad" });
    setSelected(null);
    setPlan((x) => ({ ...x, w, d, bins: keep }));
  };
  const add = (r: Rect, file?: number) => {
    const p = planRef.current;
    if (!fits(p, r)) return false;
    setPlan({ ...p, bins: [...p.bins, file ? { ...r, file } : { ...r, divx: 1, divy: 1 }] });
    setSelected(p.bins.length);
    return true;
  };

  // The grid's cell size follows the space it has.
  const wrap = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const cs = Math.max(16, Math.min(64, Math.floor((width - 2) / plan.w)));

  const cellAt = useCallback(
    (cx: number, cy: number, clamp = true): [number, number] | null => {
      const r = grid.current?.getBoundingClientRect();
      if (!r) return null;
      const x = Math.floor((cx - r.left) / cs), y = Math.floor((cy - r.top) / cs);
      if (!clamp && (x < 0 || y < 0 || x >= plan.w || y >= plan.d)) return null;
      return [Math.max(0, Math.min(plan.w - 1, x)), Math.max(0, Math.min(plan.d - 1, y))];
    },
    [cs, plan.w, plan.d],
  );

  // Dragging a size from the palette onto the grid; a click on a size arms it for clicking into place instead.
  const startPalette = (e: ReactPointerEvent, size: Stamp) => {
    e.preventDefault();
    const was = stamp && sameStamp(stamp, size);
    setStamp(was ? null : size);
    setSelected(null);
    const x0 = e.clientX, y0 = e.clientY;
    let dragged = false;
    const move = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > 6) dragged = true;
      if (dragged) {
        setStamp(size);
        setHover(cellAt(ev.clientX, ev.clientY, false));
      }
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (!dragged) return;
      const at = cellAt(ev.clientX, ev.clientY, false);
      if (at) add({ x: at[0], y: at[1], w: size.w, d: size.d }, size.file);
      setStamp(null);
      setHover(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const at = cellAt(e.clientX, e.clientY);
    if (!at) return;
    e.preventDefault();
    if (stamp) {
      add({ x: at[0], y: at[1], w: stamp.w, d: stamp.d }, stamp.file);
      return;
    }
    grid.current?.setPointerCapture(e.pointerId);
    const plan = planRef.current;
    const hit = plan.bins.findIndex((b) => at[0] >= b.x && at[0] < b.x + b.w && at[1] >= b.y && at[1] < b.y + b.d);
    if (hit >= 0) {
      const b = plan.bins[hit];
      setSelected(hit);
      setDrag({ kind: "move", index: hit, grab: [at[0] - b.x, at[1] - b.y], at: [b.x, b.y], moved: false });
    } else {
      setSelected(null);
      setDrag({ kind: "draw", from: at, to: at });
    }
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current, plan = planRef.current;
    if (stamp && !drag) setHover(cellAt(e.clientX, e.clientY, false));
    if (!drag) return;
    const at = cellAt(e.clientX, e.clientY);
    if (!at) return;
    if (drag.kind === "draw") setDrag({ ...drag, to: at });
    else {
      const b = plan.bins[drag.index];
      const x = Math.max(0, Math.min(plan.w - b.w, at[0] - drag.grab[0])), y = Math.max(0, Math.min(plan.d - b.d, at[1] - drag.grab[1]));
      if (x !== drag.at[0] || y !== drag.at[1]) setDrag({ ...drag, at: [x, y], moved: true });
    }
  };
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    onMove(e);
    const drag = dragRef.current, plan = planRef.current;
    if (drag?.kind === "draw") add(span(drag.from, drag.to));
    else if (drag?.kind === "move" && drag.moved) {
      const b = plan.bins[drag.index];
      const r = { ...b, x: drag.at[0], y: drag.at[1] };
      if (fits(plan, r, drag.index)) setPlan({ ...plan, bins: plan.bins.map((x, i) => (i === drag.index ? r : x)) });
    }
    setDrag(null);
  };

  const remove = useCallback(
    (i: number) => {
      setPlan((x) => ({ ...x, bins: x.bins.filter((_, k) => k !== i) }));
      setSelected(null);
    },
    [setPlan],
  );
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, select, textarea")) return;
      if (e.key === "Escape") {
        setStamp(null);
        setHover(null);
        setSelected(null);
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selected !== null) {
        e.preventDefault();
        remove(selected);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [selected, remove]);

  /** Every empty cell gets a 1×1 bin. */
  const fillGaps = () => {
    const taken = new Set<number>();
    for (const b of plan.bins) for (let x = b.x; x < b.x + b.w; x++) for (let y = b.y; y < b.y + b.d; y++) taken.add(y * plan.w + x);
    const more: PlanBin[] = [];
    for (let y = 0; y < plan.d; y++) for (let x = 0; x < plan.w; x++) if (!taken.has(y * plan.w + x)) more.push({ x, y, w: 1, d: 1, divx: 1, divy: 1 });
    setBins((bins) => [...bins, ...more]);
  };

  // What's drawn as a ghost: a rectangle being drawn, a bin being moved, or the armed size under the pointer.
  const ghost: (Rect & { ok: boolean }) | null =
    drag?.kind === "draw"
      ? { ...span(drag.from, drag.to), ok: fits(plan, span(drag.from, drag.to)) }
      : drag?.kind === "move" && drag.moved
        ? (() => {
            const b = plan.bins[drag.index];
            const r = { x: drag.at[0], y: drag.at[1], w: b.w, d: b.d };
            return { ...r, ok: fits(plan, r, drag.index) };
          })()
        : stamp && hover
          ? (() => {
              const r = { x: hover[0], y: hover[1], w: stamp.w, d: stamp.d };
              return { ...r, ok: fits(plan, r) };
            })()
          : null;

  const covered = plan.bins.reduce((a, b) => a + b.w * b.d, 0);
  const counts = new Map<string, number>();
  for (const b of plan.bins) {
    const k = b.file ? (titles.get(b.file) ?? "add-on") : `${Math.min(b.w, b.d)}×${Math.max(b.w, b.d)}`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const sel = selected !== null ? plan.bins[selected] : null;
  const setSel = (p: Partial<PlanBin>) => selected !== null && setBins((bins) => bins.map((b, i) => (i === selected ? { ...b, ...p } : b)));
  const turned = sel && selected !== null ? { ...sel, w: sel.d, d: sel.w, divx: sel.divy, divy: sel.divx } : null;
  const bare = (p: GridPlan) => ({ ...p, bins: p.bins.map(({ x, y, w, d, divx, divy, file }) => (file ? { x, y, w, d, file } : { x, y, w, d, divx: divx ?? 1, divy: divy ?? 1 })) });

  const make = useMutation({
    mutationFn: () => api<Recipe & { grid: [number, number] }>(`/api/libraries/${lib.slug}/plan`, { method: "POST", json: bare(plan) }),
    onSuccess: (r) => {
      setResult(r);
      if (!name) setName(r.name);
      void qc.invalidateQueries({ queryKey: ["library", lib.slug] });
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const editing = kitId && kit.data?.recipe === "gridfinity-plan" && (kit.data.mine || lib.mine) ? kit.data : null;
  const save = useMutation({
    mutationFn: async () => {
      const r = result ?? (await api<Recipe>(`/api/libraries/${lib.slug}/plan`, { method: "POST", json: bare(plan) }));
      const body = { name: name.trim() || r.name, recipe: "gridfinity-plan", options: bare(plan), checks: r.checks, items: r.items.map(({ fileId, qty, role }) => ({ fileId, qty, role })), hardware: [] };
      if (editing) {
        await api(`/api/libraries/${lib.slug}/kits/${editing.id}`, { method: "PUT", json: { ...body, notes: editing.notes } });
        return { id: editing.id, fresh: false };
      }
      return { ...(await api<{ id: number }>(`/api/libraries/${lib.slug}/kits`, { method: "POST", json: body })), fresh: true };
    },
    onSuccess: (k) => {
      toast({ text: "Kit saved", tone: "good" });
      void qc.invalidateQueries({ queryKey: ["kits", lib.slug] });
      void qc.invalidateQueries({ queryKey: ["kit", lib.slug] });
      void qc.invalidateQueries({ queryKey: ["library", lib.slug] });
      nav(`/library/${lib.slug}/kits/${k.id}${k.fresh ? "#print" : ""}`);
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });

  const files = new Map(lib.files.map((f) => [f.id, f]));
  const mm = (u: number) => (u * 7 + (plan.lip ? 4.4 : 0)).toFixed(1);
  return (
    <section className="card space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-bold">{editing ? `Laying out “${editing.name}” again` : "Grid planner"}</h2>
          <p className="text-xs text-muted">Pick a baseplate and a height, then draw bins on the grid: drag across empty cells, drag a size from below, or pick a size and click. Drag a bin to move it.</p>
        </div>
        {editing && (
          <button className="btn-ghost py-1 text-sm" onClick={() => (setParams({ tab: "plan" }), setPlan(BLANK), setName(""))}>
            Start a new plan
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Num label="Wide" value={plan.w} onChange={(w) => resize(w, plan.d)} min={1} max={30} suffix="cells" />
        <Num label="Deep" value={plan.d} onChange={(d) => resize(plan.w, d)} min={1} max={30} suffix="cells" />
        <Num label="Tall" value={plan.h} onChange={(h) => set({ h })} min={1} max={30} step={0.5} suffix={`units · ${mm(plan.h)} mm`} />
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Tick label="Finger scoop" on={plan.scoop} set={(scoop) => set({ scoop })} />
        <Tick label="Label tabs" on={plan.tabs} set={(tabs) => set({ tabs })} />
        <Tick label="Stacking lip" on={plan.lip} set={(lip) => set({ lip })} />
        <select className="input !w-auto py-1" value={plan.holes} onChange={(e) => set({ holes: e.target.value as Holes })} aria-label="Base holes">
          {HOLES.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <Tick label="Baseplate in the kit" on={plan.baseplate} set={(baseplate) => set({ baseplate })} />
        {plan.baseplate && <Tick label="Magnets in the baseplate" on={plan.magnets} set={(magnets) => set({ magnets })} />}
      </div>
      <p className="text-xs text-muted tabular">
        {plan.w * 42} × {plan.d * 42} mm baseplate, {plan.w * plan.d} cells. Cells are 42 mm.
      </p>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="label w-16">Sizes</span>
        {PALETTE.map((s) => {
          const on = stamp && sameStamp(stamp, { w: s[0], d: s[1] });
          return (
            <button
              key={s.join("x")}
              className={`chip min-h-[30px] touch-none select-none ${on ? "border-ginger bg-ginger/15 text-ink" : ""}`}
              aria-pressed={!!on}
              title={`${s[0]} across × ${s[1]} front to back: drag onto the grid, or click then click cells`}
              onPointerDown={(e) => startPalette(e, { w: s[0], d: s[1] })}
            >
              {s[0]}×{s[1]}
            </button>
          );
        })}
        {stamp && <span className="text-xs text-muted">Click cells to place {stamp.file ? titles.get(stamp.file) : `${stamp.w}×${stamp.d} bins`}; Esc to stop.</span>}
      </div>
      {addons.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="label w-16">Add-ons</span>
          {addons.map(({ f, w, d }) => {
            const on = stamp?.file === f.id;
            return (
              <button
                key={f.id}
                className={`chip min-h-[30px] touch-none select-none ${on ? "border-teal bg-teal/15 text-ink" : ""}`}
                aria-pressed={on}
                title={`${f.title}, ${w} across × ${d} front to back, ${(f.size?.[2] ?? 0).toFixed(1)} mm tall: drag onto the grid, or click then click cells`}
                onPointerDown={(e) => startPalette(e, { w, d, file: f.id })}
              >
                {f.title} <span className="text-muted tabular">{w}×{d}</span>
              </button>
            );
          })}
        </div>
      )}

      <div ref={wrap} className="w-full">
        <div className="mb-1 text-center text-[11px] uppercase tracking-wide text-muted" style={{ width: plan.w * cs }}>
          Back
        </div>
        <div
          ref={grid}
          className={`relative touch-none select-none rounded-md border border-line bg-bg2 ${stamp ? "cursor-copy" : "cursor-crosshair"}`}
          style={{
            width: plan.w * cs + 2,
            height: plan.d * cs + 2,
            backgroundImage: "linear-gradient(to right, rgb(var(--line, 128 128 128) / 0.6) 1px, transparent 1px), linear-gradient(to bottom, rgb(var(--line, 128 128 128) / 0.6) 1px, transparent 1px)",
            backgroundSize: `${cs}px ${cs}px`,
            backgroundPosition: "1px 1px",
          }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={() => setDrag(null)}
          onPointerLeave={() => setHover(null)}
          role="application"
          aria-label={`Baseplate ${plan.w} by ${plan.d} cells with ${plan.bins.length} bins`}
        >
          {plan.bins.map((b, i) => {
            const moving = drag?.kind === "move" && drag.index === i && drag.moved;
            return <BinBox key={i} b={b} cs={cs} tabs={plan.tabs} selected={selected === i} faded={moving} title={b.file ? titles.get(b.file) : undefined} />;
          })}
          {ghost && (
            <div
              className={`pointer-events-none absolute rounded-md border-2 border-dashed ${ghost.ok ? "border-ginger bg-ginger/20" : "border-bad bg-bad/15"}`}
              style={{ left: ghost.x * cs + 2, top: ghost.y * cs + 2, width: ghost.w * cs - 3, height: ghost.d * cs - 3 }}
            />
          )}
        </div>
        <div className="mt-1 text-center text-[11px] uppercase tracking-wide text-muted" style={{ width: plan.w * cs }}>
          Front
        </div>
      </div>

      {sel && selected !== null ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-ginger/50 bg-ginger/5 p-2 text-sm">
          <b className="tabular">
            {sel.file ? `${titles.get(sel.file) ?? "Add-on"}, ${sel.w}×${sel.d}` : `${sel.w}×${sel.d} bin`}
          </b>
          {!sel.file && (
            <>
              <Num label="Compartments across" value={sel.divx ?? 1} onChange={(divx) => setSel({ divx })} min={0} max={12} />
              <Num label="front to back" value={sel.divy ?? 1} onChange={(divy) => setSel({ divy })} min={0} max={12} />
            </>
          )}
          <button className="btn-ghost py-1" disabled={!turned || !fits(plan, turned, selected)} onClick={() => turned && setSel(turned)} title="Turn it a quarter turn where it stands">
            Turn
          </button>
          <button className="btn-ghost py-1 text-bad" onClick={() => remove(selected)}>
            Remove
          </button>
        </div>
      ) : (
        <p className="text-xs text-muted">Click a bin to give it compartments, turn it or take it off (Delete works too). Add-ons from the Files tab go on like bins.</p>
      )}

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="tabular">
          {plan.bins.length} bin{plan.bins.length === 1 ? "" : "s"}
          {counts.size > 0 && `: ${[...counts].map(([k, n]) => `${n} × ${k}`).join(", ")}`}
          {" · "}
          {plan.w * plan.d - covered} empty cell{plan.w * plan.d - covered === 1 ? "" : "s"}
        </span>
        <span className="flex-1" />
        <button className="btn-ghost py-1" disabled={covered === plan.w * plan.d} onClick={fillGaps}>
          Fill the gaps with 1×1
        </button>
        <button className="btn-ghost py-1" disabled={plan.bins.length === 0} onClick={() => (setBins(() => []), setSelected(null))}>
          Clear
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <input className="input min-w-0 flex-1 py-1 font-semibold" value={name} onChange={(e) => setName(e.target.value)} placeholder="Kit name" aria-label="Kit name" maxLength={120} />
        <button className="btn-ghost py-1" disabled={plan.bins.length === 0 || make.isPending} onClick={() => make.mutate()}>
          {make.isPending ? "Making the files…" : "List the files"}
        </button>
        <button className="btn-primary py-1" disabled={plan.bins.length === 0 || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? "Saving…" : editing ? "Save the kit" : "Save and add to a project"}
        </button>
      </div>
      {result && (
        <div className="space-y-3">
          <ItemList slug={lib.slug} items={result.items} files={files} colours={lib.colours} filaments={[]} />
          <Checks checks={result.checks} />
        </div>
      )}
    </section>
  );
}

function BinBox({ b, cs, tabs, selected, faded, title }: { b: PlanBin; cs: number; tabs: boolean; selected: boolean; faded?: boolean; title?: string }) {
  const dx = b.divx ?? 1, dy = b.divy ?? 1;
  const w = b.w * cs - 3, h = b.d * cs - 3;
  if (b.file)
    return (
      <div
        data-bin
        className={`absolute overflow-hidden rounded-md border-2 ${selected ? "border-teal bg-teal/30" : "border-teal/60 bg-teal/15"} ${faded ? "opacity-40" : ""}`}
        style={{ left: b.x * cs + 2, top: b.y * cs + 2, width: w, height: h }}
        title={title}
      >
        {cs * Math.min(b.w, b.d) >= 28 && <div className="pointer-events-none absolute inset-0 grid place-items-center p-1 text-center text-xs font-semibold leading-tight text-ink/80">{title ?? "Add-on"}</div>}
      </div>
    );
  return (
    <div
      data-bin
      className={`absolute overflow-hidden rounded-md border-2 ${selected ? "border-ginger bg-ginger/30" : "border-ginger/60 bg-ginger/15"} ${faded ? "opacity-40" : ""}`}
      style={{ left: b.x * cs + 2, top: b.y * cs + 2, width: w, height: h }}
    >
      {tabs && dx > 0 && dy > 0 && <div className="absolute inset-x-1 top-0.5 h-1 rounded-full bg-ginger/50" />}
      {dx > 1 &&
        Array.from({ length: dx - 1 }, (_, i) => <div key={`x${i}`} className="absolute inset-y-1 border-l border-ginger/60" style={{ left: ((i + 1) * w) / dx }} />)}
      {dy > 1 &&
        Array.from({ length: dy - 1 }, (_, i) => <div key={`y${i}`} className="absolute inset-x-1 border-t border-ginger/60" style={{ top: ((i + 1) * h) / dy }} />)}
      {cs * Math.min(b.w, b.d) >= 28 && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center text-xs font-semibold text-ink/80 tabular">
          {b.w}×{b.d}
          {dx === 0 || dy === 0 ? " solid" : ""}
        </div>
      )}
    </div>
  );
}

/** A saved plan, drawn small and still (on the kit's page). */
export function PlanMap({ plan, max = 360, titles }: { plan: GridPlan; max?: number; titles?: Map<number, string> }) {
  const cs = Math.max(10, Math.min(40, Math.floor(max / Math.max(plan.w, plan.d))));
  return (
    <div className="inline-block">
      <div
        className="relative rounded-md border border-line bg-bg2"
        style={{
          width: plan.w * cs + 2,
          height: plan.d * cs + 2,
          backgroundImage: "linear-gradient(to right, rgb(var(--line, 128 128 128) / 0.6) 1px, transparent 1px), linear-gradient(to bottom, rgb(var(--line, 128 128 128) / 0.6) 1px, transparent 1px)",
          backgroundSize: `${cs}px ${cs}px`,
          backgroundPosition: "1px 1px",
        }}
        role="img"
        aria-label={`Baseplate ${plan.w} by ${plan.d} cells with ${plan.bins.length} bins`}
      >
        {plan.bins.map((b, i) => (
          <BinBox key={i} b={b} cs={cs} tabs={plan.tabs ?? true} selected={false} title={b.file ? titles?.get(b.file) : undefined} />
        ))}
      </div>
      <div className="mt-1 text-center text-[11px] uppercase tracking-wide text-muted">Front</div>
    </div>
  );
}
