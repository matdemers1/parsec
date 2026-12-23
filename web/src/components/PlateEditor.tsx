import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useNavigate } from "react-router-dom";
import { place, problems, rectPoly, type Poly } from "../../../src/shared/geom.ts";
import { api, ApiError, type Plate, type Queue } from "../lib/api.ts";
import { plateName } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";
import { useToast } from "../lib/toast.tsx";

/**
 * The plate editor (PARSEC-T-8.2): the bed to scale with each piece's real outline. Editors drag pieces (pick several
 * with Shift, or by tapping them in Select), turn them by any angle, and nudge with the arrow keys; pieces that touch or
 * leave the bed turn red, ones closer than the planner's gap amber; the selection is teal. Saving checks the layout again on the server and
 * pins the plate. Selected pieces can move to another plate of the same filament and preset, or to a new plate.
 * Everyone else sees the same drawing, read-only.
 */

type Item = { x: number; y: number; rot: number };

const path = (polys: Poly[]) => polys.map((p) => `M${p.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join("L")}Z`).join("");
const round = (v: number) => Math.round(v * 10) / 10;
const TIGHT_SLACK = 1;

export function PlateEditor({ plate }: { plate: Plate }) {
  const { base, canEdit, to } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const nav = useNavigate();
  const layout = plate.layout ?? [];
  const bed = plate.bed!;
  const exclude = plate.exclude ?? [];
  const scale = plate.scale ?? 1;
  const editable = canEdit && plate.status === "queued" && !!plate.footprints;
  const saved = useMemo(() => layout.map((l) => ({ x: l.x, y: l.y, rot: l.rot })), [layout]);
  const [items, setItems] = useState<Item[]>(saved);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    setItems(saved);
    setSel(new Set());
  }, [saved]);
  const svg = useRef<SVGSVGElement>(null);
  const g = useRef<SVGGElement>(null);
  const drag = useRef<{ from: [number, number]; orig: Item[]; ids: number[] } | null>(null);

  const shapes = useMemo(
    () => layout.map((l) => plate.footprints?.[`${l.elem}|${l.down}`] ?? [rectPoly(l.w / scale, l.d / scale)]),
    [layout, plate.footprints, scale],
  );
  const outlines = useMemo(() => items.map((it, i) => place(shapes[i], it.x, it.y, it.rot, scale)), [items, shapes, scale]);
  const { bad, tight } = useMemo(() => {
    const pieces = outlines.map((outline) => ({ outline }));
    const hard = problems(pieces, bed, exclude, plate.minGap ?? 1);
    // Outlines are rounded outward a little (up to a fraction of a mm), so "too close" allows a millimetre of slack:
    // pieces the planner set exactly the gap apart don't all light up.
    const soft = problems(pieces, bed, exclude, Math.max(plate.minGap ?? 1, (plate.spacing ?? 4) - TIGHT_SLACK)).filter((p) => p.kind === "overlap");
    const b = new Set(hard.flatMap((p) => (p.kind === "overlap" ? [p.i, p.j] : [p.i])));
    return { bad: b, tight: new Set(soft.flatMap((p) => (p.kind === "overlap" ? [p.i, p.j] : [])).filter((i) => !b.has(i))) };
  }, [outlines, bed, exclude, plate.minGap, plate.spacing]);
  const dirty = JSON.stringify(items) !== JSON.stringify(saved);

  const refresh = () => qc.invalidateQueries({ queryKey: [base] });
  const onError = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const save = useMutation({
    mutationFn: () => api(`${base}/plates/${plate.id}/layout`, { method: "PUT", json: { items: items.map((it, i) => ({ i, ...it })) } }),
    onSuccess: () => toast({ text: "Layout saved; the plate is pinned", tone: "good" }),
    onError,
    onSettled: refresh,
  });
  const move = useMutation({
    mutationFn: (target: number | null) => api<{ from: number | null; to: number }>(`${base}/plates/${plate.id}/move`, { method: "POST", json: { pieces: [...sel], to: target } }),
    onSuccess: (r) => {
      toast({ text: `Moved ${sel.size} piece${sel.size === 1 ? "" : "s"}; both plates are pinned`, tone: "good" });
      if (r.from === null) nav(to(`/plates/${r.to}`));
    },
    onError: (e) => (e instanceof ApiError && e.status === 409 ? toast({ text: e.message, tone: "bad" }) : onError(e)),
    onSettled: refresh,
  });
  const others = useQuery({
    queryKey: [base, "queues", 500],
    queryFn: () => api<{ printers: Queue[] }>(`${base}/queues?limit=500`),
    enabled: editable,
    select: (d) => d.printers.flatMap((p) => p.queued).filter((p) => p.id !== plate.id && p.filament.code === plate.filament.code && p.preset === plate.preset),
  });

  const toBed = (e: { clientX: number; clientY: number }): [number, number] => {
    const pt = svg.current!.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(g.current!.getScreenCTM()!.inverse());
    return [p.x, p.y];
  };
  const down = (e: PointerEvent, i: number) => {
    if (!editable) return;
    e.stopPropagation();
    let next = sel;
    if (picking || e.shiftKey || e.metaKey || e.ctrlKey) {
      next = new Set(sel);
      if (next.has(i)) next.delete(i);
      else next.add(i);
    } else if (!sel.has(i)) next = new Set([i]);
    setSel(next);
    if (!next.has(i)) return;
    drag.current = { from: toBed(e), orig: items, ids: [...next] };
    svg.current!.setPointerCapture(e.pointerId);
  };
  const moveTo = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const [x, y] = toBed(e);
    const dx = x - d.from[0], dy = y - d.from[1];
    setItems(d.orig.map((it, i) => (d.ids.includes(i) ? { ...it, x: round(it.x + dx), y: round(it.y + dy) } : it)));
  };
  const turn = (by: number) => setItems((its) => its.map((it, i) => (sel.has(i) ? { ...it, rot: (((it.rot + by) % 360) + 360) % 360 } : it)));
  const nudge = (dx: number, dy: number) => setItems((its) => its.map((it, i) => (sel.has(i) ? { ...it, x: round(it.x + dx), y: round(it.y + dy) } : it)));
  const key = (e: KeyboardEvent) => {
    if (!editable || !sel.size) return;
    const step = e.shiftKey ? 10 : 1;
    const k: Record<string, () => void> = {
      ArrowLeft: () => nudge(-step, 0),
      ArrowRight: () => nudge(step, 0),
      ArrowUp: () => nudge(0, step),
      ArrowDown: () => nudge(0, -step),
      r: () => turn(e.shiftKey ? -15 : 15),
      Escape: () => setSel(new Set()),
    };
    if (k[e.key]) {
      e.preventDefault();
      k[e.key]();
    }
  };
  const one = sel.size === 1 ? [...sel][0] : null;

  return (
    <div className="space-y-2">
      <svg
        ref={svg}
        viewBox={`0 0 ${bed.x} ${bed.y}`}
        className={`w-full rounded-xl border border-edge bg-surface-sunken outline-none ${editable ? "touch-none" : ""}`}
        role="img"
        aria-label={editable ? "Plate layout editor, seen from above" : "Plate layout, seen from above"}
        tabIndex={editable ? 0 : undefined}
        onKeyDown={key}
        onPointerMove={moveTo}
        onPointerUp={(e) => {
          // Where it's let go counts, even if no move event came in between.
          moveTo(e);
          drag.current = null;
        }}
        onPointerCancel={() => (drag.current = null)}
        onPointerDown={() => editable && !picking && setSel(new Set())}
      >
        <defs>
          <pattern id="grid" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M 20 0 L 0 0 0 20" fill="none" stroke="rgb(var(--border-default))" strokeWidth="0.5" />
          </pattern>
        </defs>
        <rect width={bed.x} height={bed.y} fill="url(#grid)" />
        {/* Bambu's origin is front-left with Y going back; SVG's is top-left, so the bed is flipped once here. */}
        <g ref={g} transform={`translate(0 ${bed.y}) scale(1 -1)`}>
          {exclude.map((e, i) => (
            <rect key={`x${i}`} x={e.x} y={e.y} width={e.w} height={e.h} fill="rgb(var(--border-default))" opacity={0.6}>
              <title>No-print zone</title>
            </rect>
          ))}
          {outlines.map((o, i) => (
            <path
              key={i}
              d={path(o)}
              fill={plate.filament.hex}
              fillOpacity={editable && bad.has(i) ? 0.55 : 0.9}
              stroke={!editable ? "rgb(var(--surface-canvas))" : bad.has(i) ? "rgb(var(--status-bad))" : sel.has(i) ? "rgb(var(--accent-teal))" : tight.has(i) ? "rgb(var(--status-warn))" : "rgb(var(--surface-canvas))"}
              strokeWidth={editable && (sel.has(i) || bad.has(i) || tight.has(i)) ? 1.6 : 0.8}
              className={editable ? "cursor-grab active:cursor-grabbing" : ""}
              onPointerDown={(e) => down(e, i)}
            >
              <title>{`${layout[i].elem} — ${layout[i].w.toFixed(0)}×${layout[i].d.toFixed(0)}×${layout[i].h.toFixed(0)} mm${items[i].rot ? `, turned ${items[i].rot}°` : ""}`}</title>
            </path>
          ))}
        </g>
      </svg>

      {editable && (
        <div className="card space-y-2 p-3 text-sm">
          <p className="text-xs text-fg-muted">
            Drag to move ({picking ? "tap" : "Shift-click"} to pick several). Turn with the buttons or R; arrow keys nudge 1 mm (Shift: 10). Red: touching or off the bed. Amber: noticeably
            closer than the planner's {plate.spacing} mm. Saving pins the plate.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button className={picking ? "btn-primary btn-sm" : "btn-ghost btn-sm"} onClick={() => setPicking(!picking)}>
              {picking ? "Done picking" : "Pick several"}
            </button>
            <span className="text-fg-muted">{sel.size ? `${sel.size} selected` : "Nothing selected"}</span>
            <span className="flex-1" />
            {/* Angles count anticlockwise seen from above, as in the 3MF. */}
            <button className="btn-ghost btn-sm" disabled={!sel.size} onClick={() => turn(15)} aria-label="Turn 15° counterclockwise">
              ⟲ 15°
            </button>
            <button className="btn-ghost btn-sm" disabled={!sel.size} onClick={() => turn(-15)} aria-label="Turn 15° clockwise">
              ⟳ 15°
            </button>
            <button className="btn-ghost btn-sm" disabled={!sel.size} onClick={() => turn(90)}>
              90°
            </button>
            {one !== null && (
              <label className="flex items-center gap-1">
                <input className="input input-sm w-20 tabular" type="number" step={1} value={items[one].rot} aria-label="Angle in degrees"
                  onChange={(e) => setItems(items.map((it, i) => (i === one ? { ...it, rot: ((Number(e.target.value) % 360) + 360) % 360 } : it)))} />°
              </label>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn-primary" disabled={!dirty || bad.size > 0 || save.isPending} onClick={() => save.mutate()}>
              {bad.size ? "Fix the red pieces to save" : "Save layout"}
            </button>
            <button className="btn-ghost" disabled={!dirty} onClick={() => setItems(saved)}>
              Reset
            </button>
            <span className="flex-1" />
            <select
              className="input input-sm w-auto"
              value=""
              disabled={!sel.size || dirty || move.isPending}
              title={dirty ? "Save or reset the layout first" : undefined}
              aria-label="Move the selected pieces to"
              onChange={(e) => e.target.value && move.mutate(e.target.value === "new" ? null : Number(e.target.value))}
            >
              <option value="">{dirty ? "Save first to move pieces" : "Move selected to…"}</option>
              <option value="new">A new plate after this one</option>
              {(others.data ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {plateName(p)} ({p.pieces} pcs{p.pinned ? ", pinned" : ""})
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
    </div>
  );
}
