import type { Sql } from "../db/index.ts";
import type { GridPlan } from "./gridfinity.ts";
import type { Library } from "./library.ts";
import { Forbidden, NotFound } from "./projects.ts";
import { fileEstimates } from "./reprint.ts";
import { resolveVault, VAULT_COLOURS, type RecipeOptions, type Role, type VaultFile } from "./vault.ts";
import { fitBed } from "./settings.ts";

/**
 * Kits (PARSEC-REQ-031, PARSEC-T-10.5): one container's worth of library files. Recipes build them for any size from
 * the library's own rules (VAULT for now); a saved kit is the owner's to edit, or a hand-made grouping of any files.
 * Anyone who can see the library can save kits; only a kit's maker or the library's owner can change one.
 */

export const RECIPES: Record<string, (files: VaultFile[], o: RecipeOptions, fits: (f: VaultFile) => boolean) => ReturnType<typeof resolveVault>> = { "vault-ussa": resolveVault };
const DEFAULT_COLOURS: Record<string, Record<Role, string>> = { "vault-ussa": VAULT_COLOURS };

export function libraryColours(lib: Library): Record<Role, string> {
  // A library without a profile still gets the VAULT palette as a starting point.
  return { ...VAULT_COLOURS, ...DEFAULT_COLOURS[lib.profile], ...(lib.colours ?? {}) } as Record<Role, string>;
}

async function stlFiles(sql: Sql, lib: Library): Promise<VaultFile[]> {
  const rows = await sql<(VaultFile & { size_x: number | null; size_y: number | null; size_z: number | null })[]>`
    select id, title, kind, family, depth, part, size_x, size_y, size_z from library_files where library_id = ${lib.id} and type = 'stl'`;
  return rows.map(({ size_x, size_y, size_z, ...r }) => ({ ...r, size: size_x === null ? null : [size_x, size_y!, size_z!] }));
}

/** Whether one of these printers takes a file as modelled (it may turn on the bed, not tip over). */
export function fitsAny(printers: { model: string; bed_x: number; bed_y: number; bed_z: number }[]) {
  const beds = printers.map((p) => fitBed({ model: p.model, bed: { x: p.bed_x, y: p.bed_y, z: p.bed_z } }));
  return (f: VaultFile) =>
    !!f.size && beds.some((b) => f.size![2] <= b.z + 0.01 && ((f.size![0] <= b.x + 0.01 && f.size![1] <= b.y + 0.01) || (f.size![0] <= b.y + 0.01 && f.size![1] <= b.x + 0.01)));
}

/** Printers to judge whole-or-parts by: the user's own, else the library owner's. */
async function printersFor(sql: Sql, lib: Library, userId: string) {
  const mine = await sql<{ model: string; bed_x: number; bed_y: number; bed_z: number }[]>`select model, bed_x, bed_y, bed_z from printers where owner_id = ${userId}`;
  return mine.length ? mine : sql<{ model: string; bed_x: number; bed_y: number; bed_z: number }[]>`select model, bed_x, bed_y, bed_z from printers where owner_id = ${lib.owner_id}`;
}

export async function resolveRecipe(sql: Sql, lib: Library, userId: string, options: RecipeOptions) {
  const recipe = RECIPES[lib.profile];
  if (!recipe) throw new NotFound("this library has no recipes; put kits together by hand");
  return recipe(await stlFiles(sql, lib), options, fitsAny(await printersFor(sql, lib, userId)));
}

export interface KitInput {
  name: string;
  recipe?: string | null;
  options?: RecipeOptions | GridPlan | null;
  notes?: string;
  checks?: string[];
  items: { fileId: number; qty: number; role: Role }[];
  hardware?: { item: string; qty: number }[];
}

export interface Kit {
  id: number;
  name: string;
  recipe: string | null;
  options: RecipeOptions | GridPlan | null;
  notes: string;
  checks: string[];
  mine: boolean;
  owner: string;
  items: { fileId: number; title: string; path: string; qty: number; role: Role; supports: boolean; size: [number, number, number] | null; bytes: number; grams: number; hours: number; sliced: boolean }[];
  hardware: { item: string; qty: number }[];
  updatedAt: Date;
}

export async function listKits(sql: Sql, lib: Library, userId: string) {
  return sql<{ id: number; name: string; recipe: string | null; parts: number; pieces: number; checks: number; mine: boolean; owner: string; updatedAt: Date }[]>`
    select k.id, k.name, k.recipe, count(i.file_id)::int as parts, coalesce(sum(i.qty), 0)::int as pieces, jsonb_array_length(k.checks) as checks,
      k.owner_id = ${userId} as mine, u.email as owner, k.updated_at as "updatedAt"
    from kits k join users u on u.id = k.owner_id left join kit_items i on i.kit_id = k.id
    where k.library_id = ${lib.id} group by k.id, u.email order by k.name`;
}

