import { useMemo, useRef } from "react";
import { place, rectPoly, type Poly } from "../../../src/shared/geom.ts";
import type { Plate } from "../lib/api.ts";
import { Icon } from "./icons.tsx";

const path = (polys: Poly[]) => polys.map((p) => `M${p.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}Z`).join("");

/**
 * A plate's pieces to say which failed (PARSEC-T-39.4): tap one, or drag over a few. With a picture of the plate and a
 * handful of pieces the buttons sit on the picture; a crowded plate is drawn from above, the printer's front at the
 * bottom.
 */
export function BedMap({ plate: p, slug, spots, failed, onChange, nameOf }: { plate: Plate; slug: string; spots?: [number, number][]; failed: ReadonlySet<number>; onChange: (next: Set<number>) => void; nameOf: (elem: string) => string }) {
  const layout = p.layout ?? [];
  const scale = p.scale ?? 1;
  const outlines = useMemo(() => layout.map((l) => place((p.footprints?.[`${l.elem}|${l.down}`] as Poly[] | undefined) ?? [rectPoly(l.w / scale, l.d / scale)], l.x, l.y, l.rot, scale)), [layout, p.footprints, scale]);
  // While dragging: what the first piece became, applied to every piece passed over.
  const drag = useRef<{ mark: boolean; seen: Set<number> } | null>(null);
  const now = useRef(failed);
  now.current = failed;
  const set = (i: number, mark: boolean) => {
    if (now.current.has(i) === mark) return;
    const next = new Set(now.current);
    if (mark) next.add(i);
    else next.delete(i);
    now.current = next;
    onChange(next);
  };
  const say = (i: number) => `${nameOf(layout[i].elem)}, piece ${i + 1}${failed.has(i) ? ", failed" : ""}`;
  if (spots && spots.length === layout.length && layout.length <= 12)
    return (
      <div className="relative mx-auto w-full max-w-[460px]" style={{ aspectRatio: "640 / 460" }}>
        <img src={`/api/p/${slug}/plates/${p.id}/picture.png?bed=1`} alt="" className="absolute inset-0 h-full w-full" />
        {spots.map(([x, y], i) => {
          const bad = failed.has(i);
          return (
            <button
              key={i}
              type="button"
              aria-pressed={bad}
              aria-label={say(i)}
              onClick={() => set(i, !bad)}
              className={`absolute grid h-9 w-9 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 transition ${bad ? "border-white bg-status-bad text-surface-canvas" : "border-white/45 bg-black/45 hover:bg-black/70"}`}
              style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
            >
              {bad && <Icon name="close" className="h-4 w-4" />}
            </button>
          );
        })}
      </div>
    );
  const bed = p.bed!;
  // Which piece is under a point: a drag captures the pointer, so ask the page.
  const under = (x: number, y: number) => {
    const at = document.elementFromPoint(x, y)?.closest("[data-piece]")?.getAttribute("data-piece");
    return at === null || at === undefined ? null : Number(at);
  };
  return (
    <svg
      viewBox={`-6 -6 ${bed.x + 12} ${bed.y + 12}`}
      className="mx-auto max-h-[52vh] w-full touch-none select-none rounded-2xl bg-surface-sunken"
      role="group"
      aria-label="The plate from above, the printer's front at the bottom"
      onPointerDown={(e) => {
        const i = under(e.clientX, e.clientY);
        if (i === null) return;
        drag.current = { mark: !now.current.has(i), seen: new Set([i]) };
        set(i, drag.current.mark);
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const i = under(e.clientX, e.clientY);
        if (i !== null && !drag.current.seen.has(i)) {
          drag.current.seen.add(i);
          set(i, drag.current.mark);
        }
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerLeave={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
    >
      <g transform={`translate(0 ${bed.y}) scale(1 -1)`}>
        {outlines.map((o, i) => {
          const bad = failed.has(i);
          const l = layout[i];
          const r = Math.max(3, Math.min(7, Math.min(l.w, l.d) * 0.28));
          return (
            <g
              key={i}
              data-piece={i}
              role="button"
              tabIndex={0}
              aria-pressed={bad}
              aria-label={say(i)}
              className="cursor-pointer outline-none [&:focus-visible>path]:stroke-accent-teal"
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                set(i, !now.current.has(i));
              }}
            >
              <path d={path(o)} className={bad ? "fill-status-bad" : "fill-surface-selected hover:fill-fg-muted"} fillRule="evenodd" strokeWidth={1.2} stroke="transparent" />
              {bad && <path d={`M${l.x - r} ${l.y - r}L${l.x + r} ${l.y + r}M${l.x - r} ${l.y + r}L${l.x + r} ${l.y - r}`} className="stroke-surface-canvas" strokeWidth={r * 0.38} strokeLinecap="round" fill="none" />}
            </g>
          );
        })}
      </g>
    </svg>
  );
}
