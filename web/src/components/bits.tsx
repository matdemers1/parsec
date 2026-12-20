import type { CSSProperties, ReactNode } from "react";
import { Link } from "react-router-dom";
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

/** A plate's filament, or every filament of a multi-colour plate in slot order (PARSEC-T-22.5). */
export function PlateFilaments({ filament, filaments }: { filament: { name: string; hex: string }; filaments?: { name: string; hex: string; grams?: number | null }[] | null }) {
  if (!filaments?.length) return <FilamentTag name={filament.name} hex={filament.hex} />;
  return (
    <span className="inline-flex flex-wrap items-center gap-1" title={filaments.map((f, i) => `${i + 1}. ${f.name}${f.grams != null ? ` · ${Math.round(f.grams)} g` : ""}`).join("\n")}>
      {filaments.map((f, i) => (
        <FilamentTag key={i} name={f.name} hex={f.hex} />
      ))}
    </span>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="card p-4">
      <div className="label">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  );
}

/** `v` changes the URL when the render would change (a generic part's orientation or filament). */
export function PartThumb({ elem, name, size = 56, className = "", v = "" }: { elem: string; name?: string; size?: number; className?: string; v?: string }) {
  const { base } = useProject();
  return <img src={`${base}/renders/${encodeURIComponent(elem)}.png${v ? `?v=${encodeURIComponent(v)}` : ""}`} alt={name ?? `Part ${elem}`} width={size} height={size} loading="lazy" className={`shrink-0 rounded-lg bg-bg2 object-contain ${className}`} style={{ width: size, height: size }} />;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="card p-6 text-center text-sm text-muted">{children}</div>;
}

/** Something didn't load: say so and offer another go, so a failure never looks like "still loading" or "nothing here". */
export function LoadError({ what, error, retry }: { what: string; error: unknown; retry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-10 text-center text-sm" role="alert">
      <p className="text-fg-secondary">
        Couldn't load {what}
        {error instanceof Error && error.message ? `: ${error.message}` : "."}
      </p>
      <button className="btn-ghost" onClick={retry}>
        Try again
      </button>
    </div>
  );
}

export function Spinner() {
  return <div className="py-16 text-center text-sm text-muted">Loading…</div>;
}

/**
 * A link to a plate's page. A plate of someone else's project on a shared printer has no slug (PARSEC-P-19): it shows
 * as text, as there's no page of it to open.
 */
export function PlateLink({ plate, className, children, ...rest }: { plate: { slug: string; id: number }; className?: string; children: ReactNode; "aria-label"?: string; style?: CSSProperties; title?: string }) {
  if (!plate.slug)
    return (
      <span className={className?.replace(/hover:underline|btn-ghost[^ ]*/g, "")} style={rest.style} title={rest.title}>
        {children}
      </span>
    );
  return (
    <Link to={`/p/${plate.slug}/plates/${plate.id}`} className={className} {...rest}>
      {children}
    </Link>
  );
}