export async function getKit(sql: Sql, lib: Library, userId: string, id: number): Promise<Kit> {
  const [k] = await sql<{ id: number; name: string; recipe: string | null; options: RecipeOptions | GridPlan | null; notes: string; checks: string[]; owner_id: string; email: string; updated_at: Date }[]>`
    select k.*, u.email from kits k join users u on u.id = k.owner_id where k.id = ${id} and k.library_id = ${lib.id}`;
  if (!k) throw new NotFound("no such kit");
  const items = await sql<{ file_id: number; title: string; path: string; qty: number; role: Role; supports: boolean; size_x: number | null; size_y: number | null; size_z: number | null; bytes: number }[]>`
    select i.file_id, f.title, f.path, i.qty, i.role, f.supports, f.size_x, f.size_y, f.size_z, f.bytes from kit_items i join library_files f on f.id = i.file_id
    where i.kit_id = ${id} order by case i.role when 'body' then 0 when 'dark' then 1 else 2 end, f.title`;
  const hardware = await sql<{ item: string; qty: number }[]>`select item, qty from kit_hardware where kit_id = ${id} order by item`;
  const est = await fileEstimates(sql, items.map((i) => i.file_id));
  return {
    id: k.id,
    name: k.name,
    recipe: k.recipe,
    options: k.options,
    notes: k.notes,
    checks: k.checks,
    mine: k.owner_id === userId,
    owner: k.email,
    items: items.map((i) => ({ fileId: i.file_id, title: i.title, path: i.path, qty: i.qty, role: i.role, supports: i.supports, size: i.size_x === null ? null : [i.size_x, i.size_y!, i.size_z!], bytes: Number(i.bytes), grams: est.get(i.file_id)!.grams, hours: est.get(i.file_id)!.seconds / 3600, sliced: est.get(i.file_id)!.sliced })),
    hardware,
    updatedAt: k.updated_at,
  };
}

async function writeItems(tx: Sql, lib: Library, kitId: number, input: KitInput) {
  const ids = [...new Set(input.items.map((i) => i.fileId))];
  // The same model may come in two colours, each with its own count.
  if (new Set(input.items.map((i) => `${i.fileId} ${i.role}`)).size !== input.items.length) throw new Forbidden("each file once in a color; set its count instead");
  if (ids.length) {
    const ok = await tx<{ id: number }[]>`select id from library_files where library_id = ${lib.id} and type = 'stl' and id in ${tx(ids)}`;
    if (ok.length !== ids.length) throw new NotFound("a file isn't a model in this library");
  }
  await tx`delete from kit_items where kit_id = ${kitId}`;
  await tx`delete from kit_hardware where kit_id = ${kitId}`;
  for (const i of input.items) await tx`insert into kit_items (kit_id, file_id, qty, role) values (${kitId}, ${i.fileId}, ${i.qty}, ${i.role})`;
  for (const h of input.hardware ?? []) await tx`insert into kit_hardware (kit_id, item, qty) values (${kitId}, ${h.item}, ${h.qty}) on conflict (kit_id, item) do update set qty = kit_hardware.qty + excluded.qty`;
}

export async function createKit(sql: Sql, lib: Library, userId: string, input: KitInput): Promise<{ id: number }> {
  return sql.begin(async (tx) => {
    const [k] = await tx<{ id: number }[]>`
      insert into kits (library_id, owner_id, name, recipe, options, notes, checks)
      values (${lib.id}, ${userId}, ${input.name}, ${input.recipe ?? null}, ${input.options ? tx.json(input.options as never) : null}, ${input.notes ?? ""}, ${tx.json(input.checks ?? [])})
      returning id`;
    await writeItems(tx as unknown as Sql, lib, k.id, input);
    return k;
  });
}

async function mayChange(sql: Sql, lib: Library, userId: string, id: number) {
  const [k] = await sql<{ owner_id: string }[]>`select owner_id from kits where id = ${id} and library_id = ${lib.id}`;
  if (!k) throw new NotFound("no such kit");
  if (k.owner_id !== userId && lib.owner_id !== userId) throw new Forbidden("only the kit's maker or the library's owner can change it");
}

export async function updateKit(sql: Sql, lib: Library, userId: string, id: number, input: KitInput) {
  await mayChange(sql, lib, userId, id);
  await sql.begin(async (tx) => {
    // Options only change when sent (a grid plan laid out again); editing the list keeps them.
    await tx`update kits set name = ${input.name}, notes = ${input.notes ?? ""}, checks = ${tx.json(input.checks ?? [])},
      options = ${input.options === undefined ? tx`options` : input.options ? tx.json(input.options as never) : null}, updated_at = now() where id = ${id}`;
    await writeItems(tx as unknown as Sql, lib, id, input);
  });
}

export async function deleteKit(sql: Sql, lib: Library, userId: string, id: number) {
  await mayChange(sql, lib, userId, id);
  await sql`delete from kits where id = ${id}`;
}
