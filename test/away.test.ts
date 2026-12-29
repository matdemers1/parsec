import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { seedDemo } from "../src/demo/seed.ts";
import { settleReturns } from "../src/domain/away.ts";
import { dispatch, type DispatchInput, type DPlate, type Lane } from "../src/domain/dispatch.ts";
import { nextStart, type HandsOn } from "../src/domain/handsOn.ts";
import { replan } from "../src/domain/service.ts";
import { planDays } from "../src/domain/today.ts";
import { SEED_DIR } from "../src/routes/api.ts";
import { createApp } from "../src/server.ts";

/** Time away from the printers, and a printer that's down for maintenance until it's back. */

const H = 3600_000;
const T0 = Date.UTC(2026, 11, 29, 12); // Tuesday noon
const WEEK: HandsOn = { tz: "UTC", week: Array.from({ length: 7 }, () => [[8 * 60, 22 * 60]]) };
const at = (h: number) => T0 + h * H;
const gone = (a: number, b: number) => ({ from: new Date(at(a)), to: new Date(at(b)) });

describe("starting plates around a time away", () => {
  it("waits until they're back, and then for their hours", () => {
    const next = nextStart(WEEK, [gone(2, 50)]); // Tue 2 PM to Thu 2 PM
    expect(next(at(1))).toBe(at(1));
    expect(next(at(2))).toBe(at(50));
    expect(nextStart(WEEK, [gone(2, 38)])(at(20))).toBe(at(44)); // back Thu 2 AM: 8 AM
  });
  it("goes past two in a row, any hour of the day too, and never answers a time that never comes", () => {
    const any: HandsOn = { tz: "UTC", week: Array.from({ length: 7 }, () => []) };
    expect(nextStart(any, [gone(2, 5), gone(5, 9)])(at(3))).toBe(at(9));
    expect(nextStart(WEEK, [gone(2, 5)])(Infinity)).toBe(Infinity);
  });
  it("has no free time while they're away", () => {
    const [d] = planDays({ now: at(0), handsOn: WEEK, away: [gone(2, 60)], visits: [], events: [], days: 1 });
    expect(d.free).toBeNull();
    const [e] = planDays({ now: at(0), handsOn: WEEK, away: [gone(5, 60)], visits: [], events: [], days: 1 });
    expect(e.free).toEqual({ from: new Date(at(0)).toISOString(), to: new Date(at(5)).toISOString() });
  });
});

describe("the last plate before they go (dispatch rule 13)", () => {
  let id = 0;
  const plate = (hours: number, o: Partial<DPlate> = {}): DPlate => ({ id: ++id, seq: id, filamentCode: "A", filament: "A", hex: "#888888", seconds: hours * 3600, grams: 50, pieces: 1, short: false, ...o });
  const lane = (projectId: number, plates: DPlate[], o: Partial<Lane> = {}): Lane => ({ projectId, slug: "p", project: "P", late: false, rank: projectId, material: "pla-basic", plates, ...o });
  const run = (lanes: Lane[], o: Partial<DispatchInput> = {}) => {
    const a = [gone(6, 72)];
    return dispatch({ startAt: at(0), loadedFilament: null, loadedMaterial: null, lanes, horizonHours: 400, maxPlates: 100, spoolGrams: 1000, startable: nextStart(WEEK, a), away: a.map((x) => ({ from: x.from.getTime(), to: x.to.getTime() })), ...o }).slots;
  };

  it("is the project's longest, and the others keep their order after it", () => {
    const [a, b, c, d] = [plate(4), plate(3), plate(20), plate(5)];
    const s = run([lane(1, [a, b, c, d])]);
    expect(s.map((x) => x.plate.id)).toEqual([a.id, c.id, b.id, d.id]);
    expect(s.map((x) => x.why)).toEqual(["order", "away", "order", "order"]);
    expect(s[1].start).toBe(at(4));
    expect(s[2].start).toBeGreaterThanOrEqual(at(72));
    expect(new Set(s.map((x) => x.plate.id)).size).toBe(4);
  });
  it("leaves the order of projects alone, a color being finished, and plates that can't print", () => {
    const [a, b] = [plate(8), plate(30)];
    expect(run([lane(1, [a]), lane(2, [b])])[0].plate.id).toBe(a.id);
    const [x, y, z] = [plate(8), plate(9), plate(40, { filamentCode: "B" })];
    expect(run([lane(1, [x, z, y], { focus: "A" })])[0].plate.id).toBe(y.id);
    const [p, q] = [plate(8), plate(40, { short: true })];
    expect(run([lane(1, [p, q])])[0].plate.id).toBe(p.id);
  });
  it("fits it before a time the printer is down", () => {
    const [a, b, c] = [plate(8), plate(20), plate(60)];
    expect(run([lane(1, [a, b, c])], { blocked: [{ from: at(30), to: at(90) }] })[0].plate.id).toBe(b.id);
  });
  it("plans nothing on a printer nobody knows the return of", () => {
    const [a, b] = [plate(2), plate(30)];
    expect(run([lane(1, [a, b])], { away: undefined, startable: undefined, blocked: [{ from: at(5), to: Infinity }] }).map((s) => s.plate.id)).toEqual([a.id]);
  });
});

