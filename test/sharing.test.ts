import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signUp, upsertOwner } from "../src/auth/login.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { createApp } from "../src/server.ts";

/** P-19: sharing projects and printers with people who have an account. */

const app = createApp(() => null);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const j = async (r: Response | Promise<Response>): Promise<any> => (await r).json();
const ADMIN = { email: "admin@parsec.test", password: "integration-admin-password" };
const PASSWORD = "a-long-enough-password";
let ipCounter = 0;

async function req(path: string, init: RequestInit & { cookie?: string; json?: unknown; bearer?: string; ip?: string } = {}) {
  const headers: Record<string, string> = {
    Origin: "http://localhost:5183",
    ...(init.cookie ? { Cookie: init.cookie } : {}),
    ...(init.bearer ? { Authorization: `Bearer ${init.bearer}` } : {}),
    ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
    ...(init.ip ? { "cf-connecting-ip": init.ip } : {}),
  };
  return app.request(path, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
}
const cookieOf = (r: Response) => (r.headers.get("set-cookie") ?? "").split(";")[0];
async function signIn(email: string, password = PASSWORD) {
  const r = await req("/api/auth/login", { method: "POST", json: { email, password }, ip: `10.6.0.${++ipCounter}` });
  expect(r.status).toBe(200);
  return cookieOf(r);
}
/** An active account with a site role. */
async function person(email: string, role: "admin" | "maker" | "member" | "viewer") {
  const id = await signUp({ sql, pepper: config.pepper, secretKey: config.secretKey }, { email, password: PASSWORD });
  await sql`update users set role = ${role}, status = 'active' where id = ${id}`;
  return { id, email, cookie: await signIn(email) };
}
const plate = (projectId: number, printerId: number, pos: number) =>
  sql`insert into plates (project_id, printer_id, filament_code, lego_colours, preset, position, seq, scale, grams, seconds, min_page, pieces, layout)
    values (${projectId}, ${printerId}, '10300', ${[]}, 'standard', ${pos}, ${pos}, 1, 50, 3600, 1, 1, ${sql.json([])})`;

let admin = "";
let host: Awaited<ReturnType<typeof person>>;
let guest: Awaited<ReturnType<typeof person>>;
let stranger: Awaited<ReturnType<typeof person>>;
let looker: Awaited<ReturnType<typeof person>>;
let printer = 0;

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
  await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, ADMIN.email, ADMIN.password);
  admin = await signIn(ADMIN.email, ADMIN.password);
  host = await person("host@parsec.test", "maker");
  guest = await person("guest@parsec.test", "maker");
  stranger = await person("stranger@parsec.test", "maker");
  looker = await person("looker@parsec.test", "viewer");
  printer = (await j(req("/api/printers", { method: "POST", cookie: host.cookie, json: { model: "a1", name: "Host's A1" } }))).id;
}, 60_000);

afterAll(async () => {
  await sql.end();
});

describe("adding people to a project by email", () => {
  let slug = "";
  beforeAll(async () => {
    slug = (await j(req("/api/projects", { method: "POST", cookie: host.cookie, json: { name: "Shared build", printerIds: [] } }))).slug;
  });

  it("adds someone with an account, at the role picked, and lets them in", async () => {
    expect((await req(`/api/p/${slug}/project`, { cookie: guest.cookie })).status).toBe(404);
    const r = await req(`/api/p/${slug}/members`, { method: "POST", cookie: host.cookie, json: { email: " Guest@Parsec.test ", role: "edit" } });
    expect(r.status).toBe(200);
    expect(await j(r)).toMatchObject({ id: guest.id, role: "edit" });
    expect((await req(`/api/p/${slug}/project`, { cookie: guest.cookie })).status).toBe(200);
    const [a] = await sql<{ action: string }[]>`select action from audit_log where target_user_id = ${guest.id} order by id desc limit 1`;
    expect(a.action).toBe("project.member_added");
  });

  it("says when nobody has that email, and never adds yourself", async () => {
    const r = await req(`/api/p/${slug}/members`, { method: "POST", cookie: host.cookie, json: { email: "nobody@parsec.test", role: "view" } });
    expect(r.status).toBe(404);
    expect((await j(r)).error).toMatch(/invite link/);
    expect((await req(`/api/p/${slug}/members`, { method: "POST", cookie: host.cookie, json: { email: host.email, role: "view" } })).status).toBe(403);
  });

  it("is for the project's owners only", async () => {
    expect((await req(`/api/p/${slug}/members`, { method: "POST", cookie: guest.cookie, json: { email: stranger.email, role: "view" } })).status).toBe(403);
  });

  it("offers people you share something with as quick picks, and nobody else", async () => {
    const picks = (await j(req("/api/people", { cookie: host.cookie }))).map((p: { email: string }) => p.email);
    expect(picks).toContain(guest.email);
    expect(picks).not.toContain(stranger.email);
    // Searching doesn't widen it for a non-admin.
    const searched = (await j(req("/api/people?q=stranger", { cookie: host.cookie }))).map((p: { email: string }) => p.email);
    expect(searched).not.toContain(stranger.email);
  });

  it("lets an admin search everyone", async () => {
    const found = (await j(req("/api/people?q=strang", { cookie: admin }))).map((p: { email: string }) => p.email);
    expect(found).toEqual([stranger.email]);
  });
});

