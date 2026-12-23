import { describe, expect, it } from "vitest";
import { createApp } from "../src/server.ts";
import { ROUTES, routeKey } from "../src/auth/routes.ts";
import { AUDIT_ACTIONS } from "../src/shared/auditActions.ts";
import { isPermission } from "../src/shared/access.ts";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** PARSEC-T-34.1, T-35.1: every route says what it needs and what it logs. */

const app = createApp(() => null);
const routes = [...new Set(app.routes.filter((r) => r.method !== "ALL").map((r) => routeKey(r.method, r.path)))];

describe("the route table", () => {
  it("names every route the app has", () => {
    const missing = routes.filter((k) => !ROUTES[k]);
    expect(missing).toEqual([]);
  });

  it("lists no route the app doesn't have, beyond the web app's own pages", () => {
    // The page routes only exist once the web app is built.
    const pages = new Set(["GET /", "GET /*", "GET /index.html", "GET /manifest.webmanifest", "GET /p/:slug"]);
    const stale = Object.keys(ROUTES).filter((k) => !routes.includes(k) && !pages.has(k));
    expect(stale).toEqual([]);
  });

  it("every route that changes something logs it, or says why it doesn't", () => {
    const silent = routes.filter((k) => !k.startsWith("GET ") && !ROUTES[k]?.log && !ROUTES[k]?.quiet);
    expect(silent).toEqual([]);
  });

  it("every need is a permission, signed-in or anyone, and every action has words", () => {
    for (const [k, r] of Object.entries(ROUTES)) {
      expect(r.need === "anyone" || r.need === "signed-in" || isPermission(r.need), k).toBe(true);
      if (r.log) expect(AUDIT_ACTIONS[r.log], `${k} logs ${r.log}`).toBeDefined();
    }
  });

  it("every action the code writes itself has words too", () => {
    const files: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(d, e.name));
        else if (e.name.endsWith(".ts")) files.push(join(d, e.name));
      }
    };
    walk("src");
    const used = new Set<string>();
    for (const f of files) for (const m of readFileSync(f, "utf8").matchAll(/action: "([a-z_]+\.[a-z_]+)"/g)) used.add(m[1]);
    for (const m of readFileSync("src/routes/auth.ts", "utf8").matchAll(/action: (?:[a-z]+ \? )?"([a-z_]+\.[a-z_]+)"(?: : "([a-z_]+\.[a-z_]+)")?/g)) [m[1], m[2]].filter(Boolean).forEach((a) => used.add(a));
    expect([...used].filter((a) => !AUDIT_ACTIONS[a]).sort()).toEqual([]);
  });
});
