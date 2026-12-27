import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { DemoRefused, seedDemo } from "../src/demo/seed.ts";
import { SEED_DIR } from "../src/routes/api.ts";
import { projectRoad } from "../src/domain/road.ts";
import { overview } from "../src/domain/service.ts";
import { workspace } from "../src/domain/workspace.ts";
import { createApp } from "../src/server.ts";
import { triangles } from "../src/demo/shapes.ts";

/** PARSEC-T-37.1: one command fills a fresh install with made-up data for every page, in under a minute. */

const app = createApp(() => null);
const opts = { seedDir: SEED_DIR, secretKey: config.secretKey, pepper: config.pepper, baseUrl: config.baseUrl };
let password = "";
let cookie = "";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function get(path: string): Promise<any> {
  const r = await app.request(path, { headers: { Cookie: cookie, Origin: "http://localhost:5183", "cf-connecting-ip": "10.37.0.1" } });
  expect(r.status, path).toBe(200);
  return r.json();
}

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
});
afterAll(() => sql.end());

describe("demo data", () => {
  it("fills a fresh install in under a minute", async () => {
    const r = await seedDemo(sql, opts);
    password = r.password;
    expect(r.seconds).toBeLessThan(60);
    expect(r.accounts.length).toBe(8);
    expect(r.projects).toBe(8);
    expect(r.plates).toBeGreaterThan(30);
    expect(r.jobs).toBeGreaterThan(20);
  }, 60_000);

  it("is made up: example addresses, no way to reach a printer", async () => {
    const emails = await sql<{ email: string }[]>`select email from users`;
    expect(emails.every((u) => u.email.endsWith("@example.com"))).toBe(true);
    const [{ lan }] = await sql<{ lan: number }[]>`select count(*)::int as lan from printer_lan`;
    expect(lan).toBe(0);
    const ips = await sql<{ ip: string }[]>`select distinct ip from audit_log where ip is not null`;
    // Documentation ranges only (RFC 5737).
    expect(ips.every((r) => /^(192\.0\.2|198\.51\.100|203\.0\.113)\./.test(r.ip))).toBe(true);
  });

  it("has busy, empty and broken cases", async () => {
    const status = await sql<{ status: string; n: number }[]>`select status, count(*)::int as n from plates group by 1`;
    const by = Object.fromEntries(status.map((s) => [s.status, s.n]));
    expect(by.printing).toBe(1);
    expect(by.done).toBeGreaterThan(10);
    expect(by.queued).toBeGreaterThan(5);
    const [{ failed }] = await sql<{ failed: number }[]>`select count(*)::int as failed from printer_jobs where result = 'failed'`;
    expect(failed).toBeGreaterThan(0);
    const [{ empty }] = await sql<{ empty: number }[]>`select count(*)::int as empty from projects p where not exists (select 1 from parts where project_id = p.id)`;
    expect(empty).toBe(1);
    const live = await sql<{ connected: boolean; state: string | null }[]>`select connected, state from printer_status`;
    expect(live.some((s) => s.state === "RUNNING")).toBe(true);
    expect(live.some((s) => !s.connected)).toBe(true);
    const backups = await sql<{ status: string }[]>`select status from backup_runs`;
    expect(backups.some((b) => b.status === "failed")).toBe(true);
    const [{ waiting }] = await sql<{ waiting: number }[]>`select count(*)::int as waiting from users where status = 'pending'`;
    expect(waiting).toBe(2);
  });

  it("signs in and fills the main pages", async () => {
    const r = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:5183", "cf-connecting-ip": "10.37.0.1" },
      body: JSON.stringify({ email: "alex@example.com", password }),
    });
    expect(r.status).toBe(200);
    cookie = (r.headers.get("set-cookie") ?? "").split(";")[0];
    const projects = await get("/api/projects");
    expect(projects.length).toBeGreaterThanOrEqual(6);
    const printers = await get("/api/printers");
    expect(printers.length).toBe(3);
    const stats = await get("/api/stats");
    expect(stats.jobs.length).toBeGreaterThan(20);
    expect(stats.jobs.every((j: { filaments: { metres: number }[] | null }) => (j.filaments ?? []).every((f) => Number.isFinite(f.metres)))).toBe(true);
    const audit = await get("/api/admin/audit");
    expect(audit.entries.length).toBeGreaterThan(20);
    // Oldest first in, so the log reads newest first.
    const times = audit.entries.map((e: { at: string }) => Date.parse(e.at));
    expect(times.slice(1).every((t: number, i: number) => t <= times[i] + 1000)).toBe(true);
    const people = await get("/api/admin/users");
    expect((Array.isArray(people) ? people : people.users).length).toBeGreaterThanOrEqual(8);
    // No default project at the root paths: the session says so, so pages don't ask for one.
    expect((await get("/api/auth/session")).defaultProject).toBe(false);
  });

  it("reads every project together, and says what each project's own page says", async () => {
    const [u] = await sql<{ id: string }[]>`select id from users where email = 'alex@example.com'`;
    let asked = 0;
    const counting = postgres(config.databaseUrl, { ...sql.options, max: 10, debug: () => void asked++ } as never) as unknown as typeof sql;
    try {
      const w = await workspace(counting, u.id);
      asked = 0;
      await workspace(counting, u.id);
      // It took about 300 when each project was read by itself.
      expect(asked).toBeLessThan(60);
      const rows = await sql<{ id: number; slug: string }[]>`select id, slug from projects`;
      const ids = new Map(rows.map((r) => [r.slug, r.id]));
      expect(w.projects.length).toBeGreaterThan(4);
      for (const p of w.projects) {
        const own = await overview(sql, ids.get(p.slug)!);
        expect({ slug: p.slug, ...p.progress }).toEqual({ slug: p.slug, pieces: own.progress.pieces, of: own.progress.of, percent: own.progress.percent });
        expect(p.tooBig).toBe(own.needsSplit.length);
      }
    } finally {
      await counting.end();
    }
  });

  it("says which other projects' plates go before a plate, by name only to people who can see them", async () => {
    const mine = ((await get("/api/projects")) as { id: number; slug: string; name: string; role: string | null; public: boolean; archivedAt: string | null }[]).filter((p) => p.role && !p.archivedAt);
    const { printers } = (await get("/api/schedule?days=14")) as { printers: { slots: { id: number; slug: string }[] }[] };
    const names = new Map(mine.map((p) => [p.name, p]));
    let held = 0;
    for (const p of mine) {
      const road = (await get(`/api/p/${p.slug}/road`)) as Awaited<ReturnType<typeof projectRoad>>;
      for (const pl of road.plates) {
        const slots = printers.find((x) => x.slots.some((s) => s.id === pl.id))?.slots;
        if (!slots) continue;
        // Everything on the printer between this plate and the project's one before it.
        const i = slots.findIndex((s) => s.id === pl.id);
        const before = slots.slice(slots.slice(0, i).findLastIndex((s) => s.slug === p.slug) + 1, i);
        expect((pl.after ?? []).reduce((a, x) => a + x.plates, 0), `${p.slug} ${pl.seq}`).toBe(pl.waits ? 0 : before.length);
        for (const a of pl.after ?? []) expect(before.some((s) => s.slug === names.get(a.project!)!.slug)).toBe(true);
        if (!pl.after) continue;
        held++;
        const same = async (viewer: string | null) => (await projectRoad(sql, p.id, viewer)).plates.find((x) => x.id === pl.id)!.after;
        expect(await same(null)).toBeUndefined();
        // Someone who's in none of these projects.
        const stranger = await same("00000000-0000-0000-0000-000000000000");
        expect(stranger!.map((a) => a.project)).toEqual(pl.after.map((a) => (names.get(a.project!)!.public ? a.project : null)));
      }
    }
    expect(held).toBeGreaterThan(0);
  });

  it("refuses an install that already has accounts", async () => {
    await expect(seedDemo(sql, opts)).rejects.toBeInstanceOf(DemoRefused);
  });

  it("makes closed shapes", () => {
    for (const s of [{ box: [10, 20, 30] }, { cylinder: [5, 10] }, { tube: [10, 8, 5] }, { bracket: [20, 20, 20, 3] }, { tray: [40, 40, 20, 2] }] as const) {
      const t = triangles(s as never);
      expect(t.length % 9, JSON.stringify(s)).toBe(0);
      expect(t.length).toBeGreaterThan(0);
    }
  });
});
