import { createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";
import { owner, problems, solveHumanCheck } from "./helpers.ts";

/** The code an authenticator would show now (RFC 6238). */
function code(secret: string, at = Date.now()) {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret.replace(/=+$/, "")].map((ch) => A.indexOf(ch).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac("sha1", key).update(step).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** PARSEC-T-46.2: an invite, two-step sign-in, a forgotten password and the link an admin makes, all by keyboard. */
test("a new person gets in, sets up two-step sign-in, forgets their password and gets back in", async ({ browser, baseURL }, { retry }) => {
  // A second try is a new person: the first may have got as far as having an account.
  const email = `kai${retry || ""}@example.com`;
  const admin = await owner(browser, baseURL!);
  const origin = { origin: baseURL! };
  const made = await admin.request.post("/api/invites", { data: { role: "maker" }, headers: origin });
  const link = new URL(((await made.json()) as { url: string }).url).pathname;

  const them = await browser.newContext({ baseURL });
  const page = await them.newPage();
  const wrong = problems(page);
  await solveHumanCheck(page);
  await page.goto(link);
  await expect(page.getByLabel("Your name")).toBeFocused();
  await page.keyboard.type("Kai");
  await page.keyboard.press("Tab");
  await page.keyboard.type(email);
  await page.keyboard.press("Tab");
  await page.keyboard.type("a-first-password-1");
  await expect(page.getByRole("button", { name: "Make my account" })).toBeEnabled();
  await page.keyboard.press("Enter");

  await expect(page.getByRole("heading", { name: "Set up two-step sign-in" })).toBeVisible();
  const secret = (await page.getByText(/^[A-Z2-7]{16,}$/).innerText()).trim();
  await page.getByLabel("The 6 digits it shows").fill(code(secret));
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`${baseURL}/`);

  // Signed out, and the password is gone from their head.
  await them.request.post("/api/auth/logout", { headers: origin });
  await page.goto(`/signin?email=${email}`);
  await page.getByRole("button", { name: "Forgot your password?" }).click();
  await page.getByRole("button", { name: "Ask an admin" }).click();
  await expect(page.getByRole("heading", { name: "Asked. Now an admin helps." })).toBeVisible();

  const people = (await (await admin.request.get("/api/admin/users")).json()) as { users: { id: string; email: string }[] };
  const kai = people.users.find((u) => u.email === email)!;
  const reset = (await (await admin.request.post(`/api/admin/users/${kai.id}/reset-link`, { headers: origin })).json()) as { url: string };
  await page.goto(new URL(reset.url).pathname);
  await expect(page.getByLabel(/^New password/)).toBeFocused();
  await page.keyboard.type("a-second-password-2");
  await page.keyboard.press("Tab");
  await page.keyboard.type("a-second-password-2");
  await page.keyboard.press("Enter");

  // The new password alone isn't enough: their phone still counts. The sixth digit sends it. A code works once, so this
  // is the next one, which the server takes a little early.
  await expect(page.getByRole("heading", { name: "Now your code" })).toBeVisible();
  await page.keyboard.type(code(secret, Date.now() + 30_000));
  await expect(page).toHaveURL(`${baseURL}/`);
  await expect(page.getByText("Kai").first()).toBeVisible();
  expect(wrong).toEqual([]);
});
