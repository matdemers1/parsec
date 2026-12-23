import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signUp } from "../src/auth/login.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { dispatch, type DPlate, type Lane } from "../src/domain/dispatch.ts";
import { createApp } from "../src/server.ts";
import { dayAt, gaps, quietDay } from "../src/shared/schedule.ts";

/** The Schedule's gaps and looking after printers (PARSEC-T-40.2, PARSEC-T-40.3). */

const H = 3600_000;

describe("gaps in a printer's plan", () => {
  it("shows the ones of 12 hours or more, and the open one after the last plate", () => {
    const busy = [{ start: 2 * H, end: 10 * H }, { start: 30 * H, end: 40 * H }, { start: 45 * H, end: 50 * H }];
    expect(gaps(busy, 0, 100 * H)).toEqual([
      { from: 10 * H, to: 30 * H, open: false },
      { from: 50 * H, to: 100 * H, open: true },
    ]);
  });

  it("counts what's printing already, and plates that overlap or touch", () => {
    expect(gaps([{ start: -5 * H, end: 3 * H }, { start: 3 * H, end: 9 * H }, { start: 4 * H, end: 6 * H }], 0, 48 * H)).toEqual([{ from: 9 * H, to: 48 * H, open: true }]);
  });

  it("doesn't call the end of the window open when something is planned after it", () => {
    expect(gaps([{ start: 0, end: H }, { start: 60 * H, end: 70 * H }], 0, 48 * H)).toEqual([{ from: H, to: 48 * H, open: false }]);
  });

  it("a printer with nothing to do is one open gap", () => {
    expect(gaps([], 0, 48 * H)).toEqual([{ from: 0, to: 48 * H, open: true }]);
  });

  it("finds the first whole day nobody prints", () => {
    const now = new Date(2026, 2, 4, 15).getTime();
    const [d1, d2, d3] = [1, 2, 3].map((n) => dayAt(now, n));
    expect(quietDay([[{ start: now, end: d1.from + 9 * H }], [{ start: d2.from + 8 * H, end: d2.from + 9 * H }]], now, 14)).toEqual(d3);
    // A print that runs to midnight still leaves the day after it free.
    expect(quietDay([[{ start: now, end: d1.from }]], now, 14)).toEqual(d1);
    expect(quietDay([], now, 14)).toBeNull();
    expect(quietDay([[{ start: now, end: now + 60 * 24 * H }]], now, 14)).toBeNull();
  });
});

describe("time blocked out (dispatch rule 12)", () => {
  let id = 0;
  const plate = (hours: number): DPlate => ({ id: ++id, seq: id, filamentCode: "A", filament: "A", hex: "#888888", seconds: hours * 3600, grams: 50, pieces: 1, short: false });
  const lane = (plates: DPlate[]): Lane => ({ projectId: 1, slug: "p", project: "P", late: false, rank: 1, material: "pla-basic", plates });
  const plan = (plates: DPlate[], blocked: { from: number; to: number }[]) =>
    dispatch({ startAt: 0, loadedFilament: null, loadedMaterial: null, lanes: [lane(plates)], horizonHours: 200, maxPlates: 100, spoolGrams: 1000, blocked }).slots.map((s) => [s.start / H, s.end / H]);

  it("plans nothing over it, not even a long plate that would start before it", () => {
    expect(plan([plate(2), plate(20)], [{ from: 10 * H, to: 24 * H }])).toEqual([[0, 2], [24, 44]]);
  });

  it("lets a plate finish right as it begins, and start right as it ends", () => {
    expect(plan([plate(10), plate(4)], [{ from: 10 * H, to: 24 * H }])).toEqual([[0, 10], [24, 28]]);
  });

  it("waits past two times in a row", () => {
    expect(plan([plate(6)], [{ from: 2 * H, to: 4 * H }, { from: 8 * H, to: 10 * H }])).toEqual([[10, 16]]);
  });
});

const app = createApp(() => null);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const j = async (r: Response | Promise<Response>): Promise<any> => (await r).json();
const PASSWORD = "a-long-enough-password";
let n = 0;
const req = (path: string, cookie: string, method = "GET", json?: unknown) =>
  app.request(path, { method, headers: { Origin: "http://localhost:5183", Cookie: cookie, ...(json !== undefined ? { "Content-Type": "application/json" } : {}) }, body: json !== undefined ? JSON.stringify(json) : undefined });
async function person(email: string) {
  const id = await signUp({ sql, pepper: config.pepper, secretKey: config.secretKey }, { email, password: PASSWORD });
  await sql`update users set role = 'maker', status = 'active' where id = ${id}`;
  const r = await app.request("/api/auth/login", { method: "POST", headers: { Origin: "http://localhost:5183", "Content-Type": "application/json", "cf-connecting-ip": `10.7.0.${++n}` }, body: JSON.stringify({ email, password: PASSWORD }) });
  return { id, cookie: (r.headers.get("set-cookie") ?? "").split(";")[0] };
}

