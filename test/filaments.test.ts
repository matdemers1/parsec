import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signUp, upsertOwner } from "../src/auth/login.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { createApp } from "../src/server.ts";
import { seedCatalogue, setCatalogue, type BambuCatalogue } from "../src/domain/bambuProfiles.ts";
import { overview, seedFilaments } from "../src/domain/service.ts";

/** P-22: any filament, colours of your own, and nozzles per printer. */

const app = createApp(() => null);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const j = async (r: Response | Promise<Response>): Promise<any> => (await r).json();
const ADMIN = { email: "admin@parsec.test", password: "integration-admin-password" };
const PASSWORD = "a-long-enough-password";
let ip = 0;

async function req(path: string, init: RequestInit & { cookie?: string; json?: unknown } = {}) {
  const headers: Record<string, string> = {
    Origin: "http://localhost:5183",
    ...(init.cookie ? { Cookie: init.cookie } : {}),
    ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
    "cf-connecting-ip": `10.22.0.${++ip}`,
  };
  return app.request(path, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
}
async function signIn(email: string, password = PASSWORD) {
  const r = await req("/api/auth/login", { method: "POST", json: { email, password } });
  expect(r.status).toBe(200);
  return (r.headers.get("set-cookie") ?? "").split(";")[0];
}
async function person(email: string) {
  const id = await signUp({ sql, pepper: config.pepper, secretKey: config.secretKey }, { email, password: PASSWORD });
  await sql`update users set role = 'maker', status = 'active' where id = ${id}`;
  return { id, cookie: await signIn(email) };
}

/** The seed's catalogue with what a slicer adds: a 0.6 nozzle on the X1C, PLA Matte, and a carbon-fibre PLA. */
function catalogueWithMore(): BambuCatalogue {
  const cat = seedCatalogue("seed");
  const [name, x1c] = Object.entries(cat.machines).find(([, m]) => m.model === "Bambu Lab X1 Carbon")!;
  cat.machines[name].filaments = { ...x1c.filaments, "Bambu PLA Matte": "Bambu PLA Matte @BBL X1C", "Bambu PLA-CF": "Bambu PLA-CF @BBL X1C" };
  cat.machines["Bambu Lab X1 Carbon 0.6 nozzle"] = { ...x1c, nozzle: 0.6, filaments: { "Bambu PLA Matte": "Bambu PLA Matte @BBL X1C 0.6 nozzle" } };
  cat.lines["Bambu PLA Matte"] = { id: "GFA01", type: "PLA", vendor: "Bambu Lab", density: 1.32, cost: 19.99, hrc: 0, support: false, soluble: false, temp: 220 };
  cat.lines["Bambu PLA-CF"] = { id: "GFA50", type: "PLA-CF", vendor: "Bambu Lab", density: 1.22, cost: 34.99, hrc: 40, support: false, soluble: false, temp: 230 };
  return { ...cat, version: "test", source: "slicer" };
}

let me: Awaited<ReturnType<typeof person>>;
let other: Awaited<ReturnType<typeof person>>;
let x1c = 0;

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
  await seedFilaments(sql, "seed");
  await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, ADMIN.email, ADMIN.password);
  me = await person("maker@parsec.test");
  other = await person("other@parsec.test");
  setCatalogue(catalogueWithMore());
  x1c = (await j(req("/api/printers", { method: "POST", cookie: me.cookie, json: { model: "x1c", name: "My X1C" } }))).id;
}, 60_000);

afterAll(() => setCatalogue(null));

