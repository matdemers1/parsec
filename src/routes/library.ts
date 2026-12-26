import { createReadStream, existsSync, statSync } from "node:fs";
import { basename } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { Zip, ZipPassThrough } from "fflate";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { sql } from "../db/index.ts";
import { parseMaterial, type Material, materialName } from "../domain/materials.ts";
import { z } from "zod";
import { createKit, deleteKit, getKit, libraryColours, listKits, RECIPES, resolveRecipe, updateKit } from "../domain/kits.ts";
import { ADDONS, addAddons, addonCells, deleteAddon, updateAddon } from "../domain/addons.ts";
import { generateFile, isGenerated } from "../domain/generate.ts";
import { baseplatePieces, binHeight, binPath, cellsIn, CELL, FILL_LAYOUTS, fillLayout, planBins, planEmpty, planProblem, readName, unitsUnder, type FillLayout } from "../domain/gridfinity.ts";
import { printKitNewProject } from "../domain/kitprint.ts";
import { libraryFor, libraryPath, libraryPreview, libraryThumb, previewPath, thumbPath, visibleLibraries, type Library } from "../domain/library.ts";
import { Forbidden, NotFound } from "../domain/projects.ts";
import { bad, body, param } from "./access.ts";
import { fileEstimates, type FileEstimate } from "../domain/reprint.ts";
import { requireUser, type Env } from "./auth.ts";
import { BRAND } from "../brand.ts";
import { fitBed } from "../domain/settings.ts";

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
  source: string | null;
}

async function fileOf(lib: Library, id: number): Promise<FileRow> {
  const [f] = await sql<FileRow[]>`select * from library_files where id = ${id} and library_id = ${lib.id}`;
  if (!f) throw new NotFound("no such file");
  return f;
}

