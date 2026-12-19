import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { config } from "../config.ts";
import type { Sql } from "../db/index.ts";
import { edition } from "../edition.ts";
import { Forbidden, NotFound } from "./projects.ts";
import type { Poly } from "../shared/geom.ts";
import { footprintOf } from "./footprint.ts";
import { parseGridfinity } from "./gridfinity.ts";
import { decimate, encodePreview } from "./preview.ts";
import { renderPng, THUMB_VIEW } from "./render.ts";
import { bounds, indexMesh, readStl, volume } from "./stl.ts";
import { BRAND } from "../brand.ts";

/**
 * Purchased model libraries (PARSEC-REQ-030, PARSEC-T-10.1). A library is a folder under LIBRARY_DIR (read-only on
 * Nebula) indexed into library_files: each file's place in the system, read from its path by the library's profile,
 * and its measured size. Its owner, and members of projects that use it, can browse and download; nobody else.
 */

export interface Library {
  id: number;
  owner_id: string;
  slug: string;
  name: string;
  dir: string;
  profile: string;
  source: string;
  indexed_at: Date | null;
  /** Filament per kit colour role (PARSEC-T-10.5); empty for the profile's defaults. */
  colours: Record<string, string>;
}

export interface Parsed {
  title: string;
  kind: string | null;
  family: string | null;
  depth: number | null;
  height: string | null;
  part: string | null;
  variant: string | null;
  supports: boolean;
  tpu: boolean;
}

const DOC = /\.(pdf|png|jpe?g|txt)$/i;

/** Generated libraries (PARSEC-P-11) live under DATA_DIR, writable; purchased ones under LIBRARY_DIR, read-only. */
export const GENERATED = "@generated/";

export function libraryRoot(lib: Pick<Library, "dir">) {
  if (lib.dir.startsWith(GENERATED)) return resolve(config.dataDir, "generated", lib.dir.slice(GENERATED.length));
  return resolve(config.libraryDir, lib.dir);
}

/** A file inside the library's folder; never anything outside it. */
export function libraryPath(lib: Pick<Library, "dir">, path: string): string {
  const root = libraryRoot(lib);
  const p = resolve(root, path);
  if (p !== root && !p.startsWith(root + sep)) throw new NotFound("no such file");
  return p;
}

/** Where a library file is on disk, for the server's own use (no access check: callers have already made theirs). */
export async function libraryFilePath(sql: Sql, fileId: number): Promise<string | null> {
  const [f] = await sql<{ dir: string; path: string }[]>`select l.dir, f.path from library_files f join libraries l on l.id = f.library_id where f.id = ${fileId}`;
  if (!f) return null;
  const p = libraryPath({ dir: f.dir }, f.path);
  return existsSync(p) ? p : null;
}

// ---------- reading VAULT's names (profile 'vault-ussa') ----------

// "01. DRAWERS" -> "DRAWERS"; "34.5MM TALL" stays as it is.
const strip = (s: string) => s.replace(/^\d+\.\s+/, "").trim();

/** Folder name -> what kind of part lives in it. */
const PART_FOLDERS: [RegExp, string][] = [
  [/^modules$/i, "Module"],
  [/^boxes$/i, "Box"],
  [/^roofs?$/i, "Roof"],
  [/^facades$/i, "Facade"],
  [/^gridfinity baseplate$|^baseplates$/i, "Baseplate"],
  [/^grid dividers$/i, "Grid divider"],
  [/dividers$/i, "Divider"],
  [/^hinges$/i, "Hinge"],
  [/^locks$/i, "Lock"],
  [/^rods$/i, "Rod"],
  [/runners$/i, "Runner"],
  [/^geared rails$/i, "Geared rail"],
  [/^manual supports$/i, "Manual support"],
  [/accessories$/i, "Accessory"],
  [/^backbone$/i, "Backbone"],
  [/^base$/i, "Base"],
  [/^feet$/i, "Feet"],
  [/^pull-out handle$/i, "Pull-out handle"],
  [/^stationary handle$/i, "Stationary handle"],
  [/^pegboard attachment$/i, "Pegboard"],
  [/^wall mounts$/i, "Wall mount"],
  [/^wheels$/i, "Wheel"],
];

