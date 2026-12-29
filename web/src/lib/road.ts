import { useQuery } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { api } from "./api.ts";
import type { Road } from "../../../src/shared/road.ts";
import { useProject } from "./project.tsx";

/** What's left of a project and when (PARSEC-T-41.1): the bar at its top, and every tab's dates. */
export function useRoad() {
  const { base, info } = useProject();
  return useQuery({ queryKey: [base, "road"], queryFn: () => api<Road>(`${base}/road`), refetchInterval: 120_000, enabled: !!info && !info.setup });
}

/** What's picked on a tab, for the bar to light: some plates, or some of a filament's in its colour. */
export interface Lit {
  plates: number[];
  hex?: string;
}
export const LitContext = createContext<(lit: Lit | null) => void>(() => undefined);

/** Lights these plates' stretch of the bar for as long as the tab is open. */
export function useLit(plates: number[], hex?: string) {
  const set = useContext(LitContext);
  const key = plates.join(",");
  useEffect(() => {
    set(key ? { plates: key.split(",").map(Number), hex } : null);
    return () => set(null);
  }, [set, key, hex]);
}

const DAY = 86400_000;
const dayStart = (d: Date) => new Date(d).setHours(0, 0, 0, 0);
export const daysUntil = (at: string) => Math.round((dayStart(new Date(at.length === 10 ? `${at}T12:00:00` : at)) - dayStart(new Date())) / DAY);

/** A short time for a marker or a row: "8:16 PM", "Tomorrow 8:00 AM", "Thu 3:00 PM", "Jan 5". `day`: the day alone past today. */
export function shortWhen(at: string, day = false) {
  const d = new Date(at);
  const n = daysUntil(at);
  const t = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (n === 0) return t;
  if (n > 6 || n < -1) return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const w = n === 1 ? "Tomorrow" : n === -1 ? "Yesterday" : d.toLocaleDateString(undefined, { weekday: "short" });
  return day ? w : `${w} ${t}`;
}

/** The same inside a sentence: "tomorrow 8:14 AM", and days keep their capital. */
export const inShort = (at: string, day = false) => shortWhen(at, day).replace(/^(Tomorrow|Yesterday)/, (w) => w.toLowerCase());

/** The line under a project's name: when it's all done, and how that sits with its due date. */
export function finishLine(road: Road, due: string | null, opts: { paused?: boolean } = {}): { text: string; late: boolean } {
  const dueText = due ? new Date(`${due}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }) : null;
  if (!road.of) return { text: dueText ? `Waiting for files. Due ${dueText}` : "Waiting for files", late: false };
  if (road.pieces >= road.of) return { text: "Every piece is printed", late: false };
  if (!road.finish) return { text: opts.paused ? "Paused on every printer" : dueText ? `Nothing is planned yet. Due ${dueText}` : "Nothing is planned yet", late: false };
  const f = new Date(road.finish);
  const n = daysUntil(road.finish);
  const when =
    n === 0 ? `today at ${shortWhen(road.finish)}` : n === 1 ? `tomorrow at ${f.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` : n < 7 ? `${f.toLocaleDateString(undefined, { weekday: "long" })} at ${f.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` : `around ${f.toLocaleDateString(undefined, { month: "long", day: "numeric" })}`;
  const off = due ? daysUntil(due) - n : null;
  const days = (d: number) => `${d} ${d === 1 ? "day" : "days"}`;
  const slack = off === null ? "" : off === 0 ? ", on the day it's due" : off > 0 ? `, ${days(off)} early` : `, ${days(-off)} late`;
  return { text: `All done ${when}${slack}${road.needsFilament ? `, if the missing filament comes in time` : ""}${road.needsPrinter ? `, apart from what waits for ${road.needsPrinter}` : ""}`, late: off !== null && off < 0 };
}

/** Whether there's room for a panel beside the list. */
const WIDE = "(min-width: 1280px)";
export function useWide() {
  return useSyncExternalStore(
    (cb) => {
      const m = matchMedia(WIDE);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => matchMedia(WIDE).matches,
  );
}

/** Each plate's place on the road, by id. */
export function useRoadPlates() {
  const q = useRoad();
  return useMemo(() => new Map((q.data?.plates ?? []).map((p) => [p.id, p])), [q.data]);
}
