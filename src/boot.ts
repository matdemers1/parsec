import { existsSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.ts";
import { sql } from "./db/index.ts";
import { importCatalogue } from "./domain/catalogue.ts";
import { loadSteps } from "./domain/booklet.ts";
import { replan, seedFilaments } from "./domain/service.ts";

/** First boot: catalogue, palette, colour mapping and a plan, so the site is never empty. Idempotent. */
export async function bootstrap(seedDir: string) {
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from parts`;
  if (n === 0) {
    if (!existsSync(join(config.filesDir, "Print Order.md"))) {
      console.warn(`[boot] no Print Order.md in ${config.filesDir}; catalogue left empty`);
      return;
    }
    await importCatalogue(sql, config.filesDir, seedDir);
  }
  await seedFilaments(sql, seedDir);
  const [{ steps }] = await sql<{ steps: number }[]>`select count(*)::int as steps from steps`;
  if (steps === 0 && existsSync(join(seedDir, "booklet-steps.json"))) console.log(`[boot] ${await loadSteps(sql, seedDir)} booklet steps`);
  const [{ plates }] = await sql<{ plates: number }[]>`select count(*)::int as plates from plates`;
  if (plates === 0) {
    const r = await replan(sql, null, "first boot");
    console.log(`[boot] planned ${r.plates} plates; ${r.needsSplit.length} parts need splitting`);
  }
}
