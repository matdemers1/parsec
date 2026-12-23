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
