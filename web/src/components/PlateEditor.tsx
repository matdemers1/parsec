import { useMemo, useRef, type KeyboardEvent, type PointerEvent, type Ref } from "react";
import { place, problems, rectPoly, type Poly, type Problem } from "../../../src/shared/geom.ts";
import type { Plate } from "../lib/api.ts";

/**
 * A plate's bed seen from above, to scale, with each piece's real outline; the rearrange editor drags the pieces on it
 * (PARSEC-T-8.2, T-41.7). Pieces that touch or leave the bed are red, ones closer than the planner's gap amber, the
 * picked ones teal.
 */

export type Item = { x: number; y: number; rot: number };

const path = (polys: Poly[]) => polys.map((p) => `M${p.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join("L")}Z`).join("");
export const round = (v: number) => Math.round(v * 10) / 10;
const TIGHT_SLACK = 1;

/** Each piece's outline where it now sits. */
export function useOutlines(plate: Plate, items: Item[]) {
  const layout = useMemo(() => plate.layout ?? [], [plate.layout]);
  const scale = plate.scale ?? 1;
  const shapes = useMemo(() => layout.map((l) => plate.footprints?.[`${l.elem}|${l.down}`] ?? [rectPoly(l.w / scale, l.d / scale)]), [layout, plate.footprints, scale]);
  return useMemo(() => items.map((it, i) => place(shapes[i] ?? [], it.x, it.y, it.rot, scale)), [items, shapes, scale]);
}

/** What's wrong with a layout: `hard` stops it printing, `tight` pieces are only closer than you asked for. */
export function useProblems(plate: Plate, outlines: Poly[][]) {
  return useMemo(() => {
    const bed = plate.bed!;
    const exclude = plate.exclude ?? [];
    const pieces = outlines.map((outline) => ({ outline }));
    const hard = problems(pieces, bed, exclude, plate.minGap ?? 1, plate.reach);
    // Outlines are rounded outward a little (up to a fraction of a mm), so "too close" allows a millimetre of slack:
    // pieces the planner set exactly the gap apart don't all light up.
    const soft = problems(pieces, bed, exclude, Math.max(plate.minGap ?? 1, (plate.spacing ?? 4) - TIGHT_SLACK)).filter((p): p is Extract<Problem, { kind: "overlap" }> => p.kind === "overlap");
    const bad = new Set(hard.flatMap((p) => (p.kind === "overlap" ? [p.i, p.j] : [p.i])));
    const close = soft.filter((p) => !bad.has(p.i) && !bad.has(p.j));
    return { hard, bad, close, tight: new Set(close.flatMap((p) => [p.i, p.j])) };
  }, [outlines, plate.bed, plate.exclude, plate.minGap, plate.spacing, plate.reach]);
}

/** Why the pieces called `names` can't stay where they are on a two-nozzle printer, and what to do about it. */
export function reachWords(plate: Plate, names: string[]): string {
  const [[from, to]] = plate.reach!;
  const who = names.length > 2 ? `${names.length} kinds of piece` : names.join(" and ");
  const are = names.length > 1 ? "are" : "is";
  if (plate.filaments?.length) return `${who} ${are} where only one nozzle reaches. With several colors, keep every piece between ${from} and ${to} mm from the left`;
  return `The pieces are spread too wide for one nozzle, which reaches ${to - from} mm of this ${plate.bed!.x} mm bed. Move ${who} closer to the rest, or to another plate`;
}

export function BedView({ plate, className = "" }: { plate: Plate; className?: string }) {
  const items = useMemo(() => (plate.layout ?? []).map((l) => ({ x: l.x, y: l.y, rot: l.rot })), [plate.layout]);
  const outlines = useOutlines(plate, items);
  return <Bed plate={plate} items={items} outlines={outlines} className={className} label="Plate layout, seen from above" />;
}

