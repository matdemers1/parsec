import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { along, EACH, marks, place, stretches, type Mark, type Placed, type Road as RoadData, type RunOut } from "../../../src/shared/road.ts";
import { int } from "../lib/format.ts";
import { inShort, shortWhen, type Lit } from "../lib/road.ts";
import { soft } from "../lib/today.ts";
import { PlatePicture } from "./bits.tsx";
import { Icon } from "./icons.tsx";
import { Spool } from "./Spool.tsx";

/**
 * The bar at the top of a project (PARSEC-T-41.1): green for what's printed, then the time to the end with a marker
 * where each plate finishes. Past a dozen plates it marks the quarters instead, and a spool where a filament runs out.
 * What's picked on the tab below lights up its stretch.
 */

const MILESTONE = { quarter: "A quarter", half: "Halfway", three: "Three quarters", done: "All done" } as const;

const list = (names: string[]) => (names.length === 1 || (names.length === 2 && names.join().length < 20) ? names.join(" and ") : `${names[0]} and ${names.length - 1} more`);

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current!;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const o = new ResizeObserver(measure);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, width] as const;
}

const markKey = (m: Mark) => m.milestone ?? m.plates.map((x) => x.id).join(" ");

export function Road({ road, slug, lit, filaments, printers }: { road: RoadData; slug: string; lit: Lit | null; /** Filament names by code, for a plate that waits. */ filaments: ReadonlyMap<string, string>; /** The printers' codes by id: each numbers its own plates. */ printers: ReadonlyMap<number, string> }) {
  const [ref, width] = useWidth();
  // Each printer numbers its own plates, so two can both have a plate 5.
  const twice = new Set(road.plates.map((p) => p.seq).filter((s, i, all) => all.indexOf(s) !== i));
  const name = (p: Placed<Mark>) => {
    const m = p.items.at(-1)!;
    if (m.milestone) return MILESTONE[m.milestone];
    const all = p.items.flatMap((x) => x.plates).sort((a, b) => a.seq - b.seq);
    if (all.length > 2) return `${all.length} plates`;
    if (all.length === 2) return `Plates ${all[0].seq} and ${all[1].seq}`;
    return `Plate ${all[0].seq}${twice.has(all[0].seq) ? `, ${printers.get(all[0].printerId) ?? ""}` : ""}`;
  };
  const small = width < 560;
  const each = road.plates.filter((p) => p.end).length <= EACH;
  const dot = small ? 18 : 22;
  const h = small ? 14 : 16;
  const share = road.of ? road.pieces / road.of : 0;
  const from = width * share;
  const placed = width ? place(marks(road), width, { r: dot / 2, label: small ? dot + 6 : 128, from: road.pieces ? from : undefined }) : [];
  // Where the filaments run out, above a big project's bar; a small one's plate says it needs one instead.
  const outs = width && !each ? place(road.runsOut.map((r) => ({ ...r, x: along(road, r.at) })), width, { r: 18, label: small ? 34 : 150 }) : [];
  const above = each ? (small ? 38 : 50) : outs.length ? (small ? 46 : 88) : 4;
  const below = small ? 6 : 50;
  const picked = new Set(lit?.plates ?? []);
  const runs = width ? stretches(road, picked, small ? 0.012 : 0.004) : [];
  const done = road.of > 0 && road.pieces >= road.of;
  const box = (left: number, top: number, w: number, height: number): CSSProperties => ({ left, top, width: Math.max(0, w), height });
  const say = placed.map((p) => `${name(p)} ${shortWhen(p.items.at(-1)!.at)}`).join(", ");
  return (
    <div ref={ref} className="relative w-full" style={{ height: above + h + below }} role="img" aria-label={`${int(road.pieces)} of ${int(road.of)} pieces printed${say ? `. ${say}` : ""}`}>
      {width > 0 && (
        <>
          <span className="absolute rounded-full bg-surface-control" style={box(0, above, width, h)} />
          {runs.map(([a, b]) => (
            <span key={a} className={`absolute rounded-full transition-all duration-200 ${lit?.hex ? "filament-edge" : "bg-fg-muted"}`} style={{ ...box(a * width, above + (lit?.hex ? h / 2 - 4 : 0), Math.max(5, (b - a) * width), lit?.hex ? 8 : h), background: lit?.hex }} />
          ))}
          {share > 0 && <span className={`absolute bg-status-good ${done ? "rounded-full" : "rounded-l-full rounded-r-md"}`} style={box(0, above, Math.max(h / 2, from), h)} />}
          {share > 0 && each && (
            <span className="absolute grid place-items-center rounded-full border-[3px] border-surface-raised bg-status-good text-surface-canvas" style={box(Math.min(width - dot, Math.max(0, from - dot / 2)), above + h / 2 - dot / 2, dot, dot)}>
              <Icon name="check" className="h-3 w-3" weight={3} />
            </span>
          )}
          {placed.map((p) => {
            const ids = p.items.flatMap((m) => (m.milestone ? [] : m.plates.map((x) => x.id)));
            const on = ids.some((id) => picked.has(id));
            const waits = each && p.items.some((m) => m.plates.some((x) => x.waits));
            const needs = waits ? [...new Set(p.items.flatMap((m) => m.plates.filter((x) => x.waits).flatMap((x) => x.filaments.map((c) => filaments.get(c) ?? c))))] : [];
            return (
              // By what it marks, not where it is: else every change of width loads its pictures again.
              <span key={markKey(p.items.at(-1)!)}>
                {each && (
                  <span className="absolute flex items-end justify-center" style={{ left: p.px - 50, top: 0, width: 100, height: above - 6 }}>
                    {ids.slice(0, small ? 1 : 2).map((id, i) => (
                      <PlatePicture key={id} plate={{ id, slug }} className={`!bg-transparent ${small ? "h-8 w-8" : "h-11 w-11"} ${i ? "-ml-2" : ""}`} dim={waits} />
                    ))}
                  </span>
                )}
                <span className={`absolute rounded-full border-[3px] ${on ? "border-fg bg-fg" : waits ? "border-status-warn bg-surface-canvas" : "border-fg-muted bg-surface-canvas"}`} style={box(p.px - dot / 2, above + h / 2 - dot / 2, dot, dot)} />
                {!small && (
                  <span className="absolute text-center" style={{ left: p.left, top: above + h + 12, width: p.width, textAlign: p.align }}>
                    <span className={`block truncate text-sm font-medium leading-tight ${waits ? "text-status-warn" : on ? "text-fg" : "text-fg-secondary"}`}>{waits ? `Needs ${soft(needs[0])}` : name(p)}</span>
                    <span className="block truncate text-[13px] leading-snug text-fg-muted">{shortWhen(p.items.at(-1)!.at)}</span>
                  </span>
                )}
              </span>
            );
          })}
          {outs.map((p) => (
            <Out key={`${p.items.at(-1)!.at} ${p.items.at(-1)!.code}`} p={p} small={small} top={above} />
          ))}
        </>
      )}
    </div>
  );
}

function Out({ p, small, top }: { p: Placed<RunOut & { x: number }>; small: boolean; top: number }) {
  const size = small ? 28 : 32;
  const first = p.items[0];
  return (
    <span title={p.items.map((r) => `${r.name} runs out ${inShort(r.at, true)}`).join("\n")}>
      {!small && (
        <span className="absolute" style={{ left: p.left, top: 0, width: p.width, textAlign: p.align }}>
          <span className="block truncate text-[13px] font-semibold leading-tight text-status-warn">{list(p.items.map((r) => r.name))}</span>
          <span className="block truncate text-xs leading-snug text-fg-secondary">{shortWhen(first.at, true)}</span>
        </span>
      )}
      <span className="absolute" style={{ left: p.px - (size * 1.04) / 2, top: top - size - 12 }}>
        <Spool hex={first.hex} left={0.6} size={size} />
      </span>
      <span className="absolute w-[3px] rounded-full bg-status-warn" style={{ left: p.px - 1.5, top: top - 10, height: 12 }} />
    </span>
  );
}
