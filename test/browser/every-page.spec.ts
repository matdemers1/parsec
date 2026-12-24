import { createRequire } from "node:module";
import { expect, test } from "@playwright/test";
import { missingPictures, newPage, opensAs, owner, settled } from "./helpers.ts";
import { everyPage } from "./pages.ts";

/**
 * What must hold on every page, dark, light and on a phone (PARSEC-T-33.4, T-33.5, T-33.6): axe finds nothing serious, it
 * loads within the budget, it isn't wider than the screen, and it shows no internal names.
 */
const LOOKS = { dark: { width: 1280, height: 900 }, light: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } };
/** Compressed, on a first visit with nothing saved: all the scripts and styles one page asks for. */
const BUDGET_KB = 300;
const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
/** Never for people: a task or migration number, an action's key, a variable from the server's settings, a missing value. */
const INTERNAL = /PARSEC-[A-Z]+-\d|\bT-\d+\.\d|\b[a-z]+_[a-z_]+\b|\bundefined\b|\bNaN\b|\[object |\bnull\b/;

test.describe.configure({ mode: "parallel" });

interface Found { id: string; impact: string; nodes: string[] }

for (const [look, viewport] of Object.entries(LOOKS))
  test(`every page, ${look}`, async ({ browser, baseURL }) => {
    test.setTimeout(240_000);
    const me = await owner(browser, baseURL!);
    const state = await me.storageState();
    const { inside, outside } = await everyPage(me);
    const jobs = [...Object.entries(inside).map(([n, path]) => ({ n, path, state })), ...Object.entries(outside).map(([n, path]) => ({ n, path, state: undefined }))];
    const wrong: string[] = [];
    let most = 0;
    const work = async () => {
      for (let j = jobs.shift(); j; j = jobs.shift()) {
        const { n } = j;
        const c = await browser.newContext({ baseURL, viewport, isMobile: look === "phone", hasTouch: look === "phone", bypassCSP: true, reducedMotion: "reduce", ...(j.state ? { storageState: j.state } : {}) });
        await c.addInitScript(opensAs(look === "light" ? "light" : "dark"));
        await c.route("https://challenges.cloudflare.com/**", (route) => route.abort());
        const page = await newPage(c);
        page.on("pageerror", (e) => wrong.push(`${n}: ${e.message}`));
        await page.goto(j.path);
        if (!(await settled(page))) wrong.push(`${n}: never finished loading`);
        for (const m of new Set(await missingPictures(page))) wrong.push(`${n}: ${m}`);
        const kb = await page.evaluate<number>(`performance.getEntriesByType("resource").filter((r) => /\\.(js|css)$/.test(new URL(r.name).pathname)).reduce((n, r) => n + r.encodedBodySize, 0) / 1024`);
        most = Math.max(most, kb);
        if (kb > BUDGET_KB) wrong.push(`${n}: ${Math.round(kb)} KB of scripts and styles, the budget is ${BUDGET_KB}`);
        const over = await page.evaluate<number>(`document.documentElement.scrollWidth - innerWidth`);
        if (over > 1) wrong.push(`${n}: ${over}px wider than the screen`);
        // The start of an API token is random, and now and then reads like one of these.
        const text = (await page.locator("body").innerText()).replace(/pst_[\w-]+/g, "");
        const line = text.split("\n").find((l) => INTERNAL.test(l));
        if (line) wrong.push(`${n}: internal wording: ${line.slice(0, 120)}`);
        await page.addScriptTag({ path: AXE });
        const found = await page.evaluate<Found[]>(`axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa"], resultTypes: ["violations"] }).then((r) => r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((x) => x.html.slice(0, 120)) })))`);
        for (const v of found) if (v.impact === "serious" || v.impact === "critical") wrong.push(`${n}: ${v.id} on ${v.nodes.length}, first ${v.nodes[0]}`);
        await c.close();
      }
    };
    await Promise.all([work(), work(), work()]);
    console.log(`${look}: the heaviest page is ${Math.round(most)} KB`);
    expect(wrong).toEqual([]);
  });
