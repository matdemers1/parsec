import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate, sql } from "../src/db/index.ts";
import { overview } from "../src/domain/service.ts";
import { projectPrinters } from "../src/domain/settings.ts";

/**
 * Migration 003 against a database shaped like the one v1 left on Nebula (PARSEC-REQ-019): one owner, a plan with
 * printing and done plates, settings with a custom bed, steps, stock and posts. Everything becomes project 1.
 */

const OWNER = "00000000-0000-4000-8000-000000000001";

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await sql`create table schema_migrations (name text primary key, at timestamptz not null default now())`;
  for (const f of ["001_init.sql", "002_stock_posts_steps.sql"]) {
    await sql.unsafe(readFileSync(`src/db/migrations/${f}`, "utf8"));
    await sql`insert into schema_migrations (name) values (${f})`;
  }
  await sql`insert into users (id, email) values (${OWNER}, 'owner@parsec.test')`;
  await sql`insert into credentials (user_id, password_hash) values (${OWNER}, 'x')`;
  await sql`insert into settings (key, value) values ('scale', '2.5'), ('targetPlateHours', '12'),
    ('beds', ${sql.json({ x1c: { name: "My X1C", x: 256, y: 256, z: 250 }, h2s: { name: "H2S", x: 340, y: 320, z: 340 } })})`;
  await sql`insert into filaments (code, name, hex) values ('10101', 'Black', '#000000'), ('10201', 'Light Gray', '#d1d3d5')`;
  await sql`insert into parts (elem, n, colour, qty, page, stl, vol_mm3, size_x, size_y, size_z) values
    ('3001', 1, 'Black', 10, 50, '3001.stl', 1000, 31.8, 11.4, 15.8), ('3002', 2, 'Light Bluish Gray', 4, 60, '3002.stl', 800, 23.8, 11.4, 15.8)`;
  await sql`insert into part_slices (elem, scale, preset, grams, seconds) values ('3001', 2.5, 'strength', 20, 3600), ('3002', 2.5, 'strength', 15, 3000)`;
  await sql`insert into colour_map (lego, lego_hex, auto_code, code) values ('Black', '#05131D', '10101', '10101'), ('Light Bluish Gray', '#A0A5A9', '10201', '10201')`;
  const layout = (elem: string, n: number) => sql.json(Array.from({ length: n }, (_, i) => ({ elem, x: 20 + i * 40, y: 40, w: 30, d: 30, h: 15, rot: 0, down: "-y" })));
  await sql`insert into plates (id, printer, filament_code, lego_colours, preset, status, position, seq, scale, grams, seconds, min_page, pieces, layout, done_at, started_at) values
    (1, 'x1c', '10101', '{Black}', 'strength', 'done', 1, 1, 2.5, 100, 18000, 50, 5, ${layout("3001", 5)}, now(), now() - interval '5 hours'),
    (2, 'h2s', '10101', '{Black}', 'strength', 'printing', 1, 1, 2.5, 100, 18000, 50, 5, ${layout("3001", 5)}, null, now()),
    (3, 'x1c', '10201', '{"Light Bluish Gray"}', 'strength', 'queued', 2, 2, 2.5, 60, 12000, 60, 4, ${layout("3002", 4)}, null, null)`;
  await sql`insert into plate_items (plate_id, elem, count) values (1, '3001', 5), (2, '3001', 5), (3, '3002', 4)`;
  await sql`insert into events (user_id, action, plate_id) values (${OWNER}, 'done', 1), (${OWNER}, 'password_changed', null)`;
  await sql`insert into steps (step, page, dryfit_at) values (1, 48, now()), (2, 48, null)`;
  await sql`insert into stock_moves (code, kind, grams) values ('10101', 'count', 5000)`;
  await sql`insert into posts (title) values ('First plate')`;
  await migrate();
}, 60_000);

afterAll(async () => {
  await sql.end();
});

