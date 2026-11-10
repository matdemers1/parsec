import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import type { Sql } from "../db/index.ts";

const run = promisify(execFile);

/** The booklet's step pages, for the owner only (PARSEC-REQ-005, PARSEC-REQ-008). */
export const FIRST_STEP_PAGE = 48;
export const LAST_STEP_PAGE = 488;
export const STEPS = 1379;

export async function loadSteps(sql: Sql, projectId: number, seedDir: string) {
  const rows = JSON.parse(readFileSync(join(seedDir, "booklet-steps.json"), "utf8")) as { step: number; page: number; x: number; y: number }[];
  for (const r of rows) {
    await sql`insert into steps (project_id, step, page, x, y) values (${projectId}, ${r.step}, ${r.page}, ${r.x}, ${r.y})
      on conflict (project_id, step) do update set page = excluded.page, x = excluded.x, y = excluded.y`;
  }
  return rows.length;
}

export function pagePath(dataDir: string, page: number) {
  return join(dataDir, "booklet", `p${String(page).padStart(3, "0")}.webp`);
}

/** Render the step pages to WebP with poppler (in the app image), skipping pages already done. */
export async function renderPages(filesDir: string, dataDir: string, log = console.log) {
  const pdf = join(filesDir, "Instruction Booklet.pdf");
  const dir = join(dataDir, "booklet");
  const tmp = join(dir, "tmp");
  mkdirSync(tmp, { recursive: true });
  let made = 0;
  for (let page = FIRST_STEP_PAGE; page <= LAST_STEP_PAGE; page++) {
    const out = pagePath(dataDir, page);
    if (existsSync(out)) continue;
    // 110 dpi: a page is ~1810×1234 px, enough to read callouts on a phone in landscape.
    await run("pdftoppm", ["-r", "110", "-f", String(page), "-l", String(page), "-png", pdf, join(tmp, "p")], { maxBuffer: 1 << 26 });
    const png = readdirSync(tmp).find((f) => f.endsWith(".png"));
    if (!png) throw new Error(`pdftoppm made nothing for page ${page}`);
    await sharp(join(tmp, png)).webp({ quality: 80 }).toFile(out);
    rmSync(join(tmp, png));
    made++;
    if (made % 50 === 0) log(`[booklet] ${made} pages rendered (at page ${page})`);
  }
  rmSync(tmp, { recursive: true, force: true });
  return made;
}

/**
 * How far the build can go (PARSEC-REQ-007): every part's full quantity is printed at its first appearance, so the
 * build can reach the last step before the first page whose first-needed parts are not all printed.
 */
export async function buildableTo(sql: Sql, projectId: number): Promise<{ step: number; blockedAtPage: number | null }> {
  const [row] = await sql<{ page: number | null }[]>`
    select min(p.page) as page from parts p
    left join (select i.elem, sum(i.count)::int as n from plate_items i join plates pl on pl.id = i.plate_id
      where pl.project_id = ${projectId} and pl.status = 'done' group by i.elem) d on d.elem = p.elem
    where p.project_id = ${projectId} and coalesce(d.n, 0) < p.qty`;
  if (row.page === null) {
    const [last] = await sql<{ step: number | null }[]>`select max(step) as step from steps where project_id = ${projectId}`;
    return { step: last.step ?? 0, blockedAtPage: null };
  }
  const [s] = await sql<{ step: number | null }[]>`select max(step) as step from steps where project_id = ${projectId} and page < ${row.page}`;
  return { step: s.step ?? 0, blockedAtPage: row.page };
}
