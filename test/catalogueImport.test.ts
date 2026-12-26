import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "../src/db/index.ts";
import { migrate } from "../src/db/index.ts";
import { importCatalogue } from "../src/domain/catalogue.ts";

/** The v1 build's catalogue as a fresh install loads it: Print Order.md, no STLs, and the numbers in seed/. */
let dir = "";
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "parsec-catalogue-"));
  copyFileSync("seed/print-order.md", join(dir, "Print Order.md"));
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
}, 60_000);
afterAll(async () => {
  rmSync(dir, { recursive: true, force: true });
  await sql.end();
});

describe("importing the v1 build's catalogue", () => {
  it("loads every part and its slices with the checked pages, and again without doubling anything", async () => {
    for (let i = 0; i < 2; i++) expect(await importCatalogue(sql, 1, dir, "seed", () => {})).toMatchObject({ parts: 669, pieces: 7505, unprintable: 0 });
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from parts where project_id = 1 and confidence <> ''`;
    expect(n).toBe(0);
    expect(await sql`select page, steps from parts where project_id = 1 and elem = '4205760'`).toEqual([{ page: 280, steps: "steps 626–635" }]);
    expect((await sql`select 1 from part_slices where project_id = 1`).length).toBeGreaterThan(669);
  });
});
