import { createReadStream, existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { config } from "../config.ts";
import { sql } from "../db/index.ts";
import { ensureRender, plate3mf } from "../domain/assets.ts";
import {
  colourReport,
  ConflictError,
  overview,
  plateAction,
  printedByElem,
  replan,
  settingsAndParts,
  undo,
  UNDO_WINDOW_MS,
  type PlateAction,
  type PlateRow,
} from "../domain/service.ts";
import { DEFAULT_SETTINGS, PRINTERS, saveSettings, type Printer } from "../domain/settings.ts";
import { buildableTo, pagePath, STEPS } from "../domain/booklet.ts";
import { MAX_PHOTO_BYTES, storePhoto, type StoredPhoto } from "../domain/photos.ts";
import { recordStock, stockReport } from "../domain/stock.ts";
import { requireOwner, type Env } from "./auth.ts";

export const SEED_DIR = resolve(process.env.SEED_DIR ?? "seed");
const BED_TYPE = process.env.BED_TYPE ?? "Textured PEI Plate";

const plateView = (p: PlateRow, filaments: Map<string, { name: string; hex: string }>) => ({
  id: p.id,
  printer: p.printer,
  seq: p.seq,
  status: p.status,
  position: p.position,
  preset: p.preset,
  filament: { code: p.filament_code, ...(filaments.get(p.filament_code) ?? { name: p.filament_code, hex: "#888888" }) },
  legoColours: p.lego_colours,
  grams: p.grams,
  hours: p.seconds / 3600,
  minPage: p.min_page,
  pieces: p.pieces,
  failCount: p.fail_count,
  startedAt: p.started_at,
  doneAt: p.done_at,
  items: Object.entries(p.layout.reduce<Record<string, number>>((a, l) => ((a[l.elem] = (a[l.elem] ?? 0) + 1), a), {})).map(([elem, count]) => ({ elem, count })),
});

async function filamentMap() {
  return new Map((await sql<{ code: string; name: string; hex: string }[]>`select code, name, hex from filaments`).map((f) => [f.code, { name: f.name, hex: f.hex }]));
}

function sendFile(c: Context, path: string, type: string, filename?: string, cache = "private, max-age=3600") {
  const size = statSync(path).size;
  const headers: Record<string, string> = { "Content-Type": type, "Content-Length": String(size), "Cache-Control": cache };
  if (filename) headers["Content-Disposition"] = `attachment; filename="${filename}"`;
  return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, { headers });
}

