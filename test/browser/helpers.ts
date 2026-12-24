import { readFileSync } from "node:fs";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { box } from "../helpers.ts";
import { writeStl } from "../../src/domain/stl.ts";

/** A window signed in as the demo's owner. */
export async function owner(browser: Browser, baseURL: string): Promise<BrowserContext> {
  const { email, password } = JSON.parse(readFileSync(process.env.BROWSER_ACCOUNT ?? "./tmp/browser/account.json", "utf8")) as { email: string; password: string };
  const context = await browser.newContext({ baseURL, permissions: ["clipboard-read", "clipboard-write"] });
  const r = await context.request.post("/api/auth/login", { data: { email, password }, headers: { origin: baseURL } });
  if (!r.ok()) throw new Error(`sign-in: ${r.status()} ${await r.text()}`);
  return context;
}

/** Cloudflare's widget, solved at once: the tests load nothing from outside. */
export const solveHumanCheck = (page: Page) =>
  page.route("https://challenges.cloudflare.com/**", (route) =>
    route.fulfill({ contentType: "text/javascript", body: `window.turnstile = { render: (el, o) => { setTimeout(() => o.callback("ok"), 50); return "1"; }, remove: () => {} };` }),
  );

/** What went wrong in a page: a test ends by checking there's nothing in it. */
export function problems(page: Page): string[] {
  const found: string[] = [];
  page.on("pageerror", (e) => found.push(e.message));
  return found;
}

/** A model file to send: a box of this size in mm. */
export const stl = (name: string, w: number, d: number, h: number) => ({ name, mimeType: "model/stl", buffer: Buffer.from(writeStl(box(w, d, h))) });

/** Have the stand-in printer report something (test/browser/server.ts). */
export async function printerSays(baseURL: string, id: number, report: Record<string, unknown>) {
  const at = new URL(baseURL);
  const r = await fetch(`http://127.0.0.1:${Number(at.port) + 1}/${id}`, { method: "POST", body: JSON.stringify(report) });
  if (!r.ok) throw new Error(`the stand-in printer: ${r.status}`);
}

/**
 * Before a page opens: its look, no check opening by itself over it, and no fetching the other pages ahead (lib/pages.ts
 * leaves that out on a connection that saves data), so what's loaded is this page's own.
 */
export const opensAs = (look: "dark" | "light") =>
  `localStorage.setItem("parsec-theme", "${look}"); localStorage.setItem("parsec.seenVersion", "0.0.1"); localStorage.setItem("parsec.checkin.later", JSON.stringify({ until: 9e15, ids: Array.from({ length: 5000 }, (_, i) => i) })); Object.defineProperty(navigator, "connection", { value: { saveData: true }, configurable: true });`;

/** Requests under way in each page: Playwright's own "networkidle" fires once, before a slow machine has drawn anything. */
const underWay = new WeakMap<Page, Set<unknown>>();
/** What went wrong while a page loaded, for the message when it isn't as it should be. */
const trouble = new WeakMap<Page, string[]>();

/** A page that settled() can wait for. Live updates never end, so they don't count. */
export async function newPage(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  const now = new Set<unknown>();
  underWay.set(page, now);
  page.on("request", (r) => void (r.resourceType() !== "eventsource" && now.add(r)));
  page.on("requestfinished", (r) => void now.delete(r));
  const bad: string[] = [];
  trouble.set(page, bad);
  page.on("requestfailed", (r) => {
    now.delete(r);
    if (r.resourceType() === "image") bad.push(`${new URL(r.url()).pathname} failed: ${r.failure()?.errorText}`);
  });
  page.on("response", (r) => {
    if (r.request().resourceType() === "image" && r.status() >= 400) bad.push(`${new URL(r.url()).pathname}: ${r.status()}`);
  });
  return page;
}

/**
 * Everything on the page is there, however slow the machine: nothing loading, no placeholders, every picture in (the ones
 * further down too), and the page the same several looks in a row. False if that took over 45 seconds.
 */
export async function settled(page: Page): Promise<boolean> {
  const now = underWay.get(page)!;
  const until = Date.now() + 45_000;
  let was = "", same = 0;
  while (Date.now() < until) {
    const is = await page.evaluate<string>(`(() => {
      for (const m of document.images) {
        if (m.loading !== "eager") m.loading = "eager";
        // Else Chrome paints the page first and a loaded picture a moment later.
        if (m.decoding !== "sync") m.decoding = "sync";
      }
      const busy = !document.getElementById("root")?.childElementCount || document.fonts.status !== "loaded" || document.querySelector(".wait, .shape, .animate-pulse, .animate-spin") || [...document.images].some((m) => !m.complete);
      return busy ? "" : document.body.innerHTML.length + " " + document.documentElement.scrollHeight + " " + document.images.length;
    })()`);
    same = is && is === was && now.size === 0 ? same + 1 : 0;
    was = is;
    if (same === 4) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

/** Pictures that have a place on the page but nothing in it, and what failed on the way: empty when all is well. */
export async function missingPictures(page: Page): Promise<string[]> {
  const empty = await page.evaluate<string[]>(`[...document.images].filter((m) => m.getClientRects().length && !m.naturalWidth).map((m) => new URL(m.src).pathname + " is empty" + (m.complete ? "" : ", still loading"))`);
  return [...empty, ...(trouble.get(page) ?? [])];
}
