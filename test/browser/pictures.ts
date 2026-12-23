import { mkdirSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { chromium, type BrowserContext } from "@playwright/test";
import { missingPictures, newPage, opensAs, owner, settled } from "./helpers.ts";
import { everyPage } from "./pages.ts";

/**
 * Every page as a picture, on the frozen demo data: dark and light at 1280 wide, and dark on a phone. scripts/pictures.mjs
 * runs it for two versions and compares them. `npx tsx test/browser/pictures.ts <folder>`, with server.ts running.
 */
const out = process.argv[2] ?? "tmp/pictures/now";
const base = process.env.BASE ?? "http://localhost:8899";
const at = new Date(process.env.FROZEN ?? Date.now());
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: process.env.CI ? undefined : "chrome", args: ["--disable-checker-imaging"] });
const me = await owner(browser, base);
const state = await me.storageState();
const { inside: PAGES, outside: OUT } = await everyPage(me);
const LOOKS = { dark: { width: 1280, height: 900 }, light: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } } as const;

const jobs = Object.keys(LOOKS).flatMap((look) => [...Object.entries(PAGES).map(([n, path]) => ({ look, n, path, inside: true })), ...Object.entries(OUT).map(([n, path]) => ({ look, n, path, inside: false }))]) as { look: keyof typeof LOOKS; n: string; path: string; inside: boolean }[];
// A browser of its own for each page, so what one page remembers can't change another.
const contextFor = async (look: keyof typeof LOOKS, inside: boolean): Promise<BrowserContext> => {
  const c = await browser.newContext({ baseURL: base, viewport: LOOKS[look], isMobile: look === "phone", hasTouch: look === "phone", timezoneId: "UTC", locale: "en-US", reducedMotion: "reduce", ...(inside ? { storageState: state } : {}) });
  await c.clock.setFixedTime(at);
  await c.addInitScript(opensAs(look === "light" ? "light" : "dark"));
  // What changes by itself: how long the server has run and how it's doing (this
  // machine's disk, today's database size), tokens' first letters, how long a request took.
  await c.route("**/api/admin/health", async (route) => {
    const r = await route.fetch();
    const body = (await r.json()) as { upSince: string; checks: unknown[]; dbSizes: { day: string }[] };
    await route.fulfill({ json: { ...body, upSince: at.toISOString(), level: "warn", checks: [], dbSizes: body.dbSizes.slice(0, -1) } });
  });
  await c.route("**/api/admin/storage", (route) => route.fulfill({ json: { room: [{ id: "database", bytes: 2e7 }, { id: "projects", bytes: 1e7 }], biggest: [], measuredAt: at.toISOString(), printerDays: 0, tables: [], walBytes: null, raw: [] } }));
  // The human check's box comes from Cloudflare and spins.
  await c.route("https://challenges.cloudflare.com/**", (route) => route.abort());
  // No camera service here: its errors would fill Reports in whatever order they came.
  await c.route("**/api/diag/client", (route) => route.fulfill({ status: 204 }));
  return c;
};
/** The same picture, as scripts/pictures.mjs counts it: edges come out a shade different now and then. */
const same = async (a: Buffer, b: Buffer) => {
  const [x, y] = await Promise.all([a, b].map((f) => sharp(f).ensureAlpha().raw().toBuffer()));
  if (x.length !== y.length) return false;
  let n = 0;
  for (let i = 0; i < x.length && n < 40; i += 4) if ([0, 1, 2, 3].some((k) => Math.abs(x[i + k] - y[i + k]) > 12)) n++;
  return n < 40;
};
const slow: string[] = [], lost: string[] = [], empty: string[] = [];
await Promise.all(
  Array.from({ length: 5 }, async () => {
    for (let j = jobs.shift(); j; j = jobs.shift()) {
      const context = await contextFor(j.look, j.inside);
      const page = await newPage(context);
      await page.goto(j.path);
      // The window as tall as the page. For a picture of more than fits (fullPage), Chrome makes the window 1 by 1 for a
      // moment: the page builds its narrow layout, then this one again, and the picture may be taken in between.
      for (let i = 0; i < 4 && (await settled(page)); i++) {
        const tall = await page.evaluate<number>("document.documentElement.scrollHeight");
        if (tall <= page.viewportSize()!.height) break;
        await page.setViewportSize({ width: LOOKS[j.look].width, height: tall });
      }
      if (!(await settled(page))) slow.push(`${j.n} ${j.look}`);
      const gone = await missingPictures(page);
      if (gone.length) empty.push(`${j.n} ${j.look}: ${[...new Set(gone)].join("; ")}`);
      // Random every run: the start of each API token.
      await page.evaluate(`{ const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (w.nextNode()) w.currentNode.data = w.currentNode.data.replace(/pst_[\\w-]+/, "pst_0000"); }`);
      if (await page.getByText("There's nothing here", { exact: true }).count()) lost.push(`${j.n} (${j.path})`);
      else {
        // The same twice in a row: what's still being painted isn't a change.
        const take = () => page.screenshot({ animations: "disabled", caret: "hide" });
        let shot = await take(), steady = false;
        for (let i = 0; i < 8 && !steady; i++) {
          const next = await take();
          steady = next.equals(shot) || (await same(next, shot));
          shot = next;
        }
        if (!steady) slow.push(`${j.n} ${j.look} (never the same twice)`);
        writeFileSync(`${out}/${j.n}.${j.look}.png`, shot);
      }
      await context.close();
    }
  }),
);
await browser.close();
if (slow.length) console.error(`never finished loading: ${slow.join(", ")}`);
if (empty.length) console.error(`pictures missing:\n  ${empty.join("\n  ")}`);
if (lost.length) console.error(`not found: ${lost.join(", ")}`);
process.exit(slow.length || (lost.length && !process.env.MAY_BE_MISSING) ? 1 : 0);
