import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { keepShape, shapeOf, type Shape } from "../lib/shape.ts";
import { Spinner } from "./bits.tsx";

/** No answer came for this long: what's there is shown, and the slow part keeps its own placeholder. */
const LONG_ENOUGH = 1200;
/** Nothing has been shown yet: placeholders come at once. Later a quick page shouldn't flash them. */
let opening = true;

const KIND = ["bg-surface-raised", "bg-surface-control", "bg-surface-control/50"] as const;

/** A page's shape in grey. `name` as it was kept; plain placeholders if it never was, or nothing with `quiet`. */
export function ShapeOf({ name, quiet }: { name: string; quiet?: boolean }) {
  const [shape] = useState<Shape | null>(() => shapeOf(name));
  // Every one of them breathes together, also when one takes another's place.
  const [breath] = useState(() => `-${Math.round(performance.now() % 1600)}ms`);
  const [late] = useState(() => !opening);
  if (!shape && quiet) return null;
  return (
    <div role="status" className={`shape ${late ? "shape-late" : ""}`}>
      <span className="sr-only">Loading…</span>
      {shape ? (
        <div className="shape-in relative overflow-clip" style={{ height: shape.h, animationDelay: breath }} aria-hidden>
          {shape.b.map(([x, y, w, h, r, kind], i) => (
            <span key={i} className={`absolute ${KIND[kind]}`} style={{ left: x, top: y, width: w, height: h, borderRadius: r }} />
          ))}
        </div>
      ) : (
        <Spinner />
      )}
    </div>
  );
}

/**
 * What it's still waiting for. `page`: a placeholder of the page's own, so there's nothing to show yet. `part`: any
 * question nobody has an answer to, or a panel's placeholder. `now` changes whenever an answer comes or a question goes.
 */
function waiting(qc: QueryClient, el: HTMLElement) {
  const own = [...el.querySelectorAll<HTMLElement>(".wait")].filter((w) => !w.closest(".shape"));
  const all = qc.getQueryCache().getAll();
  const asked = all.filter((q) => q.state.status === "pending" && q.state.fetchStatus !== "paused" && (q.state.fetchStatus === "fetching" || ((q.options as { enabled?: unknown }).enabled !== false && q.getObserversCount() > 0))).length;
  return { page: own.some((w) => w.dataset.panel === undefined), part: asked > 0 || own.length > 0, now: `${all.length} ${asked} ${own.length}` };
}

/**
 * Shows what's in it once, finished: until its first answers are in, its shape from last time stands in its place, so
 * nothing jumps as they come one by one. `name` is what the shape is kept under; it waits again when `until` changes
 * (`name`, unless a frame around the page stays put).
 */
export function Hold({ name, until = name, quiet, className = "", children }: { name: string; until?: string; quiet?: boolean; className?: string; children: ReactNode }) {
  const qc = useQueryClient();
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<string | null>(null);
  const ready = shown === until;

  useLayoutEffect(() => {
    // Everything was here already: no placeholder for even a frame.
    if (!opening && !waiting(qc, ref.current!).part) return setShown(until);
    let calm = 0, was = "", since = performance.now();
    const t = setInterval(() => {
      if (!ref.current) return;
      const is = waiting(qc, ref.current);
      // On a slow line answers trickle in: as long as they do, it waits.
      if (is.page || is.now !== was) since = performance.now();
      was = is.now;
      // Twice in a row: one answer often asks the next question.
      calm = is.page || (is.part && performance.now() - since < LONG_ENOUGH) ? 0 : calm + 1;
      if (calm < 2) return;
      clearInterval(t);
      opening = false;
      setShown(until);
    }, 25);
    return () => clearInterval(t);
  }, [qc, until]);

  useEffect(() => {
    if (!ready) return;
    let tries = 0;
    const t = setInterval(() => {
      const el = ref.current;
      if (!el || ++tries > 50) return clearInterval(t);
      // Only ever a finished page: half of one would be the next refresh's jump.
      if (document.hidden || el.querySelector(".wait, .shape") || waiting(qc, el).part) return;
      clearInterval(t);
      keepShape(name, el);
    }, 600);
    // Another size of window, or a phone turned: the next refresh is that size.
    let later: ReturnType<typeof setTimeout>;
    const resized = () => {
      clearTimeout(later);
      later = setTimeout(() => ref.current && !waiting(qc, ref.current).part && keepShape(name, ref.current), 500);
    };
    addEventListener("resize", resized);
    return () => {
      clearInterval(t);
      clearTimeout(later);
      removeEventListener("resize", resized);
    };
  }, [qc, name, ready]);

  return (
    <div className={`${className} ${ready ? "" : "relative overflow-clip"}`}>
      {!ready && <ShapeOf key={name} name={name} quiet={quiet} />}
      {/* Laid out but not seen: what measures itself, or takes the focus, still can. */}
      <div ref={ref} className={`flow-root ${className} ${ready ? "" : "pointer-events-none absolute inset-x-0 top-0 opacity-0"}`}>
        {children}
      </div>
    </div>
  );
}