const CONTENT: Record<string, string> = { stl: "model/stl", pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", txt: "text/plain; charset=utf-8" };
const typeOf = (path: string) => CONTENT[path.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";
const ascii = (s: string) => s.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "'");
export const disposition = (kind: "attachment" | "inline", name: string) => `${kind}; filename="${ascii(name)}"; filename*=UTF-8''${encodeURIComponent(name)}`;

/** A zip of files on disk, streamed as it's made (stored, not compressed: they're models and zips already). */
export function zipStream(files: { name: string; path: string }[]): PassThrough {
  const out = new PassThrough();
  const zip = new Zip((err, chunk, final) => {
    if (err) return out.destroy(err);
    out.write(chunk);
    if (final) out.end();
  });
  void (async () => {
    try {
      for (const f of files) {
        const entry = new ZipPassThrough(f.name);
        zip.add(entry);
        for await (const chunk of createReadStream(f.path)) {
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
  return out;
}

const fmtUnits = (h: number) => String(Math.round(h * 10) / 10);

/** A grid planner layout (PARSEC-T-11.5); the domain checks fit and overlap. */
const planInput = z.object({
  w: z.number().int().min(1).max(30),
  d: z.number().int().min(1).max(30),
  h: z.number().min(1).max(30).multipleOf(0.5),
  lip: z.boolean().optional(),
  tabs: z.boolean().optional(),
  scoop: z.boolean().optional(),
  holes: z.enum(["refined", "magnets", "none"]).optional(),
  baseplate: z.boolean().optional(),
  magnets: z.boolean().optional(),
  bins: z
    .array(
      z.object({
        x: z.number().int().min(0), y: z.number().int().min(0), w: z.number().int().min(1).max(12), d: z.number().int().min(1).max(12),
        divx: z.number().int().min(0).max(12).optional(), divy: z.number().int().min(0).max(12).optional(),
        // An uploaded add-on (PARSEC-T-11.6) in place of a generated bin.
        file: z.number().int().positive().optional(),
        role: z.enum(["body", "dark", "accent"]).optional(),
      }),
    )
    .min(1)
    .max(900),
});

const fileView = (f: FileRow, est?: FileEstimate) => ({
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
  source: f.source,
  // What one weighs and takes: sliced if it's been in a project, else worked out from its size.
  ...(est ? { grams: est.grams, hours: est.seconds / 3600, sliced: est.sliced } : {}),
});

export function libraryRoutes() {
  const r = new Hono<Env>();
  const lib = (c: Context<Env>) => libraryFor(sql, c.get("userId"), param(c, "lib"));

  /** Bambu filament colours with their material (PARSEC-T-13.1); `?material=petg-hf` (or `PETG HF`) for one material. */
  r.get("/filaments", async (c) => {
    const want = c.req.query("material");
    const material = want === undefined ? null : parseMaterial(want);
    if (want !== undefined && !material) return c.json({ error: `${want} isn't a filament ${BRAND.name} knows (see /api/materials)` }, 400);
    // Bambu's colours, and the ones you added (PARSEC-T-22.2); nobody else's.
    const rows = await sql<{ code: string; name: string; hex: string; material: Material }[]>`
      select code, name, hex, material from filaments where ${material ? sql`material = ${material}` : sql`true`}
        and (owner_id is null or owner_id = ${c.get("userId") ?? null}) order by name, material`;
    return c.json(rows.map((f) => ({ ...f, materialName: materialName(f.material) })));
  });

  r.get("/libraries", requireUser, async (c) => {
    const libs = await visibleLibraries(sql, c.get("userId"));
    const counts = new Map(
      (await sql<{ library_id: number; n: number; bytes: number }[]>`select library_id, count(*)::int as n, sum(bytes)::float as bytes from library_files group by library_id`).map((x) => [x.library_id, x]),
    );
    return c.json(libs.map((l) => ({ slug: l.slug, name: l.name, source: l.source, profile: l.profile, mine: l.owner_id === c.get("userId"), files: counts.get(l.id)?.n ?? 0, bytes: counts.get(l.id)?.bytes ?? 0, indexedAt: l.indexed_at })));
  });

  /** Every file with what the index knows, and the printers to check fits against: yours, or the owner's if you have none. */
  r.get("/libraries/:lib", requireUser, async (c) => {
    const l = await lib(c);
    const files = await sql<FileRow[]>`select * from library_files where library_id = ${l.id} order by path`;
    const est = await fileEstimates(sql, files.filter((f) => f.type === "stl").map((f) => f.id));
    const uses = await sql<{ file_id: number; kits: { id: number; name: string }[] }[]>`
      select i.file_id, json_agg(json_build_object('id', k.id, 'name', k.name) order by k.name) as kits from (select distinct kit_id, file_id from kit_items) i join kits k on k.id = i.kit_id
      where k.library_id = ${l.id} group by i.file_id`;
    let printers = await sql<{ id: number; code: string; name: string; model: string; bed_x: number; bed_y: number; bed_z: number }[]>`
      select id, code, name, model, bed_x, bed_y, bed_z from printers where owner_id = ${c.get("userId")!} order by id`;
    if (!printers.length) printers = await sql`select id, code, name, model, bed_x, bed_y, bed_z from printers where owner_id = ${l.owner_id} order by id`;
    return c.json({
      slug: l.slug,
      name: l.name,
      source: l.source,
      mine: l.owner_id === c.get("userId"),
      indexedAt: l.indexed_at,
      // Kits (PARSEC-T-10.5): whether recipes can build them here, and the filament for each colour role.
      recipes: !!RECIPES[l.profile],
      // Generated libraries (PARSEC-P-11) make files to order.
      profile: l.profile,
      generated: isGenerated(l),
      colours: libraryColours(l),
      // The bed as far as one piece can use it: narrower than the bed on a two-nozzle printer.
      printers: printers.map((p) => ({ id: p.id, code: p.code, name: p.name, bed: fitBed({ model: p.model, bed: { x: p.bed_x, y: p.bed_y, z: p.bed_z } }) })),
      /** The kits each file is in. */
      uses: Object.fromEntries(uses.map((u) => [u.file_id, u.kits])),
      files: files.map((f) => fileView(f, est.get(f.id))),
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

  /**
   * Make a file to order in a generated library (PARSEC-T-11.3): a bin, or a baseplate cut into pieces that fit the
   * biggest bed you have (the owner's, if you have no printers). Anyone who can see the library can; each file is
   * made once and shared. Returns the files with how many of each.
   */
  /** The biggest bed you have (as far as one piece can use it), else the library owner's, else a 256 mm square. */
  const bedFor = async (userId: string, l: Library) => {
    const rows = await sql<{ mine: boolean; model: string; x: number; y: number }[]>`
      select owner_id = ${userId} as mine, model, bed_x as x, bed_y as y from printers where owner_id = ${userId} or owner_id = ${l.owner_id}`;
    const beds = (rows.some((r) => r.mine) ? rows.filter((r) => r.mine) : rows).map((r) => fitBed({ model: r.model, bed: { x: r.x, y: r.y } }));
    return beds.sort((a, b) => b.x * b.y - a.x * a.y)[0] ?? { x: 256, y: 256 };
  };
  const generateInput = z.union([
    z.object({
      bin: z.object({
        w: z.number().int().min(1).max(12), d: z.number().int().min(1).max(12), h: z.number().min(1).max(30).multipleOf(0.5),
        divx: z.number().int().min(0).max(12).optional(), divy: z.number().int().min(0).max(12).optional(),
        scoop: z.boolean().optional(), tabs: z.boolean().optional(), lip: z.boolean().optional(), holes: z.enum(["refined", "magnets", "none"]).optional(),
      }),
    }),
    z.object({
      plate: z.object({
        w: z.number().int().min(1).max(40), d: z.number().int().min(1).max(40),
        fit: z.tuple([z.number().min(42).max(2000), z.number().min(42).max(2000)]).optional(),
        style: z.enum(["thin", "weighted", "skeletonized"]).optional(), magnets: z.boolean().optional(),
      }),
    }),
  ]);
  r.post("/libraries/:lib/generate", requireUser, async (c) => {
    const l = await lib(c);
    if (!isGenerated(l)) return c.json({ error: "this library's files aren't generated" }, 400);
    const b = generateInput.safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    let want: { path: string; qty: number }[];
    let note: string | null = null;
    if ("bin" in b.data) want = [{ path: binPath(b.data.bin), qty: 1 }];
    else {
      const plan = baseplatePieces(b.data.plate, await bedFor(c.get("userId")!, l));
      want = plan.pieces;
      if (plan.cut[0] * plan.cut[1] > 1) note = `Cut into ${plan.cut[0] * plan.cut[1]} pieces to fit your bed${plan.leftover ? `; ${Math.round(plan.leftover[0])} × ${Math.round(plan.leftover[1])} mm of the floor is left round the grid` : ""}.`;
    }
    const files = [];
    for (const w of want) {
      const id = await generateFile(sql, l, w.path);
      files.push({ ...fileView(await fileOf(l, id)), qty: w.qty });
    }
    return c.json({ files, note });
  });

  /**
   * Bins to fill a VAULT drawer (PARSEC-T-11.4): the drawer's Gridfinity grid from VAULT's own baseplate, the tallest
   * bin its box takes, laid out one of a few ways; the files are made and returned as a kit recipe to save.
   */
  const fillInput = z.object({
    vault: z.string().min(1).max(60),
    family: z.enum(["S", "M", "L"]),
    depth: z.number().int().min(3).max(7),
    height: z.enum(["1F", "2F", "4F"]),
    layout: z.enum(Object.keys(FILL_LAYOUTS) as [FillLayout, ...FillLayout[]]),
    h: z.number().int().min(1).max(30).optional(),
    lip: z.boolean().optional(),
    holes: z.enum(["refined", "magnets", "none"]).optional(),
    split: z.number().int().min(1).max(4).optional(),
  });
  r.post("/libraries/:lib/fill", requireUser, async (c) => {
    const l = await lib(c);
    if (!isGenerated(l)) return c.json({ error: "this library's files aren't generated" }, 400);
    const b = fillInput.safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const o = b.data;
    const vault = await libraryFor(sql, c.get("userId"), o.vault);
    const [plate] = await sql<{ size_x: number; size_y: number }[]>`
      select size_x, size_y from library_files where library_id = ${vault.id} and kind = 'drawer' and title = ${`${o.family}${o.depth} Baseplate`} and size_x is not null
      order by size_z limit 1`;
    const [box] = await sql<{ size_z: number }[]>`
      select size_z from library_files where library_id = ${vault.id} and kind = 'drawer' and title = ${`${o.family}${o.depth} Box ${o.height}`} and size_z is not null limit 1`;
    if (!plate || !box) return c.json({ error: `${o.vault} has no ${o.family}${o.depth} baseplate or ${o.height} box to measure` }, 404);
    const W = cellsIn(plate.size_x), D = cellsIn(plate.size_y);
    const lip = o.lip ?? true;
    const most = unitsUnder(box.size_z, lip);
    const h = Math.min(o.h ?? most, most);
    const checks = [
      `Height from the ${o.height} box (${box.size_z.toFixed(1)} mm): ${h} units, ${binHeight(h, lip).toFixed(1)} mm${lip ? " with the stacking lip" : ""}. Print one and try it in the drawer before a set.`,
      "The bins sit on the drawer's own Gridfinity baseplate: tick \"Gridfinity baseplate\" in the VAULT drawer kit.",
    ];
    if (o.h && o.h > most) checks.unshift(`${o.h} units won't fit under the drawer above; this uses ${most}.`);
    const spare = plate.size_x - W * CELL;
    if (spare > 10) checks.push(`The baseplate is ${plate.size_x.toFixed(0)} mm across: ${W} cells, with ${spare.toFixed(0)} mm left beside them.`);
    const items = [];
    for (const f of fillLayout(W, D, o.layout)) {
      // Long bins can be split into compartments along their length.
      const long = Math.max(f.w, f.d);
      const div = o.split && o.split > 1 && long >= o.split ? o.split : 1;
      const path = binPath({ w: f.w, d: f.d, h, lip, holes: o.holes ?? "refined", ...(div > 1 ? (f.w >= f.d ? { divx: div, divy: 1 } : { divx: 1, divy: div }) : {}) });
      const row = await fileOf(l, await generateFile(sql, l, path));
      items.push({ fileId: row.id, title: row.title, qty: f.qty, role: "body" as const, why: `${f.w}×${f.d} cells${f.qty > 1 ? `, ${f.qty} of them` : ""}` });
    }
    return c.json({
      name: `${o.family}${o.depth} ${o.height} drawer bins: ${FILL_LAYOUTS[o.layout].toLowerCase()}`,
      grid: [W, D],
      units: h,
      items,
      hardware: [],
      checks,
      missing: [],
    });
  });

  /**
   * A freeform layout from the grid planner (PARSEC-T-11.5): a baseplate of any size with bins placed by hand, all one
   * height. The files are made and returned as a kit recipe to save; the plan itself is saved as the kit's options.
   */
  r.post("/libraries/:lib/plan", requireUser, async (c) => {
    const l = await lib(c);
    if (!isGenerated(l)) return c.json({ error: "this library's files aren't generated" }, 400);
    const b = planInput.safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const p = b.data;
    const problem = planProblem(p);
    if (problem) return c.json({ error: problem }, 400);
    // Add-ons are placed as their own files; the rest are made.
    const addonIds = [...new Set(p.bins.flatMap((x) => (x.file ? [x.file] : [])))];
    const addons = addonIds.length
      ? await sql<FileRow[]>`select * from library_files where library_id = ${l.id} and id in ${sql(addonIds)} and path like ${`${ADDONS}%`}`
      : [];
    if (addons.length !== addonIds.length) return c.json({ error: "no such add-on" }, 400);
    for (const x of p.bins.filter((x) => x.file)) {
      const f = addons.find((a) => a.id === x.file)!;
      const cells = addonCells(f.path);
      if (!cells) return c.json({ error: `${f.title} has no footprint yet; give it one on the Files tab` }, 400);
      if (!((x.w === cells[0] && x.d === cells[1]) || (x.w === cells[1] && x.d === cells[0]))) return c.json({ error: `${f.title} is ${cells[0]}×${cells[1]} cells, not ${x.w}×${x.d}` }, 400);
    }
    const bins = planBins(p);
    if (bins.length > 40) return c.json({ error: `${bins.length} different bins; 40 at most in one plan` }, 400);
    const lip = p.lip ?? true;
    const checks = bins.length ? [`Every bin is ${binHeight(p.h, lip).toFixed(1)} mm tall${lip ? " with its stacking lip" : ""}. Check that against your drawer.`] : [];
    for (const f of addons)
      checks.push(`${f.title} is ${f.size_z!.toFixed(1)} mm tall (${fmtUnits(f.size_z! / 7)} units) as its designer made it${bins.length && Math.abs(f.size_z! - binHeight(p.h, lip)) > 3 ? `; the bins are ${binHeight(p.h, lip).toFixed(1)} mm` : ""}.`);
    const empty = planEmpty(p);
    if (empty > 0) checks.push(`${empty} of the ${p.w * p.d} squares ${empty === 1 ? "is" : "are"} left empty.`);
    const want = bins.map((x) => ({ ...x, why: "" }));
    if (p.baseplate ?? true) {
      const plate = baseplatePieces({ w: p.w, d: p.d, magnets: p.magnets }, await bedFor(c.get("userId")!, l));
      const pieces = plate.cut[0] * plate.cut[1];
      for (const x of plate.pieces) want.push({ ...x, role: "body", why: pieces > 1 ? `the ${p.w}×${p.d} baseplate, in ${pieces} pieces to fit your bed` : `the ${p.w}×${p.d} baseplate` });
      if (pieces > 1) checks.push(`The floor is cut into ${pieces} pieces to fit your bed. They go side by side.`);
    }
    const items = [];
    for (const f of addons) {
      const [cw, cd] = addonCells(f.path)!;
      for (const role of ["body", "dark", "accent"] as const) {
        const n = p.bins.filter((x) => x.file === f.id && (x.role ?? "body") === role).length;
        if (n) items.push({ fileId: f.id, title: f.title, qty: n, role, why: `add-on, ${cw}×${cd} cells${n > 1 ? `, ${n} of them` : ""}` });
      }
    }
    for (const w of want) {
      const row = await fileOf(l, await generateFile(sql, l, w.path));
      const o = readName(w.path);
      const why = w.why || (o?.model === "bin" ? `${o.o.w}×${o.o.d} cells${w.qty > 1 ? `, ${w.qty} of them` : ""}` : "");
      items.push({ fileId: row.id, title: row.title, qty: w.qty, role: w.role, why });
    }
    const made = p.bins.filter((x) => !x.file).length;
    const parts = [...(made ? [`${made} bin${made === 1 ? "" : "s"} ${fmtUnits(p.h)} units tall`] : []), ...addons.map((f) => f.title)];
    const name = `${p.w}×${p.d} grid, ${parts.join(", ")}`;
    return c.json({ name, grid: [p.w, p.d], units: p.h, items, hardware: [], checks, missing: [] });
  });

  // ---------- add-ons (PARSEC-T-11.6) ----------

  /** Only the library's owner adds, renames or removes add-ons; everyone who sees the library can use them. */
  const ownLibrary = async (c: Context<Env>) => {
    const l = await lib(c);
    if (l.owner_id !== c.get("userId")) throw new Forbidden("only the library's owner adds add-ons");
    if (!isGenerated(l)) throw new Forbidden("add-ons go in a Gridfinity library");
    return l;
  };

  /**
   * An .stl, .3mf or .zip as the raw body, named by ?name= (and ?source= for where it came from): every object read for
   * its Gridfinity footprint and added under Custom/. Cloudflare takes 100 MB at most in one request.
   */
  r.post("/libraries/:lib/addons", requireUser, bodyLimit({ maxSize: 95 * 2 ** 20, onError: (c) => c.json({ error: "over 95 MB; upload the files one at a time" }, 413) }), async (c) => {
    const l = await ownLibrary(c);
    const name = c.req.query("name");
    if (!name) return c.json({ error: "name is required (?name=tray.3mf)" }, 400);
    const raw = new Uint8Array(await c.req.arrayBuffer());
    if (!raw.length) return c.json({ error: "send the file as the request body" }, 400);
    const r = await addAddons(sql, l, c.get("userId")!, name, raw, c.req.query("source") ?? "");
    const rows = await sql<FileRow[]>`select * from library_files where id in ${sql(r.added.length ? r.added.map((a) => a.id) : [0])} order by id`;
    return c.json({ files: rows.map((f) => ({ ...fileView(f), shape: r.added.find((a) => a.id === f.id)!.shape })), notes: r.notes });
  });

  r.patch("/libraries/:lib/addons/:id", requireUser, async (c) => {
    const l = await ownLibrary(c);
    const b = z
      .object({ title: z.string().trim().min(1).max(80).optional(), w: z.number().int().min(1).max(12).nullable().optional(), d: z.number().int().min(1).max(12).nullable().optional(), source: z.string().max(500).optional() })
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await updateAddon(sql, l, Number(param(c, "id")), b.data);
    return c.json(fileView(await fileOf(l, Number(param(c, "id")))));
  });

  r.delete("/libraries/:lib/addons/:id", requireUser, async (c) => {
    await deleteAddon(sql, await ownLibrary(c), Number(param(c, "id")));
    return c.json({ ok: true });
  });

  /** The light copy for the 3D view (PARSEC-T-10.4), in the indexer's binary format (src/domain/preview.ts). */
  r.get("/libraries/:lib/files/:id/preview.bin", requireUser, async (c) => {
    const l = await lib(c);
    const f = await fileOf(l, Number(param(c, "id")));
    if (f.type !== "stl") return c.json({ error: "not a model" }, 404);
    if (!existsSync(previewPath(l, f)) && (f.tris ?? Infinity) > LIVE_THUMB_TRIS) return c.json({ error: "3D preview not made yet" }, 404);
    const path = libraryPreview(l, f);
    return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, {
      headers: { "Content-Type": "application/octet-stream", "Content-Length": String(statSync(path).size), "Cache-Control": PRIVATE },
    });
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
    const out = zipStream(files.map((f) => ({ name: f.path, path: libraryPath(l, f.path) })));
    const name = `${l.slug}-${(c.req.query("name") ?? "files").replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 60)}.zip`;
    return new Response(Readable.toWeb(out) as ReadableStream, { headers: { "Content-Type": "application/zip", "Content-Disposition": disposition("attachment", name), "Cache-Control": "private, no-store" } });
  });

  // ---------- kits (PARSEC-REQ-031, PARSEC-T-10.5) ----------

  const options = z.object({
    type: z.enum(["drawer", "sustainer"]),
    family: z.enum(["S", "M", "L", "L²", "XL", "XL²"]),
    depth: z.union([z.literal(3), z.literal(4), z.literal(5), z.literal(6), z.literal(7)]),
    height: z.enum(["1F", "2F", "4F"]),
    drawers: z.array(z.enum(["1F", "2F", "4F"])).min(1).max(8).optional(),
    roof: z.enum(["grid", "table", "bowl", "heavyweight", "under-table", "none"]).optional(),
    interior: z.enum(["flat", "dividers", "sealed"]).optional(),
    baseplate: z.enum(["none", "plain", "1 handle", "2 handles"]).optional(),
    rails: z.boolean().optional(),
    dividers: z.boolean().optional(),
    split: z.enum(["auto", "whole", "parts"]).optional(),
  });
  const kitInput = z.object({
    name: z.string().trim().min(1).max(120),
    recipe: z.string().max(40).nullable().optional(),
    options: z.union([options, planInput]).nullable().optional(),
    notes: z.string().max(4000).optional(),
    checks: z.array(z.string().max(500)).max(30).optional(),
    items: z.array(z.object({ fileId: z.number().int(), qty: z.number().int().min(1).max(999), role: z.enum(["body", "dark", "accent"]) })).max(500),
    hardware: z.array(z.object({ item: z.string().trim().min(1).max(80), qty: z.number().int().min(1).max(9999) })).max(50).optional(),
  });

  /** What one container of these choices takes: files, counts, colour roles, hardware, and what to double-check. */
  r.post("/libraries/:lib/recipe", requireUser, async (c) => {
    const b = options.safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await resolveRecipe(sql, await lib(c), c.get("userId")!, b.data));
  });

  r.get("/libraries/:lib/kits", requireUser, async (c) => c.json(await listKits(sql, await lib(c), c.get("userId")!)));

  r.post("/libraries/:lib/kits", requireUser, async (c) => {
    const b = kitInput.safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await createKit(sql, await lib(c), c.get("userId")!, b.data));
  });

  /** A kit straight into a new project (PARSEC-T-10.6): the project is made, the library attached, the kit added as a group. */
  r.post("/libraries/:lib/kits/:id/new-project", requireUser, async (c) => {
    const b = z.object({ name: z.string().trim().min(1).max(80), count: z.number().int().min(1).max(50), start: z.boolean().optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await printKitNewProject(sql, c.get("userId")!, await lib(c), { ...b.data, kitId: Number(param(c, "id")) }));
  });

  r.get("/libraries/:lib/kits/:id", requireUser, async (c) => c.json(await getKit(sql, await lib(c), c.get("userId")!, Number(param(c, "id")))));

  r.put("/libraries/:lib/kits/:id", requireUser, async (c) => {
    const b = kitInput.safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await updateKit(sql, await lib(c), c.get("userId")!, Number(param(c, "id")), b.data);
    return c.json({ ok: true });
  });

  r.delete("/libraries/:lib/kits/:id", requireUser, async (c) => {
    await deleteKit(sql, await lib(c), c.get("userId")!, Number(param(c, "id")));
    return c.json({ ok: true });
  });

  /** The library owner's filament for each colour role. */
  r.put("/libraries/:lib/colours", requireUser, async (c) => {
    const l = await lib(c);
    if (l.owner_id !== c.get("userId")) return c.json({ error: "only the library's owner sets its colors" }, 403);
    const b = z.object({ body: z.string().max(20), dark: z.string().max(20), accent: z.string().max(20) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const known = await sql`select code from filaments where code in ${sql(Object.values(b.data))} and (owner_id is null or owner_id = ${c.get("userId")!})`;
    if (known.length !== new Set(Object.values(b.data)).size) return c.json({ error: "unknown filament" }, 400);
    await sql`update libraries set colours = ${sql.json(b.data)} where id = ${l.id}`;
    return c.json(b.data);
  });

  return r;
}