const app = createApp(() => null);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const j = async (r: Response | Promise<Response>): Promise<any> => (await r).json();
let cookie = "", other = "", password = "", owner = "";
let printer = 0, project = 0, slug = "";
let n = 0;
const req = (path: string, method = "GET", json?: unknown, as = cookie) =>
  app.request(path, { method, headers: { Origin: "http://localhost:5183", Cookie: as, "cf-connecting-ip": `10.61.0.${++n}`, ...(json !== undefined ? { "Content-Type": "application/json" } : {}) }, body: json !== undefined ? JSON.stringify(json) : undefined });
const signIn = async (email: string) => ((await req("/api/auth/login", "POST", { email, password }, "")).headers.get("set-cookie") ?? "").split(";")[0];
const queued = async (where: "on" | "off") => (await sql<{ id: number; elems: string }[]>`
  select p.id, (select string_agg(i.elem || ':' || i.count, ',' order by i.elem) from plate_items i where i.plate_id = p.id) as elems from plates p
  where p.project_id = ${project} and p.status = 'queued' and (p.printer_id = ${printer}) = ${where === "on"} order by p.id`);
const pieces = async () => (await sql<{ n: number }[]>`select coalesce(sum(i.count), 0)::int as n from plate_items i join plates p on p.id = i.plate_id where p.project_id = ${project} and p.status = 'queued'`)[0].n;
const lane = async () => (await j(req("/api/schedule?days=14&waiting=1"))).printers.find((p: { id: number }) => p.id === printer);