/** Loose files in the Universal folders, by name. */
const PART_NAMES: [RegExp, string][] = [
  [/^facade cap/i, "Facade cap"],
  [/^key cap/i, "Key cap"],
  [/^hidden key/i, "Hidden key"],
  [/^key\b/i, "Key"],
  [/^label/i, "Label"],
  [/^latch/i, "Latch"],
  [/^springs?/i, "Springs"],
  [/^top handle/i, "Top handle"],
  [/heavyweight roof handle/i, "Heavyweight roof handle"],
  [/heavyweight roof insert/i, "Heavyweight roof insert"],
  [/back panel/i, "Back panel"],
  [/base connector/i, "Base connector"],
  // Parts that sit straight in their size folder (L² and XL² modules, XL facades).
  [/\bmodule\b/i, "Module"],
  [/\bfacade\b/i, "Facade"],
];

export function parseVault(path: string): Parsed {
  const segs = path.split("/");
  const file = segs.pop()!;
  const folders = segs.map(strip);
  const ext = extname(file);
  let name = file.slice(0, -ext.length);
  const supports = /turn on supports/i.test(name);
  const tpu = /\btpu\b/i.test(name);
  // Tidy the designer's spelling for display: 'Heawyweight', '4f', doubled spaces, the supports note (kept as a flag).
  name = name
    .replace(/\s*\(turn on supports\)/i, "")
    .replace(/heawyweight/gi, "Heavyweight")
    .replace(/(\d)f\b/g, "$1F")
    .replace(/\s{2,}/g, " ")
    .trim();
  const top = folders[0]?.toUpperCase() ?? "";
  const kind = top === "DRAWERS" ? "drawer" : top === "SUSTAINERS" ? "sustainer" : top === "MODIFICATIONS" ? "modification" : null;

  // Family: a 'S Families' / 'L² Families' folder, a size folder ('Base/S', 'Baseplates/01. S'), else the name's prefix.
  let family: string | null = null;
  for (const f of folders) {
    const m = /^(XL²|L²|XL|S|M|L) Families$/i.exec(f) ?? /^(XL|S|M|L)$/i.exec(f);
    if (m) family = m[1].toUpperCase();
  }
  // A size prefix is followed by a digit, ², a space or a dash: 'L3 Box', 'XL Facade', 'S-M Rods'; not 'Label' or 'Latch'.
  const lead = /^(XL|S|M|L)(?=[0-9²\s-]|$)(?:([3-7])(²)?(?![0-9F]))?/.exec(name);
  if (!family && lead) family = lead[1].toUpperCase() + (lead[3] ?? "");
  const shared = /^(S-M|L-XL)\b/i.exec(name);
  if (shared) family = shared[1].toUpperCase();

  // Depth: 'S3', 'L5²', 'XL7 …', or 'x3 Runner Guide' / 'x3' supports and accessories.
  let depth: number | null = null;
  if (lead?.[2]) depth = Number(lead[2]);
  for (const f of folders) {
    const m = /^(?:XL|S|M|L)([3-7])²?$/i.exec(f);
    if (m) depth = Number(m[1]);
  }
  const xn = /^x([3-7])\b/i.exec(name);
  if (xn && !/grid/i.test(path)) depth = Number(xn[1]);

  // Height: 1F/2F/4F, or a range like '2-4F'.
  const h = /(?:^|[^0-9.])(2-4|[124])F\b/i.exec(name);
  const height = h ? `${h[1]}F` : null;

  let part: string | null = null;
  for (const f of [...folders].reverse()) {
    const hit = PART_FOLDERS.find(([re]) => re.test(f));
    if (hit) {
      part = hit[1];
      break;
    }
  }
  const byName = PART_NAMES.find(([re]) => re.test(name));
  if (byName && (!part || part === "Box")) part = byName[1];

  // What makes this file differ from its siblings.
  const variants: string[] = [];
  const roof = /(grid|table|bowl|under table mount|heavyweight)( roof)?( cut)?/i.exec(name);
  if (part === "Roof" && roof) variants.push(roof[1].replace(/\b\w/g, (c) => c.toUpperCase()) + (roof[3] ? " cut" : ""));
  const inside = /\b(flat|dividers|sealed)\b/i.exec(name);
  if (part === "Module" && inside) variants.push(inside[1][0].toUpperCase() + inside[1].slice(1).toLowerCase());
  const handles = /with (\d) handles?/i.exec(name);
  if (handles) variants.push(`${handles[1]} handle${handles[1] === "1" ? "" : "s"}`);
  const piece = /\b(part \d|whole)\b/i.exec(name);
  if (piece) variants.push(piece[1][0].toUpperCase() + piece[1].slice(1).toLowerCase());
  const divider = /\b(depth|width|seal)\b/i.exec(name);
  if (part === "Divider" && divider) variants.push(divider[1][0].toUpperCase() + divider[1].slice(1).toLowerCase());
  const tall = folders.find((f) => /mm tall/i.test(f));
  if (tall) variants.push(tall.replace(/\s*\(.*\)/, "").toLowerCase());
  const peg = folders.find((f) => /pegboard$/i.test(f) && !/attachment/i.test(f));
  if (peg) variants.push(peg.replace(/ pegboard$/i, ""));
  if (/xl runners/i.test(path)) variants.push("XL");
  return { title: name, kind, family, depth, height, part, variant: variants.join(", ") || null, supports, tpu };
}

