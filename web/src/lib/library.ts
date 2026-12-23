import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Holes, PlanBin } from "../../../src/domain/gridfinity.ts";
import type { RecipeOptions, Role } from "../../../src/domain/vault.ts";
import type { KitCard, WhenOnPrinter } from "../../../src/shared/library.ts";
import { api, type Filament } from "./api.ts";
import { useToast } from "./toast.tsx";

export type { Holes, KitCard, PlanBin, RecipeOptions, Role, WhenOnPrinter };

/** The Library (PARSEC-P-44): what the server says about model sets, their files and their kits, and the words for them. */

export interface LibFile {
  id: number;
  path: string;
  type: "stl" | "doc";
  title: string;
  kind: string | null;
  family: string | null;
  depth: number | null;
  height: string | null;
  part: string | null;
  variant: string | null;
  supports: boolean;
  tpu: boolean;
  bytes: number;
  tris: number | null;
  size: [number, number, number] | null;
  bodies: number | null;
  /** Where an insert someone added came from (PARSEC-T-11.6). */
  source: string | null;
  /** What one weighs and takes; `sliced` when it's measured rather than worked out from its size. */
  grams?: number;
  hours?: number;
  sliced?: boolean;
}

export interface LibPrinter {
  id: number;
  code: string;
  name: string;
  bed: { x: number; y: number; z: number };
}

export interface LibraryData {
  slug: string;
  name: string;
  source: string;
  mine: boolean;
  indexedAt: string | null;
  /** Whether kits can be made from a recipe here, and the filament for each part of one. */
  recipes: boolean;
  colours: Record<Role, string>;
  printers: LibPrinter[];
  files: LibFile[];
  /** The kits each file is in. */
  uses: Record<number, { id: number; name: string }[]>;
  profile: string;
  /** Makes files to order (P-11). */
  generated: boolean;
}

export interface LibrarySummary {
  slug: string;
  name: string;
  source: string;
  profile: string;
  mine: boolean;
  files: number;
  bytes: number;
}

export interface RecipeItem {
  fileId: number;
  title: string;
  qty: number;
  role: Role;
  why?: string;
}
export interface Hardware {
  item: string;
  qty: number;
}
export interface Recipe {
  name: string;
  items: RecipeItem[];
  hardware: Hardware[];
  checks: string[];
  missing: string[];
}

export type KitItem = RecipeItem & { path: string; supports: boolean; size: [number, number, number] | null; bytes: number; grams: number; hours: number; sliced: boolean };
export interface Kit {
  id: number;
  name: string;
  recipe: string | null;
  options: RecipeOptions | GridPlan | null;
  notes: string;
  checks: string[];
  mine: boolean;
  owner: string;
  items: KitItem[];
  hardware: Hardware[];
}

export interface GridPlan {
  w: number;
  d: number;
  h: number;
  lip: boolean;
  tabs: boolean;
  scoop: boolean;
  holes: Holes;
  baseplate: boolean;
  magnets: boolean;
  bins: PlanBin[];
}

export const useLibraries = () => useQuery({ queryKey: ["libraries"], queryFn: () => api<LibrarySummary[]>("/api/libraries"), staleTime: 60_000 });
export const useLibrary = (slug: string | undefined, enabled = true) => useQuery({ queryKey: ["library", slug], queryFn: () => api<LibraryData>(`/api/libraries/${slug}`), enabled: enabled && !!slug, staleTime: 60_000 });
export const useKits = (enabled = true) => useQuery({ queryKey: ["kits"], queryFn: () => api<KitCard[]>("/api/library/kits"), enabled });
export const useKit = (slug: string | undefined, id: number | string | null | undefined) => useQuery({ queryKey: ["kit", slug, String(id)], queryFn: () => api<Kit>(`/api/libraries/${slug}/kits/${id}`), enabled: !!slug && !!id });

export interface KitBody {
  name: string;
  recipe?: string | null;
  options?: unknown;
  notes?: string;
  checks?: string[];
  items: { fileId: number; qty: number; role: Role }[];
  hardware?: Hardware[];
}
/** Only what the server keeps of an item. */
export const bareItems = (items: RecipeItem[]) => items.map(({ fileId, qty, role }) => ({ fileId, qty, role }));

