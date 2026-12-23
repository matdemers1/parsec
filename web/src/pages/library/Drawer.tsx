import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { decodePreview } from "../../../../src/shared/preview.ts";
import { Loading, Spinner } from "../../components/bits.tsx";
import { Dialog, DialogActions, Popover, Switch, useAsk } from "../../components/dialog.tsx";
import { Icon } from "../../components/icons.tsx";
import { ModelView } from "../../components/ModelView.tsx";
import { FilterSelect, PageHead, Segmented, SettingRow, SettingsCard, Stepper } from "../../components/ui.tsx";
import { api } from "../../lib/api.ts";
import { binCost, CELL, floorCost, floorPieces, HOLES, tallMm } from "../../lib/bins.ts";
import { addBin, addFloor, MeshBuilder } from "../../lib/drawerMesh.ts";
import { hours, kg } from "../../lib/format.ts";
import { bareItems, count, insertCells, inserts, useKit, useLibraries, useLibrary, type GridPlan, type Holes, type Kit, type LibraryData, type PlanBin, type Recipe, type Role } from "../../lib/library.ts";
import { useSession } from "../../lib/session.tsx";
import { useShelf } from "../../lib/shelf.ts";
import { useToast } from "../../lib/toast.tsx";
import { Fact, Facts, Thumb } from "./bits.tsx";
import { useRoleFilaments } from "./KitParts.tsx";
import { BinBox, gridLook } from "./PlanMap.tsx";

/**
 * Plan a drawer (PARSEC-T-44.4): bins drawn, dropped and moved on the drawer's squares, all one height, each in one of
 * the kit's colors. Inserts go on it too, at their own size. It's kept as a kit: the files, and the plan to change later.
 */

const BLANK: GridPlan = { w: 6, d: 4, h: 6, lip: true, tabs: true, scoop: true, holes: "refined", baseplate: true, magnets: false, bins: [] };
const PALETTE: [number, number][] = [[1, 1], [1, 2], [2, 1], [2, 2], [1, 3], [3, 1], [2, 3], [3, 2], [3, 3]];
const MAX_BIN = 12;

type Rect = { x: number; y: number; w: number; d: number };
/** What a click or a drop puts down: a bin of this size, or an insert. */
type Stamp = { w: number; d: number; file?: number };
type Drag = { kind: "draw"; from: [number, number]; to: [number, number] } | { kind: "move"; index: number; grab: [number, number]; at: [number, number]; moved: boolean } | null;

const draftKey = (slug: string) => `parsec.gridplan.${slug}`;
function loadDraft(slug: string): GridPlan | null {
  try {
    const raw = localStorage.getItem(draftKey(slug));
    return raw ? { ...BLANK, ...(JSON.parse(raw) as GridPlan) } : null;
  } catch {
    return null;
  }
}
/** Does this sit in the drawer without covering any bin but `skip`? */
function fits(plan: GridPlan, r: Rect, skip = -1) {
  if (r.x < 0 || r.y < 0 || r.x + r.w > plan.w || r.y + r.d > plan.d || r.w > MAX_BIN || r.d > MAX_BIN) return false;
  return plan.bins.every((b, i) => i === skip || b.x >= r.x + r.w || r.x >= b.x + b.w || b.y >= r.y + r.d || r.y >= b.y + b.d);
}
const same = (a: Stamp, b: Stamp) => a.w === b.w && a.d === b.d && a.file === b.file;
const span = (a: [number, number], b: [number, number]): Rect => ({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]) + 1, d: Math.abs(a[1] - b[1]) + 1 });
const bare = (p: GridPlan) => ({ ...p, bins: p.bins.map(({ x, y, w, d, divx, divy, file, role }) => ({ x, y, w, d, ...(file ? { file } : { divx: divx ?? 1, divy: divy ?? 1 }), ...(role && role !== "body" ? { role } : {}) })) });

export function PlanDrawer() {
  const { slug } = useParams();
  const { can } = useSession();
  const lib = useLibrary(slug);
  if (!lib.data) return <Loading q={lib} what="this model set" />;
  if (!lib.data.generated || !can("library.edit")) return <Navigate to={`/library/${slug}`} replace />;
  return <Planner lib={lib.data} />;
}

