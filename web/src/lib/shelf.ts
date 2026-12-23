import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { closeTo, familyOf, familyWord, type Family } from "../../../src/shared/colour.ts";
import { kindOf, lineOf, SPAN_DAYS, type Span } from "../../../src/shared/shelf.ts";
import { api, type Shelf, type ShelfFilament, type Spool, type SpoolStatus } from "./api.ts";
import { kg } from "./format.ts";
import type { PrinterLive } from "./printers.ts";
import { colourDistance, loadedTrays } from "./today.ts";
import { useToast } from "./toast.tsx";

export { FAMILIES, familyOf, type Family } from "../../../src/shared/colour.ts";
export { byColour, byKind, needIn, SPAN_DAYS, toBuy, type Span } from "../../../src/shared/shelf.ts";

const DAY = 86400_000;

/** The shelf, and what its plates need and when (PARSEC-P-43). */
export function useShelf(enabled = true) {
  return useQuery({ queryKey: ["shelf"], queryFn: () => api<Shelf>("/api/shelf"), enabled });
}

/** Everything that changes the shelf. Each says what it did, and most of the app counts on what's on it. */
export function useShelfActs() {
  const qc = useQueryClient();
  const toast = useToast();
  const act = <V, R = unknown>(fn: (v: V) => Promise<R>, done?: (r: R, v: V) => string) => ({
    mutationFn: fn,
    onSuccess: (r: R, v: V) => {
      void qc.invalidateQueries();
      if (done) toast({ text: done(r, v), tone: "good" }, 4000);
    },
    onError: (e: unknown) => toast({ text: (e as Error).message, tone: "bad" }),
  });
  const say = (v: { say?: string }) => v.say ?? "Saved";
  return {
    spool: useMutation(act((v: { id: number; grams?: number; status?: SpoolStatus; note?: string; say?: string }) => api(`/api/shelf/spools/${v.id}`, { method: "PATCH", json: { grams: v.grams, status: v.status, note: v.note } }), (_r, v) => say(v))),
    remove: useMutation(act((id: number) => api(`/api/shelf/spools/${id}`, { method: "DELETE" }), (_r, id) => `Spool ${id} removed`)),
    add: useMutation(act((v: { code: string; grams: number; count: number; note?: string; open?: boolean; name: string }) => addSpools(v), (_r, v) => `${spoolsOf(v.count)} of ${v.name} added`)),
    start: useMutation(act((counts: { code: string; grams: number }[]) => api("/api/shelf/start", { method: "POST", json: { counts } }), () => "Your shelf is set up")),
    order: useMutation(act((items: { code: string; count: number }[]) => api("/api/shelf/orders", { method: "POST", json: { items } }), (_r, items) => `${spoolsOf(items.reduce((a, i) => a + i.count, 0))} on the way`)),
    ordered: useMutation(act((v: { code: string; count: number }[]) => Promise.all(v.map((x) => api(`/api/shelf/orders/${encodeURIComponent(x.code)}`, { method: "PUT", json: { count: x.count } }))), (_r, v) => (v.every((x) => !x.count) ? "No longer on the way" : "Order changed"))),
    arrived: useMutation(act((codes: string[] | undefined) => api<{ added: number }>("/api/shelf/orders/arrived", { method: "POST", json: { codes } }), (r) => `${spoolsOf(r.added)} added to the shelf`)),
    forget: useMutation(act((text: string) => api("/api/shelf/barcodes", { method: "DELETE", json: { text } }), () => "Barcode forgotten")),
  };
}

async function addSpools(v: { code: string; grams: number; count: number; note?: string; open?: boolean }) {
  const r = await api<{ ids: number[] }>("/api/shelf/spools", { method: "POST", json: { code: v.code, grams: v.grams, count: v.count, note: v.note || undefined } });
  if (v.open) await Promise.all(r.ids.map((id) => api(`/api/shelf/spools/${id}`, { method: "PATCH", json: { status: "open" } })));
  return r;
}

export const spoolsOf = (n: number) => `${n} ${n === 1 ? "spool" : "spools"}`;
export const coloursOf = (n: number) => `${n} ${n === 1 ? "color" : "colors"}`;

/** "White PETG", "Baby Blue PLA Silk": a colour with what it is, for anywhere the kind isn't beside it. */
export const fullName = (f: Pick<ShelfFilament, "name" | "kind">) => `${f.name} ${f.kind}`;
/** "Bambu Lab", or "Bambu Lab, PETG HF" when the line says more than the kind does. */
export const madeBy = (f: Pick<ShelfFilament, "maker" | "line" | "kind">) => [f.maker, f.line !== f.kind && f.line !== `${f.kind} Basic` && f.line].filter(Boolean).join(", ");
export const kindAndMaker = (f: Pick<ShelfFilament, "maker" | "line" | "kind">) => [f.line === `${f.kind} Basic` ? f.kind : f.line, f.maker].filter(Boolean).join(", ");

/** Its spools that aren't empty: open ones first, the least left first, as finished plates take from them. */
export const liveSpools = (spools: Spool[], code: string) =>
  spools.filter((s) => s.code === code && s.status !== "empty").sort((a, b) => Number(a.status === "sealed") - Number(b.status === "sealed") || a.left - b.left || a.id - b.id);