const PROFILES: Record<string, (path: string) => Parsed> = { "vault-ussa": parseVault, gridfinity: parseGridfinity };

function parse(profile: string, path: string): Parsed {
  const p = PROFILES[profile];
  if (p) return p(path);
  return { title: basename(path, extname(path)), kind: null, family: null, depth: null, height: null, part: null, variant: null, supports: /support/i.test(path), tpu: /\btpu\b/i.test(path) };
}

// ---------- indexing ----------

function* walk(dir: string, rel = ""): Generator<string> {
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.name === "__MACOSX") continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) yield* walk(dir, r);
    else if (e.isFile()) yield r;
  }
}

/** Separate pieces in a mesh: triangles joined through shared corners. */
export function countBodies(t: Float32Array): number {
  const { vertices, triangles } = indexMesh(t);
  const n = vertices.length / 3;
  const parent = new Int32Array(n).map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  for (let i = 0; i < triangles.length; i += 3) {
    const a = find(triangles[i]);
    parent[find(triangles[i + 1])] = a;
    parent[find(triangles[i + 2])] = a;
  }
  const roots = new Set<number>();
  for (let v = 0; v < n; v++) roots.add(find(v));
  return roots.size;
}

/** Below this many triangles a file is checked for separate pieces (sets of springs, hinges, rods). */
const BODY_CHECK_TRIS = 250_000;

/**
 * One file into its row (the indexer's step, and how a generated file joins its library): its place from the
 * profile, and for a model its size, volume, pieces and outline. Unchanged and already outlined: only the name is
 * read again. Returns what it did.
 */
