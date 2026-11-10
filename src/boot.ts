import { existsSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.ts";
import { sql } from "./db/index.ts";
import { importCatalogue } from "./domain/catalogue.ts";
import { loadSteps, placeBookletParts } from "./domain/booklet.ts";
import { replan, seedFilaments } from "./domain/service.ts";

/** First boot: the v1 build's catalogue, palette, colour mapping and a plan, so the site is never empty. Idempotent. */
export async function bootstrap(seedDir: string) {
  await seedFilaments(sql, seedDir);
  const [falcon] = await sql<{ id: number }[]>`select id from projects where kind = 'falcon' order by id limit 1`;
  if (!falcon) return;
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from parts where project_id = ${falcon.id}`;
  if (n === 0) {
    if (!existsSync(join(config.filesDir, "Print Order.md"))) {
      console.warn(`[boot] no Print Order.md in ${config.filesDir}; catalogue left empty`);
      return;
    }
    await importCatalogue(sql, falcon.id, config.filesDir, seedDir);
  }
  const [{ steps }] = await sql<{ steps: number }[]>`select count(*)::int as steps from build_steps where project_id = ${falcon.id}`;
  if (steps === 0 && existsSync(join(seedDir, "booklet-steps.json"))) console.log(`[boot] ${await loadSteps(sql, falcon.id, seedDir)} booklet steps`);
  else await placeBookletParts(sql, falcon.id);
  const [{ plates }] = await sql<{ plates: number }[]>`select count(*)::int as plates from plates where project_id = ${falcon.id}`;
  if (plates === 0) {
    const r = await replan(sql, falcon.id, null, "first boot");
    console.log(`[boot] planned ${r.plates} plates; ${r.needsSplit.length} parts need splitting`);
  }
}