export function apiRoutes() {
  const r = new Hono<Env>();

  r.onError((e, c) => {
    if (e instanceof ConflictError) return c.json({ error: e.message }, 409);
    console.error("[api]", e);
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 500);
  });

  // ---------- public, read-only ----------

  r.get("/overview", async (c) => c.json(await overview(sql)));

  /** Slim stats for the dormice.ai resident card. */
  r.get("/public/stats", async (c) => {
    const o = await overview(sql);
    return c.json({ printed: o.progress.pieces, total: o.progress.of, percent: Number(o.progress.percent.toFixed(2)), kgPrinted: Number((o.progress.gramsDone / 1000).toFixed(2)), kgTotal: Number((o.progress.gramsTotal / 1000).toFixed(1)), etaDate: o.eta.date });
  });

  r.get("/parts", async (c) => {
    const { s, parts } = await settingsAndParts(sql);
    const printed = await printedByElem(sql);
    const planned = new Map((await sql<{ elem: string; n: number }[]>`select elem, sum(count)::int as n from plate_items group by elem`).map((x) => [x.elem, x.n]));
    const hex = new Map((await sql<{ lego: string; lego_hex: string }[]>`select lego, lego_hex from colour_map`).map((x) => [x.lego, x.lego_hex]));
    return c.json({
      scale: s.scale,
      parts: parts.map((p) => ({
        elem: p.elem,
        n: p.n,
        colour: p.colour,
        hex: hex.get(p.colour) ?? "#888888",
        qty: p.qty,
        page: p.page,
        steps: p.steps,
        confidence: p.confidence,
        size: p.size.map((v) => v * s.scale),
        preset: p.preset,
        presetAuto: p.presetAuto,
        presetRule: p.presetRule,
        presetOverridden: p.presetOverridden,
        printers: PRINTERS.filter((pr) => p.fit[pr] !== null),
        needsSplit: p.fit.needsSplit,
        grams: p.est.grams,
        hours: p.est.seconds / 3600,
        estSource: p.est.source,
        printed: printed.get(p.elem) ?? 0,
        planned: planned.get(p.elem) ?? 0,
      })),
      unprintable: (await sql<{ elem: string }[]>`select elem from unprintable_parts order by elem`).map((x) => x.elem),
    });
  });

  r.get("/queues", async (c) => {
    const limit = Math.min(Number(c.req.query("limit") ?? 12), 500);
    const filaments = await filamentMap();
    const out: Record<string, unknown> = {};
    for (const pr of PRINTERS) {
      const printing = await sql<PlateRow[]>`select * from plates where printer = ${pr} and status = 'printing'`;
      const queued = await sql<PlateRow[]>`select * from plates where printer = ${pr} and status = 'queued' order by position limit ${limit}`;
      const recent = await sql<PlateRow[]>`select * from plates where printer = ${pr} and status = 'done' order by done_at desc limit 3`;
      out[pr] = { printing: printing.map((p) => plateView(p, filaments)), queued: queued.map((p) => plateView(p, filaments)), recent: recent.map((p) => plateView(p, filaments)) };
    }
    return c.json(out);
  });

  r.get("/plates/:id", async (c) => {
    const [p] = await sql<PlateRow[]>`select * from plates where id = ${Number(c.req.param("id"))}`;
    if (!p) return c.json({ error: "no such plate" }, 404);
    return c.json({ ...plateView(p, await filamentMap()), layout: p.layout });
  });

  r.get("/colours", async (c) => c.json(await colourReport(sql)));

  r.get("/progress/pages", async (c) => {
    const { parts } = await settingsAndParts(sql);
    const printed = await printedByElem(sql);
    // Pieces needed by each booklet page, and how many of them are printed.
    const pages = new Map<number, { page: number; pieces: number; done: number }>();
    for (const p of parts) {
      const e = pages.get(p.page) ?? { page: p.page, pieces: 0, done: 0 };
      e.pieces += p.qty;
      e.done += Math.min(printed.get(p.elem) ?? 0, p.qty);
      pages.set(p.page, e);
    }
    const list = [...pages.values()].sort((a, b) => a.page - b.page);
    // The booklet page up to which every needed piece is printed: how far assembly can go.
    let buildableTo = 47;
    for (const e of list) {
      if (e.done < e.pieces) break;
      buildableTo = e.page;
    }
    return c.json({ pages: list, buildableTo });
  });

  r.get("/settings", async (c) => c.json({ settings: (await settingsAndParts(sql)).s, defaults: DEFAULT_SETTINGS }));

  /** Public part render: our own STL render in the part's LEGO colour, studs up, no lettering. */
  r.get("/renders/:file", async (c) => {
    const elem = c.req.param("file").replace(/\.png$/, "");
    const [p] = await sql<{ stl: string; lego_hex: string | null }[]>`select p.stl, m.lego_hex from parts p left join colour_map m on m.lego = p.colour where p.elem = ${elem}`;
    if (!p) return c.json({ error: "no such part" }, 404);
    const path = ensureRender(config.filesDir, config.dataDir, elem, p.stl, p.lego_hex ?? "#888888");
    if (!path) return c.json({ error: "no STL" }, 404);
    return sendFile(c, path, "image/png", undefined, "public, max-age=86400");
  });

  r.get("/stock", async (c) => c.json(await stockReport(sql)));

  r.get("/posts", async (c) => c.json(await sql`select id, at, title, body, photos from posts order by at desc limit 100`));

  /** Day-by-day printing, for the timeline. */
  r.get("/timeline", async (c) => {
    const days = await sql<{ day: string; plates: number; pieces: number; grams: number }[]>`
      select to_char(done_at at time zone 'America/New_York', 'YYYY-MM-DD') as day, count(*)::int as plates, sum(pieces)::int as pieces, sum(grams)::float as grams
      from plates where status = 'done' group by 1 order by 1 desc limit 120`;
    return c.json({ days });
  });

  r.get("/photos/:file", (c) => {
    const file = c.req.param("file");
    if (!/^[A-Za-z0-9_-]+(-t)?\.webp$/.test(file)) return c.json({ error: "not found" }, 404);
    const path = join(config.dataDir, "photos", file);
    if (!existsSync(path)) return c.json({ error: "not found" }, 404);
    return sendFile(c, path, "image/webp", undefined, "public, max-age=31536000, immutable");
  });

  /** Steps and their state; public, because it carries no booklet imagery (pages are under /files). */
  r.get("/steps", async (c) => {
    const steps = await sql<{ step: number; page: number; x: number | null; y: number | null; dryfit_at: Date | null; glued_at: Date | null }[]>`
      select step, page, x, y, dryfit_at, glued_at from steps order by step`;
    const b = await buildableTo(sql);
    return c.json({
      total: STEPS,
      glued: steps.filter((x) => x.glued_at).length,
      dryfit: steps.filter((x) => x.dryfit_at && !x.glued_at).length,
      buildableTo: b.step,
      blockedAtPage: b.blockedAtPage,
      // x, y: where the step number sits on its page, in PDF points (the page is 1184.88 × 807.87).
      steps: steps.map((x) => ({ step: x.step, page: x.page, x: x.x, y: x.y, dryfitAt: x.dryfit_at, gluedAt: x.glued_at })),
    });
  });

  // ---------- owner only ----------

  const o = new Hono<Env>();
  o.use("*", requireOwner);

  o.post("/plates/:id/:action{start|done|failed}", async (c) => {
    const result = await plateAction(sql, Number(c.req.param("id")), c.req.param("action") as PlateAction, c.get("userId") ?? null);
    return c.json({ plate: plateView(result.plate, await filamentMap()), eventId: result.eventId, undoSeconds: UNDO_WINDOW_MS / 1000 });
  });

  o.post("/events/:id/undo", async (c) => {
    await undo(sql, Number(c.req.param("id")), c.get("userId") ?? null);
    return c.json({ ok: true });
  });

  o.get("/events", async (c) => {
    const rows = await sql`select e.id, e.at, e.action, e.plate_id, e.after, e.undone_at, p.printer, p.seq from events e left join plates p on p.id = e.plate_id order by e.id desc limit 50`;
    return c.json(rows);
  });

  o.get("/plates/:id/3mf", async (c) => {
    const [p] = await sql<PlateRow[]>`select * from plates where id = ${Number(c.req.param("id"))}`;
    if (!p) return c.json({ error: "no such plate" }, 404);
    const f = await plate3mf(sql, p, { filesDir: config.filesDir, dataDir: config.dataDir, seedDir: SEED_DIR, bedType: BED_TYPE });
    return sendFile(c, f.path, "model/3mf", f.name, "private, no-store");
  });

  o.post("/plan", async (c) => c.json(await replan(sql, c.get("userId") ?? null, "owner asked")));

  o.patch("/parts/:elem", async (c) => {
    const body = z.object({ preset: z.enum(["strength", "standard"]).nullable() }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "preset must be strength, standard or null" }, 400);
    const r1 = await sql`update parts set preset_override = ${body.data.preset} where elem = ${c.req.param("elem")}`;
    if (r1.count === 0) return c.json({ error: "no such part" }, 404);
    return c.json(await replan(sql, c.get("userId") ?? null, `preset ${c.req.param("elem")} -> ${body.data.preset ?? "auto"}`));
  });

  o.put("/colours/:lego", async (c) => {
    const body = z.object({ code: z.string().min(1) }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "code is required" }, 400);
    const [f] = await sql`select 1 from filaments where code = ${body.data.code}`;
    if (!f) return c.json({ error: "unknown filament" }, 400);
    const r1 = await sql`update colour_map set code = ${body.data.code}, confirmed = true where lego = ${c.req.param("lego")}`;
    if (r1.count === 0) return c.json({ error: "no such colour" }, 404);
    return c.json(await replan(sql, c.get("userId") ?? null, `colour ${c.req.param("lego")} -> ${body.data.code}`));
  });

  o.post("/colours/confirm", async (c) => {
    await sql`update colour_map set confirmed = true`;
    await sql`insert into events (user_id, action) values (${c.get("userId") ?? null}, 'colours_confirmed')`;
    return c.json({ ok: true });
  });

  o.patch("/settings", async (c) => {
    const bed = z.object({ name: z.string(), x: z.number().positive(), y: z.number().positive(), z: z.number().positive() });
    const body = z
      .object({
        scale: z.number().min(0.5).max(5).optional(),
        nozzle: z.number().positive().optional(),
        beds: z.object({ x1c: bed, h2s: bed }).optional(),
        lookaheadPages: z.number().int().min(0).max(500).optional(),
        targetPlateHours: z.number().min(1).max(72).optional(),
        spacingMm: z.number().min(1).max(30).optional(),
        utilisation: z.number().min(0.05).max(1).optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: body.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, 400);
    await saveSettings(sql, body.data);
    return c.json(await replan(sql, c.get("userId") ?? null, `settings ${Object.keys(body.data).join(", ")}`));
  });

  o.post("/stock", async (c) => {
    const body = z
      .object({ code: z.string().min(1), kind: z.enum(["count", "add"]), grams: z.number().min(-100_000).max(1_000_000), note: z.string().max(200).optional() })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "code, kind (count|add) and grams are required" }, 400);
    const [f] = await sql`select 1 from filaments where code = ${body.data.code}`;
    if (!f) return c.json({ error: "unknown filament" }, 400);
    await recordStock(sql, body.data, c.get("userId") ?? null);
    return c.json(await stockReport(sql));
  });

  o.post("/posts", bodyLimit({ maxSize: 6 * MAX_PHOTO_BYTES + 1_000_000, onError: (c) => c.json({ error: "upload too large" }, 413) }), async (c) => {
    const form = await c.req.parseBody({ all: true });
    const title = String(form["title"] ?? "").slice(0, 200);
    const body = String(form["body"] ?? "").slice(0, 5000);
    const files = ([] as unknown[]).concat(form["photos"] ?? []).filter((f): f is File => f instanceof File && f.size > 0);
    if (!title && !body && files.length === 0) return c.json({ error: "a post needs words or a photo" }, 400);
    if (files.length > 6) return c.json({ error: "six photos at most" }, 400);
    const photos: StoredPhoto[] = [];
    for (const f of files) {
      if (f.size > MAX_PHOTO_BYTES) return c.json({ error: `${f.name} is over 25 MB` }, 400);
      try {
        photos.push(await storePhoto(config.dataDir, Buffer.from(await f.arrayBuffer())));
      } catch {
        return c.json({ error: `${f.name} isn't an image Parsec can read` }, 400);
      }
    }
    const [row] = await sql<{ id: number }[]>`insert into posts (title, body, photos) values (${title}, ${body}, ${sql.json(photos as never)}) returning id`;
    await sql`insert into events (user_id, action, after) values (${c.get("userId") ?? null}, 'post', ${sql.json({ id: row.id, photos: photos.length })})`;
    return c.json({ id: row.id, photos });
  });

  o.delete("/posts/:id", async (c) => {
    const r1 = await sql`delete from posts where id = ${Number(c.req.param("id"))}`;
    return r1.count ? c.json({ ok: true }) : c.json({ error: "no such post" }, 404);
  });

  /** Dry-fit, then glue (PLAN.md D15). Gluing a step that was never dry-fit needs `confirm`. */
  o.post("/steps/:n/:action{dryfit|glued|clear}", async (c) => {
    const n = Number(c.req.param("n"));
    const action = c.req.param("action");
    const body = (await c.req.json().catch(() => ({}))) as { confirm?: boolean };
    const [st] = await sql<{ dryfit_at: Date | null; glued_at: Date | null }[]>`select dryfit_at, glued_at from steps where step = ${n}`;
    if (!st) return c.json({ error: "no such step" }, 404);
    if (action === "glued" && !st.dryfit_at && !body.confirm) return c.json({ error: "this step was never dry-fit", needsConfirm: true }, 409);
    if (action === "dryfit") await sql`update steps set dryfit_at = coalesce(dryfit_at, now()) where step = ${n}`;
    else if (action === "glued") await sql`update steps set glued_at = coalesce(glued_at, now()), dryfit_at = coalesce(dryfit_at, now()) where step = ${n}`;
    else await sql`update steps set dryfit_at = null, glued_at = null where step = ${n}`;
    await sql`insert into events (user_id, action, after) values (${c.get("userId") ?? null}, ${`step_${action}`}, ${sql.json({ step: n, before: st } as never)})`;
    return c.json({ ok: true });
  });

  r.route("/", o);
  return r;
}

