import type { ReactNode } from "react";
import { inkOn } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";

export function Bar({ value, of, colour = "rgb(var(--ginger))", className = "h-2" }: { value: number; of: number; colour?: string; className?: string }) {
  const w = of > 0 ? Math.min(100, (100 * value) / of) : 0;
  return (
    <div className={`w-full overflow-hidden rounded-full bg-bg2 ${className}`} role="progressbar" aria-valuenow={value} aria-valuemax={of}>
      <div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${w}%`, background: colour, minWidth: value > 0 ? 3 : 0 }} />
    </div>
  );
}

export function Swatch({ hex, label, size = "h-4 w-4" }: { hex: string; label?: string; size?: string }) {
  return <span className={`inline-block shrink-0 rounded-full border border-black/20 ${size}`} style={{ background: hex }} title={label} aria-label={label} />;
}

export function FilamentTag({ name, hex }: { name: string; hex: string }) {
  return (
    <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold" style={{ background: hex, color: inkOn(hex) }}>
      {name}
    </span>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="card p-4">
      <div className="label">{label}</div>
      <div className="mt-1 font-display text-2xl font-bold tabular">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  );
}

/** `v` changes the URL when the render would change (a generic part's orientation or filament). */
export function PartThumb({ elem, size = 56, className = "", v = "" }: { elem: string; size?: number; className?: string; v?: string }) {
  const { base } = useProject();
  return <img src={`${base}/renders/${encodeURIComponent(elem)}.png${v ? `?v=${encodeURIComponent(v)}` : ""}`} alt={`Part ${elem}`} width={size} height={size} loading="lazy" className={`shrink-0 rounded-lg bg-bg2 object-contain ${className}`} style={{ width: size, height: size }} />;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="card p-6 text-center text-sm text-muted">{children}</div>;
}

export function Spinner() {
  return <div className="py-16 text-center text-sm text-muted">Loading…</div>;
}
