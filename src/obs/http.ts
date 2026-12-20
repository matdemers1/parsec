import type { Context, MiddlewareHandler } from "hono";
import { sql } from "../db/index.ts";
import { diag } from "../domain/diag.ts";
import { acceptRequestId, newRequestId, obsContext, withObsContext } from "./context.ts";
import { logger } from "./log.ts";
import { redactPath } from "./redact.ts";

/**
 * Request ids and the access log (PARSEC-T-21.2). Every response carries `X-Request-Id`; the web app shows it as the
 * "Problem ID" when something fails, and the same id is on every log line and diagnostic event of that request.
 *
 * Levels: failures (5xx) are errors, 4xx and changes (anything but GET/HEAD) info, successful reads debug, so the
 * default level keeps what someone did without every poll of the live printer view.
 */
const log = logger("http");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const requestContext: MiddlewareHandler<any> = async (c, next) => {
  const requestId = acceptRequestId(c.req.header("x-request-id")) ?? newRequestId();
  c.set("requestId", requestId);
  const t0 = performance.now();
  // A call MCP makes into the app runs inside the outside request: it keeps that caller's address (PARSEC-T-34.1).
  const outer = obsContext();
  await withObsContext({ requestId, ip: outer?.ip, userAgent: outer?.userAgent }, async () => {
    try {
      await next();
    } finally {
      c.header("X-Request-Id", requestId);
      const path = redactPath(c.req.path);
      const status = c.res.status;
      const quiet = path === "/healthz" || path.startsWith("/assets/") || !/^\/(api|auth|files|mcp)\b/.test(path);
      if (!quiet || status >= 500) {
        const fields = { method: c.req.method, path, route: c.req.routePath, status, ms: Math.round(performance.now() - t0), userId: c.get("userId") as string | undefined };
        if (status >= 500) log.error(fields, `${c.req.method} ${path} ${status}`);
        else if (status >= 400 || !["GET", "HEAD"].includes(c.req.method)) log.info(fields, `${c.req.method} ${path} ${status}`);
        else log.debug(fields, `${c.req.method} ${path} ${status}`);
      }
    }
  });
};

/** After sign-in is known: put the user on the request's context, so logs and events inside carry it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const requestUser: MiddlewareHandler<any> = async (c, next) => {
  const ctx = obsContext();
  const userId = c.get("userId") as string | undefined;
  if (ctx && userId) ctx.userId = userId;
  await next();
};

/**
 * The answer to an error nobody planned for: logged with its stack, kept as an `api.5xx` event, and returned with the
 * request id so the person who hit it can quote it. `publicMessage` hides the error's own text where it shouldn't show.
 */
export function serverError(c: Context, e: unknown, component: string, publicMessage?: string) {
  const requestId = (c.get("requestId") as string | undefined) ?? obsContext()?.requestId;
  const message = e instanceof Error ? e.message : String(e);
  const path = redactPath(c.req.path);
  logger(component).error({ err: e, method: c.req.method, path }, `${component}: ${message}`);
  void diag(sql, "api.5xx", { level: "error", message, detail: { component, method: c.req.method, path, err: e } });
  return c.json({ error: publicMessage ?? message, requestId }, 500);
}
