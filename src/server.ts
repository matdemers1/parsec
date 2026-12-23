import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { compress } from "hono/compress";
import { serveStatic } from "@hono/node-server/serve-static";
import { secureHeaders } from "hono/secure-headers";
import { sql } from "./db/index.ts";
import type { OidcClient } from "./auth/oidc.ts";
import { apiRoutes, fileRoutes } from "./routes/api.ts";
import { attachAuth, authRoutes, oidcRoutes, sameOrigin, tokenGuard, type Env } from "./routes/auth.ts";
import { adminRoutes } from "./routes/admin.ts";
import { guard } from "./auth/guard.ts";
import { publicHead } from "./domain/publicPage.ts";
import { startAdminAlerts } from "./domain/adminAlerts.ts";
import { config } from "./config.ts";
import { mcpRoutes } from "./routes/mcp.ts";
import { shareRoutes } from "./routes/share.ts";
import { diagRoutes } from "./routes/diag.ts";
import { bambuRoutes } from "./routes/bambu.ts";
import { relayRoutes } from "./routes/relay.ts";
import { requestContext, requestUser, serverError } from "./obs/http.ts";
import { VERSION } from "./version.ts";
import { brandIndex, brandManifest, logoBytes, logoType } from "./brand.ts";
import { capabilities, edition, HOSTED_PRINTERS } from "./edition.ts";
import { BRAND } from "./brand.ts";

let alerting = false;

export function createApp(oidc: () => OidcClient | null) {
  const app = new Hono<Env>();
  if (!alerting) {
    alerting = true;
    startAdminAlerts({ sql, secretKey: config.secretKey, baseUrl: config.baseUrl });
  }
  // Request ids, the access log and the request's log context (PARSEC-T-21.2): first, so everything below has them.
  app.use("*", requestContext);
  app.onError((e, c) => serverError(c, e, "app", `something went wrong on ${BRAND.name}'s side`));
  // Two policies, picked per request so a test can switch the edition: hosted Parsec never signs in to Bambu, so its
  // policy leaves out GeeTest (PARSEC-T-24.1).
  const headers = { self: securityHeaders(true), hosted: securityHeaders(false) };
  app.use("*", (c, next) => headers[edition()](c, next));
  app.get("/healthz", async (c) => {
    await sql`select 1`;
    return c.json({ ok: true, version: VERSION, edition: edition() });
  });
  app.use("*", sameOrigin);
  app.use("*", attachAuth);
  app.use("*", requestUser);
  app.use("*", tokenGuard);
  // What each route needs, maintenance mode, and the audit log (src/auth/routes.ts): after sign-in, before the routes.
  app.use("*", guard);
  app.route("/api/auth", authRoutes(oidc));
  app.route("/auth/oidc", oidcRoutes(oidc));
  app.route("/api/share", shareRoutes());
  app.route("/api/admin", adminRoutes());
  app.route("/api/diag", diagRoutes());
  // Hosted Parsec never signs in to Bambu (PARSEC-T-23.1): the whole of /api/bambu is off.
  const noBambu: MiddlewareHandler = async (c, next) =>
    capabilities().bambuCloud ? next() : c.json({ error: `Bambu account sign-in is off here. ${HOSTED_PRINTERS}` }, 404);
  app.use("/api/bambu", noBambu);
  app.use("/api/bambu/*", noBambu);
  app.route("/api/bambu", bambuRoutes());
  // What relays call, with their own secret rather than a session (PARSEC-T-23.4).
  app.route("/api/relay", relayRoutes());
  app.route("/api", apiRoutes());
  app.route("/files", fileRoutes());
  app.route("/mcp", mcpRoutes((req) => app.fetch(req)));

  // The SPA, from dist/web in production.
  const webDir = [join(dirname(fileURLToPath(import.meta.url)), "web"), join(process.cwd(), "dist", "web")].find((d) => existsSync(join(d, "index.html")));
  // The brand's icon (PARSEC-T-24.4), whether or not the web app is built.
  app.get("/brand/logo", (c) => {
    const bytes = logoBytes();
    return bytes ? new Response(new Uint8Array(bytes), { headers: { "Content-Type": logoType(), "Cache-Control": "public, max-age=3600" } }) : c.json({ error: "not found" }, 404);
  });
  if (webDir) {
    // The page and the manifest carry the brand, so they're served here, not as static files.
    const raw = readFileSync(join(webDir, "index.html"), "utf8");
    const rawManifest = existsSync(join(webDir, "manifest.webmanifest")) ? readFileSync(join(webDir, "manifest.webmanifest"), "utf8") : null;
    const page = (c: Context) => c.html(brandIndex(raw));
    app.get("/", page);
    app.get("/index.html", page);
    if (rawManifest) app.get("/manifest.webmanifest", (c) => c.body(brandManifest(rawManifest), 200, { "Content-Type": "application/manifest+json", "Cache-Control": "no-cache" }));
    // Only the app's own files: API answers can hold secrets next to what someone typed, which compression can leak.
    app.use("/assets/*", compress());
    app.use("/assets/*", serveStatic({ root: webDir, onFound: (_p, c) => c.header("Cache-Control", "public, max-age=31536000, immutable") }));
    app.use("*", serveStatic({ root: webDir }));
    // A public project's link says how it's going in the preview a chat shows (PARSEC-T-45.2).
    app.get("/p/:slug", async (c) => {
      const html = brandIndex(raw);
      return c.html(await publicHead(sql, html, c.req.param("slug"), config.baseUrl).catch(() => html));
    });
    app.get("*", (c) => (c.req.path.startsWith("/api/") || c.req.path.startsWith("/files/") ? c.json({ error: "not found" }, 404) : page(c)));
  }
  return app;
}

/** The Content-Security-Policy and other security headers; `bambu` adds what Bambu's robot check needs. */
function securityHeaders(bambu: boolean): MiddlewareHandler {
  // GeeTest draws Bambu's robot check for signing in to Bambu (PARSEC-T-21.8). It fetches its challenge over JSONP
  // (<script> to gcaptcha4.geetest.com / .geevisit.com / .gsensebot.com), so those are in script-src too; without them
  // GeeTest falls back to an offline dummy pass that Bambu rejects.
  const geetest = bambu ? ["https://*.geetest.com", "https://*.geevisit.com", "https://*.gsensebot.com"] : [];
  return secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      // Camera snapshots are fetched (to read when they were taken) and shown from an object URL.
      imgSrc: ["'self'", "data:", "blob:", ...(bambu ? ["https://*.geetest.com"] : [])],
      styleSrc: ["'self'", "'unsafe-inline'", ...(bambu ? ["https://*.geetest.com"] : [])],
      fontSrc: ["'self'"],
      // WebAssembly compiles for the barcode reader on iPhone/iPad Safari (PARSEC-T-14.2); JavaScript eval stays off.
      // Cloudflare Turnstile on the sign-up and drop-off forms (PARSEC-P-18): its script, and the iframe it draws.
      scriptSrc: ["'self'", "'wasm-unsafe-eval'", "https://challenges.cloudflare.com", ...geetest],
      frameSrc: ["https://challenges.cloudflare.com"],
      connectSrc: ["'self'", ...(bambu ? ["https://static.geetest.com"] : []), ...geetest],
      // The camera's live view plays from a MediaSource object URL (PARSEC-T-17.3).
      mediaSrc: ["'self'", "blob:"],
      frameAncestors: ["'none'"],
      objectSrc: ["'self'"],
    },
    crossOriginResourcePolicy: "same-origin",
  });
}
