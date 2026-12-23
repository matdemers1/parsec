import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { COLOUR_WARN, colourDistance } from "../../../src/shared/colour.ts";
import type { DraftPlan } from "../../../src/shared/draft.ts";
import { api, type Filament } from "./api.ts";
import { colourWord } from "./colourName.ts";
import { useProject } from "./project.tsx";
import { useToast } from "./toast.tsx";

export type { DraftPlan, DraftPlate } from "../../../src/shared/draft.ts";

/** Files read into a project but not in it yet: GET /api/p/<slug>/imports/<id>. */
export interface Draft {
  id: number;
  status: string;
  importer: string;
  warnings: string[];
  source: ModelSource | null;
  /** The project's printers, by code. */
  printers: string[];
  parts: DraftPart[];
}

export interface DraftPart {
  elem: string;
  name: string;
  section: string;
  qty: number;
  size: number[];
  down: string;
  fixedDown: boolean;
  supports: boolean;
  noBrim: boolean;
  preset: "strength" | "standard";
  filament: string | null;
  palette: Filament[] | null;
  /** The colours its file gave it: one, and all of them for a piece with several. */
  sourceColour: string | null;
  sourcePalette: string[] | null;
  printers: string[];
  needsSplit: boolean;
  /** Each. */
  grams: number;
  hours: number;
  estSource: string;
  slicing: "slicing" | "done" | "failed" | "none";
}

/** Where a model came from (PARSEC-T-12.2), kept for credit. */
export interface ModelSource {
  url: string;
  title?: string;
  designer?: string;
  license?: string;
}

export function useDraft(id: number | null) {
  const { base } = useProject();
  return useQuery({
    queryKey: [base, "import", id],
    queryFn: () => api<Draft>(`${base}/imports/${id}`),
    enabled: id !== null,
    // Hours and grams fill in as it's sliced; a big file takes a while, so it's asked for less often.
    refetchInterval: (q) => (q.state.data?.parts.some((p) => p.slicing === "slicing") ? (q.state.data.parts.length > 100 ? 15_000 : 4000) : false),
  });
}

export function useDraftPlan(id: number | null) {
  const { base } = useProject();
  return useQuery({
    queryKey: [base, "import-plan", id],
    queryFn: () => api<DraftPlan>(`${base}/imports/${id}/plan`),
    enabled: id !== null,
    placeholderData: (was) => was,
    refetchInterval: (q) => ((q.state.data?.slicing ?? 0) > 0 ? (q.state.data!.slicing > 40 ? 30_000 : 6000) : false),
  });
}

/** Every colour of the project's filament, by code. */
export function useFilaments() {
  const { base, info } = useProject();
  return useQuery({ queryKey: [base, "filaments", info?.material], queryFn: () => api<{ filaments: Filament[] }>(`${base}/colours`), enabled: !!info }).data?.filaments ?? NONE;
}
const NONE: Filament[] = [];

export interface FilamentChange {
  code: string;
  colour?: string | null;
  elems?: string[];
  slot?: number;
}

/** Changes to a draft: the page follows once the plates have been worked out again. */
export function useDraftActs(id: number) {
  const { base } = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: [base, "import", id] }), qc.invalidateQueries({ queryKey: [base, "import-plan", id] })]);
  const onError = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  /** Shown at once, so a stepper doesn't wait for the server. */
  const now = (change: (p: DraftPart) => DraftPart | null) =>
    qc.setQueryData<Draft>([base, "import", id], (d) => (d ? { ...d, parts: d.parts.flatMap((p) => change(p) ?? []) } : d));
  const patch = useMutation({ mutationFn: (body: { filaments?: FilamentChange[]; source?: ModelSource | null }) => api(`${base}/imports/${id}`, { method: "PATCH", json: body }), onSuccess: refresh, onError });
  const part = useMutation({
    mutationFn: ({ elem, change }: { elem: string; change: Partial<Pick<DraftPart, "name" | "qty" | "preset" | "down" | "supports" | "noBrim" | "section">> }) => api(`${base}/imports/${id}/parts/${encodeURIComponent(elem)}`, { method: "PATCH", json: change }),
    onMutate: ({ elem, change }) => void now((p) => (p.elem === elem ? { ...p, ...change } : p)),
    onSettled: refresh,
    onError,
  });
  const drop = useMutation({
    mutationFn: (elems: string[]) => api(`${base}/imports/${id}/drop`, { method: "POST", json: { elems } }),
    onMutate: (elems) => void now((p) => (elems.includes(p.elem) ? null : p)),
    onSettled: refresh,
    onError,
  });
  return { patch, part, drop, busy: patch.isPending || part.isPending || drop.isPending };
}

