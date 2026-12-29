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

test("print again at the printer: the copy is asked about once, and a print from elsewhere shows under its own name", async ({ browser, baseURL }) => {
  const context = await owner(browser, baseURL!);
  const page = await context.newPage();
  const wrong = problems(page);
  await page.goto("/");
  await putOff(page);
  const ws = (await (await page.request.get("/api/workspace")).json()) as { printers: { id: number; name: string; ref: string }[]; projects: { slug: string }[] };
  const printer = ws.printers.find((p) => p.name === "Big H2S")!;

  await printerSays(baseURL!, printer.id, { gcode_state: "RUNNING", subtask_name: "Tube release tool", mc_percent: 40, mc_remaining_time: 50, layer_num: 20, total_layer_num: 80 });
  await page.goto("/printers");
  const column = page.getByRole("region", { name: "Big H2S" });
  await expect(column).toContainText("Tube release tool");
  expect((await todo(page, "Big H2S"))?.kind).not.toBe("start");
  await printerSays(baseURL!, printer.id, { gcode_state: "FINISH", subtask_name: "Tube release tool", mc_percent: 100, mc_remaining_time: 0 });

  // A plate that's done, on this printer, whose file is printed once more.
  let done: { id: number; seq: number; slug: string; code: string } | undefined;
  for (const { slug } of ws.projects) {
    const q = (await (await page.request.get(`/api/p/${slug}/queues`)).json()) as { printers: { id: number; code: string; recent: { id: number; seq: number; status: string }[] }[] };
    const pr = q.printers?.find((p) => p.id === printer.id);
    const p = pr?.recent.find((x) => x.status === "done");
    if (pr && p) done ??= { id: p.id, seq: p.seq, slug, code: pr.code };
  }
  const job = `parsec-${done!.slug}-${done!.code.toUpperCase()}-${String(done!.seq).padStart(4, "0")}-gray`;
  const asked = async () => ((await (await page.request.get("/api/today")).json()) as { todo: { id: string; kind: string }[] }).todo.filter((t) => t.kind === "again");
  const waiting = async () => ((await (await page.request.get(`/api/p/${done!.slug}/queues`)).json()) as { printers: { id: number; queued: unknown[] }[] }).printers.find((p) => p.id === printer.id)!.queued.length;
  // Plates just like it that are waiting are counted first, one a run; then nothing is left to count for, and it asks.
  let left = await waiting();
  for (let i = 0; i < 5 && !(await asked()).length; i++) {
    await printerSays(baseURL!, printer.id, { gcode_state: "RUNNING", subtask_name: job, mc_percent: 2, mc_remaining_time: 60 });
    await printerSays(baseURL!, printer.id, { gcode_state: "FINISH", subtask_name: job, mc_percent: 100, mc_remaining_time: 0 });
    const n = await waiting();
    expect(n).toBe((await asked()).length ? left : left - 1);
    left = n;
  }
  expect(await asked()).toHaveLength(1);

  // Everything before it is put off until its card is the one on top.
  await page.goto("/");
  await putOff(page);
  const now = page.getByRole("region", { name: "Now" });
  await expect(now).toBeVisible();
  const title = now.getByRole("heading", { name: `What was plate ${done!.seq} printed again for?` });
  for (let i = 0; i < 6 && !(await title.isVisible()); i++) await now.getByRole("button", { name: /^(Not now|Still printing)$/ }).click();
  await expect(title).toBeVisible();
  await now.getByRole("button", { name: "Just an extra" }).click();
  await expect.poll(async () => (await asked()).length).toBe(0);
  await page.goto("/stats?tab=prints");
  await expect(page.getByRole("main")).toContainText("Tube release tool");
  expect(wrong).toEqual([]);
  await context.close();
});
