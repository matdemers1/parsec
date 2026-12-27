import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signUp } from "../src/auth/login.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { projectDirs } from "../src/domain/projects.ts";
import { seedFilaments } from "../src/domain/service.ts";
import { writeStl } from "../src/domain/stl.ts";
import { createApp } from "../src/server.ts";
import { box } from "./helpers.ts";

/** Downloading a plate for a two-nozzle printer whose only AMS is on the right, through the route people use. */

const app = createApp(() => null);
const W = 315;
const report = (info: string) => ({
  gcode_state: "FINISH",
  ams: { tray_now: "255", tray_exist_bits: "1", ams: [{ id: "0", info, tray: [{ id: "0", tray_type: "PLA", tray_color: "8E9089FF" }] }] },
  device: { extruder: { info: [{ id: 0, temp: 0 }, { id: 1, temp: 0 }], state: 2 } },
});
let cookie = "";
let owner = "";
let project = 0;

async function plateOn(model: string, bed: [number, number, number], x: number, info: string | null) {
  const [p] = await sql<{ id: number }[]>`
    insert into printers (code, name, model, bed_x, bed_y, bed_z, owner_id) values (${`${model}-${info ?? "none"}`}, ${model}, ${model}, ${bed[0]}, ${bed[1]}, ${bed[2]}, ${owner}) returning id`;
  if (info) await sql`insert into printer_status (printer_id, connected, report, report_at) values (${p.id}, true, ${sql.json(report(info))}, now())`;
  const layout = [{ elem: "half", x, y: 160, w: W, d: 200, h: 13, rot: 0, down: "-z" }];
  const [plate] = await sql<{ id: number }[]>`
    insert into plates (project_id, printer_id, filament_code, lego_colours, preset, position, seq, scale, grams, seconds, min_page, pieces, layout, status)
    values (${project}, ${p.id}, '10103', '{}', 'standard', 1, 1, 1, 100, 3600, 1, 1, ${sql.json(layout)}, 'queued') returning id`;
  return plate.id;
}

async function download(id: number) {
  const r = await app.request(`/api/p/drawers/plates/${id}/3mf`, { headers: { Origin: "http://localhost:5183", Cookie: cookie } });
  expect(r.status).toBe(200);
  const raw = new Uint8Array(await r.arrayBuffer());
  const f = unzipSync(raw);
  const at = /<item [^>]*transform="([^"]+)"/.exec(strFromU8(f["3D/3dmodel.model"]))![1].split(" ").map(Number);
  return { raw, x: at[9], plate: strFromU8(f["Metadata/model_settings.config"]), project: JSON.parse(strFromU8(f["Metadata/project_settings.config"])) as Record<string, unknown> };
}

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
  await seedFilaments(sql, "seed");
  owner = await signUp({ sql, pepper: config.pepper, secretKey: config.secretKey }, { email: "nozzle@parsec.test", password: "a-long-enough-password" });
  await sql`update users set role = 'admin', status = 'active' where id = ${owner}`;
  const r = await app.request("/api/auth/login", { method: "POST", headers: { Origin: "http://localhost:5183", "Content-Type": "application/json" }, body: JSON.stringify({ email: "nozzle@parsec.test", password: "a-long-enough-password" }) });
  cookie = (r.headers.get("set-cookie") ?? "").split(";")[0];
  const made = await app.request("/api/projects", { method: "POST", headers: { Origin: "http://localhost:5183", "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify({ name: "Drawers", slug: "drawers" }) });
  expect(made.status).toBeLessThan(300);
  const [pj] = await sql<{ id: number; kind: "generic" }[]>`select id, kind from projects where slug = 'drawers'`;
  project = pj.id;
  const dir = projectDirs(pj).files;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "half.stl"), writeStl(box(W, 200, 13)));
  await sql`insert into parts (project_id, elem, n, colour, qty, page, stl, filament_code) values (${project}, 'half', 1, '10103', 1, 1, 'half.stl', '10103')`;
});
afterAll(() => sql.end());

describe("downloading a plate for a two-nozzle printer", () => {
  it("prints from the nozzle the AMS feeds, moved to where that one reaches", async () => {
    const f = await download(await plateOn("h2d", [350, 320, 325], 162.5, "0003"));
    expect(f.plate).toContain('<metadata key="filament_maps" value="2"/>');
    expect(f.plate).toContain('<metadata key="filament_map_mode" value="Manual"/>');
    expect(f.project).toMatchObject({ filament_map: ["2"], filament_map_mode: "Manual" });
    expect(f.x).toBe(187.5);
  });

  it("stays where it is for an AMS on the left", async () => {
    const f = await download(await plateOn("h2d", [350, 320, 325], 162.5, "0103"));
    expect(f.plate).toContain('<metadata key="filament_maps" value="1"/>');
    expect(f.x).toBe(162.5);
  });

  it("leaves an H2D that hasn't reported, and a one-nozzle H2S, as they were", async () => {
    for (const id of [await plateOn("h2d", [350, 320, 325], 162.5, null), await plateOn("h2s", [340, 320, 340], 170, "0003")]) {
      const f = await download(id);
      expect(f.plate).not.toContain("filament_maps");
      expect(f.project.filament_map_mode).not.toBe("Manual");
      expect([162.5, 170]).toContain(f.x);
    }
  });
});
