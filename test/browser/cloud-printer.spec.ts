import { expect, test, type Page } from "@playwright/test";
import { opensAs, owner, problems } from "./helpers.ts";

/** A printer watched through Bambu's cloud: a page to read, with nothing on it that can't be used. */

type Tray = { slot: number; empty: boolean; type: string | null; brand: string | null; colour: string | null; remain: number | null; active: boolean };
type Live = { code: string; connection: string; telemetry: { job: { name: string }; ams: { units: { trays: Tray[] }[] } } | null };

/** The demo's X1C, as if it came through the cloud, with a black PLA and a black PETG in it. */
async function throughCloud(page: Page) {
  await page.route("**/api/printers/live/stream", (route) => route.abort());
  await page.route("**/api/printers/live", async (route) => {
    const all = (await (await route.fetch()).json()) as Live[];
    const x = all.find((p) => p.code === "x1c")!;
    x.connection = "cloud";
    const [white, black, gray, blue] = x.telemetry!.ams.units[0].trays;
    Object.assign(white, { empty: true, type: null, brand: null, colour: null, remain: null });
    Object.assign(black, { type: "PLA", brand: "PLA Basic", colour: "#000000" });
    Object.assign(gray, { type: "PETG", brand: "PETG HF", colour: "#000000" });
    Object.assign(blue, { type: "PETG", brand: null, colour: "#0056B8", remain: null });
    await route.fulfill({ json: all });
  });
}
/** Pictures to look at while working on this: SHOTS=folder. */
const shot = async (page: Page, name: string) => {
  if (!process.env.SHOTS) return;
  for (const [look, width] of [["dark", 1440], ["light", 1440], ["dark", 1100], ["dark", 390]] as const) {
    await page.evaluate(`document.documentElement.dataset.theme = "${look}"; document.documentElement.classList.toggle("dark", ${look === "dark"})`);
    await page.setViewportSize({ width, height: 1000 });
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${process.env.SHOTS}/${name}-${look}-${width}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
};

test("a cloud printer's page is to read, and says what plastic is in each slot", async ({ browser, baseURL }) => {
  const context = await owner(browser, baseURL!);
  await context.addInitScript(opensAs("dark"));
  const page = await context.newPage();
  const wrong = problems(page);
  await throughCloud(page);
  // An old link to its controls lands on the page there is.
  await page.goto("/printers/x1c?tab=controls");
  const main = page.getByRole("main");
  await expect(main.getByRole("region", { name: "View only" })).toBeVisible();
  await expect(main.getByRole("tab", { name: "Controls" }).or(main.getByRole("link", { name: "Controls" })).or(main.getByRole("button", { name: "Controls" }))).toHaveCount(0);
  await expect(main.getByRole("button", { name: /^(Pause|Stop|Light on|Light off|Resume)$/ })).toHaveCount(0);
  await expect(main.getByText(/No camera/)).toHaveCount(0);
  await expect(main.getByRole("region", { name: "What it reports" })).toContainText("Nozzle");

  // Two blacks, told apart; a spool without a Bambu tag says the type set at the printer.
  await expect(main.getByText("Bambu PLA Basic", { exact: true })).toBeVisible();
  await expect(main.getByText("Bambu PETG HF", { exact: true })).toBeVisible();
  await expect(main.getByText("PETG", { exact: true })).toBeVisible();
  await shot(page, "cloud");

  await page.goto("/printers");
  await expect(main.getByRole("region", { name: "Workshop X1C" }).or(main).getByText("Bambu PETG HF", { exact: true }).first()).toBeVisible();
  await shot(page, "printers");
  await page.goto("/filament/printers");
  await shot(page, "filament");
  expect(wrong).toEqual([]);
  await context.close();
});

test("a printer on your network keeps its controls", async ({ browser, baseURL }) => {
  const context = await owner(browser, baseURL!);
  await context.addInitScript(opensAs("dark"));
  const page = await context.newPage();
  await page.goto("/printers/x1c");
  await expect(page.getByRole("main").getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "View only" })).toHaveCount(0);
  await shot(page, "lan");
  await context.close();
});
