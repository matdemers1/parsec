import { expect, test, type Page } from "@playwright/test";
import { owner, problems } from "./helpers.ts";

/** Saying you're away, and taking a printer out until it's back: what its plates do is asked, and both can be undone. */

type Sched = { away: unknown[]; printers: { id: number; ref: string; name: string; access: string; slots: { start: string; waits?: boolean }[]; blocks: { to: string | null; moved: boolean }[] }[] };
const plan = async (page: Page) => (await (await page.request.get("/api/schedule?days=14&waiting=1")).json()) as Sched;
/** Pictures to look at while working on this: SHOTS=folder. */
const shot = async (page: Page, name: string) => {
  if (!process.env.SHOTS) return;
  for (const [look, width] of [["dark", 1440], ["light", 1440], ["dark", 390]] as const) {
    await page.emulateMedia({ colorScheme: look });
    await page.evaluate(`document.documentElement.dataset.theme = "${look}"; document.documentElement.classList.toggle("dark", ${look === "dark"})`);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await page.waitForTimeout(500);
    await page.mouse.wheel(0, -3000);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${process.env.SHOTS}/${name}-${look}-${width}.png` });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
};
const open = async (browser: Parameters<typeof owner>[0], baseURL: string) => {
  const context = await owner(browser, baseURL);
  await context.addInitScript(() => localStorage.setItem("parsec.checkin.later", JSON.stringify({ until: 9e15, ids: Array.from({ length: 5000 }, (_, i) => i) })));
  const page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 1000 });
  return { page, wrong: problems(page) };
};

test("a time away is on the schedule, nothing starts in it, and it can be taken back", async ({ browser, baseURL }) => {
  const { page, wrong } = await open(browser, baseURL!);
  await page.goto("/printers?view=schedule");
  const card = page.getByRole("region", { name: "Time away" });
  await card.getByRole("button", { name: "I'm away" }).click();
  const dialog = page.getByRole("dialog");
  const [from, to] = await Promise.all(["I leave", "I'm back"].map(async (l) => new Date(await dialog.getByLabel(l).inputValue()).getTime()));
  await dialog.getByLabel("Note").fill("Visiting a friend");
  await shot(page, "away-dialog");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(card.getByText("Visiting a friend")).toBeVisible();
  const p = await plan(page);
  expect(p.away).toHaveLength(1);
  for (const s of p.printers.filter((x) => x.access === "owner").flatMap((x) => x.slots)) expect(Date.parse(s.start) >= from && Date.parse(s.start) < to).toBe(false);
  await expect(page.getByText(/^You leave at/).first()).toBeVisible();
  await shot(page, "away-schedule");
  await page.goto("/");
  await expect(page.getByRole("link", { name: /You leave/ })).toBeVisible();
  await shot(page, "away-today");
  await page.goto("/printers?view=schedule");
  await card.getByRole("button", { name: /^Remove/ }).click();
  await expect(card.getByText("Visiting a friend")).toBeHidden();
  expect((await plan(page)).away).toEqual([]);
  expect(wrong).toEqual([]);
});

test("a printer goes out until it's back, its plates move when you say so, and it gets some again after", async ({ browser, baseURL }) => {
  const { page, wrong } = await open(browser, baseURL!);
  const before = (await plan(page)).printers.filter((p) => p.access === "owner");
  const it = [...before].sort((a, b) => b.slots.length - a.slots.length)[0];
  await page.goto("/printers?view=schedule");
  await page.getByRole("region", { name: "Maintenance" }).getByRole("button", { name: /Another time|Block out a time/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(it.name).check();
  const now = new Date(Date.now() - 60_000);
  await dialog.getByLabel("From").fill(new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16));
  await dialog.getByLabel("Until I say it's back").check();
  await dialog.getByLabel("Note").fill("At the repair shop");
  const go = dialog.getByRole("button", { name: "Take it out" });
  // It never guesses what the plates should do.
  await expect(go).toBeDisabled();
  await shot(page, "down-dialog");
  await dialog.getByRole("radio", { name: /^Move them/ }).click();
  await go.click();
  await expect(dialog).toBeHidden({ timeout: 40_000 });
  const out = (await plan(page)).printers.find((p) => p.id === it.id)!;
  expect(out.slots).toEqual([]);
  expect(out.blocks[0]).toMatchObject({ to: null, moved: true });
  await expect(page.getByRole("heading", { name: `${it.name} is down for maintenance` })).toBeVisible();
  await shot(page, "down-schedule");
  await page.goto("/printers");
  await shot(page, "down-printers");
  await page.goto(`/printers/${it.ref}`);
  await shot(page, "down-printer");
  await page.goto("/printers?view=schedule");
  await page.getByRole("region", { name: "Maintenance" }).getByRole("button", { name: "It's back" }).click();
  await expect.poll(async () => (await plan(page)).printers.find((p) => p.id === it.id)!.slots.length, { timeout: 40_000 }).toBeGreaterThan(0);
  expect(wrong).toEqual([]);
});