/** How full a roll is, 0–1. Bigger spools than 1 kg are full at what they came with. */
export const fullness = (s: Pick<Spool, "left" | "grams">) => Math.max(0, s.left) / Math.max(1000, s.grams);

export type Standing =
  | { state: "short"; short: number; need: number; by: string | null }
  | { state: "later"; need: number; by: string | null }
  | { state: "enough"; spare: number; need: number }
  | { state: "idle" };

/** How a colour stands against its plates: short within two weeks, short later on, or enough. */
export function standing(f: ShelfFilament, now = Date.now()): Standing {
  if (f.needAll < 0.5) return { state: "idle" };
  if (!f.buyBy.length) return { state: "enough", spare: Math.max(0, f.onHand - f.needAll), need: f.needAll };
  const by = f.buyBy[0];
  // One with no date at all is as good as now: nothing plans around it.
  if (by === null) return { state: "short", short: f.needAll - f.onHand, need: f.needAll, by };
  if (Date.parse(by) <= now + SPAN_DAYS.weeks * DAY) return { state: "short", short: Math.max(1, f.need.weeks - f.onHand), need: f.need.weeks, by };
  return { state: "later", need: f.needAll, by };
}

export type Amount = "" | "short" | "half" | "one" | "idle" | "gone";
export interface ShelfFilter {
  find: string;
  kinds: string[];
  makers: string[];
  amount: Amount;
  colour: Family | null;
  /** Only the colour itself, not the ones near it. */
  exact: boolean;
}

/** What a search word can be about: the colour itself or its range, the maker, the kind, a note, a spool's number. */
export function finds(f: ShelfFilament, spools: Spool[], text: string): boolean {
  return text
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => {
      const family = familyWord(w);
      if (family && closeTo(f.hex, family)) return true;
      const number = w.replace(/^#/, "");
      return (
        `${f.name} ${f.kind} ${f.line} ${f.maker} ${f.code}`.toLowerCase().includes(w) ||
        spools.some((s) => s.code === f.code && ((/^\d+$/.test(number) && String(s.id) === number) || s.note.toLowerCase().includes(w)))
      );
    });
}

export const inAmount = (f: ShelfFilament, a: Amount) =>
  a === "gone" ? f.spools === 0 && f.needAll < 0.5 : a === "short" ? standing(f).state === "short" : f.spools === 0 && f.needAll < 0.5 ? false : a === "half" ? f.onHand < 500 : a === "one" ? f.spools === 1 : a === "idle" ? f.needAll < 0.5 : true;

export const inColour = (f: ShelfFilament, c: Family | null, exact: boolean) => !c || (exact ? familyOf(f.hex) === c : closeTo(f.hex, c));

export interface Where {
  printer: string;
  label: string;
  grams: number | null;
  active: boolean;
}

/** Which colours are in a printer now, by code: the nearest of the same kind to what each printer says is loaded. */
export function whereLoaded(filaments: ShelfFilament[], live: PrinterLive[]): Map<string, Where[]> {
  const out = new Map<string, Where[]>();
  for (const p of live)
    for (const l of loadedTrays(p)) {
      const kind = l.t.brand || l.t.type ? kindOf(lineOf(l.t.brand ?? l.t.type!, "")) : null;
      if (!l.t.colour || !kind) continue;
      const best = filaments
        .filter((f) => f.kind === kind && f.spools > 0)
        .map((f) => ({ f, d: colourDistance(f.hex, l.t.colour!) }))
        .sort((a, b) => a.d - b.d)[0];
      if (!best || best.d > 48) continue;
      out.set(best.f.code, [...(out.get(best.f.code) ?? []), { printer: p.name, label: l.label, grams: l.grams, active: !!l.t.active }]);
    }
  return out;
}

/** Which open spool each loaded one most likely is: the closest in weight, or the only one it can be. */
export function placeSpools(open: Spool[], where: Where[]): Map<number, Where> {
  const out = new Map<number, Where>();
  for (const w of [...where].sort((a, b) => Number(b.grams !== null) - Number(a.grams !== null))) {
    const left = open.filter((s) => !out.has(s.id));
    if (!left.length) break;
    if (w.grams === null && left.length > 1) continue;
    out.set([...left].sort((a, b) => Math.abs(a.left - (w.grams ?? a.left)) - Math.abs(b.left - (w.grams ?? b.left)))[0].id, w);
  }
  return out;
}

/** The line under the page's name: how much there is, and what's about to run out. */
export function shelfLine(s: Shelf): string {
  const have = s.filaments.filter((f) => f.spools > 0);
  const grams = have.reduce((a, f) => a + f.onHand, 0);
  const low = s.filaments.filter((f) => standing(f).state === "short");
  const say = low.map((f) => `${fullName(f)} ${f.onHand < 1 ? "is out" : "is running low"}`);
  const warn = low.length === 0 ? "" : low.length <= 2 ? ` ${say.join(" and ")}.` : ` ${low.length} colors won't last two weeks.`;
  if (!have.length) return `Nothing on the shelf yet.${warn}`;
  return `${coloursOf(have.length)} on ${spoolsOf(have.reduce((a, f) => a + f.spools, 0))}, ${kg(grams)}.${warn}`;
}

export const SPANS: { id: Span; label: string }[] = [
  { id: "weeks", label: "Two weeks" },
  { id: "month", label: "A month" },
  { id: "all", label: "Everything" },
];
