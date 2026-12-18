import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 30_000,
    fileParallelism: false,
    setupFiles: ["test/setup.ts"],
    // Integration tests own this database: they drop and recreate its schema.
    env: { DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://parsec:parsec@127.0.0.1:5435/parsec_test", NODE_ENV: "test", BASE_URL: "http://localhost:5183", PROJECTS_DIR: "./tmp/test-projects", DATA_DIR: "./tmp/test-data" },
  },
});