export function useKitActs(slug: string) {
  const qc = useQueryClient();
  const toast = useToast();
  const onError = (e: unknown) => toast({ text: (e as Error).message, tone: "bad" });
  const fresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["kits"] }), qc.invalidateQueries({ queryKey: ["kit", slug] }), qc.invalidateQueries({ queryKey: ["library", slug] })]);
  return {
    make: useMutation({ mutationFn: (b: KitBody) => api<{ id: number }>(`/api/libraries/${slug}/kits`, { method: "POST", json: b }), onSuccess: () => (toast({ text: "Kit saved", tone: "good" }), void fresh()), onError }),
    change: useMutation({ mutationFn: ({ id, ...b }: KitBody & { id: number }) => api(`/api/libraries/${slug}/kits/${id}`, { method: "PUT", json: b }), onSuccess: () => (toast({ text: "Kit saved", tone: "good" }), fresh()), onError }),
    remove: useMutation({ mutationFn: (id: number) => api(`/api/libraries/${slug}/kits/${id}`, { method: "DELETE" }), onSuccess: () => (toast({ text: "Kit deleted", tone: "good" }), void qc.invalidateQueries({ queryKey: ["kits"] }), void qc.invalidateQueries({ queryKey: ["library", slug] })), onError }),
    colours: useMutation({ mutationFn: (c: Record<Role, string>) => api(`/api/libraries/${slug}/colours`, { method: "PUT", json: c }), onSuccess: () => fresh(), onError }),
  };
}

/** A model set's kit colours are PLA Basic, the designer's; a PETG HF project prints the same ones in PETG HF. */
export const useKitColours = () => useQuery({ queryKey: ["filaments-pla"], queryFn: () => api<Filament[]>("/api/filaments?material=pla-basic"), staleTime: Infinity });

export const ROLES: Role[] = ["body", "dark", "accent"];
/** What each of a kit's three filaments is for: a stacking drawer's say what they make. */
export const roleName = (role: Role, recipes: boolean) => (recipes ? { body: "Body", dark: "Moving parts", accent: "Fronts and trim" } : { body: "Main color", dark: "Second color", accent: "Third color" })[role];

export const thumbOf = (slug: string, id: number) => `/api/libraries/${slug}/files/${id}/thumb.png`;
export const rawOf = (slug: string, id: number) => `/api/libraries/${slug}/files/${id}/raw`;
export const zipOf = (slug: string, ids: number[], name: string) => `/api/libraries/${slug}/zip?ids=${[...new Set(ids)].join(",")}&name=${encodeURIComponent(name)}`;