/** Owner-only source files: STLs, the booklet and its derived thumbnails (PARSEC-REQ-005). */
export function fileRoutes() {
  const r = new Hono<Env>();
  r.use("*", requireOwner);
  const safe = (name: string) => !name.includes("/") && !name.includes("\\") && !name.startsWith(".");
  r.get("/stl/:name", (c) => {
    const name = c.req.param("name");
    const path = join(config.filesDir, name);
    if (!safe(name) || !/\.stl$/i.test(name) || !existsSync(path)) return c.json({ error: "not found" }, 404);
    return sendFile(c, path, "model/stl", name);
  });
  r.get("/thumbs/:name", (c) => {
    const name = c.req.param("name");
    const path = join(config.filesDir, "print_order_thumbs", name);
    if (!safe(name) || !existsSync(path)) return c.json({ error: "not found" }, 404);
    return sendFile(c, path, "image/png");
  });
  r.get("/booklet", (c) => {
    const path = join(config.filesDir, "Instruction Booklet.pdf");
    if (!existsSync(path)) return c.json({ error: "not found" }, 404);
    const res = sendFile(c, path, "application/pdf");
    res.headers.set("Content-Disposition", 'inline; filename="Instruction Booklet.pdf"');
    return res;
  });
  r.get("/booklet/page/:file", (c) => {
    const m = /^(\d{1,3})\.webp$/.exec(c.req.param("file"));
    if (!m) return c.json({ error: "not found" }, 404);
    const path = pagePath(config.dataDir, Number(m[1]));
    if (!existsSync(path)) return c.json({ error: "page not rendered yet" }, 404);
    return sendFile(c, path, "image/webp", undefined, "private, max-age=86400");
  });
  r.get("/print-order", (c) => sendFile(c, join(config.filesDir, "Print Order.md"), "text/markdown; charset=utf-8"));
  return r;
}

export type { Printer };
