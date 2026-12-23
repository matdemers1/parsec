import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests (PARSEC-T-39.6): the built app with made-up data, in a database of their own that's wiped each run.
 * `npm run test:browser` builds the pages first. On a Mac it uses the Chrome that's installed; in CI, Playwright's.
 */
const PORT = Number(process.env.BROWSER_PORT ?? 8899);
export default defineConfig({
  testDir: "test/browser",
  testMatch: "*.spec.ts",
  outputDir: "tmp/browser/results",
  timeout: 90_000,
  // GitHub's machines are several times slower than a Mac: the wait ends as soon as it's there.
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  // One server and one set of data, but each file keeps to a project of its own.
  workers: 3,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: { ...devices["Desktop Chrome"], channel: process.env.CI ? undefined : "chrome", baseURL: `http://localhost:${PORT}`, colorScheme: "dark", trace: "retain-on-failure", actionTimeout: 10_000 },
  webServer: {
    command: "npx tsx test/browser/server.ts",
    url: `http://localhost:${PORT}/healthz`,
    timeout: 90_000,
    env: { PORT: String(PORT) },
  },
});
