import { Hono } from "hono";
import { z } from "zod";
import { config } from "../config.ts";
import { sql } from "../db/index.ts";
import { notifyAdmins } from "../domain/admin.ts";
import { createProblemReport, diag, Throttle } from "../domain/diag.ts";
import { serverError } from "../obs/http.ts";
import { bad, body } from "./access.ts";
import { clientIp, requireUser, type Env } from "./auth.ts";
import { BRAND } from "../brand.ts";

/**
 * /api/diag (PARSEC-T-21.2): errors from people's browsers, and Report a problem. Admins read both at Admin →
 * Diagnostics (/api/admin/diag/*).
 */

// Per person (or address, signed out): 20 browser errors per 10 minutes, and one report every 2 minutes. A loop
// throwing in someone's tab must not fill the table.
const clientErrors = new Map<string, { at: number; n: number }>();
const reports = new Throttle(2 * 60_000);
function allow(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const s = clientErrors.get(key);
  if (!s || now - s.at > windowMs) {
    clientErrors.set(key, { at: now, n: 1 });
    if (clientErrors.size > 5000) clientErrors.clear();
    return true;
  }
  return ++s.n <= max;
}

const ClientError = z.object({
  message: z.string().max(2000),
  stack: z.string().max(8000).optional(),
  page: z.string().max(500),
  kind: z.enum(["error", "unhandledrejection", "render", "api"]).default("error"),
  build: z.string().max(80).default(""),
  /** For kind 'api': the failed call. */
  requestId: z.string().max(64).optional(),
  status: z.number().int().optional(),
});

const Request = z.object({ at: z.string().max(40), method: z.string().max(10), path: z.string().max(500), status: z.number().int(), requestId: z.string().max(64).optional(), error: z.string().max(500).optional() });
const Report = z.object({
  note: z.string().trim().min(1, "say what went wrong").max(4000),
  page: z.string().max(500),
  build: z.string().max(80).default(""),
  requests: z.array(Request).max(30).default([]),
  errors: z.array(z.object({ at: z.string().max(40), message: z.string().max(2000), stack: z.string().max(4000).optional(), page: z.string().max(500).optional() })).max(20).default([]),
  screen: z.string().max(40).optional(),
  theme: z.string().max(20).optional(),
});

export function diagRoutes() {
  const r = new Hono<Env>();
  r.onError((e, c) => serverError(c, e, "diag", `something went wrong on ${BRAND.name}'s side`));

  r.post("/client", async (c) => {
    const b = ClientError.safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const who = c.get("userId") ?? `ip:${clientIp(c)}`;
    if (!allow(who, 20, 10 * 60_000)) return c.body(null, 204);
    const d = b.data;
    await diag(sql, "client.error", {
      level: "error",
      // The id of the failed call it was about, so it lines up with the server's side of that request.
      requestId: d.requestId ?? null,
      message: d.message,
      detail: { kind: d.kind, page: d.page, stack: d.stack, build: d.build, status: d.status, userAgent: c.req.header("user-agent")?.slice(0, 300) },
    });
    return c.body(null, 204);
  });

  r.post("/report", requireUser, async (c) => {
    const b = Report.safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const userId = c.get("userId")!;
    if (reports.take(userId) === null) return c.json({ error: "you've just sent one; give it a few minutes" }, 429);
    const d = b.data;
    const id = await createProblemReport(sql, userId, {
      note: d.note,
      page: d.page,
      userAgent: c.req.header("user-agent") ?? "",
      build: d.build,
      client: { requests: d.requests, errors: d.errors, screen: d.screen, theme: d.theme },
    });
    const [u] = await sql<{ email: string; display_name: string | null }[]>`select email, display_name from users where id = ${userId}`;
    void notifyAdmins(sql, config.secretKey, config.baseUrl, { title: `Problem reported in ${BRAND.name}`, body: `${u?.display_name || u?.email}: ${d.note.slice(0, 140)}`, key: `problem:${id}` }, `/admin/diagnostics?report=${id}`);
    return c.json({ id, requestId: c.get("requestId") });
  });

  return r;
}