describe("migration 003 (PARSEC-REQ-019, PARSEC-REQ-021)", () => {
  it("makes the v1 build project 1, public, owned by the v1 owner, who is the admin", async () => {
    const [p] = await sql`select id, slug, kind, public, settings from projects`;
    expect(p).toMatchObject({ id: 1, slug: "freighter", kind: "falcon", public: true });
    expect(p.settings).toEqual({ scale: 2.5, targetPlateHours: 12 });
    expect(await sql`select project_id, user_id, role from project_members`).toEqual([{ project_id: 1, user_id: OWNER, role: "owner" }]);
    // Migration 040 turned the two flags into a role.
    const [u] = await sql`select role, status from users`;
    expect(u).toEqual({ role: "admin", status: "active" });
  });
  it("turns the two beds into the owner's printers, in queue order, keeping a renamed bed", async () => {
    const printers = await projectPrinters(sql, 1);
    expect(printers.map((p) => [p.id, p.code, p.name, p.model, p.bed])).toEqual([
      [1, "x1c", "My X1C", "x1c", { x: 256, y: 256, z: 250 }],
      [2, "h2s", "H2S", "h2s", { x: 340, y: 320, z: 340 }],
    ]);
    expect(printers[0].exclude).toEqual([{ x: 0, y: 0, w: 18, h: 28 }]);
    const owners = await sql`select distinct owner_id from printers`;
    expect(owners).toEqual([{ owner_id: OWNER }]);
  });
  it("keeps every plate on its printer and every row in project 1", async () => {
    expect(await sql`select id, printer_id, status, project_id from plates order by id`).toEqual([
      { id: 1, printer_id: 1, status: "done", project_id: 1 },
      { id: 2, printer_id: 2, status: "printing", project_id: 1 },
      { id: 3, printer_id: 1, status: "queued", project_id: 1 },
    ]);
    for (const t of ["parts", "part_slices", "colour_map", "plate_items", "build_steps", "sections", "stages", "step_marks", "stock_moves", "posts"]) {
      const rows = await sql.unsafe(`select distinct project_id from ${t}`);
      expect(rows, t).toEqual([{ project_id: 1 }]);
    }
    expect(await sql`select action, project_id from events order by id`).toEqual([
      { action: "done", project_id: 1 },
      { action: "password_changed", project_id: null },
    ]);
    const [{ n }] = await sql`select count(*)::int as n from information_schema.tables where table_name = 'settings'`;
    expect(n).toBe(0);
  });
  it("reads back the same progress v1 showed", async () => {
    const o = await overview(sql, 1);
    expect(o.progress).toMatchObject({ pieces: 5, of: 14 });
    expect(o.printers.map((p) => [p.code, p.done.n, p.printing.n, p.queued.n])).toEqual([
      ["x1c", 1, 0, 1],
      ["h2s", 0, 1, 0],
    ]);
    expect(o.settings.targetPlateHours).toBe(12);
  });
  it("turns booklet steps into steps, and dry-fit into a mark on the Dry-fit stage (migration 006)", async () => {
    expect(await sql`select name, kind from stages where project_id = 1 order by position`).toEqual([
      { name: "Printed", kind: "print" },
      { name: "Dry-fit", kind: "manual" },
      { name: "Glued", kind: "manual" },
    ]);
    expect(await sql`select booklet_step, page, name from build_steps order by booklet_step`).toEqual([
      { booklet_step: 1, page: 48, name: "Step 1" },
      { booklet_step: 2, page: 48, name: "Step 2" },
    ]);
    expect(await sql`select b.booklet_step, s.name from step_marks m join build_steps b on b.id = m.step_id join stages s on s.id = m.stage_id`).toEqual([{ booklet_step: 1, name: "Dry-fit" }]);
    const [{ n }] = await sql`select count(*)::int as n from information_schema.tables where table_name = 'steps'`;
    expect(n).toBe(0);
  });
  it("lets another project reuse an element number", async () => {
    await sql`insert into projects (id, slug, name) values (2, 'other', 'Other')`;
    await sql`insert into parts (project_id, elem, n, colour, qty, page, stl) values (2, '3001', 1, 'Black', 1, 1, 'a.stl')`;
    const [{ n }] = await sql`select count(*)::int as n from parts where elem = '3001'`;
    expect(n).toBe(2);
  });
});
