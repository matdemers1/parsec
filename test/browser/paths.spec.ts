import { expect, test, type Browser } from "@playwright/test";
import { newPage, opensAs, owner, problems, stl } from "./helpers.ts";

/** The main ways through the app besides the daily loop (today.spec.ts) and getting in (signin.spec.ts). */
const open = async (browser: Browser, baseURL: string) => {
  const context = await owner(browser, baseURL);
  // The check that opens by itself has its own test.
  await context.addInitScript(() => localStorage.setItem("parsec.checkin.later", JSON.stringify({ until: 9e15, ids: Array.from({ length: 5000 }, (_, i) => i) })));
  const page = await context.newPage();
  return { page, wrong: problems(page) };
};

test("a new project from files: they're read, looked over, and its plates are planned", async ({ browser, baseURL }) => {
  const { page, wrong } = await open(browser, baseURL!);
  await page.goto("/projects");
  await page.getByRole("link", { name: "New project" }).click();
  await page.locator("input[type=file][multiple]").first().setInputFiles([stl("shelf foot.stl", 40, 40, 12), stl("shelf rail.stl", 120, 20, 10)]);
  await expect(page).toHaveURL(/\/setup/);
  const create = page.getByRole("button", { name: "Create project" });
  await expect(create).toBeEnabled({ timeout: 20_000 });
  await page.getByRole("tab", { name: /^Pieces/ }).click();
  await expect(page.getByText("shelf rail").first()).toBeVisible();
  await create.click();
  await expect(page).toHaveURL(/\/p\/[\w-]+$/, { timeout: 20_000 });
  const slug = new URL(page.url()).pathname.split("/")[2];
  await page.goto(`/p/${slug}/queues`);
  await expect(page.getByText(/^Plate 1/).first()).toBeVisible();
  const { parts } = (await (await page.request.get(`/api/p/${slug}/parts`)).json()) as { parts: { name: string }[] };
  expect(parts.map((p) => p.name).toSorted()).toEqual(["shelf foot", "shelf rail"]);
  expect(wrong).toEqual([]);
});

test("a spool that's just arrived goes on the shelf", async ({ browser, baseURL }) => {
  const { page, wrong } = await open(browser, baseURL!);
  const spools = async () => ((await (await page.request.get("/api/shelf")).json()) as { spools: { id: number }[] }).spools.length;
  const before = await spools();
  await page.goto("/filament");
  await page.getByRole("button", { name: "Add spools" }).or(page.getByRole("link", { name: "Add spools" })).first().click();
  await page.getByRole("button", { name: "Add to the shelf" }).click();
  await expect.poll(spools).toBe(before + 1);
  expect(wrong).toEqual([]);
});

