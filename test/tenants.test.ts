import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { signUp, upsertOwner } from "../src/auth/login.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { publicHead } from "../src/domain/publicPage.ts";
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

describe("what a visitor to a public project gets", () => {
  let slug = "";
  let plate = 0;
  beforeAll(async () => {
    const p = await project(host, "Bird feeder", { printerIds: [printer], public: true });
    slug = p.slug;
    await sql`insert into parts (project_id, elem, n, colour, name, qty, page, stl, filament_code) values (${p.id}, 'p1', 1, 'Host Teal', 'Roof', 4, 1, 'roof.stl', ${teal})`;
    [{ id: plate }] = await sql<{ id: number }[]>`insert into plates (project_id, printer_id, filament_code, lego_colours, preset, position, seq, scale, grams, seconds, min_page, pieces, layout, status, done_at, fail_reason, downloaded_at, pinned)
      values (${p.id}, ${printer}, '10300', ${[]}, 'standard', 1, 1, 1, 50, 3600, 1, 1, ${sql.json([])}, 'done', now(), 'supports', now(), true) returning id`;
    await sql`insert into plates (project_id, printer_id, filament_code, lego_colours, preset, position, seq, scale, grams, seconds, min_page, pieces, layout, status, hold_until)
      values (${p.id}, ${printer}, ${teal}, ${[]}, 'standard', 2, 2, 1, 50, 3600, 1, 1, ${sql.json([])}, 'queued', now() + interval '2 days')`;
    await sql`insert into spools (owner_id, code, grams, status) values (${host.id}, ${teal}, 777, 'open')`;
  });

  it("no shelf, no notes on plates, no planner choices of the owner's", async () => {
    const [stock, queues, one, road, info] = await Promise.all([`/stock`, `/queues?done=5`, `/plates/${plate}`, `/road`, `/project`].map((x) => j(req(`/api/p/${slug}${x}`))));
    expect(stock.length).toBeGreaterThan(0);
    for (const s of stock) expect(s).toMatchObject({ onHand: 0, tracked: false, short: false, low: false, needAllProjects: s.needAll });
    const seen = [one, ...queues.printers.flatMap((q: { recent: object[]; queued: object[]; printing: object[] }) => [...q.recent, ...q.queued, ...q.printing])];
    expect(seen.length).toBeGreaterThan(2);
    for (const p of seen) expect(p).toMatchObject({ failReason: null, failedAt: null, downloadedAt: null, holdUntil: null, checkIn: null, pinned: false });
    expect(road.runsOut).toEqual([]);
    expect(info.printers[0]).toMatchObject({ focus: null, nozzleType: null });
    // The owner sees what's hidden.
    expect(await j(req(`/api/p/${slug}/plates/${plate}`, { cookie: host.cookie }))).toMatchObject({ failReason: "supports", pinned: true });
    const own = await j(req(`/api/p/${slug}/stock`, { cookie: host.cookie }));
    expect(own.find((x: { code: string }) => x.code === teal)).toMatchObject({ onHand: 1777, tracked: true });
  });

  it("not that other projects' plates go first on its printer", async () => {
    const secret = await project(host, "Secret lamp", { printerIds: [printer] });
    await sql`update projects set rank = 0 where id = ${secret.id}`;
    await sql`insert into plates (project_id, printer_id, filament_code, lego_colours, preset, position, seq, scale, grams, seconds, min_page, pieces, layout, status)
      values (${secret.id}, ${printer}, '10300', ${[]}, 'standard', 1, 1, 1, 50, 3600, 1, 1, ${sql.json([])}, 'queued')`;
    const after = async (cookie?: string) => (await j(req(`/api/p/${slug}/road`, { cookie }))).plates.map((p: { after?: object[] }) => p.after);
    expect(await after()).toEqual([undefined]);
    expect(await after(host.cookie)).toEqual([[{ project: "Secret lamp", plates: 1, why: "order" }]]);
    await sql`delete from projects where id = ${secret.id}`;
  });

  it("nowhere says who the owner is, until they turn their name on", async () => {
    await sql`update users set display_name = 'Casey Example' where id = ${host.id}`;
    const all = async () => (await Promise.all(["/project", "/overview", "/queues", "/road", "/parts", "/stock", "/activity", "/posts", "/timeline", "/steps", "/settings", "/sources", "/colours"].map(async (x) => (await req(`/api/p/${slug}${x}`)).text()))).join("\n");
    const before = await all();
    expect(before).not.toContain("Casey");
    expect(before).not.toContain(host.email);
    for (const x of ["/members", "/events", "/source-files", "/share-links", "/imports"]) expect((await req(`/api/p/${slug}${x}`)).status, x).toBe(401);
    expect((await req(`/api/p/${slug}/settings`, { method: "PATCH", cookie: host.cookie, json: { showName: true } })).status).toBe(200);
    expect((await j(req(`/api/p/${slug}/project`))).by).toBe("Casey");
    expect(await all()).not.toContain("Example");
    // Never an email address, for someone who hasn't said what they're called.
    await sql`update users set display_name = ${host.email} where id = ${host.id}`;
    expect((await j(req(`/api/p/${slug}/project`))).by).toBeNull();
  });

  it("its link says how it's going in a chat's preview; a private project's says nothing", async () => {
    const html = '<html><head><title>Parsec</title><meta name="description" content="x" /></head><body></body></html>';
    await sql`update projects set name = 'Bird <feeder> $& "2"' where slug = ${slug}`;
    const out = await publicHead(sql, html, slug, "https://parsec.test/");
    expect(out).toContain("<title>Bird &lt;feeder&gt; $&amp; &quot;2&quot;</title>");
    expect(out).toContain(`<meta property="og:url" content="https://parsec.test/p/${slug}" />`);
    expect(out).toContain(`content="https://parsec.test/api/p/${slug}/plates/${plate}/picture.png?bed=1"`);
    await sql`update projects set public = false where slug = ${slug}`;
    expect(await publicHead(sql, html, slug, "https://parsec.test")).toBe(html);
    expect(await publicHead(sql, html, "no-such-thing", "https://parsec.test")).toBe(html);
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
