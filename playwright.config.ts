import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests (PARSEC-T-39.6): the built app with made-up data, in a database of their own that's wiped each run.
 * `npm run test:browser` builds the pages first. On a Mac it uses the Chrome that's installed; in CI, Playwright's.
 */
const PORT = Number(process.env.BROWSER_PORT ?? 8899);
const EVERY = ["every-page.spec.ts", "refresh.spec.ts", "cloud-printer.spec.ts"];
const TODAY = "today.spec.ts";
const AWAY = "away.spec.ts";
export default defineConfig({
  testDir: "test/browser",
  testMatch: "*.spec.ts",
  outputDir: "tmp/browser/results",
  timeout: 90_000,
  // GitHub's machines are several times slower than a Mac: the wait ends as soon as it's there.
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  // One server and one set of data. Every page is looked at first, while nothing changes under it; then the tests that do
  // things, each file in a project of its own. One file by itself: npx playwright test signin --no-deps
  workers: 3,
  projects: [
    { name: "every page", testMatch: EVERY },
    { name: "doing things", testIgnore: [...EVERY, TODAY, AWAY], dependencies: ["every page"] },
    // Works through the desk project's plates, which a re-plan started by another test would replace under it.
    { name: "today", testMatch: TODAY, dependencies: ["doing things"] },
    // Takes printers out from under everything else, so it goes last.
    { name: "away", testMatch: AWAY, dependencies: ["today"] },
  ],
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: { ...devices["Desktop Chrome"], channel: process.env.CI ? undefined : "chrome", baseURL: `http://localhost:${PORT}`, colorScheme: "dark", trace: "retain-on-failure", actionTimeout: 10_000 },
  webServer: {
    command: "npx tsx test/browser/server.ts",
    url: `http://localhost:${PORT}/healthz`,
    timeout: 90_000,
    env: { PORT: String(PORT) },
  },
});