/** One colour of the file, and what it prints as. */
export interface FileColour {
  /** As the file has it; null for pieces it gives none. */
  hex: string | null;
  name: string;
  parts: DraftPart[];
  pieces: number;
  grams: number;
  /** The filament it prints in, or null when its pieces have been given different ones. */
  code: string | null;
  /** How far that filament is from it, when it isn't close. */
  far: boolean;
}

/** The filaments of a piece with the file's colour of each. */
export const slotsOf = (p: DraftPart): { hex: string | null; code: string | null }[] =>
  p.sourcePalette && p.palette && p.palette.length === p.sourcePalette.length ? p.palette.map((f, i) => ({ hex: p.sourcePalette![i], code: f.code })) : [{ hex: p.sourceColour, code: p.filament }];

const short = (hex: string) => hex.slice(0, 7).toUpperCase();

export function useFileColours(draft: Draft | undefined, filaments: Filament[]): FileColour[] {
  return useMemo(() => {
    const hexOf = new Map(filaments.map((f) => [f.code, f.hex]));
    const by = new Map<string, { parts: DraftPart[]; pieces: number; grams: number; codes: Set<string> }>();
    for (const p of draft?.parts ?? []) {
      const slots = slotsOf(p);
      for (const s of slots) {
        const k = s.hex ? short(s.hex) : "";
        const g = by.get(k) ?? { parts: [], pieces: 0, grams: 0, codes: new Set<string>() };
        by.set(k, g);
        if (g.parts.at(-1) !== p) {
          g.parts.push(p);
          g.pieces += p.qty;
        }
        g.grams += (p.grams * p.qty) / slots.length;
        if (s.code) g.codes.add(s.code);
      }
    }
    const used = new Map<string, number>();
    return [...by]
      .sort((a, b) => b[1].pieces - a[1].pieces)
      .map(([hex, g]) => {
        const code = g.codes.size === 1 ? [...g.codes][0] : null;
        const base = hex ? shade(hex) : "No colour";
        const n = (used.get(base) ?? 0) + 1;
        used.set(base, n);
        const to = code ? hexOf.get(code) : undefined;
        return { hex: hex || null, name: n > 1 ? `${base} ${n}` : base, parts: g.parts, pieces: g.pieces, grams: g.grams, code, far: !!hex && !!to && colourDistance(hex, to) > COLOUR_WARN };
      });
  }, [draft, filaments]);
}

/** A colour nobody named, in words: "Dark red", "Light gray", "Tan". */
function shade(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const l = (max + min) / 2;
  const s = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
  if (l < 0.1) return "Black";
  if (l > 0.96) return "White";
  const warm = r === max && b === min && (g - b) / (max - min || 1) > 0.15 && (g - b) / (max - min || 1) < 0.95;
  const word = max - min < 0.07 ? "Gray" : warm && s < 0.75 && (s < 0.35 || l > 0.6) ? "Tan" : warm && l < 0.4 ? "Brown" : colourWord(hex);
  if (word === "White" || word === "Black") return word;
  const [dark, light] = word === "Gray" ? [0.5, 0.6] : word === "Tan" ? [0.6, 0.88] : word === "Brown" ? [0.16, 0.42] : [0.3, 0.72];
  return l < dark ? `Dark ${word.toLowerCase()}` : l > light ? `Light ${word.toLowerCase()}` : word;
}

/** Filaments nearest a colour first, those on the shelf apart. */
export function nearest(hex: string | null, filaments: Filament[], shelf: Map<string, number>) {
  const list = filaments.map((f) => ({ ...f, d: hex ? colourDistance(hex, f.hex) : 0, onHand: shelf.get(f.code) ?? 0 }));
  if (hex) list.sort((a, b) => a.d - b.d);
  return { have: hex ? list.filter((f) => f.onHand > 0) : list.filter((f) => f.onHand > 0).sort((a, b) => b.onHand - a.onHand), rest: list.filter((f) => f.onHand <= 0) };
}