describe("any filament (PARSEC-T-22.2)", () => {
  it("lists every filament line the slicer knows", async () => {
    const r = await j(req("/api/materials", { cookie: me.cookie }));
    expect(r.source).toBe("slicer");
    const matte = r.materials.find((m: { id: string }) => m.id === "bambu-pla-matte");
    expect(matte).toMatchObject({ name: "Bambu PLA Matte", type: "PLA", density: 1.32, seeded: false });
    expect(r.materials.find((m: { id: string }) => m.id === "pla-basic")).toMatchObject({ seeded: true });
  });

  it("adds, changes and removes your own colours, which nobody else sees", async () => {
    const add = await req("/api/filament-colours", { method: "POST", cookie: me.cookie, json: { material: "Bambu PLA Matte", name: "Charcoal", hex: "#333333", costPerKg: 21.5 } });
    expect(add.status).toBe(200);
    const c = await j(add);
    expect(c).toMatchObject({ material: "bambu-pla-matte", name: "Charcoal", hex: "#333333", custom: true, mine: true, costPerKg: 21.5 });
    // The same name twice in one material is refused, and a bad hex.
    expect((await req("/api/filament-colours", { method: "POST", cookie: me.cookie, json: { material: "bambu-pla-matte", name: "charcoal", hex: "#111111" } })).status).toBe(400);
    expect((await req("/api/filament-colours", { method: "POST", cookie: me.cookie, json: { material: "bambu-pla-matte", name: "Teal", hex: "teal" } })).status).toBe(400);
    expect((await req("/api/filament-colours", { method: "POST", cookie: me.cookie, json: { material: "unobtainium", name: "Teal", hex: "#008080" } })).status).toBe(400);

    const mine = await j(req("/api/filament-colours?material=bambu-pla-matte", { cookie: me.cookie }));
    expect(mine.map((f: { name: string }) => f.name)).toEqual(["Charcoal"]);
    expect(await j(req("/api/filament-colours?material=bambu-pla-matte", { cookie: other.cookie }))).toEqual([]);
    // Bambu's own colours come with everyone's list, and can't be changed.
    expect((await j(req("/api/filament-colours?material=pla-basic", { cookie: other.cookie }))).length).toBeGreaterThan(20);
    expect((await req("/api/filament-colours/10101", { method: "PATCH", cookie: me.cookie, json: { name: "Mine now" } })).status).toBe(400);
    expect((await req(`/api/filament-colours/${c.code}`, { method: "PATCH", cookie: other.cookie, json: { name: "Mine now" } })).status).toBe(400);

    expect((await req(`/api/filament-colours/${c.code}`, { method: "PATCH", cookie: me.cookie, json: { hex: "#2B2B2B", costPerKg: null } })).status).toBe(200);
    const [row] = await sql`select hex, cost_per_kg from filaments where code = ${c.code}`;
    expect(row).toEqual({ hex: "#2B2B2B", cost_per_kg: null });
    expect((await req(`/api/filament-colours/${c.code}`, { method: "DELETE", cookie: me.cookie })).status).toBe(200);
    expect(await j(req("/api/filament-colours?material=bambu-pla-matte", { cookie: me.cookie }))).toEqual([]);
  });

  it("switches a project to a filament with no colour list, carrying its colours across", async () => {
    const p = await j(req("/api/projects", { method: "POST", cookie: me.cookie, json: { name: "Matte things", printerIds: [x1c] } }));
    await sql`insert into parts (project_id, elem, n, colour, filament_code, qty, page, stl)
      values (${p.id}, 'a', 1, 'Red', '10200', 2, 1, 'a.stl')`;
    const r = await req(`/api/p/${p.slug}/project`, { method: "PATCH", cookie: me.cookie, json: { material: "PLA Matte" } });
    expect(r.status).toBe(200);
    const [part] = await sql<{ filament_code: string; colour: string }[]>`select filament_code, colour from parts where project_id = ${p.id}`;
    const [f] = await sql`select name, hex, material, owner_id from filaments where code = ${part.filament_code}`;
    expect(f).toMatchObject({ name: "Red", material: "bambu-pla-matte", owner_id: me.id });
    expect(part.colour).toBe("Red");
    // Back to PLA Basic: Bambu's own Red again.
    await req(`/api/p/${p.slug}/project`, { method: "PATCH", cookie: me.cookie, json: { material: "pla-basic" } });
    expect((await sql`select filament_code from parts where project_id = ${p.id}`)[0].filament_code).toBe("10200");
    // A material the catalogue doesn't have is refused.
    expect((await req(`/api/p/${p.slug}/project`, { method: "PATCH", cookie: me.cookie, json: { material: "unobtainium" } })).status).toBe(400);
  });
});

describe("nozzles per printer (PARSEC-T-22.3)", () => {
  it("offers the nozzle sizes Bambu Studio has profiles for", async () => {
    const lib = await j(req("/api/printer-library"));
    expect(lib.find((p: { key: string }) => p.key === "x1c").nozzles).toEqual([0.4, 0.6]);
    expect((await req(`/api/printers/${x1c}`, { method: "PATCH", cookie: me.cookie, json: { nozzle: 0.8 } })).status).toBe(403);
    expect((await req(`/api/printers/${x1c}`, { method: "PATCH", cookie: other.cookie, json: { nozzle: 0.6 } })).status).toBe(404);
    expect((await req(`/api/printers/${x1c}`, { method: "PATCH", cookie: me.cookie, json: { nozzle: 0.6, nozzleType: "hardened_steel" } })).status).toBe(200);
    expect((await sql`select nozzle, nozzle_type from printers where id = ${x1c}`)[0]).toEqual({ nozzle: 0.6, nozzle_type: "hardened_steel" });
    expect((await req(`/api/printers/${x1c}`, { method: "PATCH", cookie: me.cookie, json: { nozzle: 0.4, nozzleType: null } })).status).toBe(200);
  });

  it("leaves a printer out of the plan when its nozzle can't take the filament", async () => {
    const p = await j(req("/api/projects", { method: "POST", cookie: me.cookie, json: { name: "Carbon parts", printerIds: [x1c], material: "bambu-pla-cf" } }));
    const s = await overview(sql, p.id);
    const pr = s.printers.find((x: { id: number }) => x.id === x1c)!;
    expect(pr.unable).toMatch(/needs hardened steel/);
    await req(`/api/printers/${x1c}`, { method: "PATCH", cookie: me.cookie, json: { nozzleType: "hardened_steel" } });
    expect((await overview(sql, p.id)).printers.find((x: { id: number }) => x.id === x1c)!.unable).toBeNull();
  });
});
