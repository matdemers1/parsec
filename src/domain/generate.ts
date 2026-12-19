import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { config } from "../config.ts";
import type { Sql } from "../db/index.ts";
import { CELL, platePath, readName, scadRequest, type PlateOptions } from "./gridfinity.ts";
import { GENERATED, indexFile, libraryArt, libraryPath, libraryRoot, type Library } from "./library.ts";
import { Forbidden } from "./projects.ts";

/**
 * Generated libraries (PARSEC-T-11.2, PARSEC-T-11.3): a file is made the first time someone asks for it, by the scad
 * service, then indexed like any library file (size, outline, thumbnail, 3D preview). After that it's just a file.
 */

export type Render = (req: { model: string; params: Record<string, number | boolean> }) => Promise<Uint8Array>;

export const scadRender: Render = async (req) => {
  const r = await fetch(`${config.scadUrl}/render`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(req), signal: AbortSignal.timeout(200_000) });
  if (!r.ok) throw new Error(`OpenSCAD: ${((await r.json().catch(() => ({}))) as { error?: string }).error ?? r.status}`);
  return new Uint8Array(await r.arrayBuffer());
};

export function isGenerated(lib: Library) {
  return lib.dir.startsWith(GENERATED) && lib.profile === "gridfinity";
}

export async function createGeneratedLibrary(sql: Sql, ownerId: string, input: { slug: string; name: string; source: string }): Promise<Library> {
  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(input.slug)) throw new Forbidden("slug: lowercase letters, digits and dashes");
  const dir = `${GENERATED}${input.slug}`;
  mkdirSync(libraryRoot({ dir }), { recursive: true });
  const [lib] = await sql<Library[]>`
    insert into libraries (owner_id, slug, name, dir, profile, source) values (${ownerId}, ${input.slug}, ${input.name}, ${dir}, 'gridfinity', ${input.source})
    on conflict (slug) do update set name = excluded.name, source = excluded.source
      where libraries.owner_id = excluded.owner_id
    returning *`;
  // A slug someone else already has is refused, never taken over (PARSEC-T-24.1).
  if (!lib) throw new Forbidden(`the library name ${input.slug} is taken; pick another`);
  return lib;
}

// The same file asked for twice at once is made once.
const making = new Map<string, Promise<number>>();

/** A generated file's id, making it first if it isn't there yet. */
export async function generateFile(sql: Sql, lib: Library, path: string, render: Render = scadRender): Promise<number> {
  if (!isGenerated(lib)) throw new Forbidden("this library's files aren't generated");
  if (!readName(path)) throw new Forbidden("not a name this library makes");
  const [have] = await sql<{ id: number }[]>`select id from library_files where library_id = ${lib.id} and path = ${path}`;
  if (have) return have.id;
  const key = `${lib.id}|${path}`;
  let job = making.get(key);
  if (!job) {
    job = (async () => {
      const stl = await render(scadRequest(path));
      const out = libraryPath(lib, path);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, stl);
      await indexFile(sql, lib, path);
      const [f] = await sql<{ id: number; path: string; mtime: Date | null }[]>`select id, path, mtime from library_files where library_id = ${lib.id} and path = ${path}`;
      libraryArt(lib, f);
      return f.id;
    })().finally(() => making.delete(key));
    making.set(key, job);
  }
  return job;
}

/**
 * Baseplate pieces for an area (PARSEC-T-11.3): cells across and front to back, cut into pieces that fit the biggest
 * bed. A single piece can also fill a drawer's floor exactly (`fit`); cut into pieces, the leftover is reported instead.
 */
export function baseplatePieces(o: { w: number; d: number; fit?: [number, number]; style?: PlateOptions["style"]; magnets?: boolean }, bed: { x: number; y: number }) {
  const maxX = Math.floor(Math.max(bed.x, bed.y) / CELL), maxY = Math.floor(Math.min(bed.x, bed.y) / CELL);
  // Lay the long side of the area along the bed's long side.
  const [W, D] = o.w >= o.d ? [o.w, o.d] : [o.d, o.w];
  const nx = Math.ceil(W / maxX), ny = Math.ceil(D / maxY);
  const split = (n: number, parts: number) => Array.from({ length: parts }, (_, i) => Math.floor(n / parts) + (i < n % parts ? 1 : 0));
  const xs = split(W, nx), ys = split(D, ny);
  const pieces = new Map<string, number>();
  for (const x of xs) for (const y of ys) {
    const fit = nx * ny === 1 && o.fit ? o.fit : undefined;
    const p = platePath({ w: x, d: y, style: o.style, magnets: o.magnets, ...(fit ? { fit: o.w >= o.d ? fit : [fit[1], fit[0]] } : {}) });
    pieces.set(p, (pieces.get(p) ?? 0) + 1);
  }
  const leftover = o.fit && nx * ny > 1 ? [Math.max(0, o.fit[0] - o.w * CELL), Math.max(0, o.fit[1] - o.d * CELL)] : null;
  return { pieces: [...pieces].map(([path, qty]) => ({ path, qty })), cut: [nx, ny] as [number, number], leftover };
}