test("sharing: a project opens to one more person, and closes to them again", async ({ browser, baseURL }) => {
  const { page, wrong } = await open(browser, baseURL!);
  const { projects } = (await (await page.request.get("/api/workspace")).json()) as { projects: { slug: string }[] };
  const slug = projects[0].slug;
  await page.goto(`/p/${slug}/settings`);
  const people = page.getByRole("combobox", { name: /^What .* can do$/ });
  await expect(people.first()).toBeVisible();
  const n = await people.count();
  await page.getByRole("button", { name: "Add a person or group" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Their email").fill("dana@example.com");
  await dialog.locator("button.btn-primary").click();
  await expect(people).toHaveCount(n + 1);
  await page.getByRole("button", { name: "More for Dana Brooks" }).click();
  await page.getByRole("menuitem", { name: "Take off the project" }).click();
  await page.getByRole("alertdialog").getByRole("button").last().click();
  await expect(people).toHaveCount(n);
  expect(wrong).toEqual([]);
});

test("admin: someone who asked is let in, their role changes, and the log says who did it", async ({ browser, baseURL }) => {
  const { page, wrong } = await open(browser, baseURL!);
  await page.goto("/admin");
  const chris = page.getByRole("row", { name: /chris@example\.com/ }).filter({ has: page.getByRole("button", { name: "Let in" }) });
  await chris.getByRole("button", { name: "Let in" }).click();
  await expect(chris).toHaveCount(0);
  await page.goto("/admin/people");
  await page.getByRole("combobox", { name: "Chris Lowe's role" }).selectOption({ label: "Maker" });
  await expect.poll(async () => JSON.stringify(await (await page.request.get("/api/admin/audit")).json())).toContain("user.role_changed");
  await page.goto("/admin/activity");
  await expect(page.getByRole("button", { name: /Alex Morgan Let Chris Lowe in as member/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Alex Morgan Made Chris Lowe maker/ })).toBeVisible();
  expect(wrong).toEqual([]);
});

/** A Bambu box the built-in list knows, one it has wrong, and a gradient the shelf has no color for. In this file
 *  because the test before counts spools, and a file's tests take turns. */
test("scanning a Bambu box adds its spool, and what you say goes before the list", async ({ browser, baseURL }) => {
  const context = await owner(browser, baseURL!);
  await context.addInitScript(opensAs("dark"));
  const page = await newPage(context);
  const wrong = problems(page);
  const scan = async (text: string) => {
    await page.getByLabel("Barcode", { exact: true }).fill(text);
    await page.keyboard.press("Enter");
  };
  await page.goto("/filament/add");
  await scan("6975337030379");
  const added = page.getByRole("status").filter({ hasText: "Added to your shelf" });
  await expect(added).toContainText("ABS Blue, 1.0 kg");

  await added.getByRole("button", { name: "Wrong filament" }).click();
  await expect(page.getByText(/list says .*ABS Blue, 1\.0 kg/)).toBeVisible();
  await page.getByRole("button", { name: "Remember it and add the spool" }).click();
  await expect(page.getByRole("region", { name: "Barcodes you've named" })).toContainText("6975337030379, 1 spool added with it");
  // Yours now: no list to correct.
  await scan("6975337030379");
  await expect(added).toBeVisible();
  await expect(added.getByRole("button", { name: "Wrong filament" })).toHaveCount(0);

  await scan("6977252429696");
  await expect(page.getByText("It's Bambu PLA Silk Aurora Purple.")).toBeVisible();
  expect(wrong).toEqual([]);
  await context.close();
});

test("a printer is given a color in the project's settings, paused there and brought back", async ({ browser, baseURL }) => {
  const { page, wrong } = await open(browser, baseURL!);
  const { projects } = (await (await page.request.get("/api/workspace")).json()) as { projects: { slug: string; name: string; printers: { queued: number }[] }[] };
  const p = projects.find((x) => x.printers.filter((y) => y.queued > 0).length > 1)!;
  const link = async (name: string) => ((await (await page.request.get(`/api/p/${p.slug}/project`)).json()) as { printers: { name: string; paused: boolean; focus: string | null }[] }).printers.find((x) => x.name === name)!;
  await page.goto(`/p/${p.slug}/settings`);
  const colors = page.getByRole("combobox", { name: /^Color .* prints until it's finished$/ });
  await expect(colors.first()).toBeVisible();
  const label = (await colors.first().getAttribute("aria-label"))!;
  const name = label.replace(/^Color /, "").replace(/ prints until it's finished$/, "");
  const color = page.getByRole("combobox", { name: label });
  await color.selectOption("");
  await expect.poll(async () => (await link(name)).focus).toBe(null);
  await expect(color).toBeEnabled({ timeout: 30_000 });
  await expect(color.locator("option").nth(1)).toBeAttached();
  const code = (await color.locator("option").nth(1).getAttribute("value"))!;
  await color.selectOption(code);
  await expect.poll(async () => (await link(name)).focus).toBe(code);
  const pause = page.getByRole("button", { name: "Pause", exact: true });
  await expect(pause.first()).toBeEnabled({ timeout: 30_000 });
  await pause.first().click();
  await expect.poll(async () => (await link(name)).paused).toBe(true);
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  await expect.poll(async () => await link(name)).toMatchObject({ paused: false, focus: code });
  // The printer says so, and takes you back here.
  await page.goto("/printers");
  await page.getByRole("link", { name: new RegExp(`(until it's finished|no plates in it now).*${p.name}`) }).first().click();
  await expect(page).toHaveURL(`/p/${p.slug}/settings#printers`);
  expect(wrong).toEqual([]);
});
