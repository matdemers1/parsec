import { useQuery } from "@tanstack/react-query";
import { api } from "./api.ts";
import type { AmsTray, PrinterLive } from "./printers.ts";
import { gramsLeft } from "./printers.ts";
import type { PlanPlate, Today } from "../../../src/shared/today.ts";

export type { PlanDay, PlanEvent, PlanJob, PlanPlate, PlanVisit, Today, TodayTask, Trip } from "../../../src/shared/today.ts";

/** What needs you now and the next days' visits (PARSEC-T-39.1). */
export function useToday(enabled = true) {
  return useQuery({ queryKey: ["today"], queryFn: () => api<Today>("/api/today"), refetchInterval: 60_000, enabled });
}

/** A filament's name inside a sentence: "Jade White" is "jade white", "PETG HF Gray" keeps its capitals. */
export const soft = (name: string) => name.replace(/\b[A-Z][a-z]+\b/g, (w) => w.toLowerCase());

const dayDiff = (a: Date, b: Date) => Math.round((new Date(a).setHours(0, 0, 0, 0) - new Date(b).setHours(0, 0, 0, 0)) / 86400_000);
const clock = (d: Date) => d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const weekday = (d: Date) => d.toLocaleDateString(undefined, { weekday: "long" });

/** "1:29 PM", "tomorrow at 1:29 PM", "Wednesday at 9:00 AM", "Jan 4 at 9:00 AM". */
export function atWhen(at: string | number | Date, now = new Date()) {
  const d = new Date(at);
  const n = dayDiff(d, now);
  const t = clock(d);
  if (n === 0) return t;
  return `${n === 1 ? "tomorrow" : n === -1 ? "yesterday" : n > 0 && n < 7 ? weekday(d) : d.toLocaleDateString(undefined, { month: "short", day: "numeric" })} at ${t}`;
}

/** When to have something by: "By 1:30 PM tomorrow", "By Wednesday morning", "By January 4". */
export function byWhen(at: string, now = new Date()) {
  const d = new Date(at);
  const n = dayDiff(d, now);
  if (d.getTime() - now.getTime() < 10 * 60_000) return "Needed now";
  if (n <= 0) return `By ${clock(d)}`;
  if (n === 1) return `By ${clock(d)} tomorrow`;
  const h = d.getHours();
  if (n < 7) return `By ${weekday(d)} ${h < 12 ? "morning" : h < 17 ? "afternoon" : "evening"}`;
  return `By ${d.toLocaleDateString(undefined, { month: "long", day: "numeric" })}`;
}

// ---------- is the right spool in? ----------

export type TrayRef = { unit: number; slot: number } | "external";
export interface LoadedTray {
  tray: TrayRef;
  /** "AMS slot 2", "External spool". */
  label: string;
  t: AmsTray;
  grams: number | null;
}

/** Every spool the printer says is in it. */
export function loadedTrays(live: PrinterLive | undefined): LoadedTray[] {
  const t = live?.watched && live.connected ? live.telemetry : null;
  if (!t) return [];
  const many = t.ams.units.length > 1;
  return [
    ...t.ams.units.flatMap((u, i) =>
      u.trays.filter((x) => !x.empty).map((x) => ({ tray: { unit: u.id, slot: x.slot } as TrayRef, label: `${u.name}${many ? ` ${i + 1}` : ""}${u.nozzle ? ` (${u.nozzle} nozzle)` : ""} slot ${x.slot + 1}`, t: x, grams: gramsLeft(x) })),
    ),
    ...(t.ams.external && !t.ams.external.empty ? [{ tray: "external" as TrayRef, label: "External spool", t: t.ams.external, grams: gramsLeft(t.ams.external) }] : []),
  ];
}

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export const colourDistance = (a: string, b: string) => {
  const [x, y] = [rgb(a), rgb(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};
/** As close as Bambu's own colour codes and what its spool tags say are to each other. */
const SAME = 48;
const sameKind = (material: string | undefined, type: string | null) => !material || !type || type.toUpperCase().includes(material.split("-")[0].toUpperCase());

/**
 * A spool for each of a plate's filaments, no spool twice (PARSEC-T-22.5): the closest in colour among the ones of the
 * right material, and whether it's really the one.
 */
export function matchTrays(want: { name: string; hex: string }[], loaded: LoadedTray[], material?: string): { pick: number; right: boolean }[] {
  const taken = new Set<number>();
  return want.map((w) => {
    const best = loaded
      .map((l, i) => ({ l, i, d: (l.t.colour ? colourDistance(l.t.colour, w.hex) : 400) + (sameKind(material, l.t.type) ? 0 : 500) }))
      .filter(({ l, i }) => !taken.has(i) && (want.length === 1 || l.tray !== "external"))
      .sort((a, b) => a.d - b.d)[0];
    if (!best) return { pick: -1, right: false };
    taken.add(best.i);
    return { pick: best.i, right: best.d < SAME };
  });
}

export const wants = (p: Pick<PlanPlate, "filament" | "hex" | "slots">) => (p.slots?.length ? p.slots : [{ name: p.filament, hex: p.hex }]);

export type Load =
  /** The printer says it's in. */
  | { state: "in"; where: string; grams: number | null }
  /** The printer says something else is in. */
  | { state: "swap"; name: string; hex: string; where: string | null; instead: string | null }
  /** Nobody can see the printer: what the plan thinks. */
  | { state: "guess"; name: string; hex: string; same: boolean };

/** Whether a plate's filament is loaded: what the printer says when it's watched, else what printed there last. */
export function loadOf(plate: Pick<PlanPlate, "filament" | "hex" | "slots" | "material" | "swap">, live: PrinterLive | undefined): Load {
  const want = wants(plate);
  const loaded = loadedTrays(live);
  if (live?.watched && live.connected && live.telemetry) {
    const m = matchTrays(want, loaded, plate.material);
    const wrong = m.findIndex((x) => !x.right);
    if (wrong < 0) return { state: "in", where: m.map((x) => loaded[x.pick].label).join(", "), grams: want.length === 1 ? loaded[m[0].pick].grams : null };
    // Swap out the spool in use, when it's plainly the one that has to go.
    const out = loaded.find((l) => l.t.active) ?? (loaded.length === 1 ? loaded[0] : undefined);
    return { state: "swap", name: want[wrong].name, hex: want[wrong].hex, where: out?.label ?? null, instead: out?.t.brand ?? out?.t.type ?? null };
  }
  return { state: "guess", name: want[0].name, hex: want[0].hex, same: !plate.swap };
}