export async function indexFile(sql: Sql, lib: Library, path: string, prev?: { bytes: number; mtime: Date | null; outlined: boolean; type: string }): Promise<"same" | "read" | "measured"> {
  const isStl = /\.stl$/i.test(path);
  const st = statSync(join(libraryRoot(lib), path));
  const p = parse(lib.profile, path);
  // Unchanged, and (for models) already outlined.
  if (prev && Number(prev.bytes) === st.size && prev.mtime && prev.mtime.getTime() === Math.floor(st.mtimeMs) && (prev.outlined || prev.type !== "stl")) {
    // Unchanged bytes: keep the measurements, but read the name again (cheap), so parser fixes reach old rows.
    await sql`update library_files set title = ${p.title}, kind = ${p.kind}, family = ${p.family}, depth = ${p.depth}, height = ${p.height}, part = ${p.part},
      variant = ${p.variant}, supports = ${p.supports}, tpu = ${p.tpu} where library_id = ${lib.id} and path = ${path}`;
    return "same";
  }
  let m: { tris: number; size: number[]; vol: number; bodies: number | null; footprint: Poly[] } | null = null;
  if (isStl) {
    const t = readStl(join(libraryRoot(lib), path));
    const b = bounds(t);
    const tris = t.length / 9;
    // The outline as modelled ('-z' down), for the plate editor and outline nesting when it's printed (PARSEC-T-10.3).
    m = { tris, size: b.size, vol: Math.abs(volume(t)), bodies: tris <= BODY_CHECK_TRIS ? countBodies(t) : null, footprint: footprintOf(t, "-z") };
  }
  await sql`
    insert into library_files (library_id, path, type, title, kind, family, depth, height, part, variant, supports, tpu, bytes, tris, size_x, size_y, size_z, vol_mm3, bodies, mtime, footprint)
    values (${lib.id}, ${path}, ${isStl ? "stl" : "doc"}, ${p.title}, ${p.kind}, ${p.family}, ${p.depth}, ${p.height}, ${p.part}, ${p.variant}, ${p.supports}, ${p.tpu},
      ${st.size}, ${m?.tris ?? null}, ${m?.size[0] ?? null}, ${m?.size[1] ?? null}, ${m?.size[2] ?? null}, ${m?.vol ?? null}, ${m?.bodies ?? null}, ${new Date(Math.floor(st.mtimeMs))}, ${m ? sql.json(m.footprint as never) : null})
    on conflict (library_id, path) do update set type = excluded.type, title = excluded.title, kind = excluded.kind, family = excluded.family, depth = excluded.depth,
      height = excluded.height, part = excluded.part, variant = excluded.variant, supports = excluded.supports, tpu = excluded.tpu, bytes = excluded.bytes,
      tris = excluded.tris, size_x = excluded.size_x, size_y = excluded.size_y, size_z = excluded.size_z, vol_mm3 = excluded.vol_mm3, bodies = excluded.bodies,
      mtime = excluded.mtime, footprint = excluded.footprint`;
  return m ? "measured" : "read";
}

/**
 * Index a library: every file read into a row, STLs measured. Unchanged files (same size and time) are skipped, files
 * gone from the folder are dropped. Returns what changed.
 */
export async function indexLibrary(sql: Sql, lib: Library, log = console.log) {
  const root = libraryRoot(lib);
  if (!existsSync(root)) throw new NotFound(`library folder ${lib.dir} isn't there`);
  const known = new Map(
    (await sql<{ path: string; bytes: number; mtime: Date | null; outlined: boolean; type: string }[]>`
      select path, bytes, mtime, footprint is not null as outlined, type from library_files where library_id = ${lib.id}`).map((r) => [r.path, r]),
  );
  const seen = new Set<string>();
  let added = 0, measured = 0;
  for (const path of walk(root)) {
    if (!/\.stl$/i.test(path) && !DOC.test(path)) continue;
    seen.add(path);
    const r = await indexFile(sql, lib, path, known.get(path));
    if (r === "same") continue;
    if (r === "measured") measured++;
    added++;
    if (added % 50 === 0) log(`[library] ${lib.slug}: ${added} files read`);
  }
  const gone = [...known.keys()].filter((p) => !seen.has(p));
  if (gone.length) await sql`delete from library_files where library_id = ${lib.id} and path in ${sql(gone)}`;
  await sql`update libraries set indexed_at = now() where id = ${lib.id}`;
  return { files: seen.size, updated: added, measured, removed: gone.length };
}

// ---------- access ----------

/** Libraries this user can open: their own, and those of projects they're a member of. */
export async function visibleLibraries(sql: Sql, userId: string | undefined): Promise<Library[]> {
  if (!userId) return [];
  return sql<Library[]>`
    select distinct l.* from libraries l
    left join project_libraries pl on pl.library_id = l.id
    left join project_members m on m.project_id = pl.project_id and m.user_id = ${userId}
    where l.owner_id = ${userId} or m.user_id is not null
    order by l.name`;
}