function Planner({ lib }: { lib: LibraryData }) {
  const { can } = useSession();
  const { prompt } = useAsk();
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const colours = useRoleFilaments(lib);
  const hexes: Record<Role, string> = { body: colours.body.hex, dark: colours.dark.hex, accent: colours.accent.hex };
  const [params, setParams] = useSearchParams();
  const kitId = Number(params.get("kit")) || null;
  const [view, setView] = useState<"flat" | "3d">("flat");
  const [plan, setPlanState] = useState<GridPlan>(() => loadDraft(lib.slug) ?? BLANK);
  // Pointer events can outrun renders, so the plan and the drag are read from refs; state is for drawing.
  const planRef = useRef(plan);
  const setPlan = useCallback((f: GridPlan | ((p: GridPlan) => GridPlan)) => {
    planRef.current = typeof f === "function" ? f(planRef.current) : f;
    setPlanState(planRef.current);
  }, []);
  const [selected, setSelected] = useState<number | null>(null);
  const [stamp, setStamp] = useState<Stamp | null>(null);
  const [hover, setHover] = useState<[number, number] | null>(null);
  const [drag, setDragState] = useState<Drag>(null);
  const dragRef = useRef<Drag>(null);
  const setDrag = (d: Drag) => {
    dragRef.current = d;
    setDragState(d);
  };
  const [more, setMore] = useState<HTMLElement | null>(null);
  const [stacking, setStacking] = useState(false);
  const libs = useLibraries();
  const vault = libs.data?.find((l) => l.profile === "vault-ussa");

  // Only the ones with a size in squares can go in a drawer.
  const own = inserts(lib).flatMap((f) => {
    const c = insertCells(f);
    return c ? [{ f, w: c[0], d: c[1] }] : [];
  });
  const titles = new Map(own.map(({ f }) => [f.id, f.title]));

  // Changing a saved kit: its plan takes the draft's place, once, so a refetch can't undo what's been moved since.
  const kit = useKit(lib.slug, kitId);
  const loaded = useRef<number | null>(null);
  useEffect(() => {
    const k = kit.data;
    if (k?.recipe === "gridfinity-plan" && k.options && loaded.current !== k.id) {
      loaded.current = k.id;
      setPlan({ ...BLANK, ...(k.options as GridPlan) });
      setSelected(null);
    }
  }, [kit.data]);
  const editing: Kit | null = kitId && kit.data?.recipe === "gridfinity-plan" && (kit.data.mine || lib.mine) ? kit.data : null;
  useEffect(() => {
    try {
      localStorage.setItem(draftKey(lib.slug), JSON.stringify(plan));
    } catch {
      // A private window: the draft just isn't kept.
    }
  }, [plan, lib.slug]);

  const set = (p: Partial<GridPlan>) => setPlan((x) => ({ ...x, ...p }));
  /** A new size for the drawer: bins that no longer fit come out. */
  const resize = (w: number, d: number) => {
    const keep = plan.bins.filter((b) => b.x + b.w <= w && b.y + b.d <= d), off = plan.bins.length - keep.length;
    if (off) toast({ text: `${count(off, "bin")} no longer fit and came out`, tone: "bad" });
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
  /** From the keyboard: into the first place it fits. */
  const addAnywhere = (s: Stamp) => {
    for (let y = 0; y < plan.d; y++) for (let x = 0; x < plan.w; x++) if (add({ x, y, w: s.w, d: s.d }, s.file)) return;
    toast({ text: "There's no room for that one", tone: "bad" });
  };

  // The squares are as big as the space allows.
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
  }, [view]);
  const cs = Math.max(16, Math.min(104, Math.floor(width / plan.w), Math.floor(560 / plan.d)));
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

  // Dragged from the sizes onto the squares; a click picks a size up, to click into place as often as you like.
  const pickUp = (e: ReactPointerEvent, size: Stamp) => {
    e.preventDefault();
    if (view === "3d") return setView("flat"), setStamp(size);
    setStamp(stamp && same(stamp, size) ? null : size);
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
    if (stamp) return void add({ x: at[0], y: at[1], w: stamp.w, d: stamp.d }, stamp.file);
    grid.current?.setPointerCapture(e.pointerId);
    const p = planRef.current;
    const hit = p.bins.findIndex((b) => at[0] >= b.x && at[0] < b.x + b.w && at[1] >= b.y && at[1] < b.y + b.d);
    if (hit >= 0) {
      const b = p.bins[hit];
      setSelected(hit);
      setDrag({ kind: "move", index: hit, grab: [at[0] - b.x, at[1] - b.y], at: [b.x, b.y], moved: false });
    } else {
      setSelected(null);
      setDrag({ kind: "draw", from: at, to: at });
    }
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const now = dragRef.current, p = planRef.current;
    if (stamp && !now) setHover(cellAt(e.clientX, e.clientY, false));
    if (!now) return;
    const at = cellAt(e.clientX, e.clientY);
    if (!at) return;
    if (now.kind === "draw") return setDrag({ ...now, to: at });
    const b = p.bins[now.index];
    const x = Math.max(0, Math.min(p.w - b.w, at[0] - now.grab[0])), y = Math.max(0, Math.min(p.d - b.d, at[1] - now.grab[1]));
    if (x !== now.at[0] || y !== now.at[1]) setDrag({ ...now, at: [x, y], moved: true });
  };
  const moveTo = (i: number, x: number, y: number) => {
    const p = planRef.current, r = { ...p.bins[i], x, y };
    if (fits(p, r, i)) setPlan({ ...p, bins: p.bins.map((b, k) => (k === i ? r : b)) });
  };
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    onMove(e);
    const now = dragRef.current;
    if (now?.kind === "draw") add(span(now.from, now.to));
    else if (now?.kind === "move" && now.moved) moveTo(now.index, ...now.at);
    setDrag(null);
  };
  const remove = useCallback((i: number) => (setPlan((x) => ({ ...x, bins: x.bins.filter((_, k) => k !== i) })), setSelected(null)), [setPlan]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, select, textarea, [role=dialog], [role=menu]")) return;
      if (e.key === "Escape") {
        setStamp(null);
        setHover(null);
        setSelected(null);
      }
      if (selected === null) return;
      const step = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        remove(selected);
      } else if (step) {
        const b = planRef.current.bins[selected];
        e.preventDefault();
        moveTo(selected, b.x + step[0], b.y + step[1]);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [selected, remove]);
  /** Every empty square gets a bin of its own. */
  const fillGaps = () => {
    const taken = new Set<number>();
    for (const b of plan.bins) for (let x = b.x; x < b.x + b.w; x++) for (let y = b.y; y < b.y + b.d; y++) taken.add(y * plan.w + x);
    const add: PlanBin[] = [];
    for (let y = 0; y < plan.d; y++) for (let x = 0; x < plan.w; x++) if (!taken.has(y * plan.w + x)) add.push({ x, y, w: 1, d: 1, divx: 1, divy: 1 });
    setPlan((p) => ({ ...p, bins: [...p.bins, ...add] }));
  };

  // Where something would land: a bin being drawn or moved, or the size picked up under the pointer.
  const landing = ((): (Rect & { ok: boolean }) | null => {
    const at = (r: Rect, skip?: number) => ({ ...r, ok: fits(plan, r, skip) });
    if (drag?.kind === "draw") return at(span(drag.from, drag.to));
    if (drag?.kind === "move") return drag.moved ? at({ ...plan.bins[drag.index], x: drag.at[0], y: drag.at[1] }, drag.index) : null;
    return stamp && hover ? at({ x: hover[0], y: hover[1], w: stamp.w, d: stamp.d }) : null;
  })();

  const save = useMutation({
    mutationFn: async (v: { name: string; then: string }) => {
      const r = await api<Recipe>(`/api/libraries/${lib.slug}/plan`, { method: "POST", json: bare(plan) });
      const body = { name: v.name || r.name, recipe: "gridfinity-plan", options: bare(plan), checks: r.checks, items: bareItems(r.items), hardware: [] };
      if (editing) return await api(`/api/libraries/${lib.slug}/kits/${editing.id}`, { method: "PUT", json: { ...body, notes: editing.notes } }), { id: editing.id, then: v.then };
      return { ...(await api<{ id: number }>(`/api/libraries/${lib.slug}/kits`, { method: "POST", json: body })), then: v.then };
    },
    onSuccess: async ({ id, then }) => {
      toast({ text: "Kit saved", tone: "good" });
      await Promise.all(["kits", "kit", "library"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
      nav(`/library/${lib.slug}/kits/${id}${then}`);
    },
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const keep = async (then: "" | "#project") => {
    const name = editing?.name ?? (await prompt({ title: then ? "Put it in a project" : "Save as a kit", body: then ? "It's kept as a kit too, so you can print it again or change it." : "You can print it again, or change the layout later.", label: "Name", value: `Drawer bins, ${plan.w} by ${plan.d}`, action: then ? "Next" : "Save it", check: (v) => !v && "Give it a name" }));
    if (name) save.mutate({ name, then });
  };

  const covered = plan.bins.reduce((a, b) => a + b.w * b.d, 0), empty = plan.w * plan.d - covered;
  const sel = selected !== null ? plan.bins[selected] : undefined;
  const setSel = (p: Partial<PlanBin>) => setPlan((x) => ({ ...x, bins: x.bins.map((b, i) => (i === selected ? { ...b, ...p } : b)) }));
  const turned = sel && { ...sel, w: sel.d, d: sel.w, divx: sel.divy, divy: sel.divx };
  const shapeOf = (b: PlanBin) => ({ w: b.w, d: b.d, h: plan.h, divx: b.divx ?? 1, divy: b.divy ?? 1, scoop: plan.scoop, tabs: plan.tabs, lip: plan.lip, holes: plan.holes });
  const mayPut = can("projects.edit") && can("kits.edit");
  const busy = save.isPending || !plan.bins.length;
  const sizeName = (w: number, d: number) => `${w} × ${d}`;
  const chip = (s: Stamp, label: string, inside: React.ReactNode) => (
    <button key={label} type="button" aria-pressed={!!stamp && same(stamp, s)} title={`${label}: drag it onto the squares, or click it and then a square`} className={`flex h-11 shrink-0 touch-none select-none items-center gap-2.5 rounded-xl px-3.5 text-sm font-semibold tabular ${stamp && same(stamp, s) ? "bg-surface-selected" : "bg-surface-sunken hover:bg-surface-control"}`} onPointerDown={(e) => pickUp(e, s)} onClick={(e) => e.detail === 0 && addAnywhere(s)}>
      {inside}
    </button>
  );
  return (
    <div className="space-y-5">
      <PageHead back={{ to: "/library", label: "Library" }} title={editing ? editing.name : "Plan a drawer"} sub={editing ? "Changing a kit's layout. Saving changes the kit; projects that have it keep what they got." : "Drag across empty squares to draw a bin. Drag a bin to move it."}>
        <Segmented label="View" value={view} onChange={setView} options={[{ id: "flat", label: "Flat" }, { id: "3d", label: "3D" }]} />
        {editing && (
          <button type="button" className="btn-ghost" onClick={() => (setParams({}, { replace: true }), (loaded.current = null), setPlan(BLANK), setSelected(null))}>
            Start a new one
          </button>
        )}
        {can("kits.edit") && (
          <button type="button" className={mayPut ? "btn-ghost" : "btn-primary"} disabled={busy} onClick={() => void keep("")}>
            <Icon name="bookmark" className="h-4 w-4" />
            {editing ? "Save the kit" : "Save as a kit"}
          </button>
        )}
        {mayPut && (
          <button type="button" className="btn-primary" disabled={busy} onClick={() => void keep("#project")}>
            <Icon name="projects" className="h-4 w-4" />
            {save.isPending ? "Making the files…" : "Put it in a project"}
          </button>
        )}
      </PageHead>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-4">
          <section className="card min-w-0 p-4 sm:p-6" aria-label="The drawer">
            {view === "3d" ? (
              <Drawer3D lib={lib} plan={plan} hexes={hexes} shapeOf={shapeOf} />
            ) : (
              <div ref={wrap} className="overflow-hidden">
                <div className="mx-auto mb-2 text-center text-[13px] text-fg-muted">Back</div>
                <div
                  ref={grid}
                  className={`relative mx-auto touch-none select-none rounded-xl bg-surface-sunken ${stamp ? "cursor-copy" : "cursor-crosshair"}`}
                  style={{ width: plan.w * cs, height: plan.d * cs, ...gridLook(cs) }}
                  onPointerDown={onDown}
                  onPointerMove={onMove}
                  onPointerUp={onUp}
                  onPointerCancel={() => setDrag(null)}
                  onPointerLeave={() => setHover(null)}
                  role="group"
                  aria-label={`A drawer of ${plan.w} by ${plan.d} squares with ${count(plan.bins.length, "bin")} in it`}
                >
                  {plan.bins.map((b, i) => (
                    <BinBox key={i} b={b} cs={cs} hex={hexes[b.role ?? "body"]} tabs={plan.tabs} selected={selected === i} faded={drag?.kind === "move" && drag.index === i && drag.moved} title={b.file ? (titles.get(b.file) ?? "An insert") : undefined} />
                  ))}
                  {landing && <div className={`pointer-events-none absolute rounded-[10px] border-2 border-dashed ${landing.ok ? "border-fg bg-fg/10" : "border-status-bad bg-status-bad/15"}`} style={{ left: landing.x * cs + 3, top: landing.y * cs + 3, width: landing.w * cs - 6, height: landing.d * cs - 6 }} />}
                </div>
                <div className="mt-2 text-center text-[13px] text-fg-muted">Front</div>
                {/* Every bin can be reached without a mouse: arrows move it, Delete takes it out. */}
                <ul className="sr-only">
                  {plan.bins.map((b, i) => (
                    <li key={i}>
                      <button type="button" onFocus={() => setSelected(i)}>
                        {b.file ? titles.get(b.file) : `Bin ${sizeName(b.w, b.d)}`}, {b.x + 1} across, {b.y + 1} from the back
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="mt-5 flex flex-wrap items-center gap-2" role="group" aria-label="Sizes to add">
              {PALETTE.map(([w, d]) => chip({ w, d }, sizeName(w, d), <><span className="rounded-[3px] bg-fg-secondary" style={{ width: 7 * w, height: 7 * d }} />{sizeName(w, d)}</>))}
              {own.length > 0 && (
                <button type="button" className="flex h-11 items-center gap-2 rounded-xl bg-surface-sunken px-3.5 text-sm font-semibold hover:bg-surface-control sm:ml-auto" aria-haspopup="dialog" aria-expanded={!!more} onClick={(e) => setMore(more ? null : e.currentTarget)}>
                  Your inserts, {own.length}
                  <Icon name="down" className="h-4 w-4 text-fg-muted" />
                </button>
              )}
              {more && (
                <Popover at={more} label="Your inserts" width="w-80 max-w-[calc(100vw-2rem)] !p-2" onClose={() => setMore(null)}>
                  <ul className="max-h-[50vh] overflow-y-auto">
                    {own.map(({ f, w, d }) => (
                      <li key={f.id}>
                        <button type="button" className="flex w-full items-center gap-3 rounded-xl p-1.5 text-left hover:bg-surface-control" onClick={(e) => (setMore(null), e.detail === 0 ? addAnywhere({ w, d, file: f.id }) : (setView("flat"), setSelected(null), setStamp({ w, d, file: f.id })))}>
                          <Thumb slug={lib.slug} id={f.id} className="h-11 w-11 rounded-[11px]" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold">{f.title}</span>
                            <span className="block text-[13px] text-fg-secondary tabular">{sizeName(w, d)}, {Math.round(f.size?.[2] ?? 0)} mm tall</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </Popover>
              )}
            </div>
            {stamp && (
              <p className="mt-3 text-[13px] text-fg-secondary">
                Click a square to put {stamp.file ? titles.get(stamp.file) : `a ${sizeName(stamp.w, stamp.d)} bin`} there.{" "}
                <button type="button" className="link" onClick={() => setStamp(null)}>
                  Done
                </button>
              </p>
            )}
          </section>
          <Totals lib={lib} plan={plan} shapeOf={shapeOf} />
        </div>
        <div className="space-y-4">
          <SettingsCard title="Your drawer, inside">
            <SettingRow title="Wide">
              <Stepper value={plan.w} min={1} max={30} label="Width" show={(v) => `${v * CELL} mm`} onChange={(w) => resize(w, plan.d)} />
            </SettingRow>
            <SettingRow title="Deep">
              <Stepper value={plan.d} min={1} max={30} label="Depth" show={(v) => `${v * CELL} mm`} onChange={(d) => resize(plan.w, d)} />
            </SettingRow>
            <SettingRow title="Bins this tall">
              <Stepper value={plan.h} min={1} max={30} step={0.5} label="Height" show={(v) => `${tallMm(v, plan.lip)} mm`} onChange={(h) => set({ h })} />
            </SettingRow>
            <div className="space-y-1 py-3 text-[13px] text-fg-secondary">
              <p>
                {plan.w} by {plan.d} squares, {empty ? `${empty} empty` : "all full"}
              </p>
              <div className="-mx-2.5 flex flex-wrap">
                <button type="button" className="btn-quiet btn-sm !text-fg" disabled={!empty} onClick={fillGaps}>
                  Fill with 1 × 1
                </button>
                <button type="button" className="btn-quiet btn-sm !text-fg" disabled={!plan.bins.length} onClick={() => (setPlan((p) => ({ ...p, bins: [] })), setSelected(null), toast({ text: "Emptied", tone: "good", action: { label: "Undo", run: () => setPlan(plan) } }))}>
                  Empty it
                </button>
                {vault && can("kits.edit") && (
                  <button type="button" className="btn-quiet btn-sm !text-fg" onClick={() => setStacking(true)}>
                    Fit a stacking drawer instead
                  </button>
                )}
              </div>
            </div>
          </SettingsCard>
          {sel && selected !== null && (
            <SettingsCard
              title={sel.file ? (titles.get(sel.file) ?? "An insert") : `Bin, ${sizeName(sel.w, sel.d)}`}
              note={sel.file ? `${sizeName(sel.w, sel.d)} squares, as its maker made it` : undefined}
              right={
                <button type="button" className="icon-btn -mr-2" aria-label="Done with this one" onClick={() => setSelected(null)}>
                  <Icon name="close" className="h-4 w-4" />
                </button>
              }
            >
              {!sel.file && (
                <>
                  <SettingRow title="Compartments across">
                    <Stepper value={sel.divx ?? 1} max={12} label="compartments across" onChange={(divx) => setSel({ divx })} />
                  </SettingRow>
                  <SettingRow title="Front to back" note={!sel.divx || !sel.divy ? "None: it's a solid block" : undefined}>
                    <Stepper value={sel.divy ?? 1} max={12} label="compartments front to back" onChange={(divy) => setSel({ divy })} />
                  </SettingRow>
                </>
              )}
              <SettingRow title="Color">
                <span className="flex gap-2" role="radiogroup" aria-label="Color">
                  {(["body", "dark", "accent"] as const).map((r) => (
                    <button key={r} type="button" role="radio" aria-checked={(sel.role ?? "body") === r} aria-label={colours[r].name} title={colours[r].name} className={`filament-edge h-8 w-8 rounded-full ${(sel.role ?? "body") === r ? "outline outline-2 outline-offset-2 outline-fg" : ""}`} style={{ background: hexes[r] }} onClick={() => setSel({ role: r })} />
                  ))}
                </span>
              </SettingRow>
              <div className="-mx-2.5 flex flex-wrap py-2">
                <button type="button" className="btn-quiet btn-sm !text-fg" disabled={!turned || sel.w === sel.d || !fits(plan, turned, selected)} onClick={() => turned && setSel(turned)}>
                  Turn it
                </button>
                <button type="button" className="btn-quiet btn-sm !text-fg" onClick={() => remove(selected)}>
                  Take it out
                </button>
              </div>
            </SettingsCard>
          )}
          <SettingsCard title="Every bin has">
            <SettingRow title="Finger scoop">
              <Switch label="Finger scoop" on={plan.scoop} onChange={(scoop) => set({ scoop })} />
            </SettingRow>
            <SettingRow title="Label tab">
              <Switch label="Label tab" on={plan.tabs} onChange={(tabs) => set({ tabs })} />
            </SettingRow>
            <SettingRow title="Stacking lip">
              <Switch label="Stacking lip" on={plan.lip} onChange={(lip) => set({ lip })} />
            </SettingRow>
            <SettingRow title="Underneath">
              <FilterSelect setting label="Underneath" value={plan.holes} onChange={(v) => set({ holes: v as Holes })} options={HOLES.map((h) => ({ id: h.id, label: h.label.split(",")[0] }))} />
            </SettingRow>
          </SettingsCard>
          <SettingsCard title="Under them">
            <SettingRow title="Grid floor">
              <FilterSelect setting label="Grid floor" value={!plan.baseplate ? "none" : plan.magnets ? "magnets" : "thin"} onChange={(v) => set({ baseplate: v !== "none", magnets: v === "magnets" })} options={[{ id: "thin", label: "Thin" }, { id: "magnets", label: "With magnet holes" }, { id: "none", label: "None" }]} />
            </SettingRow>
          </SettingsCard>
        </div>
      </div>
      {stacking && vault && <StackingDrawer lib={lib} vault={vault.slug} onClose={() => setStacking(false)} />}
    </div>
  );
}

/** What the plan comes to, from the files already made and a close guess at the rest. */
function Totals({ lib, plan, shapeOf }: { lib: LibraryData; plan: GridPlan; shapeOf: (b: PlanBin) => Parameters<typeof binCost>[0] }) {
  const { signedIn } = useSession();
  const shelf = useShelf(signedIn);
  const by: Record<Role, number> = { body: 0, dark: 0, accent: 0 };
  let time = 0;
  for (const b of plan.bins) {
    const f = b.file ? lib.files.find((x) => x.id === b.file) : null;
    const c = b.file ? { grams: f?.grams ?? 0, hours: f?.hours ?? 0 } : binCost(shapeOf(b), lib.files);
    by[b.role ?? "body"] += c.grams;
    time += c.hours;
  }
  const pieces = plan.baseplate ? floorPieces(plan.w, plan.d, lib.printers) : 0;
  if (pieces) {
    const c = floorCost(plan.w, plan.d);
    by.body += c.grams;
    time += c.hours;
  }
  const grams = by.body + by.dark + by.accent;
  const short = shelf.data?.started && (Object.keys(by) as Role[]).some((r) => by[r] > (shelf.data.filaments.find((f) => f.code === lib.colours[r])?.onHand ?? 0));
  const inserted = plan.bins.filter((b) => b.file).length, bins = plan.bins.length - inserted;
  const words = [bins && count(bins, "bin"), inserted && count(inserted, "insert"), pieces && (pieces > 1 ? `a floor in ${pieces}` : "a floor")].filter(Boolean) as string[];
  const widest = Math.max(0, ...plan.bins.map((b) => Math.max(b.w, b.d))) * CELL;
  const small = lib.printers.filter((p) => Math.max(p.bed.x, p.bed.y) < widest);
  return (
    <Facts>
      <Fact label="Pieces">{words.length ? words.slice(0, -1).join(", ") + (words.length > 1 ? " and " : "") + words[words.length - 1] : "None yet"}</Fact>
      <Fact label="Printing">About {hours(time)}</Fact>
      <Fact label="Filament" tone={short ? "text-status-warn" : ""}>
        About {kg(grams)}
        {shelf.data?.started && plan.bins.length > 0 && (short ? ", more than you have" : ", all on your shelf")}
      </Fact>
      {lib.printers.length > 0 && <Fact label="Fits">{small.length === lib.printers.length ? "No printer whole" : small.length ? `Not ${small.map((p) => p.name).join(" or ")}` : "Every printer"}</Fact>}
    </Facts>
  );
}

/** The drawer in 3D, drawn here from the plan: nothing has to be made first. */
function Drawer3D({ lib, plan, hexes, shapeOf }: { lib: LibraryData; plan: GridPlan; hexes: Record<Role, string>; shapeOf: (b: PlanBin) => Parameters<typeof addBin>[3] }) {
  const ids = [...new Set(plan.bins.flatMap((b) => (b.file ? [b.file] : [])))];
  const models = useQueries({
    queries: ids.map((id) => ({
      queryKey: ["preview", lib.slug, id],
      queryFn: async () => {
        const r = await fetch(`/api/libraries/${lib.slug}/files/${id}/preview.bin`, { credentials: "same-origin" });
        if (!r.ok) throw new Error("No 3D preview yet");
        return decodePreview(await r.arrayBuffer());
      },
      staleTime: Infinity,
    })),
  });
  const ready = models.map((m) => (m.data ? 1 : 0)).join("");
  const mesh = useMemo(() => {
    const m = new MeshBuilder();
    // On a screen the flat plan's front is at the bottom, so depth counts from the other end here.
    m.colour("#5b5b5b");
    addFloor(m, plan.w, plan.d);
    for (const b of plan.bins) {
      m.colour(hexes[b.role ?? "body"]);
      const x = b.x * CELL, y = (plan.d - b.y - b.d) * CELL;
      if (!b.file) addBin(m, x, y, shapeOf(b));
      else {
        const model = models[ids.indexOf(b.file)]?.data, f = lib.files.find((y) => y.id === b.file), cells = f && insertCells(f);
        if (model) m.model(model, x + (b.w * CELL) / 2, y + (b.d * CELL) / 2, !!cells && cells[0] !== b.w);
        else m.box(x + 1, y + 1, 0, x + b.w * CELL - 1, y + b.d * CELL - 1, f?.size?.[2] ?? 20);
      }
    }
    return m.done();
  }, [plan, ready, hexes.body, hexes.dark, hexes.accent]);
  return <ModelView mesh={mesh} steady label={`The drawer in 3D: ${count(plan.bins.length, "bin")}`} className="h-[52vh] min-h-[300px] rounded-2xl bg-surface-viewer lg:max-h-[600px]" />;
}

type Layout = "cells" | "rows" | "columns" | "pairs" | "one";
const LAYOUTS: { id: Layout; label: string }[] = [
  { id: "pairs", label: "2 × 2 bins, the rest in strips" },
  { id: "cells", label: "A small bin in every square" },
  { id: "rows", label: "Rows across" },
  { id: "columns", label: "Columns front to back" },
  { id: "one", label: "One big bin" },
];

/** Bins sized to one of the stacking drawers' own floors, kept as a kit to print beside it (PARSEC-T-11.4). */
function StackingDrawer({ lib, vault, onClose }: { lib: LibraryData; vault: string; onClose: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const [o, setO] = useState({ family: "M" as "S" | "M" | "L", depth: 5, height: "1F" as "1F" | "2F" | "4F", layout: "pairs" as Layout, lip: true, holes: "refined" as Holes, split: 1, h: 0 });
  const set = (p: Partial<typeof o>) => setO((x) => ({ ...x, ...p }));
  // It makes the files as it goes, so wait for the choosing to stop.
  const [asked, setAsked] = useState(o);
  useEffect(() => {
    const t = setTimeout(() => setAsked(o), 350);
    return () => clearTimeout(t);
  }, [o]);
  const recipe = useQuery({
    queryKey: ["fill", lib.slug, vault, asked],
    queryFn: () => api<Recipe & { grid: [number, number]; units: number }>(`/api/libraries/${lib.slug}/fill`, { method: "POST", json: { vault, ...asked, h: asked.h || undefined } }),
    placeholderData: (was) => was,
  });
  const r = recipe.data;
  useEffect(() => void (r && qc.invalidateQueries({ queryKey: ["library", lib.slug] })), [r]);
  const save = useMutation({
    mutationFn: () => api<{ id: number }>(`/api/libraries/${lib.slug}/kits`, { method: "POST", json: { name: r!.name, recipe: "gridfinity-fill", checks: r!.checks, items: bareItems(r!.items), hardware: [] } }),
    onSuccess: (k) => (toast({ text: "Kit saved", tone: "good" }), void qc.invalidateQueries({ queryKey: ["kits"] }), nav(`/library/${lib.slug}/kits/${k.id}`)),
    onError: (e) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const waiting = recipe.isFetching || asked !== o;
  return (
    <Dialog title="Fit a stacking drawer" sub="Bins the size of the drawer's own grid floor, and as tall as its box takes." busy={save.isPending} onClose={onClose}>
      <div className="divide-y divide-edge">
        <SettingRow title="Width">
          <Segmented label="Width" value={o.family} onChange={(family) => set({ family })} options={(["S", "M", "L"] as const).map((id) => ({ id, label: id }))} />
        </SettingRow>
        <SettingRow title="Depth">
          <Segmented label="Depth" value={String(o.depth)} onChange={(v) => set({ depth: Number(v) })} options={["3", "4", "5", "6", "7"].map((id) => ({ id, label: id }))} />
        </SettingRow>
        <SettingRow title="Drawer box">
          <Segmented label="Drawer box" value={o.height} onChange={(height) => set({ height, h: 0 })} options={(["1F", "2F", "4F"] as const).map((id) => ({ id, label: `${id[0]} high` }))} />
        </SettingRow>
        <SettingRow title="Bins">
          <FilterSelect setting label="Bins" value={o.layout} onChange={(v) => set({ layout: v as Layout })} options={LAYOUTS} />
        </SettingRow>
        <SettingRow title="Long bins in">
          <Stepper value={o.split} min={1} max={4} label="pieces" onChange={(split) => set({ split })} />
        </SettingRow>
        <SettingRow title="Tall" note={o.h ? undefined : "The most that fits"}>
          <Stepper value={o.h || r?.units || 1} min={1} max={30} label="Height" show={(v) => `${tallMm(v, o.lip)} mm`} onChange={(h) => set({ h })} />
        </SettingRow>
        <SettingRow title="Stacking lip">
          <Switch label="Stacking lip" on={o.lip} onChange={(lip) => set({ lip, h: 0 })} />
        </SettingRow>
        <SettingRow title="Underneath">
          <FilterSelect setting label="Underneath" value={o.holes} onChange={(v) => set({ holes: v as Holes })} options={HOLES.map((h) => ({ id: h.id, label: h.label.split(",")[0] }))} />
        </SettingRow>
      </div>
      {recipe.error ? (
        <p className="text-sm text-status-bad">{(recipe.error as Error).message}</p>
      ) : !r ? (
        <div className="flex items-center gap-2 text-sm text-fg-secondary">
          <Spinner inline /> Measuring the drawer and making the bins
        </div>
      ) : (
        <p className={`text-sm text-fg-secondary ${waiting ? "opacity-60" : ""}`}>
          {count(r.items.reduce((a, i) => a + i.qty, 0), "bin")} on {r.grid[0]} by {r.grid[1]} squares.
        </p>
      )}
      <DialogActions>
        <button type="button" className="btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn-primary" disabled={!r?.items.length || waiting || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? "Saving…" : "Make the kit"}
        </button>
      </DialogActions>
    </Dialog>
  );
}
