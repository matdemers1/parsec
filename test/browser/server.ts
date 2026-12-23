import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import postgres from "postgres";

/**
 * The server the browser tests run against: a database named parsec_browser, dropped and made again, filled with the demo
 * data. It watches no printers, slices nothing and calls nobody: Cloudflare's human check answers yes here.
 */
const admin = process.env.TEST_DATABASE_URL ?? "postgresql://parsec:parsec@127.0.0.1:5435/parsec_test";
const url = new URL(admin);
url.pathname = "/parsec_browser";
const db = postgres(admin, { max: 1 });
await db.unsafe("drop database if exists parsec_browser with (force)");
await db.unsafe("create database parsec_browser");
await db.end();

const dir = "./tmp/browser/data";
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
const port = process.env.PORT ?? "8899";
Object.assign(process.env, { DATABASE_URL: url.toString(), BASE_URL: `http://localhost:${port}`, PORT: port, PARSEC_WATCH: "off", DATA_DIR: `${dir}/data`, PROJECTS_DIR: `${dir}/projects`, LIBRARY_DIR: `${dir}/library`, FILES_DIR: `${dir}/files`, SLICER_URL: "", BAMBU_CLI: "" });

const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const to = new URL(input instanceof Request ? input.url : String(input));
  if (to.hostname === "challenges.cloudflare.com") return Response.json({ success: true, action: "dropoff" });
  if (to.hostname !== "localhost" && to.hostname !== "127.0.0.1") throw new Error(`the browser tests call nobody: ${to.hostname}`);
  return real(input, init);
};

const { migrate, sql } = await import("../../src/db/index.ts");
const { config } = await import("../../src/config.ts");
const { seedDemo } = await import("../../src/demo/seed.ts");
const { SEED_DIR } = await import("../../src/routes/api.ts");
await migrate();
const demo = await seedDemo(sql, { big: false, seedDir: SEED_DIR, secretKey: config.secretKey, pepper: config.pepper, baseUrl: config.baseUrl, log: () => undefined });
writeFileSync("./tmp/browser/account.json", JSON.stringify({ email: demo.accounts[0].email, password: demo.password }), { mode: 0o600 });
await import("../../src/main.ts");
