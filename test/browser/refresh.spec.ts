import { expect, test } from "@playwright/test";
import { newPage, opensAs, owner, settled } from "./helpers.ts";
import { everyPage } from "./pages.ts";

/**
 * Refreshing a page: its shape stands in for it until it's whole (components/Hold.tsx), so nothing jumps while the
 * answers come one by one, and what comes lands where the shape was.
 */
const LOOKS = { "a computer": { width: 1280, height: 900 }, "a phone": { width: 390, height: 844 } };
type Kept = Record<string, { h: number; b: number[][] }>;

/** Every shift of something you can see, and each time shapes are kept. */
const WATCH = `
  window.moved = []; window.sawShape = false;
  let shownAt = Infinity;
  const look = () => { const s = document.querySelector(".shape-in"); if (s) window.sawShape = true; shownAt = document.querySelector(".shape") ? Infinity : Math.min(shownAt, performance.now()); requestAnimationFrame(look); };
  requestAnimationFrame(look);
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (window.sawShape && e.startTime >= shownAt && e.value > 0.0005) window.moved.push(e.value.toFixed(4) + " " + e.sources.slice(0, 2).map((s) => (s.node?.outerHTML ?? s.node?.textContent ?? "gone").slice(0, 90) + " y " + Math.round(s.previousRect.y) + " to " + Math.round(s.currentRect.y)).join("; ")); }).observe({ type: "layout-shift", buffered: true });
  const set = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) { set.call(this, k, v); if (k === "parsec.shapes") window.kept = v; };`;

test.describe.configure({ mode: "parallel" });

for (const [look, viewport] of Object.entries(LOOKS))
  test(`nothing jumps on a refresh, on ${look}`, async ({ browser, baseURL }) => {
    test.setTimeout(240_000);
    const me = await owner(browser, baseURL!);
    const state = await me.storageState();
    const jobs = Object.entries((await everyPage(me)).inside);
    const wrong: string[] = [];
    const work = async () => {
      for (let j = jobs.shift(); j; j = jobs.shift()) {
        const [n, path] = j;
        const c = await browser.newContext({ baseURL, viewport, isMobile: look === "a phone", hasTouch: look === "a phone", storageState: state });
        await c.addInitScript(opensAs("dark"));
        await c.addInitScript(WATCH);
        const page = await newPage(c);
        const main = new URL(path, baseURL).pathname;
        const kept = async () => {
          await settled(page);
          await page.waitForFunction(`Object.keys(JSON.parse(window.kept ?? "{}")).some((k) => k.split("?")[0] === ${JSON.stringify(main)})`);
          return JSON.parse(await page.evaluate<string>("window.kept")) as Kept;
        };
        await page.goto(path);
        const before = await kept();
        // The answers now come one by one, each at its own time.
        let i = 0;
        await page.route("**/api/**", async (route) => {
          if (route.request().resourceType() !== "eventsource") await new Promise((ok) => setTimeout(ok, 20 + ((i++ * 67) % 250)));
          await route.continue().catch(() => {});
        });
        // On a machine so slow that the page stops waiting, one more go.
        let last: string[] = [];
        for (let go = 0; go < 3; go++) {
          await page.reload();
          const after = await kept();
          last = await page.evaluate<string[]>("window.moved");
          if (!(await page.evaluate<boolean>("window.sawShape"))) last.push("showed no shape");
          const [was, is] = [before, after].map((k) => Object.entries(k).find(([name]) => name.split("?")[0] === main)![1]);
          const cards = (s: typeof was) => s.b.filter((b) => b[5] === 0).map((b) => b.slice(0, 4).join(" ")).join(", ");
          if (Math.abs(was.h - is.h) > 2) last.push(`its shape is ${was.h} high, the page ${is.h}`);
          else if (cards(was) !== cards(is)) last.push(`cards at ${cards(was).slice(0, 150)}, now ${cards(is).slice(0, 150)}`);
          if (!last.length) break;
        }
        for (const w of new Set(last)) wrong.push(`${n}: ${w}`);
        await c.close();
      }
    };
    await Promise.all([work(), work(), work(), work()]);
    expect(wrong).toEqual([]);
  });
