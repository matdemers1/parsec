import { devices, expect, test } from "@playwright/test";
import { opensAs, owner, problems, solveHumanCheck, stl } from "./helpers.ts";

test("a friend sends files through a drop-off link, on a phone too, and comes back to see how they're doing", async ({ browser, baseURL }) => {
  const mine = await owner(browser, baseURL!);
  await mine.addInitScript(opensAs("dark")); // a finished plate's check would open over it
  const p = await mine.newPage();
  await p.goto("/dropoffs");
  await p.getByRole("button", { name: "New link" }).click();
  await p.getByLabel("Who it's for").fill("Casey");
  await p.getByRole("button", { name: "Make link" }).click();
  const link = await p.getByRole("textbox", { name: "The link" }).inputValue();
  expect(link).toContain("/s/");

  // The friend: no account.
  const theirs = await browser.newContext({ baseURL });
  const f = await theirs.newPage();
  const wrong = problems(f);
  await solveHumanCheck(f);
  await f.goto(link);
  await expect(f.getByRole("heading", { name: /^Hi Casey, send/ })).toBeVisible();
  await f.getByLabel("Files to send").first().setInputFiles([stl("hook.stl", 61, 32, 13), stl("door.stl", 900, 400, 20)]);
  await expect(f.getByText("61 × 32 × 13 mm")).toBeVisible();
  await expect(f.getByText("too big for the printers here")).toBeVisible();
  await f.getByRole("button", { name: "Remove door.stl" }).click();
  await f.getByRole("button", { name: "More copies of hook.stl" }).click();
  await f.getByRole("button", { name: /^Color/ }).click();
  await f.getByRole("button", { name: "Red", exact: true }).click();
  await f.getByLabel("Note").fill("For the hallway");
  await f.getByRole("button", { name: "Send 1 file" }).click();
  await expect(f.getByRole("heading", { name: /^Sent/ })).toBeVisible();
  await expect(f.getByText("hook, 2")).toBeVisible();
  await expect(f.getByText("In the queue")).toBeVisible();
  await expect(f.getByText("“For the hallway”")).toBeVisible();
  // Nothing sent through this link is anyone else's.
  await expect(f.getByRole("listitem")).toHaveCount(1);

  // Back later, on a phone.
  const phone = await browser.newContext({ ...devices["Pixel 7"], baseURL });
  const m = await phone.newPage();
  await solveHumanCheck(m);
  await m.goto(link);
  await expect(m.getByRole("heading", { name: "Hi Casey, here's how it's going" })).toBeVisible();
  expect(await m.evaluate("document.documentElement.scrollWidth - innerWidth")).toBeLessThanOrEqual(0);
  await m.getByRole("button", { name: "Send more" }).click();
  await m.getByLabel("Files to send").first().setInputFiles([stl("tray.stl", 77, 44, 9)]);
  await m.getByRole("button", { name: "Send 1 file" }).click();
  await expect(m.getByText("tray", { exact: true })).toBeVisible();

  // The owner sees what came through it, and turns it off; the friend is told.
  await p.goto("/dropoffs");
  const row = p.getByRole("listitem").filter({ hasText: "Casey" });
  await expect(row.getByText("2 files, in the queue")).toBeVisible();
  await row.getByRole("button", { name: "More for Casey" }).click();
  await p.getByRole("menuitem", { name: "Turn off" }).click();
  await p.getByRole("alertdialog").getByRole("button", { name: "Turn off" }).click();
  await expect(p.getByText("1 ended or turned off")).toBeVisible();
  await f.reload();
  await expect(f.getByRole("heading", { name: "This link has been turned off" })).toBeVisible();
  expect(wrong).toEqual([]);
  await Promise.all([mine.close(), theirs.close(), phone.close()]);
});