/** A library by slug, if this user may see it. Anyone else gets "no such library", so its name doesn't leak. */
export async function libraryFor(sql: Sql, userId: string | undefined, slug: string): Promise<Library> {
  const lib = (await visibleLibraries(sql, userId)).find((l) => l.slug === slug);
  if (!lib) throw new NotFound("no such library");
  return lib;
}

export async function createLibrary(sql: Sql, ownerId: string, input: { slug: string; name: string; dir: string; profile?: string; source?: string }): Promise<Library> {
  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(input.slug)) throw new Forbidden("slug: lowercase letters, digits and dashes");
  // VAULT is a model set someone bought; its reader stays on self-hosted installs (PARSEC-T-24.2).
  if (input.profile === "vault-ussa" && edition() !== "self") throw new Forbidden(`the VAULT profile is for self-hosted ${BRAND.name} only`);
  libraryPath({ dir: "." }, input.dir);
  if (!existsSync(libraryRoot(input))) throw new NotFound(`${input.dir} isn't in the library folder`);
  const [lib] = await sql<Library[]>`
    insert into libraries (owner_id, slug, name, dir, profile, source) values (${ownerId}, ${input.slug}, ${input.name}, ${input.dir}, ${input.profile ?? ""}, ${input.source ?? ""})
    on conflict (slug) do update set name = excluded.name, dir = excluded.dir, profile = excluded.profile, source = excluded.source
      where libraries.owner_id = excluded.owner_id
    returning *`;
  // A slug someone else already has is refused, never taken over (PARSEC-T-24.1).
  if (!lib) throw new Forbidden(`the library name ${input.slug} is taken; pick another`);
  return lib;
}

// ---------- thumbnails ----------

export function thumbPath(lib: Pick<Library, "slug">, file: { id: number; mtime: Date | null }) {
  return join(config.dataDir, "library", lib.slug, "thumbs", `${file.id}-${file.mtime ? file.mtime.getTime() : 0}.png`);
}

/**
 * A file's thumbnail as modelled (Z up, the way it goes on the bed), cached under DATA_DIR. Rendering a big mesh takes
 * seconds of CPU, so `parsec library index` makes them all in its own process; the server only fills in small ones.
 */
export function libraryThumb(lib: Library, file: { id: number; path: string; mtime: Date | null }): string {
  const out = thumbPath(lib, file);
  if (existsSync(out)) return out;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, renderPng(readStl(libraryPath(lib, file.path)), { size: 256, colour: "#c9cdd2", view: THUMB_VIEW }));
  return out;
}

export function previewPath(lib: Pick<Library, "slug">, file: { id: number; mtime: Date | null }) {
  return join(config.dataDir, "library", lib.slug, "preview", `${file.id}-${file.mtime ? file.mtime.getTime() : 0}.bin`);
}

/** A file's light copy for the 3D view (PARSEC-T-10.4), cached under DATA_DIR beside its thumbnail. */
export function libraryPreview(lib: Library, file: { id: number; path: string; mtime: Date | null }): string {
  const out = previewPath(lib, file);
  if (existsSync(out)) return out;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, encodePreview(decimate(readStl(libraryPath(lib, file.path)))));
  return out;
}

/** Thumbnail and preview from one read of the mesh (the indexer's job; a big STL is hundreds of megabytes). */
export function libraryArt(lib: Library, file: { id: number; path: string; mtime: Date | null }) {
  const thumb = thumbPath(lib, file), preview = previewPath(lib, file);
  const missing = [thumb, preview].filter((p) => !existsSync(p));
  if (!missing.length) return 0;
  const t = readStl(libraryPath(lib, file.path));
  for (const p of missing) mkdirSync(dirname(p), { recursive: true });
  if (!existsSync(thumb)) writeFileSync(thumb, renderPng(t, { size: 256, colour: "#c9cdd2", view: THUMB_VIEW }));
  if (!existsSync(preview)) writeFileSync(preview, encodePreview(decimate(t)));
  return missing.length;
}