export const mb = (b: number) => (b >= 2 ** 30 ? `${(b / 2 ** 30).toFixed(1)} GB` : b < 2 ** 20 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 2 ** 20).toFixed(b >= 10 * 2 ** 20 ? 0 : 1)} MB`);
export const sizeMm = (s: [number, number, number] | null) => (s ? `${s.map((v) => Math.round(v)).join(" × ")} mm` : "");
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** As modeled: it can turn on the bed, but not tip over. */
export const fitsBed = (size: [number, number, number], bed: LibPrinter["bed"]) => size[2] <= bed.z + 0.01 && ((size[0] <= bed.x + 0.01 && size[1] <= bed.y + 0.01) || (size[0] <= bed.y + 0.01 && size[1] <= bed.x + 0.01));
export const printersFor = (f: Pick<LibFile, "size">, printers: LibPrinter[]) => (f.size ? printers.filter((p) => fitsBed(f.size!, p.bed)) : []);

/** Where some files print: "Every printer", "Only on Big H2S", "Too big for your printers". */
export function whereFits(files: Pick<LibFile, "size">[], printers: LibPrinter[]): { text: string; all: boolean } {
  const sized = files.filter((f) => f.size);
  if (!printers.length || !sized.length) return { text: "", all: true };
  const each = sized.map((f) => printersFor(f, printers));
  if (each.every((e) => e.length === printers.length)) return { text: "Every printer", all: true };
  const least = each.reduce((a, b) => (b.length < a.length ? b : a));
  const biggest = files.length > 1;
  if (!least.length) return { text: biggest ? "Biggest too big for your printers" : "Too big for your printers", all: false };
  return { text: `${biggest ? "Biggest only" : "Only"} on ${least.map((p) => p.name).join(" and ")}`, all: false };
}

/** The set's own names for a stacking drawer's parts, in plain words. The set's name stays beside it, as the manuals use it. */
const PARTS: Record<string, { name: string; what: string }> = {
  Module: { name: "Shell", what: "holds the drawer" },
  Box: { name: "Drawer box", what: "slides into the shell" },
  Facade: { name: "Front", what: "screws onto the box" },
  "Facade cap": { name: "Front cap", what: "covers the screws" },
  Roof: { name: "Top", what: "closes the stack, or holds the next one" },
  Baseplate: { name: "Grid floor", what: "for bins inside the box" },
  Runner: { name: "Rail", what: "the box runs on it" },
  "Geared rail": { name: "Geared rail", what: "keeps both sides together" },
  "Grid divider": { name: "Divider", what: "splits a box" },
  Divider: { name: "Divider", what: "splits a box" },
  "Top handle": { name: "Handle", what: "to carry it" },
  Hinge: { name: "Hinge", what: "for the lid" },
  Lock: { name: "Lock", what: "keeps the lid shut" },
  Rod: { name: "Rod", what: "joins the hinge" },
  Springs: { name: "Springs", what: "for the latch" },
  Key: { name: "Key", what: "opens the latch" },
  Backbone: { name: "Backbone", what: "holds a stack upright" },
  Base: { name: "Base", what: "under the bottom drawer" },
  Wheel: { name: "Wheel", what: "to roll the stack" },
};
export const partWords = (part: string): { name: string; what: string } => {
  const p = PARTS[part];
  return p ? { name: p.name, what: p.name === part ? p.what : `${p.what}; “${part}” in the manual` } : { name: part, what: "" };
};

const KINDS: Record<string, string> = { drawer: "Drawers", sustainer: "Lidded boxes", modification: "Changes and extras", bin: "Bins", baseplate: "Drawer floors", addon: "Inserts" };
const KIND_ORDER = Object.keys(KINDS);
export const FAMILY_ORDER = ["S", "M", "L", "L²", "XL", "XL²"];
/** "1F" is one front high. */
export const highOf = (h: string) => /^(\d+)F$/.exec(h)?.[1] ?? h;

export interface PartGroup {
  key: string;
  name: string;
  what: string;
  files: LibFile[];
}
export interface KindGroup {
  key: string;
  name: string;
  files: LibFile[];
  parts: PartGroup[];
}

const by = <T, K>(l: T[], f: (x: T) => K) => {
  const m = new Map<K, T[]>();
  for (const x of l) m.set(f(x), [...(m.get(f(x)) ?? []), x]);
  return m;
};
const area = (s: string | null) => (s ?? "").split("x").reduce((a, v) => a * (Number(v) || 1), 1);

/** A set's models by what they're for, then by part: a hundred sizes of one part are one row. */
export function groupModels(files: LibFile[]): KindGroup[] {
  const models = files.filter((f) => f.type === "stl");
  const folder = (f: LibFile) => f.path.split("/").slice(0, -1).pop() ?? "Models";
  return [...by(models, (f) => f.kind ?? f.path.split("/")[0])]
    .sort(([a], [b]) => (KIND_ORDER.indexOf(a) + 99) % 99 - ((KIND_ORDER.indexOf(b) + 99) % 99) || a.localeCompare(b))
    .map(([kind, of]) => {
      // Bins, floors and inserts are a row each: there's no grid of sizes to make of them.
      const own = ["bin", "baseplate", "addon"].includes(kind);
      const groups = own ? new Map(of.sort((a, b) => area(a.family) - area(b.family) || a.title.localeCompare(b.title)).map((f) => [String(f.id), [f]])) : by(of, (f) => f.part ?? folder(f));
      return {
        key: kind,
        name: KINDS[kind] ?? (kind.endsWith(".stl") ? "Models" : kind),
        files: of,
        parts: [...groups].map(([part, fs]) => (own ? { key: part, name: fs[0].title, what: "", files: fs } : { key: part, ...partWords(part), files: fs })).sort((a, b) => (own ? 0 : b.files.length - a.files.length || a.name.localeCompare(b.name))),
      };
    });
}

/** Every word asked for is somewhere in what a model is called. */
export function modelFinds(f: LibFile, find: string) {
  const text = `${f.title} ${f.path} ${f.variant ?? ""} ${f.part ? partWords(f.part).name : ""} ${f.kind ? KINDS[f.kind] : ""}`.toLowerCase();
  // A letter or two is the start of a size ("M5"), not any word with an m in it.
  return find.toLowerCase().split(/\s+/).every((w) => (w.length > 2 ? text.includes(w) : text.split(/[^a-z0-9²]+/).some((t) => t.startsWith(w))));
}

/** An insert's squares from its folder (Custom/5x4/…), or null where it has none. */
export const insertCells = (f: Pick<LibFile, "path">): [number, number] | null => {
  const m = /^Custom\/(\d+)x(\d+)\//.exec(f.path);
  return m ? [Number(m[1]), Number(m[2])] : null;
};
export const isInsert = (f: Pick<LibFile, "path">) => f.path.startsWith("Custom/");
export const inserts = (lib: LibraryData | undefined) => (lib?.files ?? []).filter(isInsert).sort((a, b) => a.title.localeCompare(b.title));
