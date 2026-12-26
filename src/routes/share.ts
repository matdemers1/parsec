import { serverError } from "../obs/http.ts";
import { Hono, type Context, type Next } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { sql } from "../db/index.ts";
import { Forbidden, NotFound, projectDirs, type Project } from "../domain/projects.ts";
import { findShareLink, MAX_COPIES, sendFiles, sentPiece, SHARE_ACCEPTED, shareStatus, via, type ShareLink } from "../domain/share.ts";
import { appendChunk, CHUNK_MAX, completeUpload, startUpload, UploadConflict, uploadState } from "../domain/uploads.ts";
import { ensureRender } from "../domain/assets.ts";
import { bad, body, param, sendFile } from "./access.ts";
import { clientIp, type Env } from "./auth.ts";
import { checkHumanPass, humanMessage, issueHumanPass, turnstileKeys, verifyHuman } from "../auth/turnstile.ts";
import { WorkPending } from "../work/jobs.ts";
import { BRAND } from "../brand.ts";

/**
 * A drop-off link's own API (PARSEC-REQ-032), no account needed: /api/share/<token>. The token is the whole
 * permission: it reaches one project, to upload model files, send them to the queue, and see how they're printing.
 * An unknown or revoked token is a 404.
 */

type ShareEnv = Env & { Variables: { link: ShareLink; shareProject: Project; ended: boolean } };

const linked = async (c: Context<ShareEnv>, next: Next) => {
  const found = await findShareLink(sql, param(c, "token"));
  if (!found) return c.json({ error: "this link doesn't work any more" }, 404);
  const { state } = found;
  // Ended, it still shows what was sent and how that's printing; it takes nothing new.
  if (state === "off" || (state === "ended" && c.req.method !== "GET")) return c.json({ error: state === "off" ? "this link has been turned off" : "this link has ended", state }, 410);
  c.set("ended", state === "ended");
  c.set("link", found.link);
  c.set("shareProject", found.project);
  c.header("Cache-Control", "no-store");
  c.header("X-Robots-Tag", "noindex");
  await next();
};

export function shareRoutes() {
  const r = new Hono<ShareEnv>();
  r.onError((e, c) => {
    if (e instanceof NotFound) return c.json({ error: e.message }, 404);
    if (e instanceof Forbidden) return c.json({ error: e.message }, 403);
    // A big file still being read on the worker (PARSEC-T-25.3): it lands in the project when it's done.
    if (e instanceof WorkPending) return c.json({ pending: true, note: "Still reading your file; it'll show up in the project when it's done." }, 202);
    return serverError(c, e, "share", `something went wrong on ${BRAND.name}'s side`);
  });
  r.use("/:token/*", linked);
  r.use("/:token", linked);

  r.get("/:token", async (c) => c.json({ ...(await shareStatus(sql, c.get("link"), c.get("shareProject"))), ended: c.get("ended"), chunk: CHUNK_MAX, turnstileSiteKey: turnstileKeys()?.siteKey ?? null }));

  /** A picture of a piece this link sent, never of another piece of the project. */
  r.get("/:token/pieces/:file", async (c) => {
    const elem = param(c, "file").replace(/\.png$/, "");
    const p = await sentPiece(sql, c.get("link"), elem);
    const dirs = projectDirs(c.get("shareProject"));
    const path = p && (await ensureRender(dirs.files, dirs.data, elem, p.stl, p.hex ?? "#888888", { down: p.down }));
    return path ? sendFile(c, path, "image/png", undefined, "private, max-age=60") : c.json({ error: "no such piece" }, 404);
  });

  /**
   * The human check (PARSEC-P-18): a solved Turnstile token buys a signed pass for this link, sent back as the
   * X-Parsec-Human header on uploads and sends, so a visit is checked once rather than per file.
   */
  r.post("/:token/human", async (c) => {
    const b = z.object({ human: z.string().max(2048) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const check = await verifyHuman(b.data.human, clientIp(c), "dropoff");
    if (!check.ok) return c.json({ error: humanMessage[check.reason] }, check.reason === "not_set_up" ? 503 : check.reason === "unreachable" ? 502 : 400);
    const { pass, expiresAt } = issueHumanPass(c.get("link").id);
    return c.json({ pass, expiresAt });
  });

  /** Starting an upload and sending to the queue need the pass; the chunks of an upload already started don't. */
  const human = async (c: Context<ShareEnv>, next: Next) => {
    if (!checkHumanPass(c.req.header("x-parsec-human"), c.get("link").id)) return c.json({ error: "finish the human check first", human: true }, 403);
    await next();
  };

  /** Start or resume an upload, as the project's own uploads do, charged to the link's maker. */
  r.post("/:token/uploads", human, async (c) => {
    const b = z.object({ name: z.string().min(1).max(300), size: z.number().int().positive().max(2 * 2 ** 30), sha256: z.string().regex(/^[0-9a-f]{64}$/i).optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const name = b.data.name.split(/[\\/]/).pop() ?? "";
    if (!SHARE_ACCEPTED.test(name)) return c.json({ error: `${name}: send .stl, .3mf or .zip files` }, 403);
    const link = c.get("link");
    // Each link's files in a folder of their own.
    const folder = link.name.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || `link-${link.id}`;
    const v = await via(sql, link);
    return c.json({ ...(await startUpload(sql, c.get("shareProject"), link.createdBy, { ...b.data, name: `From ${folder}/${name}` }, v)), chunk: CHUNK_MAX });
  });

  r.get("/:token/uploads/:id", async (c) => c.json(await uploadState(sql, c.get("shareProject"), c.get("link").createdBy, param(c, "id"), await via(sql, c.get("link")))));

  r.put("/:token/uploads/:id", bodyLimit({ maxSize: CHUNK_MAX + 1024, onError: (c) => c.json({ error: "chunk too big" }, 413) }), async (c) => {
    const offset = Number(c.req.query("offset"));
    if (!Number.isInteger(offset) || offset < 0) return c.json({ error: "offset is required" }, 400);
    try {
      const v = await via(sql, c.get("link"));
      const received = await appendChunk(sql, c.get("shareProject"), c.get("link").createdBy, param(c, "id"), offset, new Uint8Array(await c.req.arrayBuffer()), v);
      return c.json({ received });
    } catch (e) {
      if (e instanceof UploadConflict) return c.json({ error: e.message, received: e.received }, 409);
      throw e;
    }
  });

  r.post("/:token/uploads/:id/complete", async (c) =>
    c.json(await completeUpload(sql, c.get("shareProject"), c.get("link").createdBy, param(c, "id"), await via(sql, c.get("link")))),
  );

  /** Put uploaded files in the queue: one filament, how many of each file (or of all of them), and a note. */
  r.post("/:token/sends", human, async (c) => {
    const b = z
      .object({
        paths: z.array(z.string().min(1).max(300)).min(1).max(200),
        filament: z.string().min(1).max(20).optional(),
        copies: z.number().int().min(1).max(MAX_COPIES).optional(),
        perFile: z.record(z.string().min(1).max(300), z.number().int().min(1).max(MAX_COPIES)).optional(),
        note: z.string().max(500).optional(),
      })
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await sendFiles(sql, c.get("link"), c.get("shareProject"), b.data));
  });

  r.all("*", (c) => c.json({ error: "not found" }, 404));
  return r;
}
