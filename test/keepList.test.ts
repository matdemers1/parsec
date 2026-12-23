import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ROUTES } from "../src/auth/routes.ts";

/**
 * Everything the app can do stays reachable from a page (PARSEC-T-38.5). Each route in the table is either called
 * somewhere in web/src or listed below with why no page calls it, so a redesigned page can't quietly drop a feature.
 * It reads the source, not the running app: a route built from pieces needs its path written out in one string.
 */
const SHARE = "the drop-off page calls it through its own base, /api/share/<token>";
const API = "for API tokens and scripts; no page has ever called it";
const NOT_FROM_A_PAGE: Record<string, string> = {
  "GET /api/slicing": API,
  "POST /api/slicing/retry": API,
  "GET /api/public/stats": "for a status page or widget elsewhere",
  "GET /api/events": API,
  "GET /api/source-files": API,
  "POST /api/source-files": API,
  "GET /api/printers/:id/jobs": API,
  "GET /api/jobs/:id": "api() follows the address the server answers with",
  "POST /api/p/:slug/invites": "called as `${base}/invites`; the table lists it apart from the admin one",
  "POST /api/parts/:elem/pin": API,
  "POST /api/stock": "gone, answers 410",
  "POST /api/kits/:id/start": "pages send start and pause as one action",
  "POST /api/kits/:id/pause": "pages send start and pause as one action",
  "DELETE /api/printers/:id/relay": "pages change the connection instead",
  "PATCH /api/relays/:id": API,
  "GET /api/relay/files/:key": "relays only",
  "POST /api/relay/pair": "relays only",
  "GET /api/share/:token/uploads/:id": SHARE,
  "POST /api/share/:token/human": SHARE,
  "POST /api/share/:token/uploads": SHARE,
  "PUT /api/share/:token/uploads/:id": SHARE,
  "POST /api/share/:token/uploads/:id/complete": SHARE,
  "POST /api/share/:token/sends": SHARE,
};

const files: string[] = [];
const walk = (d: string) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    if (e.isDirectory()) walk(join(d, e.name));
    else if (/\.tsx?$/.test(e.name)) files.push(join(d, e.name));
  }
};
walk("web/src");

/** Every path-like string in the app, with `${…}` as `*`, and the methods used close by. */
const calls: { path: string; near: string }[] = [];
for (const f of files) {
  // Innermost ${…} first, over the whole file, so templates inside templates don't split the string they're in.
  let src = readFileSync(f, "utf8");
  for (let was = ""; was !== src; ) {
    was = src;
    src = src.replace(/\$\{[^{}]*\}/g, "*");
  }
  for (const m of src.matchAll(/`((?:[^`\\]|\\.)*)`|"((?:[^"\\\n]|\\.)*)"/g)) {
    const s = m[1] ?? m[2];
    if (!s.includes("/") || /\s/.test(s)) continue;
    const path = s
      .replace(/\?.*$/, "")
      .replace(/^\*(?=\/)/, "")
      .replace(/^\/api\/p\/\*/, "")
      .replace(/^\/api/, "")
      .replace(/^\/files(\/p\/\*)?/, "");
    calls.push({ path, near: src.slice(Math.max(0, m.index! - 250), m.index! + s.length + 350) });
  }
}

const esc = (s: string) => s.replace(/[.+?^$()|[\]\\]/g, "\\$&");
function matcher(route: string) {
  const parts = route
    .replace(/^\/(api|files)/, "")
    .split("/")
    .filter(Boolean)
    .map((p) => {
      const pick = /^:\w+\{(.+)\}$/.exec(p);
      if (pick) return `(?:\\*|${pick[1]})`;
      if (p.startsWith(":")) return "[^/]*\\*[^/]*";
      return esc(p);
    });
  return new RegExp(`^/${parts.join("/")}\\*?$`);
}

/** Routes no page calls. */
export function unreached() {
  return Object.keys(ROUTES).filter((k) => {
    const [method, route] = k.split(" ");
    if (!/^\/(api|files)\//.test(route)) return false;
    const re = matcher(route);
    return !calls.some((c) => re.test(c.path) && (method === "GET" || new RegExp(`["'\`]${method}["'\`]`).test(c.near)));
  });
}

describe("the keep list", () => {
  it("every route is used by a page, or says why not", () => {
    expect(unreached().filter((k) => !NOT_FROM_A_PAGE[k])).toEqual([]);
  });
  it("lists nothing that a page does use, or that's gone", () => {
    const un = new Set(unreached());
    expect(Object.keys(NOT_FROM_A_PAGE).filter((k) => !un.has(k))).toEqual([]);
  });
  const list = readFileSync("docs/ui-audit/keep-list.md", "utf8").split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| |"));
  it("docs/ui-audit/keep-list.md says where every one of them is", () => {
    const un = new Set(unreached());
    const used = Object.keys(ROUTES).filter((k) => /^\w+ \/(api|files)\//.test(k) && !un.has(k));
    const listed = list.map((l) => /^\| ✓ \| `(\w+ \/[^`]+)`/.exec(l)?.[1]).filter((k) => k !== undefined);
    expect(listed.toSorted()).toEqual(used.toSorted());
  });
  it("and the words of every control it names are still on that page", () => {
    const controls = list.map((l) => /`([^`]+)` \| `([^`]+\.tsx?)` \|$/.exec(l)).filter((m) => m !== null);
    expect(controls.length).toBeGreaterThan(20);
    expect(controls.filter(([, words, file]) => !readFileSync(`web/src/${file}`, "utf8").includes(words)).map((m) => m[0])).toEqual([]);
  });
});
