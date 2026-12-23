import { useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Icon } from "./icons.tsx";
import { inkOn } from "../lib/format.ts";
import { useProject } from "../lib/project.tsx";

/** `edge`: the colour is a filament's, so it keeps its outline on any surface. */
export function Bar({ value, of, colour = "rgb(var(--status-good))", className = "h-1.5", edge }: { value: number; of: number; colour?: string; className?: string; edge?: boolean }) {
  const w = of > 0 ? Math.min(100, (100 * value) / of) : 0;
  return (
    <div className={`w-full overflow-hidden rounded-full bg-surface-control ${className}`} role="progressbar" aria-valuenow={value} aria-valuemax={of}>
      <div className={`h-full rounded-full transition-[width] duration-700 ${edge ? "filament-edge" : ""}`} style={{ width: `${w}%`, background: colour, minWidth: value > 0 ? 3 : 0 }} />
    </div>
  );
}

export function Swatch({ hex, label, size = "h-4 w-4" }: { hex: string; label?: string; size?: string }) {
  return <span className={`inline-block shrink-0 rounded-full filament-edge ${size}`} style={{ background: hex }} title={label} aria-label={label} />;
}

export function FilamentTag({ name, hex }: { name: string; hex: string }) {
  return (
    <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold filament-edge" style={{ background: hex, color: inkOn(hex) }}>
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
    <div className="card px-5 py-4">
      <div className="label">{label}</div>
      <div className="mt-1 text-[26px] font-semibold tabular">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-fg-muted">{sub}</div>}
    </div>
  );
}

/** `v` changes the URL when the render would change (a generic part's orientation or filament). */
export function PartThumb({ elem, name, size = 56, className = "", v = "", base: from }: { elem: string; name?: string; size?: number; className?: string; v?: string; /** The project it's from, off that project's own pages. */ base?: string }) {
  const project = useProject();
  const base = from ?? project.base;
  return <img src={`${base}/renders/${encodeURIComponent(elem)}.png${v ? `?v=${encodeURIComponent(v)}` : ""}`} alt={name ?? `Part ${elem}`} width={size} height={size} loading="lazy" className={`shrink-0 rounded-xl bg-surface-viewer object-contain p-[8%] ${className}`} style={{ width: size, height: size }} />;
}

/**
 * A still picture of a plate: its pieces on picture grey, or with `bed` where they print. A plate of a project you
 * can't open has none, so it shows its filament's colour.
 */
export function PlatePicture({ plate, bed, className = "h-11 w-11 rounded-[11px]", dim }: { plate: { id: number; slug: string; hex?: string | null; project?: string; seq?: number } | null | undefined; bed?: boolean; className?: string; dim?: boolean }) {
  const [failed, setFailed] = useState<number | null>(null);
  const show = plate?.slug && failed !== plate.id;
  return (
    <span className={`picture ${className} ${dim ? "opacity-60" : ""}`}>
      {show ? (
        <img src={`/api/p/${plate.slug}/plates/${plate.id}/picture.png${bed ? "?bed=1" : ""}`} alt="" loading="lazy" className={`${bed ? "h-full w-full p-[3%]" : "h-[86%] w-[86%]"} object-contain`} onError={() => setFailed(plate.id)} />
      ) : plate?.hex ? (
        <span className="h-1/3 w-1/3 rounded-full filament-edge" style={{ background: plate.hex }} />
      ) : (
        <Icon name="printer" className="h-2/5 w-2/5 text-fg-muted" />
      )}
    </span>
  );
}

/** Nothing here yet: what this would hold, and the one thing to do about it. */
export function Empty({ title, children, action }: { title?: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center gap-3 px-6 py-10 text-center text-sm">
      <div className="max-w-md space-y-1">
        {title && <p className="text-base font-semibold">{title}</p>}
        {children && <div className="text-fg-muted">{children}</div>}
      </div>
      {action}
    </div>
  );
}

/** Something didn't load: say so and offer another go, so a failure never looks like "still loading" or "nothing here". */
export function LoadError({ what, error, retry, inline }: { what: string; error: unknown; retry: () => void; inline?: boolean }) {
  return (
    <div className={`flex flex-col items-center gap-3 px-6 py-10 text-center text-sm ${inline ? "" : "card"}`} role="alert">
      <div className="max-w-md space-y-1">
        <p className="text-base font-semibold">Couldn't load {what}</p>
        {error instanceof Error && error.message && <p className="text-fg-muted first-letter:uppercase">{error.message}</p>}
      </div>
      <button className="btn-ghost" onClick={retry}>
        Try again
      </button>
    </div>
  );
}

/** Still loading: the page's shape in grey, after a moment, so a quick answer doesn't flash. `inline` for a panel. */
export function Spinner({ inline }: { inline?: boolean }) {
  const bar = (w: string, h = "h-4") => <div className={`${h} ${w} rounded-md bg-surface-control`} />;
  return (
    <div role="status" className={`wait space-y-3 ${inline ? "p-5" : "py-2"}`}>
      <span className="sr-only">Loading…</span>
      {!inline && bar("w-48", "h-7")}
      {bar(inline ? "w-2/3" : "w-full", inline ? "h-4" : "h-28")}
      {bar(inline ? "w-1/2" : "w-full", inline ? "h-4" : "h-28")}
    </div>
  );
}

interface Loadable {
  data: unknown;
  isError: boolean;
  error: unknown;
  refetch: () => unknown;
}

/**
 * What a page shows until its data is there: `if (!q.data) return <Loading q={q} what="the schedule" />`. While it
 * loads, the skeleton; if it failed, why, with another go. Pass every query the page waits on.
 */
export function Loading({ q, what, inline }: { q: Loadable | Loadable[]; what: string; inline?: boolean }) {
  const failed = [q].flat().filter((x) => x.isError && x.data === undefined);
  return failed.length ? <LoadError inline={inline} what={what} error={failed[0].error} retry={() => failed.forEach((x) => void x.refetch())} /> : <Spinner inline={inline} />;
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
