import { mkdirSync } from "node:fs";
import { chromium, type BrowserContext } from "@playwright/test";
import { owner } from "./helpers.ts";

/**
 * Every page as a picture, on the frozen demo data: dark and light at 1280 wide, and dark on a phone. scripts/pictures.mjs
 * runs it for two versions and compares them. `npx tsx test/browser/pictures.ts <folder>`, with server.ts running.
 */
const out = process.argv[2] ?? "tmp/pictures/now";
const base = process.env.BASE ?? "http://localhost:8899";
const at = new Date(process.env.FROZEN ?? Date.now());
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: process.env.CI ? undefined : "chrome" });
const me = await owner(browser, base);
const state = await me.storageState();
const projects = (await (await me.request.get("/api/projects")).json()) as { slug: string; name: string }[] | { projects: { slug: string; name: string }[] };
const desk = (Array.isArray(projects) ? projects : projects.projects).find((p) => /^Desk/.test(p.name));
if (!desk) throw new Error("the demo's desk project is gone: pick another one here");
const P = `/p/${desk.slug}`;
const PAGES: Record<string, string> = {
  today: "/",
  projects: "/projects",
  "project-new": "/projects/new",
  project: P,
  "project-plates": `${P}/queues`,
  "project-pieces": `${P}/parts`,
  "project-filament": `${P}/stock`,
  "project-steps": `${P}/steps`,
  "project-activity": `${P}/log`,
  "project-settings": `${P}/settings`,
  "project-add-files": `${P}/import`,
  printers: "/printers",
  "printers-schedule": "/printers?view=schedule",
  printer: "/printers/x1c",
  "printer-setup": "/printers/x1c?tab=setup",
  "printer-new": "/printers/new",
  filament: "/filament",
  "filament-buy": "/filament/buy",
  library: "/library",
  stats: "/stats",
  dropoffs: "/dropoffs",
  settings: "/account",
  "settings-messages": "/account/messages",
  "settings-hours": "/account/hours",
  "settings-connections": "/account/connections",
  "settings-sign-in": "/account/security",
  changes: "/changes",
  "admin-todo": "/admin",
  "admin-people": "/admin/people",
  "admin-access": "/admin/access",
  "admin-activity": "/admin/activity",
  "admin-sign-ins": "/admin/signins",
  "admin-rules": "/admin/rules",
  "admin-server": "/admin/server",
  "admin-reports": "/admin/reports",
};
const OUT: Record<string, string> = { "sign-in": "/signin", "sign-up": "/signup", public: P };
const LOOKS = { dark: { width: 1280, height: 900 }, light: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } } as const;

const jobs = Object.keys(LOOKS).flatMap((look) => [...Object.entries(PAGES).map(([n, path]) => ({ look, n, path, inside: true })), ...Object.entries(OUT).map(([n, path]) => ({ look, n, path, inside: false }))]) as { look: keyof typeof LOOKS; n: string; path: string; inside: boolean }[];
// A browser of its own for each page, so what one page remembers can't change another.
const contextFor = async (look: keyof typeof LOOKS, inside: boolean): Promise<BrowserContext> => {
  const c = await browser.newContext({ baseURL: base, viewport: LOOKS[look], isMobile: look === "phone", hasTouch: look === "phone", timezoneId: "UTC", locale: "en-US", reducedMotion: "reduce", ...(inside ? { storageState: state } : {}) });
  await c.clock.setFixedTime(at);
  // The check that opens by itself would cover every page.
  await c.addInitScript(`localStorage.setItem("parsec-theme", "${look === "light" ? "light" : "dark"}"); localStorage.setItem("parsec.seenVersion", "0.0.1"); localStorage.setItem("parsec.checkin.later", JSON.stringify({ until: 9e15, ids: Array.from({ length: 5000 }, (_, i) => i) }));`);
  // What changes by itself: how long the server has run, tokens' first letters, how long a request took.
  await c.route("**/api/admin/health", async (route) => {
    const r = await route.fetch();
    const body = (await r.json()) as { upSince: string; checks: unknown[] };
    await route.fulfill({ json: { ...body, upSince: at.toISOString(), checks: body.checks.slice(0, 0) } });
  });
  await c.route("**/api/admin/storage", (route) => route.fulfill({ json: { room: [{ id: "database", bytes: 2e7 }, { id: "projects", bytes: 1e7 }], biggest: [], measuredAt: at.toISOString(), printerDays: 0, tables: [], walBytes: null, raw: [] } }));
  // The human check's box comes from Cloudflare and spins.
  await c.route("https://challenges.cloudflare.com/**", (route) => route.abort());
  // No camera service here: its errors would fill Reports in whatever order they came.
  await c.route("**/api/diag/client", (route) => route.fulfill({ status: 204 }));
  return c;
};
const slow: string[] = [], lost: string[] = [];
await Promise.all(
  Array.from({ length: 5 }, async () => {
    for (let j = jobs.shift(); j; j = jobs.shift()) {
      const context = await contextFor(j.look, j.inside);
      const page = await context.newPage();
      await page.goto(j.path);
      await page.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => slow.push(`${j!.n} ${j!.look}`));
      await page.evaluate("document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 150)))");
      // Random every run: the start of each API token.
      await page.evaluate(`{ const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (w.nextNode()) w.currentNode.data = w.currentNode.data.replace(/pst_[\\w-]+/, "pst_0000"); }`);
      if (await page.getByText("There's nothing here", { exact: true }).count()) lost.push(`${j.n} (${j.path})`);
      await page.screenshot({ path: `${out}/${j.n}.${j.look}.png`, fullPage: true, animations: "disabled", caret: "hide" });
      await context.close();
    }
  }),
);
await browser.close();
if (slow.length) console.log(`never went quiet: ${slow.join(", ")}`);
if (lost.length) console.error(`not found: ${lost.join(", ")}`);
process.exit(lost.length ? 1 : 0);