export function Bed({
  plate,
  items,
  outlines,
  label,
  className = "",
  bad,
  tight,
  sel,
  edit,
  svgRef,
}: {
  plate: Plate;
  items: Item[];
  outlines: Poly[][];
  label: string;
  className?: string;
  bad?: Set<number>;
  tight?: Set<number>;
  sel?: Set<number>;
  svgRef?: Ref<SVGSVGElement>;
  edit?: { pick: (i: number, more: boolean) => Set<number>; clear: () => void; move: (ids: Set<number>, from: Item[], dx: number, dy: number) => void; key: (e: KeyboardEvent) => void };
}) {
  const bed = plate.bed!;
  const layout = plate.layout ?? [];
  const g = useRef<SVGGElement>(null);
  const drag = useRef<{ from: [number, number]; orig: Item[]; ids: Set<number> } | null>(null);
  const toBed = (e: { clientX: number; clientY: number }): [number, number] => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(g.current!.getScreenCTM()!.inverse());
    return [p.x, p.y];
  };
  const down = (e: PointerEvent<SVGElement>, i: number) => {
    if (!edit) return;
    e.stopPropagation();
    const svg = e.currentTarget.ownerSVGElement!;
    svg.focus({ preventScroll: true });
    const ids = edit.pick(i, e.shiftKey || e.metaKey || e.ctrlKey);
    if (!ids.has(i)) return;
    drag.current = { from: toBed(e), orig: items, ids };
    svg.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || !edit) return;
    const [x, y] = toBed(e);
    edit.move(d.ids, d.orig, x - d.from[0], y - d.from[1]);
  };
  const tower = plate.tower;
  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${bed.x} ${bed.y}`}
      className={`rounded-2xl bg-surface-sunken outline-none focus-visible:ring-2 focus-visible:ring-accent-teal/40 ${edit ? "touch-none" : ""} ${className}`}
      role={edit ? "application" : "img"}
      aria-label={label}
      tabIndex={edit ? 0 : undefined}
      onKeyDown={edit?.key}
      onPointerMove={move}
      onPointerUp={(e) => {
        // Where it's let go counts, even if no move event came in between.
        move(e);
        drag.current = null;
      }}
      onPointerCancel={() => (drag.current = null)}
      onPointerDown={() => edit?.clear()}
    >
      <defs>
        <pattern id="bed-grid" width="32" height="32" patternUnits="userSpaceOnUse">
          <path d="M 32 0 L 0 0 0 32" fill="none" stroke="rgb(var(--border-default))" strokeWidth="0.6" />
        </pattern>
      </defs>
      <rect width={bed.x} height={bed.y} fill="url(#bed-grid)" />
      {/* Bambu's origin is front-left with Y going back; SVG's is top-left, so the bed is flipped once here. */}
      <g ref={g} transform={`translate(0 ${bed.y}) scale(1 -1)`}>
        {plate.filaments?.length && plate.reach?.length === 1
          ? [[0, plate.reach[0][0]], [plate.reach[0][1], bed.x]].map(([from, to]) => to > from && (
              <rect key={from} x={from} y={0} width={to - from} height={bed.y} fill="rgb(var(--status-warn) / 0.12)">
                <title>Only one nozzle reaches here</title>
              </rect>
            ))
          : null}
        {(plate.exclude ?? []).map((e, i) => {
          const isTower = tower && e.x === tower.x && e.y === tower.y && e.w === tower.w && e.h === tower.h;
          return (
            <g key={`x${i}`}>
              <rect x={e.x} y={e.y} width={e.w} height={e.h} rx={3} fill="rgb(var(--status-warn) / 0.12)" stroke="rgb(var(--status-warn) / 0.45)" strokeWidth={0.8}>
                <title>{isTower ? "The prime tower goes here" : "The printer needs this corner"}</title>
              </rect>
              {e.w > 20 && (
                <text transform={`translate(${e.x + 4} ${e.y + e.h / 2 - 2}) scale(1 -1)`} fontSize={6} fill="rgb(var(--status-warn))">
                  {isTower ? "Tower" : "Keep clear"}
                </text>
              )}
            </g>
          );
        })}
        {outlines.map((o, i) => {
          const mark = bad?.has(i) ? "rgb(var(--status-bad))" : sel?.has(i) ? "rgb(var(--accent-teal))" : tight?.has(i) ? "rgb(var(--status-warn))" : null;
          return (
            <path key={i} d={path(o)} fill={plate.filament.hex} fillOpacity={bad?.has(i) ? 0.6 : 0.92} stroke={mark ?? "rgb(var(--text-muted))"} strokeWidth={mark ? 1.6 : 0.6} className={edit ? "cursor-grab active:cursor-grabbing" : ""} onPointerDown={(e) => down(e, i)}>
              <title>{`${layout[i]?.w.toFixed(0)} × ${layout[i]?.d.toFixed(0)} × ${layout[i]?.h.toFixed(0)} mm${items[i].rot ? `, turned ${items[i].rot}°` : ""}`}</title>
            </path>
          );
        })}
      </g>
    </svg>
  );
}
