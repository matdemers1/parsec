import { expect, test, type Page } from "@playwright/test";
import { owner, printerSays, problems } from "./helpers.ts";

interface Todo {
  kind: string;
  printer: { id: number; name: string };
  checks: number[];
  next: { id: number; seq: number; slug: string } | null;
}
const todo = async (page: Page, printer: string) => {
  const r = (await (await page.request.get("/api/today")).json()) as { todo: Todo[] };
  return r.todo.find((t) => t.printer.name === printer);
};
/** The check asks by itself a moment after a page opens; put it off, so the card is what starts it here. */
const putOff = async (page: Page) => {
  const due = (await (await page.request.get("/api/check-ins")).json()) as { plates: unknown[] };
  if (!due.plates.length) return;
  const later = page.getByRole("button", { name: "Ask me in an hour" });
  await later.click();
  await expect(later).toBeHidden();
};

/** At the printers all day and night: outside the usual 8 AM to 11 PM, Today rightly offers nothing to start. */
test.beforeAll(async ({ browser, baseURL }) => {
  const context = await owner(browser, baseURL!);
  const r = await context.request.put("/api/me/hands-on", { data: { tz: "America/New_York", week: Array.from({ length: 7 }, () => [[0, 1440]]) }, headers: { origin: baseURL! } });
  expect(r.ok()).toBe(true);
  await context.close();
});

/**
 * PARSEC-T-39.6: what someone does at the printers every day, from Today. Check what came off the bed, get the next
 * plate's 3MF, the printer starts it, and it's done, then the same again with prints started from here.
 */
test("the daily loop: check a plate, get the next one, it prints, check it", async ({ browser, baseURL }) => {
  const context = await owner(browser, baseURL!);
  const page = await context.newPage();
  const wrong = problems(page);
  await page.goto("/");
  await putOff(page);
  const first = (await todo(page, "Big H2S"))!;
  const plate = first.next!;
  expect(first.checks.length).toBeGreaterThan(0);

  // Bambu Studio's way, the default: the plate that's off is checked, and the next one's file comes with the answer.
  const card = page.getByRole("region", { name: "Now" });
  await expect(card).toContainText("Big H2S");
  await card.getByRole("button", { name: "It's clear, get the 3MF" }).click();
  const check = page.getByRole("dialog");
  const file = page.waitForEvent("download");
  await check.getByRole("button", { name: /get the 3MF$/ }).click();
  const name = (await file).suggestedFilename();
  expect(name).toMatch(new RegExp(`${plate.slug}.*-0*${plate.seq}-.*\\.3mf$`));
  // Its file is taken, so the other printer comes up, and this one waits below to be printed.
  const taken = page.getByRole("main").getByText(`Print plate ${plate.seq} from Bambu Studio`).first();
  await expect(taken).toBeVisible();

  // Sliced and sent from Bambu Studio, the printer names the job after the file. It leaves Today by itself.
  const job = name.replace(/\.3mf$/, "");
  await printerSays(baseURL!, first.printer.id, { gcode_state: "RUNNING", subtask_name: job, mc_percent: 1, mc_remaining_time: 60, layer_num: 1, total_layer_num: 200 });
  await expect(taken).toBeHidden();
  const at = `/api/p/${plate.slug}/plates/${plate.id}`;
  expect(((await (await page.request.get(at)).json()) as { status: string }).status).toBe("printing");

  // It finishes.
  await printerSays(baseURL!, first.printer.id, { gcode_state: "FINISH", subtask_name: job, mc_percent: 100, mc_remaining_time: 0 });
  expect(((await (await page.request.get(at)).json()) as { status: string }).status).toBe("done");
  await expect.poll(async () => (await todo(page, "Big H2S"))?.checks).toEqual([plate.id]);

  // Nobody has to go looking: the check opens by itself. The piece failed, so it goes back in line.
  await page.goto(`/p/${plate.slug}/plates/${plate.id}`);
  const again = page.getByRole("dialog", { name: `How plate ${plate.seq} came out` });
  await expect(again).toBeVisible({ timeout: 10_000 });
  await again.getByRole("button", { name: /, piece 1$/ }).click();
  await again.getByRole("button", { name: /^Just print|^Print that one again$/ }).click();
  await expect.poll(async () => (await todo(page, "Big H2S"))?.checks ?? []).toEqual([]);
  expect(wrong).toEqual([]);
  await context.close();
});

test("printing from here: the setting changes the button, and starting a plate asks about the bed first", async ({ browser, baseURL }) => {
  const context = await owner(browser, baseURL!);
  const page = await context.newPage();
  const wrong = problems(page);
  await page.goto("/account");
  await putOff(page);
  await page.getByLabel("How you print").selectOption("app");
  await expect.poll(async () => ((await (await page.request.get("/api/auth/session")).json()) as { printFrom: string }).printFrom).toBe("app");

  // A plate that's next on a free printer: its main button starts it now, and asks what only a person can see.
  const plate = (await todo(page, "Big H2S"))!.next!;
  await page.goto(`/p/${plate.slug}/plates/${plate.id}`);
  await putOff(page);
  await page.getByRole("button", { name: "Start it", exact: true }).click();
  const start = page.getByRole("dialog", { name: `Start plate ${plate.seq} on Big H2S` });
  await expect(start.getByText("Is the bed clear?").first()).toBeVisible();
  await expect(start.getByRole("button", { name: /^Start, done/ })).toHaveCount(0);
  await start.getByRole("button", { name: "It's clear" }).click();
  await expect(start.getByText("The bed is clear")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(start).toBeHidden();

  // The other way stays in the plate's menu, and the setting goes back.
  await page.getByRole("button", { name: `More for plate ${plate.seq}` }).click();
  await expect(page.getByRole("menuitem", { name: /Get its 3MF/ })).toBeVisible();
  await page.request.patch("/api/me", { data: { printFrom: "studio" }, headers: { origin: baseURL! } });
  await page.reload();
  await expect(page.getByRole("button", { name: "Get the 3MF" })).toBeVisible();
  expect(wrong).toEqual([]);
  await context.close();
});
