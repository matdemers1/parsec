import { createReadStream, existsSync, statSync } from "node:fs";
import { basename } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { Zip, ZipPassThrough } from "fflate";
import { Hono, type Context } from "hono";
import { sql } from "../db/index.ts";
import { libraryFor, libraryPath, libraryThumb, thumbPath, visibleLibraries, type Library } from "../domain/library.ts";
import { NotFound } from "../domain/projects.ts";
import { param } from "./access.ts";
import { requireUser, type Env } from "./auth.ts";

/**
 * The model library (PARSEC-REQ-030, PARSEC-T-10.2): browse, thumbnails, downloads. Signed in, and only libraries you own
 * or that a project you're in uses; anything else is a 404. Nothing here is ever cached publicly.
 */

const PRIVATE = "private, max-age=3600";
/** Small enough to render while the request waits (well under a second). */
const LIVE_THUMB_TRIS = 300_000;

interface FileRow {
  id: number;
  path: string;
  type: string;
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
  size_x: number | null;
  size_y: number | null;
  size_z: number | null;
  vol_mm3: number | null;
  bodies: number | null;
  mtime: Date | null;
}

async function fileOf(lib: Library, id: number): Promise<FileRow> {
  const [f] = await sql<FileRow[]>`select * from library_files where id = ${id} and library_id = ${lib.id}`;
  if (!f) throw new NotFound("no such file");
  return f;
}

const CONTENT: Record<string, string> = { stl: "model/stl", pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", txt: "text/plain; charset=utf-8" };
const typeOf = (path: string) => CONTENT[path.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";
const ascii = (s: string) => s.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "'");
const disposition = (kind: "attachment" | "inline", name: string) => `${kind}; filename="${ascii(name)}"; filename*=UTF-8''${encodeURIComponent(name)}`;

export function libraryRoutes() {
  const r = new Hono<Env>();
  const lib = (c: Context<Env>) => libraryFor(sql, c.get("userId"), param(c, "lib"));

  r.get("/libraries", requireUser, async (c) => {
    const libs = await visibleLibraries(sql, c.get("userId"));
    const counts = new Map(
      (await sql<{ library_id: number; n: number; bytes: number }[]>`select library_id, count(*)::int as n, sum(bytes)::float as bytes from library_files group by library_id`).map((x) => [x.library_id, x]),
    );
    return c.json(libs.map((l) => ({ slug: l.slug, name: l.name, source: l.source, mine: l.owner_id === c.get("userId"), files: counts.get(l.id)?.n ?? 0, bytes: counts.get(l.id)?.bytes ?? 0, indexedAt: l.indexed_at })));
  });

  /** Every file with what the index knows, and the printers to check fits against: yours, or the owner's if you have none. */
  r.get("/libraries/:lib", requireUser, async (c) => {
    const l = await lib(c);
    const files = await sql<FileRow[]>`select * from library_files where library_id = ${l.id} order by path`;
    let printers = await sql<{ id: number; code: string; name: string; bed_x: number; bed_y: number; bed_z: number }[]>`
      select id, code, name, bed_x, bed_y, bed_z from printers where owner_id = ${c.get("userId")!} order by id`;
    if (!printers.length) printers = await sql`select id, code, name, bed_x, bed_y, bed_z from printers where owner_id = ${l.owner_id} order by id`;
    return c.json({
      slug: l.slug,
      name: l.name,
      source: l.source,
      mine: l.owner_id === c.get("userId"),
      indexedAt: l.indexed_at,
      printers: printers.map((p) => ({ id: p.id, code: p.code, name: p.name, bed: { x: p.bed_x, y: p.bed_y, z: p.bed_z } })),
      files: files.map((f) => ({
        id: f.id,
        path: f.path,
        type: f.type,
        title: f.title,
        kind: f.kind,
        family: f.family,
        depth: f.depth,
        height: f.height,
        part: f.part,
        variant: f.variant,
        supports: f.supports,
        tpu: f.tpu,
        bytes: Number(f.bytes),
        tris: f.tris,
        size: f.size_x === null ? null : [f.size_x, f.size_y, f.size_z],
        bodies: f.bodies,
      })),
    });
  });

  r.get("/libraries/:lib/files/:id/thumb.png", requireUser, async (c) => {
    const l = await lib(c);
    const f = await fileOf(l, Number(param(c, "id")));
    if (f.type !== "stl") return c.json({ error: "not a model" }, 404);
    // Big meshes are rendered by `parsec library index`, never here: it would hold up every other request.
    if (!existsSync(thumbPath(l, f)) && (f.tris ?? Infinity) > LIVE_THUMB_TRIS) return c.json({ error: "thumbnail not made yet" }, 404);
    const path = libraryThumb(l, f);
    return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, { headers: { "Content-Type": "image/png", "Cache-Control": PRIVATE } });
  });

  /** One file as it came: the STL to download, or a manual to read inline. */
  r.get("/libraries/:lib/files/:id/raw", requireUser, async (c) => {
    const l = await lib(c);
    const f = await fileOf(l, Number(param(c, "id")));
    const path = libraryPath(l, f.path);
    const inline = f.type === "doc" && c.req.query("download") === undefined;
    return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, {
      headers: { "Content-Type": typeOf(f.path), "Content-Length": String(statSync(path).size), "Content-Disposition": disposition(inline ? "inline" : "attachment", basename(f.path)), "Cache-Control": "private, no-store" },
    });
  });

  /**
   * A zip of chosen files (?ids=1,2,3), streamed as it's read, keeping their folders. Stored, not compressed: STLs are
   * big and the point is to get them, not to shrink them.
   */
  r.get("/libraries/:lib/zip", requireUser, async (c) => {
    const l = await lib(c);
    const ids = (c.req.query("ids") ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0);
    if (!ids.length || ids.length > 500) return c.json({ error: "pick between 1 and 500 files" }, 400);
    const files = await sql<FileRow[]>`select * from library_files where library_id = ${l.id} and id in ${sql(ids)} order by path`;
    if (files.length !== new Set(ids).size) throw new NotFound("no such file");
    const out = new PassThrough();
    const zip = new Zip((err, chunk, final) => {
      if (err) return out.destroy(err);
      out.write(chunk);
      if (final) out.end();
    });
    void (async () => {
      try {
        for (const f of files) {
          const entry = new ZipPassThrough(f.path);
          zip.add(entry);
          for await (const chunk of createReadStream(libraryPath(l, f.path))) {
            entry.push(chunk as Uint8Array);
            // Let the client keep up before reading more.
            if (out.writableLength > 8 * 2 ** 20) await new Promise((res) => out.once("drain", res));
          }
          entry.push(new Uint8Array(0), true);
        }
        zip.end();
      } catch (e) {
        out.destroy(e as Error);
      }
    })();
    const name = `${l.slug}-${(c.req.query("name") ?? "files").replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 60)}.zip`;
    return new Response(Readable.toWeb(out) as ReadableStream, { headers: { "Content-Type": "application/zip", "Content-Disposition": disposition("attachment", name), "Cache-Control": "private, no-store" } });
  });

  return r;
}
