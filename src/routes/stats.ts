import { createReadStream, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { Hono } from "hono";
import { config } from "../config.ts";
import { sql } from "../db/index.ts";
import type { RawArchive } from "../domain/history.ts";
import { lastSync, syncPrinterCard, thumbPath } from "../domain/printerArchive.ts";
import { printerAccess, reaches } from "../domain/sharing.ts";
import { jobDetail, printerSeries, stats } from "../domain/stats.ts";
import { param } from "./access.ts";
import { requireUser, type Env } from "./auth.ts";

/** The raw message archive the watcher writes, so the page can list and hand out its days. */
let raw: RawArchive | null = null;
export const setRawArchive = (r: RawArchive | null) => (raw = r);

const send = (path: string, type: string, download?: string) => {
  const size = statSync(path).size;
  return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, {
    headers: { "Content-Type": type, "Content-Length": String(size), "Cache-Control": "private, max-age=86400", ...(download ? { "Content-Disposition": `attachment; filename="${download.replace(/"/g, "")}"` } : {}) },
  });
};

/** Printer history and stats (PARSEC-P-20). Everything is limited to printers you can watch. */
export function statsRoutes() {
  const r = new Hono<Env>();

  r.get("/stats", requireUser, async (c) => c.json(await stats(sql, c.get("userId")!, raw ?? undefined)));

  r.get("/stats/jobs/:id", requireUser, async (c) => {
    const d = await jobDetail(sql, c.get("userId")!, Number(param(c, "id")));
    return d ? c.json(d) : c.json({ error: "no such job" }, 404);
  });

  r.get("/stats/printers/:id/series", requireUser, async (c) => {
    const id = Number(param(c, "id"));
    if (!reaches(await printerAccess(sql, c.get("userId"), id), "watch")) return c.json({ error: "no such printer" }, 404);
    const days = Math.min(3650, Math.max(1, Number(c.req.query("days") ?? 7) || 7));
    return c.json(await printerSeries(sql, id, days));
  });

  /** A file kept from a printer's card: a print file's plate picture, a timelapse's thumbnail or video, the print file. */
  const cardFile = async (c: import("hono").Context<Env>) => {
    const [f] = await sql<{ id: number; printer_id: number; path: string; kind: string; archived: string | null; meta: { thumbnail?: boolean } | null }[]>`
      select id, printer_id, path, kind, archived, meta from printer_files where id = ${Number(param(c, "id"))}`;
    if (!f || !reaches(await printerAccess(sql, c.get("userId"), f.printer_id), "watch")) return null;
    return f;
  };
  r.get("/stats/files/:id/thumb", requireUser, async (c) => {
    const f = await cardFile(c);
    if (!f) return c.json({ error: "no such file" }, 404);
    if (f.kind === "print") {
      const p = thumbPath(config.dataDir, f.printer_id, f.id);
      return existsSync(p) ? send(p, "image/png") : c.json({ error: "no picture" }, 404);
    }
    if (f.kind === "timelapse") {
      // The timelapse's own thumbnail, kept beside it.
      const name = f.path.split("/").pop()!.replace(/\.\w+$/, ".jpg");
      const [t] = await sql<{ archived: string | null }[]>`select archived from printer_files where printer_id = ${f.printer_id} and path = ${`/timelapse/thumbnail/${name}`}`;
      return t?.archived && existsSync(join(config.dataDir, t.archived)) ? send(join(config.dataDir, t.archived), "image/jpeg") : c.json({ error: "no picture" }, 404);
    }
    return c.json({ error: "no picture" }, 404);
  });
  r.get("/stats/files/:id/download", requireUser, async (c) => {
    const f = await cardFile(c);
    if (!f?.archived || !existsSync(join(config.dataDir, f.archived))) return c.json({ error: "not kept" }, 404);
    const name = f.path.split("/").pop()!;
    return send(join(config.dataDir, f.archived), f.kind === "timelapse" ? "video/mp4" : "application/octet-stream", c.req.query("inline") ? undefined : name);
  });

  /** Copy the card now (the owner only): the next batch of files, then rebuild jobs. Runs in the background. */
  r.post("/stats/printers/:id/sync", requireUser, async (c) => {
    const id = Number(param(c, "id"));
    if ((await printerAccess(sql, c.get("userId"), id)) !== "owner") return c.json({ error: "only the printer's owner can do that" }, 403);
    void syncPrinterCard(id);
    return c.json({ started: true, last: lastSync.get(id) ?? null });
  });

  /** The raw message files, a day each (the owner only). */
  r.get("/stats/printers/:id/raw", requireUser, async (c) => {
    const id = Number(param(c, "id"));
    if ((await printerAccess(sql, c.get("userId"), id)) !== "owner") return c.json({ error: "only the printer's owner can do that" }, 403);
    return c.json(raw?.days(id) ?? []);
  });
  r.get("/stats/printers/:id/raw/:file", requireUser, async (c) => {
    const id = Number(param(c, "id"));
    const file = param(c, "file");
    if ((await printerAccess(sql, c.get("userId"), id)) !== "owner" || !raw || !/^\d{4}-\d{2}-\d{2}\.ndjson(\.gz)?$/.test(file)) return c.json({ error: "no such file" }, 404);
    const p = join(raw.folder(id), file);
    return existsSync(p) ? send(p, file.endsWith(".gz") ? "application/gzip" : "application/x-ndjson", `printer-${id}-${file}`) : c.json({ error: "no such file" }, 404);
  });

  return r;
}
