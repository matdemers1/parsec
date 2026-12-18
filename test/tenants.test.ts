import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { signUp, upsertOwner } from "../src/auth/login.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { defaultFilament } from "../src/domain/materials.ts";
import { trayFilament } from "../src/domain/runout.ts";
import { setEdition } from "../src/edition.ts";
import { createApp } from "../src/server.ts";

/**
 * Many customers on one server (PARSEC-T-23.3): accounts that share nothing see nothing of each other: not their
 * colours, not their private projects' names, not their emails. On hosted Parsec, slugs can't collide or be guessed,
 * there's no directory of everyone's public projects and no default project at the root.
 */

const app = createApp(() => null);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const j = async (r: Response | Promise<Response>): Promise<any> => (await r).json();
const ADMIN = { email: "admin@parsec.test", password: "integration-admin-password" };
const PASSWORD = "a-long-enough-password";
let ipCounter = 0;

async function req(path: string, init: RequestInit & { cookie?: string; json?: unknown } = {}) {
  const headers: Record<string, string> = {
    Origin: "http://localhost:5183",
    "cf-connecting-ip": `10.7.0.${++ipCounter % 250}`,
    ...(init.cookie ? { Cookie: init.cookie } : {}),
    ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
  };
  return app.request(path, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
}
async function person(email: string) {
  const id = await signUp({ sql, pepper: config.pepper, secretKey: config.secretKey }, { email, password: PASSWORD });
  await sql`update users set role = 'maker', status = 'active' where id = ${id}`;
  const r = await req("/api/auth/login", { method: "POST", json: { email, password: PASSWORD } });
  expect(r.status).toBe(200);
  return { id, email, cookie: (r.headers.get("set-cookie") ?? "").split(";")[0] };
}
const project = async (who: { cookie: string }, name: string, more: Record<string, unknown> = {}) =>
  j(req("/api/projects", { method: "POST", cookie: who.cookie, json: { name, printerIds: [], ...more } }));

let host: Awaited<ReturnType<typeof person>>;
let stranger: Awaited<ReturnType<typeof person>>;
let teal = "";
let printer = 0;

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
  await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, ADMIN.email, ADMIN.password);
  host = await person("host@parsec.test");
  stranger = await person("stranger@parsec.test");
  teal = (await j(req("/api/filament-colours", { method: "POST", cookie: host.cookie, json: { material: "pla-basic", name: "Host Teal", hex: "#13C4A3" } }))).code;
  expect(teal).toMatch(/^c/);
  printer = (await j(req("/api/printers", { method: "POST", cookie: host.cookie, json: { model: "a1", name: "Host's A1" } }))).id;
}, 60_000);

afterEach(() => setEdition("self"));
afterAll(async () => {
  await sql.end();
});

describe("a colour you add is yours (and your projects')", () => {
  it("isn't in a stranger's public project's colour list, and is in yours", async () => {
    const theirs = await project(stranger, "Stranger build", { public: true });
    const anon = await j(req(`/api/p/${theirs.slug}/colours`));
    expect(anon.filaments.map((f: { code: string }) => f.code)).not.toContain(teal);
    const mine = await project(host, "Host build");
    const own = await j(req(`/api/p/${mine.slug}/colours`, { cookie: host.cookie }));
    expect(own.filaments.map((f: { code: string }) => f.code)).toContain(teal);
  });

  it("can't be put on a stranger's shelf or parts by its code", async () => {
    const shelf = await req("/api/shelf/spools", { method: "POST", cookie: stranger.cookie, json: { code: teal } });
    expect(shelf.status).toBe(400);
    expect((await j(req("/api/shelf/spools", { method: "POST", cookie: host.cookie, json: { code: teal } }))).ids).toHaveLength(1);
    const theirs = await project(stranger, "Stranger parts");
    expect((await req(`/api/p/${theirs.slug}/materials`, { method: "PUT", cookie: stranger.cookie, json: { code: teal, elems: [] } })).status).toBe(400);
  });

  it("isn't a stranger's default colour or the colour their AMS spool is matched to", async () => {
    // A filament line with no colour list of Bambu's (the test server has no slicer catalogue, so made up here).
    const black = "ctestblack";
    await sql`insert into filaments (code, name, hex, material, owner_id) values (${black}, 'Black', '#000000', 'test-petg', ${host.id})`;
    const mine = await project(host, "Host PETG");
    const theirs = await project(stranger, "Stranger PETG");
    expect(await defaultFilament(sql, "test-petg", { projectId: mine.id })).toBe(black);
    expect(await defaultFilament(sql, "test-petg", { projectId: theirs.id })).toBeNull();
    const tray = { type: "PLA", brand: "PLA Basic", colour: "13C4A3FF" };
    expect((await trayFilament(sql, tray, host.id))?.code).toBe(teal);
    expect((await trayFilament(sql, tray, stranger.id))?.code).not.toBe(teal);
  });
});

