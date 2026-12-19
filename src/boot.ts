import { existsSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.ts";
import { sql } from "./db/index.ts";
import { importCatalogue } from "./domain/catalogue.ts";
import { loadSteps, placeBookletParts } from "./domain/booklet.ts";
import { replan, seedFilaments } from "./domain/service.ts";
import { edition } from "./edition.ts";

/**
 * Every boot: Bambu's filament colours. Then, self-hosted, the v1 build's catalogue, palette, colour mapping and a
 * plan, so the site is never empty; hosted, the v1 build that migration 003 seeds is taken out again, as long as nobody
 * has used it (PARSEC-T-24.2). Idempotent.
 */
export async function bootstrap(seedDir: string) {
  await seedFilaments(sql, seedDir);
  if (edition() !== "self") {
    await removeSeededBuild();
    return;
  }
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

/**
 * Migration 003 makes project 1 (the v1 build, public) and two printers with no owner on every fresh database. A
 * hosted server must start with neither: the project goes if it has no members and no parts, the printers if nobody
 * owns them. Anything someone has used is left alone.
 */
export async function removeSeededBuild(): Promise<{ projects: number; printers: number }> {
  const projects = await sql`
    delete from projects p where p.kind = 'falcon'
      and not exists (select 1 from project_members m where m.project_id = p.id)
      and not exists (select 1 from parts x where x.project_id = p.id)
    returning p.id`;
  const printers = await sql`delete from printers r where r.owner_id is null and not exists (select 1 from plates x where x.printer_id = r.id) returning r.id`;
  if (projects.length || printers.length) console.log(`[boot] hosted: removed the seeded v1 build (${projects.length} project, ${printers.length} printers)`);
  return { projects: projects.length, printers: printers.length };
}