describe("over the API", () => {
  beforeAll(async () => {
    await sql.unsafe("drop schema if exists public cascade; create schema public;");
    await migrate();
    const demo = await seedDemo(sql, { seedDir: SEED_DIR, secretKey: config.secretKey, pepper: config.pepper, baseUrl: config.baseUrl });
    password = demo.password;
    // A project of the printers' owner that prints on more than one of them.
    const [p] = await sql<{ id: number; slug: string; owner: string; email: string }[]>`
      select pj.id, pj.slug, m.user_id as owner, u.email from projects pj join project_members m on m.project_id = pj.id and m.role = 'owner' join users u on u.id = m.user_id
      where pj.archived_at is null and not pj.setup and not pj.runout
        and (select count(*) from project_printers pp join printers pr on pr.id = pp.printer_id and pr.owner_id = m.user_id where pp.project_id = pj.id and not pp.paused) > 1
        and (select count(*) from plates x where x.project_id = pj.id and x.status = 'queued') > 1 order by pj.id limit 1`;
    ({ id: project, slug, owner } = p);
    cookie = await signIn(p.email);
    other = await signIn((await sql<{ email: string }[]>`select email from users where id <> ${owner} and status = 'active' and role <> 'viewer' order by email limit 1`)[0].email);
    await replan(sql, project, owner);
    [{ id: printer }] = await sql<{ id: number }[]>`select printer_id as id from plates where project_id = ${project} and status = 'queued' group by 1 order by count(*) desc limit 1`;
  }, 90_000);
  afterAll(() => sql.end());

  it("plans nothing to start while you're away, and says so on Today", async () => {
    const from = new Date(Date.now() - H), to = new Date(Date.now() + 60 * H);
    const a = await j(req("/api/me/away", "POST", { from, to, note: "Visiting" }));
    const p = await lane();
    expect(p.slots.length).toBeGreaterThan(0);
    for (const s of p.slots) expect(Date.parse(s.start)).toBeGreaterThanOrEqual(to.getTime());
    const t = await j(req("/api/today"));
    expect(t.away).toEqual({ from: from.toISOString(), to: to.toISOString() });
    expect(t.todo.filter((x: { kind: string }) => x.kind === "start")).toEqual([]);
    expect((await j(req("/api/workspace"))).attention.filter((x: { kind: string }) => x.kind === "idle")).toEqual([]);
    expect((await req(`/api/me/away/${a.id}`, "DELETE", undefined, other)).status).toBe(404);
    expect((await req(`/api/me/away/${a.id}`, "DELETE")).status).toBe(200);
    expect(Date.parse((await lane()).slots[0].start)).toBeLessThan(to.getTime());
  });

  it("refuses times that make no sense", async () => {
    const d = (h: number) => new Date(Date.now() + h * H);
    expect((await req("/api/me/away", "POST", { from: d(5), to: d(4) })).status).toBe(400);
    expect((await req("/api/me/away", "POST", { from: d(1), to: d(24 * 100) })).status).toBe(400);
    expect((await req("/api/me/away", "POST", { from: d(-9), to: d(-4) })).status).toBe(400);
    expect((await req("/api/printer-blocks", "POST", { printerIds: [printer], from: d(1) })).status).toBe(400);
    expect((await req("/api/printer-blocks", "POST", { printerIds: [printer], from: d(1), to: null }, other)).status).toBeGreaterThanOrEqual(403);
  });

  it("keeps a printer's plates waiting when asked to, with no date that counts them", async () => {
    const before = await queued("on");
    const { blocks, moved } = await j(req("/api/printer-blocks", "POST", { printerIds: [printer], from: new Date(Date.now() - 1000), to: null, note: "At the shop", plates: "keep" }));
    expect(moved).toBeNull();
    expect(await queued("on")).toEqual(before);
    const p = await lane();
    expect(p.slots).toEqual([]);
    expect(p.blocks[0]).toMatchObject({ to: null, note: "At the shop", moved: false });
    const ws = await j(req("/api/workspace"));
    expect(ws.printers.find((x: { id: number }) => x.id === printer).down).toMatchObject({ to: null, note: "At the shop" });
    const road = await j(req(`/api/p/${slug}/road`));
    expect(road.needsPrinter).toBe(p.name);
    expect((await j(req(`/api/printers/${printer}/blocks/${blocks[0].id}`, "DELETE"))).failed).toEqual([]);
    expect((await lane()).slots.length).toBeGreaterThan(0);
    expect(await queued("on")).toEqual(before);
  });

  it("moves them to the other printers when asked to, losing no piece, and gives it plates again when it's back", async () => {
    const all = await pieces();
    const before = (await queued("on")).length;
    const { blocks, moved } = await j(req("/api/printer-blocks", "POST", { printerIds: [printer], from: new Date(Date.now() - 1000), to: null, plates: "move" }));
    expect(moved.plates).toBeGreaterThan(0);
    expect(moved.failed).toEqual([]);
    expect(await pieces()).toBe(all);
    const left = await queued("on");
    expect(left.length).toBeLessThan(before);
    // A re-plan while it's away leaves it alone.
    await replan(sql, project, owner);
    expect((await queued("on")).map((p) => p.id)).toEqual(left.map((p) => p.id));
    expect(await pieces()).toBe(all);
    await req(`/api/printers/${printer}/blocks/${blocks[0].id}`, "DELETE");
    expect((await queued("on")).length).toBeGreaterThan(left.length);
    expect(await pieces()).toBe(all);
  });

  it("leaves what it still prints before it goes", async () => {
    const slots = (await lane()).slots;
    const mine = slots.filter((s: { projectId: number; waits?: boolean }) => s.projectId === project && !s.waits);
    const first = mine[0] ?? null;
    if (!first) return;
    const { blocks } = await j(req("/api/printer-blocks", "POST", { printerIds: [printer], from: new Date(Date.parse(first.end) + 60_000), to: null, plates: "move" }));
    expect((await queued("on")).map((p) => p.id)).toContain(first.id);
    await req(`/api/printers/${printer}/blocks/${blocks[0].id}`, "DELETE");
  });

  it("gives it plates again by itself once its time is over", async () => {
    const { blocks } = await j(req("/api/printer-blocks", "POST", { printerIds: [printer], from: new Date(Date.now() - 1000), to: new Date(Date.now() + 48 * H), plates: "move" }));
    const left = (await queued("on")).length;
    expect(await settleReturns(sql)).toBe(0);
    await sql`update printer_blocks set from_at = now() - interval '2 hours', to_at = now() - interval '1 minute' where id = ${blocks[0].id}`;
    expect(await settleReturns(sql)).toBe(1);
    expect((await queued("on")).length).toBeGreaterThan(left);
    expect(await settleReturns(sql)).toBe(0);
  });

  it("doesn't empty a project when its only printer goes", async () => {
    const others = (await sql<{ id: number }[]>`select printer_id as id from project_printers where project_id = ${project} and printer_id <> ${printer} and not paused`).map((r) => r.id);
    await sql`update project_printers set paused = true where project_id = ${project} and printer_id = any(${others}::int[])`;
    await replan(sql, project, owner);
    const before = await pieces();
    expect(before).toBeGreaterThan(0);
    const { blocks } = await j(req("/api/printer-blocks", "POST", { printerIds: [printer], from: new Date(Date.now() - 1000), to: null, plates: "move" }));
    expect(await queued("off")).toEqual([]);
    expect(await pieces()).toBe(before);
    await replan(sql, project, owner);
    expect(await pieces()).toBe(before);
    await req(`/api/printers/${printer}/blocks/${blocks[0].id}`, "DELETE");
    await sql`update project_printers set paused = false where project_id = ${project} and printer_id = any(${others}::int[])`;
  });
});