describe("other projects on a shared printer", () => {
  it("a public queue names a private project busy on the printer only to its members", async () => {
    const secret = await project(host, "Secret gift", { printerIds: [printer] });
    const open = await project(host, "Open build", { printerIds: [printer], public: true });
    await sql`insert into plates (project_id, printer_id, filament_code, lego_colours, preset, position, seq, scale, grams, seconds, min_page, pieces, layout, status)
      values (${secret.id}, ${printer}, '10300', ${[]}, 'standard', 1, 7, 1, 50, 3600, 1, 1, ${sql.json([])}, 'printing')`;
    const anon = await j(req(`/api/p/${open.slug}/queues`));
    expect(anon.printers[0].busyElsewhere).toEqual({ project: "another project", seq: null });
    const own = await j(req(`/api/p/${open.slug}/queues`, { cookie: host.cookie }));
    expect(own.printers[0].busyElsewhere).toEqual({ project: "Secret gift", seq: 7 });
  });
});

describe("sharing a printer by account id", () => {
  it("works only for someone you already know, so an id can't be turned into an email", async () => {
    const byId = await req(`/api/printers/${printer}/shares`, { method: "PUT", cookie: host.cookie, json: { userId: stranger.id, access: "watch" } });
    expect(byId.status).toBe(404);
    expect(JSON.stringify(await j(byId))).not.toContain(stranger.email);
    expect((await req(`/api/printers/${printer}/shares`, { method: "PUT", cookie: host.cookie, json: { email: stranger.email, access: "watch" } })).status).toBe(200);
    expect((await req(`/api/printers/${printer}/shares`, { method: "PUT", cookie: host.cookie, json: { userId: stranger.id, access: null } })).status).toBe(200);
  });
});

describe("hosted Parsec", () => {
  it("gives every new project a random slug ending, so the same name never collides", async () => {
    setEdition("hosted");
    const a = await project(host, "Shelf brackets");
    const b = await project(stranger, "Shelf brackets");
    expect(a.slug).toMatch(/^shelf-brackets-[0-9a-f]{6}$/);
    expect(b.slug).toMatch(/^shelf-brackets-[0-9a-f]{6}$/);
    expect(a.slug).not.toBe(b.slug);
    setEdition("self");
    expect((await project(host, "Plain name")).slug).toBe("plain-name");
  });

  it("lists only your own projects: other customers' public projects aren't a directory", async () => {
    const open = await project(host, "Public on hosted", { public: true });
    expect((await j(req("/api/projects"))).map((p: { slug: string }) => p.slug)).toContain(open.slug);
    setEdition("hosted");
    expect((await j(req("/api/projects"))).map((p: { slug: string }) => p.slug)).not.toContain(open.slug);
    expect((await j(req("/api/projects", { cookie: stranger.cookie }))).map((p: { slug: string }) => p.slug)).not.toContain(open.slug);
    expect((await j(req("/api/projects", { cookie: host.cookie }))).map((p: { slug: string }) => p.slug)).toContain(open.slug);
    // Still open to anyone with its link.
    expect((await req(`/api/p/${open.slug}/project`)).status).toBe(200);
  });

  it("has no default project at the root", async () => {
    expect((await req("/api/project")).status).toBe(200);
    setEdition("hosted");
    expect((await req("/api/project")).status).toBe(404);
    expect((await req("/api/public/stats")).status).toBe(404);
  });
});
