import { inkOn } from "../../lib/format.ts";
import type { GridPlan, PlanBin, Role } from "../../lib/library.ts";

/** One bin seen from above, in the color it prints in. */
export function BinBox({ b, cs, hex, tabs, selected, faded, title }: { b: PlanBin; cs: number; hex: string; tabs: boolean; selected?: boolean; faded?: boolean; title?: string }) {
  const dx = b.divx ?? 1, dy = b.divy ?? 1, gap = cs > 24 ? 3 : 1;
  const w = b.w * cs - 2 * gap, h = b.d * cs - 2 * gap, ink = inkOn(hex);
  const line = { background: ink, opacity: 0.35 };
  const solid = !b.file && (!dx || !dy);
  return (
    <div
      data-bin
      title={title}
      className={`filament-edge absolute overflow-hidden rounded-[10px] ${selected ? "outline outline-[3px] outline-offset-1 outline-fg" : ""} ${faded ? "opacity-40" : ""}`}
      style={{ left: b.x * cs + gap, top: b.y * cs + gap, width: w, height: h, background: hex, color: ink, borderRadius: Math.min(10, cs / 5) }}
    >
      {!b.file && tabs && !solid && <span className="absolute inset-x-[8%] top-[3px] h-[3px] rounded-full" style={line} />}
      {!b.file && Array.from({ length: Math.max(0, dx - 1) }, (_, i) => <span key={`x${i}`} className="absolute inset-y-[6%] w-0.5" style={{ ...line, left: ((i + 1) * w) / dx - 1 }} />)}
      {!b.file && Array.from({ length: Math.max(0, dy - 1) }, (_, i) => <span key={`y${i}`} className="absolute inset-x-[6%] h-0.5" style={{ ...line, top: ((i + 1) * h) / dy - 1 }} />)}
      {cs >= 28 && b.w * cs >= 56 && (
        <span className="pointer-events-none absolute inset-x-2 top-2 truncate text-[13px] font-semibold leading-tight tabular">
          {title ?? `${b.w} × ${b.d}`}
          {solid && " solid"}
        </span>
      )}
    </div>
  );
}

export const gridLook = (cs: number) => ({
  backgroundImage: "linear-gradient(to right, rgb(var(--surface-control)) 1px, transparent 1px), linear-gradient(to bottom, rgb(var(--surface-control)) 1px, transparent 1px)",
  backgroundSize: `${cs}px ${cs}px`,
});

/** A saved plan, drawn small and still. */
export function PlanMap({ plan, hexes, titles, max = 340 }: { plan: GridPlan; hexes: Record<Role, string>; titles?: Map<number, string>; max?: number }) {
  const cs = Math.max(8, Math.min(48, Math.floor(max / Math.max(plan.w, plan.d))));
  return (
    <div className="max-w-full overflow-x-auto">
      <div className="relative rounded-xl bg-surface-sunken" style={{ width: plan.w * cs, height: plan.d * cs, ...gridLook(cs) }} role="img" aria-label={`A drawer of ${plan.w} by ${plan.d} squares with ${plan.bins.length} bins in it`}>
        {plan.bins.map((b, i) => (
          <BinBox key={i} b={b} cs={cs} hex={hexes[b.role ?? "body"]} tabs={plan.tabs ?? true} title={b.file ? titles?.get(b.file) : undefined} />
        ))}
      </div>
    </div>
  );
}