describe("looking after a printer", () => {
  let owner: Awaited<ReturnType<typeof person>>, friend: Awaited<ReturnType<typeof person>>, printer = 0, projectId = 0;
  beforeAll(async () => {
    await sql.unsafe("drop schema if exists public cascade; create schema public;");
    await migrate();
    owner = await person("owner@parsec.test");
    friend = await person("friend@parsec.test");
    printer = (await j(req("/api/printers", owner.cookie, "POST", { model: "a1", name: "Desk A1" }))).id;
    await req(`/api/printers/${printer}/shares`, owner.cookie, "PUT", { email: "friend@parsec.test", access: "control" });
    const p = await j(req("/api/projects", owner.cookie, "POST", { name: "Build", printerIds: [printer] }));
    projectId = (await sql<{ id: number }[]>`select id from projects where slug = ${p.slug}`)[0].id;
    // Hands-on at any hour, so plates run back to back.
    await sql`update users set hands_on = ${sql.json({ tz: "UTC", week: Array.from({ length: 7 }, () => [[0, 1440]]) })} where id = ${owner.id}`;
    for (const pos of [1, 2, 3])
      await sql`insert into plates (project_id, printer_id, filament_code, lego_colours, preset, position, seq, scale, grams, seconds, min_page, pieces, layout)
        values (${projectId}, ${printer}, '10300', ${[]}, 'standard', ${pos}, ${pos}, 1, 50, ${8 * 3600}, 1, 1, ${sql.json([])})`;
  }, 60_000);
  afterAll(async () => {
    await sql.end();
  });

  // Filament isn't on the shelf here, so ask for the waiting plates too.
  const sched = async (cookie = owner.cookie) => (await j(req("/api/schedule?days=14&waiting=1", cookie))).printers.find((p: { id: number }) => p.id === printer);
  const ends = (p: { slots: { end: string }[] }) => Date.parse(p.slots.at(-1)!.end);

  it("moves plates off a blocked time, finish dates with them, and puts them back when it's freed", async () => {
    const before = await sched();
    expect(before.slots).toHaveLength(3);
    const from = new Date(Date.now() + 10 * H), to = new Date(Date.now() + 34 * H);
    const r = await req("/api/printer-blocks", owner.cookie, "POST", { printerIds: [printer], from, to });
    expect(r.status).toBe(200);
    const { blocks } = await j(r);
    const after = await sched();
    expect(after.blocks).toHaveLength(1);
    for (const s of after.slots) expect(Date.parse(s.end) <= from.getTime() || Date.parse(s.start) >= to.getTime()).toBe(true);
    expect(ends(after) - ends(before)).toBeGreaterThan(20 * H);
    expect((await req(`/api/printers/${printer}/blocks/${blocks[0].id}`, owner.cookie, "DELETE")).status).toBe(200);
    expect(Math.abs(ends(await sched()) - ends(before))).toBeLessThan(60_000);
  });

  it("is for the printer's owner, even against someone who can control it", async () => {
    const from = new Date(Date.now() + H), to = new Date(Date.now() + 2 * H);
    expect((await req("/api/printer-blocks", friend.cookie, "POST", { printerIds: [printer], from, to })).status).toBe(404);
    expect((await req(`/api/printers/${printer}/cleans`, friend.cookie, "POST")).status).toBe(404);
    const { blocks } = await j(req("/api/printer-blocks", owner.cookie, "POST", { printerIds: [printer], from, to }));
    expect((await req(`/api/printers/${printer}/blocks/${blocks[0].id}`, friend.cookie, "DELETE")).status).toBe(404);
    expect((await req(`/api/printers/${printer}/blocks/${blocks[0].id}`, owner.cookie, "DELETE")).status).toBe(200);
  });

  it("refuses a time that ends before it starts, is over, or runs past two weeks", async () => {
    for (const [a, b] of [[2, 1], [-5, -2], [1, 24 * 15]])
      expect((await req("/api/printer-blocks", owner.cookie, "POST", { printerIds: [printer], from: new Date(Date.now() + a * H), to: new Date(Date.now() + b * H) })).status).toBe(400);
  });

  it("counts hours since its last clean, once one is noted", async () => {
    expect((await sched()).cleaned).toBeNull();
    const { id } = await j(req(`/api/printers/${printer}/cleans`, owner.cookie, "POST"));
    expect((await sched()).cleaned.hours).toBeCloseTo(0, 1);
    await sql`update printer_cleans set at = now() - interval '6 hours' where id = ${id}`;
    await sql`update plates set status = 'done', done_at = now() - interval '1 hour' where project_id = ${projectId} and position = 1`;
    expect((await sched()).cleaned.hours).toBeGreaterThanOrEqual(8);
    expect((await req(`/api/printers/${printer}/cleans/${id}`, owner.cookie, "DELETE")).status).toBe(200);
    expect((await sched()).cleaned).toBeNull();
  });
});
