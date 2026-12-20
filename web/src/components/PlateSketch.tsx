import { useMemo } from "react";
import { place, rectPoly, type Poly } from "../../../src/shared/geom.ts";
import type { ImportPlan, LayoutItem } from "../lib/api.ts";

const path = (polys: Poly[]) => polys.map((p) => `M${p.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}Z`).join("");

/** A plate seen from above, to scale and read-only: the bed, its no-print zones and each piece's real outline (PARSEC-T-6.7). */
export function PlateSketch({ bed, exclude = [], layout, footprints, scale, hex, title }: { bed: { x: number; y: number }; exclude?: ImportPlan["printers"][number]["exclude"]; layout: LayoutItem[]; footprints: ImportPlan["footprints"]; scale: number; hex: string; title: string }) {
  const outlines = useMemo(() => layout.map((l) => place((footprints[`${l.elem}|${l.down}`] as Poly[] | undefined) ?? [rectPoly(l.w / scale, l.d / scale)], l.x, l.y, l.rot, scale)), [layout, footprints, scale]);
  return (
    <svg viewBox={`0 0 ${bed.x} ${bed.y}`} className="w-full rounded-lg border border-edge bg-surface-sunken" role="img" aria-label={title}>
      <defs>
        <pattern id="sketch-grid" width="25" height="25" patternUnits="userSpaceOnUse">
          <path d="M 25 0 L 0 0 0 25" fill="none" stroke="rgb(var(--border-default))" strokeWidth="0.6" />
        </pattern>
      </defs>
      <rect width={bed.x} height={bed.y} fill="url(#sketch-grid)" />
      {/* Bambu's origin is front-left with Y going back; SVG's is top-left. */}
      <g transform={`translate(0 ${bed.y}) scale(1 -1)`}>
        {exclude.map((e, i) => (
          <rect key={`x${i}`} x={e.x} y={e.y} width={e.w} height={e.h} fill="rgb(var(--border-default))" opacity={0.6} />
        ))}
        {outlines.map((o, i) => (
          <path key={i} d={path(o)} fill={hex} fillOpacity={0.92} stroke="rgb(var(--surface-canvas))" strokeWidth={0.8} />
        ))}
      </g>
    </svg>
  );
}