describe("sharing a printer", () => {
  it("is for its owner: someone else can't share it", async () => {
    expect((await req(`/api/printers/${printer}/shares`, { method: "PUT", cookie: guest.cookie, json: { email: stranger.email, access: "control" } })).status).toBe(404);
  });

  it("at Watch: it's in their printers, live and camera, but they can't command it or print on it", async () => {
    const r = await j(req(`/api/printers/${printer}/shares`, { method: "PUT", cookie: host.cookie, json: { email: guest.email, access: "watch" } }));
    expect(r.shares).toEqual([expect.objectContaining({ id: guest.id, access: "watch" })]);
    const mine = (await j(req("/api/printers", { cookie: guest.cookie }))).find((p: { id: number }) => p.id === printer);
    expect(mine).toMatchObject({ access: "watch", owner: host.email });
    expect((await j(req("/api/printers/live", { cookie: guest.cookie }))).map((p: { id: number }) => p.id)).toContain(printer);
    expect((await req(`/api/printers/${printer}/command`, { method: "POST", cookie: guest.cookie, json: { kind: "pause" } })).status).toBe(404);
    const p = await req("/api/projects", { method: "POST", cookie: guest.cookie, json: { name: "Guest watch", printerIds: [printer] } });
    expect(p.status).toBe(403);
    // Not the LAN settings, and not who else it's shared with.
    expect((await req(`/api/printers/${printer}/shares`, { cookie: guest.cookie })).status).toBe(404);
  });

  it("a stranger doesn't see it at all", async () => {
    expect((await j(req("/api/printers", { cookie: stranger.cookie }))).map((p: { id: number }) => p.id)).not.toContain(printer);
    expect((await j(req("/api/printers/live", { cookie: stranger.cookie }))).map((p: { id: number }) => p.id)).not.toContain(printer);
  });

  let guestSlug = "";
  let guestId = 0;
  it("at Use: they put it on their own projects, and their plates queue after all of the owner's", async () => {
    await req(`/api/printers/${printer}/shares`, { method: "PUT", cookie: host.cookie, json: { userId: guest.id, access: "use" } });
    const g = await j(req("/api/projects", { method: "POST", cookie: guest.cookie, json: { name: "Guest prints", printerIds: [printer] } }));
    guestSlug = g.slug;
    guestId = g.id;
    const h = await j(req("/api/projects", { method: "POST", cookie: host.cookie, json: { name: "Host prints", printerIds: [printer] } }));
    // The guest's project is first in its owner's list and the host's last; the host's still goes first on the host's printer.
    await plate(guestId, printer, 1);
    await plate(guestId, printer, 2);
    await plate(h.id, printer, 1);

    const hostView = (await j(req("/api/schedule", { cookie: host.cookie }))).printers.find((p: { id: number }) => p.id === printer);
    expect(hostView.slots.map((s: { projectId: number }) => s.projectId)).toEqual([h.id, guestId, guestId]);
    // The owner sees whose plates they are, and can open them to start them.
    expect(hostView.slots[1]).toMatchObject({ slug: guestSlug, project: "Guest prints" });
    expect((await req(`/api/p/${guestSlug}/project`, { cookie: host.cookie })).status).toBe(200);

    // The guest sees the same queue; the owner's project is not named.
    const guestView = (await j(req("/api/schedule", { cookie: guest.cookie }))).printers.find((p: { id: number }) => p.id === printer);
    expect(guestView.slots.map((s: { projectId: number }) => s.projectId)).toEqual([h.id, guestId, guestId]);
    expect(guestView.slots[0]).toMatchObject({ slug: "", project: "Someone else's project" });
    // Nor is it in the printer's history, where the file it printed carries the project's name.
    const [mine] = await sql<{ id: number }[]>`select id from plates where project_id = ${h.id} and printer_id = ${printer} limit 1`;
    await sql`insert into printer_jobs (printer_id, plate_id, name, started_at, ended_at, result) values (${printer}, ${mine.id}, 'parsec-host-prints-X1C-0001-black', now() - interval '2 hours', now(), 'finished')`;
    const history = async (cookie: string) => (await j(req(`/api/printers/${printer}/jobs`, { cookie })))[0];
    expect(await history(guest.cookie)).toMatchObject({ slug: "", project: "Someone else's project", name: "Someone else's plate" });
    expect(await history(host.cookie)).toMatchObject({ name: "parsec-host-prints-X1C-0001-black" });
    // Nor in its live status while it prints.
    await sql`update printers set connection = 'lan' where id = ${printer}`;
    await sql`insert into printer_status (printer_id, connected, plate_id, report, report_at, updated_at) values (${printer}, true, ${mine.id}, ${sql.json({ gcode_state: "RUNNING", subtask_name: "parsec-host-prints-X1C-0001-black", mc_percent: 40 })}, now(), now())
      on conflict (printer_id) do update set connected = true, plate_id = excluded.plate_id, report = excluded.report, report_at = now(), updated_at = now()`;
    const live = async (cookie: string) => (await j(req("/api/printers/live", { cookie }))).find((p: { id: number }) => p.id === printer).telemetry.job;
    expect(await live(guest.cookie)).toMatchObject({ name: null, percent: 40 });
    expect(await live(host.cookie)).toMatchObject({ name: "parsec-host-prints-X1C-0001-black", percent: 40 });
    await sql`delete from printer_status where printer_id = ${printer}`;
    await sql`update printers set connection = 'none' where id = ${printer}`;
    // And the hands-on jobs on it are the owner's, not theirs.
    expect((await j(req("/api/schedule", { cookie: guest.cookie }))).jobs.filter((x: { printerId: number }) => x.printerId === printer)).toEqual([]);
  });

  it("the owner can mark a guest's plate on their printer, but nothing else of the guest's project", async () => {
    const [pl] = await sql<{ id: number }[]>`select id from plates where project_id = ${guestId} order by position limit 1`;
    expect((await req(`/api/p/${guestSlug}/plates/${pl.id}/start`, { method: "POST", cookie: host.cookie })).status).toBe(200);
    expect((await req(`/api/p/${guestSlug}/plates/${pl.id}/start`, { method: "POST", cookie: stranger.cookie })).status).toBe(404);
    expect((await req(`/api/p/${guestSlug}/plan`, { method: "POST", cookie: host.cookie, json: { dryRun: true } })).status).toBe(403);
  });

  it("at Control: they can command it (here, it has no live status yet)", async () => {
    await req(`/api/printers/${printer}/shares`, { method: "PUT", cookie: host.cookie, json: { userId: guest.id, access: "control" } });
    const r = await req(`/api/printers/${printer}/command`, { method: "POST", cookie: guest.cookie, json: { kind: "pause" } });
    expect(r.status).toBe(409);
    expect((await j(r)).error).toMatch(/live status/);
  });

  it("a site Viewer only ever watches, whatever it's shared at", async () => {
    await req(`/api/printers/${printer}/shares`, { method: "PUT", cookie: host.cookie, json: { email: looker.email, access: "control" } });
    const mine = (await j(req("/api/printers", { cookie: looker.cookie }))).find((p: { id: number }) => p.id === printer);
    expect(mine.access).toBe("watch");
    expect((await req(`/api/printers/${printer}/command`, { method: "POST", cookie: looker.cookie, json: { kind: "pause" } })).status).toBe(403);
  });

  it("stopping pauses it on their projects that have printed on it, and detaches it from the rest", async () => {
    const r = await j(req(`/api/printers/${printer}/shares`, { method: "PUT", cookie: host.cookie, json: { userId: guest.id, access: null } }));
    expect(r.shares.map((s: { id: string }) => s.id)).not.toContain(guest.id);
    // The guest's project has a plate printing on it, so it stays attached but paused; nothing more queues there.
    const [pp] = await sql<{ paused: boolean }[]>`select paused from project_printers where project_id = ${guestId} and printer_id = ${printer}`;
    expect(pp.paused).toBe(true);
    expect((await j(req("/api/printers", { cookie: guest.cookie }))).map((p: { id: number }) => p.id)).not.toContain(printer);
    const [a] = await sql<{ action: string }[]>`select action from audit_log where target_user_id = ${guest.id} order by id desc limit 1`;
    expect(a.action).toBe("printer.unshared");
  });

  it("an API token can't share printers or look people up", async () => {
    const t = await j(req("/api/me/tokens", { method: "POST", cookie: host.cookie, json: { name: "bot", scope: "write" } }));
    expect((await req(`/api/printers/${printer}/shares`, { method: "PUT", bearer: t.token, json: { email: guest.email, access: "watch" } })).status).toBe(403);
    expect((await req("/api/people", { bearer: t.token })).status).toBe(403);
  });
});
