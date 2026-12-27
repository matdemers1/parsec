import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { Aedes } from "aedes";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TOTP, Secret } from "otpauth";
import { migrate, sql } from "../src/db/index.ts";
import { upsertOwner } from "../src/auth/login.ts";
import { config } from "../src/config.ts";
import { deliver, releaseHeld } from "../src/domain/alerts.ts";
import { replan, seedFilaments, type PlateRow } from "../src/domain/service.ts";
import { platePreview } from "../src/domain/platePreview.ts";
import { loadSteps } from "../src/domain/booklet.ts";
import { createApp } from "../src/server.ts";
import { runJob, SliceError, type SliceBackend } from "../src/domain/slicing.ts";
import { lanError, printerEvents, startWatcher } from "../src/domain/watcher.ts";
import { cameraUpgrade, syncCameras } from "../src/domain/camera.ts";
import { setWatcher } from "../src/routes/api.ts";
import { createServer, request as httpRequest, type Server } from "node:http";
import { serialProbe } from "../src/domain/printers.ts";
import { bounds, parseStl, writeStl, type Down } from "../src/domain/stl.ts";
import { itemTransform, write3mf } from "../src/domain/threemf.ts";
import { decodePreview } from "../src/shared/preview.ts";
import { bambuProject, paintedProject, box } from "./helpers.ts";
import { projectDirs, type Project } from "../src/domain/projects.ts";
import { CHECKED_PAGES, NOT_IN_THE_SHIP } from "../src/domain/bookletChecked.ts";
import { place, problems } from "../src/shared/geom.ts";
import { PART_ROWS, sliceRows } from "./helpers.ts";

const app = createApp(() => null);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const j = async (r: Response | Promise<Response>): Promise<any> => (await r).json();
const EMAIL = "owner@parsec.test";
const PASSWORD = "integration-test-password";
const ORIGIN = { Origin: "http://localhost:5183" };

/** A drop-off link's human pass (PARSEC-P-18), sent on its share calls once a test has one. */
let HUMAN = "";

async function req(path: string, init: RequestInit & { cookie?: string; json?: unknown } = {}) {
  const headers: Record<string, string> = {
    ...ORIGIN,
    ...(init.cookie ? { Cookie: init.cookie } : {}),
    ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
    ...(HUMAN && path.startsWith("/api/share/") ? { "X-Parsec-Human": HUMAN } : {}),
  };
  return app.request(path, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
}

async function signIn(totpCode?: string): Promise<{ status: number; cookie: string; body: { status?: string } }> {
  const res = await req("/api/auth/login", { method: "POST", json: { email: EMAIL, password: PASSWORD, ...(totpCode ? { totpCode } : {}) } });
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
  return { status: res.status, cookie, body: await j(res) };
}

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
  for (const p of PART_ROWS) {
    await sql`insert into parts (project_id, elem, n, colour, qty, page, steps, confidence, stl, vol_mm3, size_x, size_y, size_z, tris, down, preset_auto, preset_rule)
      values (1, ${p.elem}, ${p.n}, ${p.colour}, ${p.qty}, ${p.page}, ${p.steps}, ${p.confidence}, ${p.stl}, ${p.vol_mm3}, ${p.size_x}, ${p.size_y}, ${p.size_z}, ${p.tris}, ${p.down}, ${p.preset_auto}, ${p.preset_rule})`;
  }
  for (const s of sliceRows()) await sql`insert into part_slices (project_id, elem, scale, preset, grams, seconds) values (1, ${s.elem}, ${s.scale}, ${s.preset}, ${s.grams}, ${s.seconds}) on conflict do nothing`;
  await seedFilaments(sql, "seed");
  await loadSteps(sql, 1, "seed");
  await replan(sql, 1, null, "test");
  await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, EMAIL, PASSWORD);
}, 120_000);

afterAll(async () => {
  await sql.end();
});

describe("logged out (PARSEC-REQ-016, PARSEC-REQ-005)", () => {
  it("can read every public page's data", async () => {
    for (const path of ["/api/overview", "/api/parts", "/api/queues", "/api/colours", "/api/settings", "/api/public/stats", "/api/progress/pages", "/api/auth/session", "/api/stock", "/api/posts", "/api/timeline", "/api/steps"]) {
      expect((await req(path)).status, path).toBe(200);
    }
  });
  it("gets 401 for every mutating route", async () => {
    const [plate] = await sql<{ id: number }[]>`select id from plates order by id limit 1`;
    const calls: [string, string, unknown?][] = [
      ["POST", `/api/plates/${plate.id}/start`],
      ["POST", `/api/plates/${plate.id}/done`],
      ["POST", `/api/plates/${plate.id}/failed`],
      ["POST", "/api/events/1/undo"],
      ["POST", "/api/plan"],
      ["PATCH", "/api/parts/4211445", { preset: "standard" }],
      ["PUT", "/api/colours/Black", { code: "10101" }],
      ["POST", "/api/colours/confirm"],
      ["PATCH", "/api/settings", { scale: 3 }],
      ["POST", "/api/auth/totp/enrol"],
      ["POST", "/api/auth/password", { current: "x", next: "yyyyyyyyyyyyy" }],
      ["POST", "/api/stock", { code: "10101", kind: "add", grams: 1000 }],
      ["POST", "/api/shelf/spools", { code: "10101" }],
      ["POST", "/api/posts"],
      ["DELETE", "/api/posts/1"],
      ["POST", "/api/steps/1/dryfit"],
      ["POST", "/api/steps/1/glued", { confirm: true }],
    ];
    for (const [method, path, json] of calls) expect((await req(path, { method, json })).status, `${method} ${path}`).toBe(401);
  });
  it("gets 401 for every file, booklet and 3MF URL", async () => {
    const [plate] = await sql<{ id: number }[]>`select id from plates order by id limit 1`;
    for (const path of ["/files/booklet/page/48.webp", "/files/booklet", "/files/stl/4211445.stl", "/files/thumbs/4211445.png", "/files/print-order", `/api/plates/${plate.id}/3mf`, "/api/events"]) {
      expect((await req(path)).status, path).toBe(401);
    }
  });
  it("can't sign up without the human check, or with a made-up invite", async () => {
    expect((await req("/api/auth/signup", { method: "POST", json: { email: "x@y.z", password: "a-long-enough-password" } })).status).toBe(400);
    expect((await req("/api/auth/signup", { method: "POST", json: { invite: "not-a-real-invite-token", email: "x@y.z", password: "a-long-enough-password", human: "t" } })).status).toBe(404);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from users`;
    expect(n).toBe(1);
  });
});

describe("the checked booklet pages (migration 070)", () => {
  it("moves the 15 pieces and their steps, clears the doubts, and drops only what isn't the ship's", async () => {
    await sql.begin(async (tx) => {
      await tx`insert into unprintable_parts (project_id, elem) select 1, unnest(${[...Object.keys(NOT_IN_THE_SHIP), "999"]}::text[])`;
      await tx.unsafe(readFileSync("src/db/migrations/070_booklet_checked.sql", "utf8"));
      const parts = await tx<{ elem: string; page: number; steps: string; on: number }[]>`
        select p.elem, p.page, p.steps, b.booklet_step as on from parts p join step_parts sp on sp.project_id = p.project_id and sp.elem = p.elem join build_steps b on b.id = sp.step_id
        where p.project_id = 1 and p.elem = any(${Object.keys(CHECKED_PAGES)})`;
      expect(parts).toHaveLength(15);
      for (const p of parts) expect({ page: p.page, steps: p.steps, on: p.on }, p.elem).toEqual({ ...CHECKED_PAGES[p.elem], on: Number(/\d+/.exec(p.steps)![0]) });
      expect((await tx`select 1 from parts where project_id = 1 and confidence <> ''`).length).toBe(0);
      expect(await tx`select elem from unprintable_parts where project_id = 1`).toEqual([{ elem: "999" }]);
      throw new Error("roll back");
    }).catch((e: Error) => {
      if (e.message !== "roll back") throw e;
    });
  });
});

describe("owner sign-in (GL-001)", () => {
  it("rejects a wrong password with one message", async () => {
    const res = await req("/api/auth/login", { method: "POST", json: { email: EMAIL, password: "nope" } });
    expect(res.status).toBe(401);
    expect(await j(res)).toEqual({ error: "invalid credentials" });
  });
  it("refuses a mutating request from another origin", async () => {
    const { cookie } = await signIn();
    const res = await app.request("/api/plan", { method: "POST", headers: { Cookie: cookie, Origin: "https://evil.example" } });
    expect(res.status).toBe(403);
  });
  it("password, then TOTP once enrolled; a code can't be replayed", async () => {
    const first = await signIn();
    let cookie = first.cookie;
    const status = first.status;
    expect(status).toBe(200);
    const enrol = await j(req("/api/auth/totp/enrol", { method: "POST", cookie }));
    const totp = new TOTP({ secret: Secret.fromBase32(enrol.secret), digits: 6, period: 30, algorithm: "SHA1" });
    const now = Date.now();
    expect((await req("/api/auth/totp/confirm", { method: "POST", cookie, json: { code: totp.generate({ timestamp: now }) } })).status).toBe(204);

    const step1 = await signIn();
    expect(step1.body.status).toBe("totp_required");
    expect(step1.cookie).toBe("");
    // The enrolment burned this step; the next one works once.
    const next = totp.generate({ timestamp: now + 30_000 });
    const ok = await signIn(next);
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe("signed_in");
    expect((await signIn(next)).status).toBe(401);
    cookie = ok.cookie;
    const session = await j(req("/api/auth/session", { cookie }));
    expect(session).toMatchObject({ authenticated: true, totpEnrolled: true });
    // Sign out ends the session server-side.
    await req("/api/auth/logout", { method: "POST", cookie });
    expect((await req("/api/plan", { method: "POST", cookie })).status).toBe(401);
    // Back to password-only for the rest of the suite.
    await sql`update credentials set totp_secret = null, totp_confirmed_at = null`;
    await sql`delete from auth_throttle`;
  });
});

describe("queues and check-off (PARSEC-REQ-002, PARSEC-REQ-004)", () => {
  let cookie = "";
  beforeAll(async () => {
    cookie = (await signIn()).cookie;
  });
  const front = async (printer: string) =>
    (await sql<{ id: number; pieces: number; position: number }[]>`
      select p.id, p.pieces, p.position from plates p join printers pr on pr.id = p.printer_id where pr.code = ${printer} and p.status = 'queued' order by p.position limit 1`)[0];
  const printed = async () => (await j(req("/api/overview"))).progress.pieces as number;

  it("start → done credits the plate's pieces; undo takes them back", async () => {
    const p = await front("x1c");
    expect((await req(`/api/plates/${p.id}/start`, { method: "POST", cookie })).status).toBe(200);
    // One plate printing per printer.
    const second = await front("x1c");
    expect((await req(`/api/plates/${second.id}/start`, { method: "POST", cookie })).status).toBe(409);
    const before = await printed();
    const done = await j(req(`/api/plates/${p.id}/done`, { method: "POST", cookie }));
    expect(await printed()).toBe(before + p.pieces);
    expect((await req(`/api/events/${done.eventId}/undo`, { method: "POST", cookie })).status).toBe(200);
    expect(await printed()).toBe(before);
    const [row] = await sql<{ status: string }[]>`select status from plates where id = ${p.id}`;
    expect(row.status).toBe("printing");
  });

  it("failed puts the plate back at the front of the same queue", async () => {
    const [p] = await sql<{ id: number }[]>`select id from plates where printer_id = 1 and status = 'printing'`;
    expect((await req(`/api/plates/${p.id}/failed`, { method: "POST", cookie })).status).toBe(200);
    const f = await front("x1c");
    expect(f.id).toBe(p.id);
    const [row] = await sql<{ fail_count: number }[]>`select fail_count from plates where id = ${p.id}`;
    expect(row.fail_count).toBe(1);
  });

  it("re-planning never touches printing or done plates", async () => {
    const p = await front("h2s");
    await req(`/api/plates/${p.id}/start`, { method: "POST", cookie });
    const q = await front("x1c");
    await req(`/api/plates/${q.id}/done`, { method: "POST", cookie });
    const before = await sql`select id, status, layout from plates where status <> 'queued' order by id`;
    const r = await j(req("/api/plan", { method: "POST", cookie }));
    const after = await sql`select id, status, layout from plates where status <> 'queued' order by id`;
    expect(after).toEqual(before);
    const [{ n }] = await sql<{ n: number }[]>`select coalesce(sum(i.count), 0)::int as n from plate_items i join plates p on p.id = i.plate_id`;
    expect(n).toBe(7489);
    expect(r.needsSplit).toHaveLength(3);
  });

  it("reprinting a done plate's pieces queues them again and leaves the plate as printed", async () => {
    const [d] = await sql<{ id: number; elem: string; count: number }[]>`
      select p.id, i.elem, i.count from plates p join plate_items i on i.plate_id = p.id where p.status = 'done' order by i.count desc limit 1`;
    const queued = async () =>
      (await sql<{ n: number }[]>`select coalesce(sum(i.count), 0)::int as n from plate_items i join plates p on p.id = i.plate_id where p.status = 'queued' and i.elem = ${d.elem}`)[0].n;
    const q0 = await queued();
    const p0 = await printed();
    const layout = (await sql`select layout from plates where id = ${d.id}`)[0];
    expect((await req(`/api/plates/${d.id}/reprint`, { method: "POST", cookie, json: { elem: d.elem, count: 2 } })).status).toBe(200);
    expect(await queued()).toBe(q0 + 2);
    expect(await printed()).toBe(p0 - 2);
    expect((await sql`select layout from plates where id = ${d.id}`)[0]).toEqual(layout);
    expect((await j(req(`/api/plates/${d.id}`))).items.find((i: { elem: string }) => i.elem === d.elem).reprint).toBe(2);
    expect((await req(`/api/plates/${d.id}/reprint`, { method: "POST", cookie, json: { elem: d.elem, count: d.count + 1 } })).status).toBe(409);
    const [queuedPlate] = await sql<{ id: number; elem: string }[]>`select p.id, i.elem from plates p join plate_items i on i.plate_id = p.id where p.status = 'queued' limit 1`;
    expect((await req(`/api/plates/${queuedPlate.id}/reprint`, { method: "POST", cookie, json: { elem: queuedPlate.elem, count: 1 } })).status).toBe(409);
    // Taken back.
    expect((await req(`/api/plates/${d.id}/reprint`, { method: "POST", cookie, json: { elem: d.elem, count: 0 } })).status).toBe(200);
    expect(await queued()).toBe(q0);
    expect(await printed()).toBe(p0);
  });

  it("a finished plate asks how it went; failed pieces print again in one re-plan (print check-in)", async () => {
    const p = await front("x1c");
    expect((await req(`/api/plates/${p.id}/start`, { method: "POST", cookie })).status).toBe(200);
    // Not done yet: nothing to say.
    expect((await j(req(`/api/plates/${p.id}`, { cookie }))).checkIn).toBeNull();
    expect((await req(`/api/plates/${p.id}/check-in`, { method: "POST", cookie, json: { outcome: "good" } })).status).toBe(409);
    const done = await j(req(`/api/plates/${p.id}/done`, { method: "POST", cookie }));
    const v = await j(req(`/api/plates/${p.id}`, { cookie }));
    expect(v.checkIn).toBe("pending");
    const x1c = (await j(req("/api/queues?limit=1", { cookie }))).printers.find((x: { code: string }) => x.code === "x1c");
    expect(x1c.recent.find((r: { id: number }) => r.id === p.id).checkIn).toBe("pending");
    expect((await j(req("/api/workspace", { cookie }))).attention.some((a: { id: string }) => a.id === `checkin-${p.id}`)).toBe(true);
    // The app's window lists it with every part, to go through wherever you are.
    const waiting = async () => ((await j(req("/api/check-ins", { cookie }))).plates as { id: number; slug: string; items: { elem: string; count: number; reprint: number }[] }[]).find((x) => x.id === p.id);
    const w = await waiting();
    expect(w?.slug).toBe("freighter");
    expect(w?.items.map((i) => [i.elem, i.count, i.reprint]).sort()).toEqual(v.items.map((i: { elem: string; count: number }) => [i.elem, i.count, 0]).sort());
    expect((await req("/api/check-ins")).status).toBe(401);
    // Viewers and strangers can't answer; "some" needs a failed piece, and "good" can't have one.
    expect((await req(`/api/plates/${p.id}/check-in`, { method: "POST", cookie, json: { outcome: "good", failed: [{ elem: v.items[0].elem, count: 1 }] } })).status).toBe(409);
    expect((await req(`/api/plates/${p.id}/check-in`, { method: "POST", json: { outcome: "good" } })).status).toBe(401);
    expect((await req(`/api/plates/${p.id}/check-in`, { method: "POST", cookie, json: { outcome: "some", failed: [] } })).status).toBe(409);
    expect((await req(`/api/plates/${p.id}/check-in`, { method: "POST", cookie, json: { outcome: "meh" } })).status).toBe(400);
    // An imported part's id carries its file's name, so it can be long: read, then looked up on the plate.
    const long = "packout-4-drawer-plate-v1-2-packout-plate-right-5x7";
    const answered = await req(`/api/plates/${p.id}/check-in`, { method: "POST", cookie, json: { outcome: "good", failed: [{ elem: long, count: 0 }] } });
    expect([answered.status, ((await answered.json()) as { error: string }).error]).toEqual([409, `plate has no ${long}`]);
    expect((await req(`/api/plates/${p.id}/reprint`, { method: "POST", cookie, json: { elem: long, count: 1 } })).status).toBe(409);

    const [item] = [...v.items].sort((a: { count: number }, b: { count: number }) => b.count - a.count) as { elem: string; count: number }[];
    const queued = async () =>
      (await sql<{ n: number }[]>`select coalesce(sum(i.count), 0)::int as n from plate_items i join plates p on p.id = i.plate_id where p.status = 'queued' and i.elem = ${item.elem}`)[0].n;
    const q0 = await queued();
    const p0 = await printed();
    // Every part on the plate is sent; only the failed ones change.
    const failed = v.items.map((i: { elem: string }) => ({ elem: i.elem, count: i.elem === item.elem ? 1 : 0 }));
    const r = await j(req(`/api/plates/${p.id}/check-in`, { method: "POST", cookie, json: { outcome: "some", failed } }));
    expect(r.outcome).toBe("some");
    expect(r.replan.plates).toBeGreaterThan(0);
    expect(await queued()).toBe(q0 + 1);
    expect(await printed()).toBe(p0 - 1);
    const after = await j(req(`/api/plates/${p.id}`, { cookie }));
    expect(after.checkIn).toBe("some");
    expect(await waiting()).toBeUndefined();
    // The same answer again changes nothing, so nothing re-plans.
    expect(await j(req(`/api/plates/${p.id}/check-in`, { method: "POST", cookie, json: { outcome: "some", failed } }))).toEqual({ outcome: "some", replan: null });
    expect(after.items.find((i: { elem: string }) => i.elem === item.elem).reprint).toBe(1);
    expect((await j(req("/api/workspace", { cookie }))).attention.some((a: { id: string }) => a.id === `checkin-${p.id}`)).toBe(false);
    const [ev] = await sql<{ after: { plateId: number; outcome: string; failed: unknown[] } }[]>`select after from events where action = 'check_in' order by id desc limit 1`;
    expect(ev.after).toMatchObject({ plateId: p.id, outcome: "some", failed: [{ elem: item.elem, count: 1 }] });

    // An answer with nothing failed is refused, and the last answer stands.
    expect((await req(`/api/plates/${p.id}/check-in`, { method: "POST", cookie, json: { outcome: "some", failed: failed.map((f: { elem: string }) => ({ ...f, count: 0 })) } })).status).toBe(409);
    expect(await queued()).toBe(q0 + 1);
    // "All good" on its own leaves a reprint queued; with every count given as 0 it takes it back.
    expect(await j(req(`/api/plates/${p.id}/check-in`, { method: "POST", cookie, json: { outcome: "good" } }))).toEqual({ outcome: "good", replan: null });
    expect(await queued()).toBe(q0 + 1);
    const back = await j(req(`/api/plates/${p.id}/check-in`, { method: "POST", cookie, json: { outcome: "good", failed: failed.map((f: { elem: string }) => ({ ...f, count: 0 })) } }));
    expect(back.replan.plates).toBeGreaterThan(0);
    expect(await queued()).toBe(q0);
    // Nothing queued again: "all good" re-plans nothing.
    const good = await j(req(`/api/plates/${p.id}/check-in`, { method: "POST", cookie, json: { outcome: "good" } }));
    expect(good).toEqual({ outcome: "good", replan: null });
    expect((await j(req(`/api/plates/${p.id}`, { cookie }))).checkIn).toBe("good");
    // The check-in doesn't stand in the way of undoing the plate's "done".
    expect((await req(`/api/events/${done.eventId}/undo`, { method: "POST", cookie })).status).toBe(200);
    expect((await j(req(`/api/plates/${p.id}`, { cookie }))).checkIn).toBeNull();
    // Done again: a fresh question.
    const redone = await j(req(`/api/plates/${p.id}/done`, { method: "POST", cookie }));
    expect((await j(req(`/api/plates/${p.id}`, { cookie }))).checkIn).toBe("pending");
    // Turned off for the project: no question, and saving it re-plans nothing.
    const off = await j(req("/api/settings", { method: "PATCH", cookie, json: { checkIn: false } }));
    expect(off).toEqual({ saved: ["checkIn"] });
    expect((await j(req(`/api/plates/${p.id}`, { cookie }))).checkIn).toBeNull();
    expect((await j(req("/api/workspace", { cookie }))).attention.some((a: { id: string }) => a.id === `checkin-${p.id}`)).toBe(false);
    expect(await waiting()).toBeUndefined();
    await req("/api/settings", { method: "PATCH", cookie, json: { checkIn: true } });
    // Leave the queues as they were for the tests after this one: the plate back at the front of its queue.
    expect((await req(`/api/events/${redone.eventId}/undo`, { method: "POST", cookie })).status).toBe(200);
    expect((await req(`/api/plates/${p.id}/failed`, { method: "POST", cookie })).status).toBe(200);
  });

  it("Today: what's next, a taken 3MF, a plate put off, and why a print failed (PARSEC-P-39)", async () => {
    expect((await req("/api/today")).status).toBe(401);
    const day = await j(req("/api/today", { cookie }));
    expect(day.days).toHaveLength(3);
    expect(day.printers).toBeGreaterThan(0);

    const p = await front("x1c");
    const col = async () => (await sql<{ status: string; downloaded: boolean; held: boolean; failedAt: number[] | null; failReason: string | null }[]>`
      select status, downloaded_at is not null as downloaded, hold_until is not null as held, failed_at as "failedAt", fail_reason as "failReason" from plates where id = ${p.id}`)[0];
    // Taking the file marks the plate, and a re-plan leaves it alone: it may be on a printer already.
    await sql`update plates set downloaded_at = now() where id = ${p.id}`;
    await req("/api/plan", { method: "POST", cookie });
    expect((await col())?.status).toBe("queued");

    // Put off, up to two days, and taken back. Only by someone who can edit.
    const hold = (until: string | null, more: object = { cookie }) => req(`/api/p/freighter/plates/${p.id}/hold`, { method: "POST", ...more, json: { until } });
    expect((await hold(new Date(Date.now() + 3600_000).toISOString(), {})).status).toBe(401);
    expect((await hold(new Date(Date.now() + 72 * 3600_000).toISOString())).status).toBe(400);
    expect((await hold(new Date(Date.now() + 3600_000).toISOString())).status).toBe(200);
    expect((await col()).held).toBe(true);
    expect((await hold(null)).status).toBe(200);
    expect((await col()).held).toBe(false);

    await req(`/api/plates/${p.id}/start`, { method: "POST", cookie });
    const done = await j(req(`/api/plates/${p.id}/done`, { method: "POST", cookie }));
    const { items } = await j(req(`/api/plates/${p.id}`));
    const answer = { outcome: "some", failed: [{ elem: items[0].elem, count: 1 }], at: [0], reason: "lifted" };
    expect((await req(`/api/plates/${p.id}/check-in`, { method: "POST", cookie, json: { ...answer, reason: "gremlins" } })).status).toBe(400);
    expect((await req(`/api/plates/${p.id}/check-in`, { method: "POST", cookie, json: answer })).status).toBe(200);
    expect(await col()).toMatchObject({ failedAt: [0], failReason: "lifted" });
    // Everything back as it was for the tests after this one.
    await req(`/api/plates/${p.id}/check-in`, { method: "POST", cookie, json: { outcome: "good", failed: [{ elem: items[0].elem, count: 0 }] } });
    expect(await col()).toMatchObject({ failedAt: null, failReason: null });
    expect((await req(`/api/events/${done.eventId}/undo`, { method: "POST", cookie })).status).toBe(200);
    expect((await req(`/api/plates/${p.id}/failed`, { method: "POST", cookie })).status).toBe(200);
  });

  it("how you print is kept for you (PARSEC-T-39.3)", async () => {
    expect((await j(req("/api/auth/session", { cookie }))).printFrom).toBe("studio");
    expect((await req("/api/me", { method: "PATCH", cookie, json: { printFrom: "app" } })).status).toBe(200);
    expect((await j(req("/api/auth/session", { cookie }))).printFrom).toBe("app");
    expect((await req("/api/me", { method: "PATCH", cookie, json: { printFrom: "fax" } })).status).toBe(400);
    await req("/api/me", { method: "PATCH", cookie, json: { printFrom: "studio" } });
  });

  it("a scale change re-plans: 300% holds 14 part types out", async () => {
    const r = await j(req("/api/settings", { method: "PATCH", cookie, json: { scale: 3 } }));
    expect(r.needsSplit).toHaveLength(14);
    await req("/api/settings", { method: "PATCH", cookie, json: { scale: 2.5 } });
  });

  it("a preset flip changes the part and the plan", async () => {
    const res = await req("/api/parts/4211445", { method: "PATCH", cookie, json: { preset: "standard" } });
    expect(res.status).toBe(200);
    const parts = (await j(req("/api/parts"))).parts as { elem: string; preset: string; presetOverridden: boolean }[];
    expect(parts.find((p) => p.elem === "4211445")).toMatchObject({ preset: "standard", presetOverridden: true });
    const [pl] = await sql<{ preset: string }[]>`select p.preset from plates p join plate_items i on i.plate_id = p.id where i.elem = '4211445' and p.status = 'queued' limit 1`;
    expect(pl.preset).toBe("standard");
  });

  it("a clearance fit shrinks the part across, keeps its length, and resets", async () => {
    const pin = async () => ((await j(req("/api/parts"))).parts as { elem: string; size: number[]; fitScale: number[] | null; fitNote: string }[]).find((p) => p.elem === "4121715")!;
    const before = await pin();
    expect(before.fitScale).toBeNull();
    const note = "Pin fit test at 250%: 95% across";
    expect((await req("/api/parts/4121715", { method: "PATCH", cookie, json: { fitScale: [0.95, 0.95, 1], fitNote: note } })).status).toBe(200);
    const fitted = await pin();
    expect(fitted).toMatchObject({ fitScale: [0.95, 0.95, 1], fitNote: note });
    expect(fitted.size[0]).toBeCloseTo(before.size[0] * 0.95);
    expect(fitted.size[2]).toBeCloseTo(before.size[2]);
    expect((await req("/api/parts/4121715", { method: "PATCH", cookie, json: { fitScale: [2, 1, 1] } })).status).toBe(400);
    expect((await req("/api/parts/4121715", { method: "PATCH", cookie, json: {} })).status).toBe(400);
    expect((await req("/api/parts/4121715", { method: "PATCH", cookie, json: { fitScale: null } })).status).toBe(200);
    expect(await pin()).toMatchObject({ fitScale: null, fitNote: "" });
  });

  it("fit zones shrink part of a part (its pins), and come off again", async () => {
    type P = { elem: string; size: number[]; fitZones: unknown[] | null; fitNote: string };
    const part = async () => ((await j(req("/api/parts"))).parts as P[]).find((p) => p.elem === "4121715")!;
    const before = await part();
    expect(before.fitZones).toBeNull();
    const zones = [{ axis: "y", at: [8, 0], from: 0, to: 8, r: 3.25, across: 0.95 }];
    expect((await req("/api/parts/4121715", { method: "PATCH", cookie, json: { fitZones: zones, fitNote: "pins 95%" } })).status).toBe(200);
    const zoned = await part();
    expect(zoned).toMatchObject({ fitZones: zones, fitNote: "pins 95%" });
    expect(zoned.size).toEqual(before.size);
    expect((await req("/api/parts/4121715", { method: "PATCH", cookie, json: { fitZones: [{ ...zones[0], across: 0.2 }] } })).status).toBe(400);
    expect((await req("/api/parts/4121715", { method: "PATCH", cookie, json: { fitZones: [{ ...zones[0], from: 8, to: 0 }] } })).status).toBe(400);
    expect((await req("/api/parts/4121715", { method: "PATCH", cookie, json: { fitZones: null } })).status).toBe(200);
    expect((await part()).fitZones).toBeNull();
  });

  it("a part's brim can be turned off and back on without re-planning", async () => {
    const brim = async () => ((await j(req("/api/parts"))).parts as { elem: string; noBrim: boolean }[]).find((p) => p.elem === "4121715")!.noBrim;
    expect(await brim()).toBe(false);
    const plates = async () => (await sql<{ id: number; layout: unknown }[]>`select id, layout from plates order by id`).map((p) => JSON.stringify(p));
    const before = await plates();
    expect(await j(req("/api/parts/4121715", { method: "PATCH", cookie, json: { noBrim: true } }))).toMatchObject({ ok: true, noBrim: true });
    expect(await brim()).toBe(true);
    expect(await plates()).toEqual(before);
    expect((await req("/api/parts/4121715", { method: "PATCH", cookie, json: { noBrim: "yes" } })).status).toBe(400);
    expect((await req("/api/parts/4121715", { method: "PATCH", cookie, json: { noBrim: false } })).status).toBe(200);
    expect(await brim()).toBe(false);
  });

  it("a part's supports can be turned on from its plate without re-planning, and the plate says so", async () => {
    const plates = async () => (await sql<{ id: number; layout: unknown }[]>`select id, layout from plates order by id`).map((p) => JSON.stringify(p));
    const before = await plates();
    const [pl] = await sql<{ id: number }[]>`select p.id from plates p join plate_items i on i.plate_id = p.id where i.elem = '4121715' and p.status = 'queued' limit 1`;
    const onPlate = async () => ((await j(req(`/api/plates/${pl.id}`))).items as { elem: string; supports: boolean }[]).find((i) => i.elem === "4121715")!.supports;
    expect(await onPlate()).toBe(false);
    expect(await j(req("/api/parts/4121715", { method: "PATCH", cookie, json: { supports: true } }))).toMatchObject({ ok: true, supports: true });
    expect(await onPlate()).toBe(true);
    expect(((await j(req("/api/parts"))).parts as { elem: string; supports: boolean }[]).find((p) => p.elem === "4121715")!.supports).toBe(true);
    expect(await plates()).toEqual(before);
    expect((await req("/api/parts/4121715", { method: "PATCH", cookie, json: { supports: "yes" } })).status).toBe(400);
    expect((await req("/api/parts/4121715", { method: "PATCH", cookie, json: { supports: false } })).status).toBe(200);
    expect(await onPlate()).toBe(false);
  });

  it("a part's holes can be made bigger without re-planning, and the 3MF carries it for that part only", async () => {
    const hole = async () => ((await j(req("/api/parts"))).parts as { elem: string; holeMm: number }[]).find((p) => p.elem === "4211865")!.holeMm;
    const plates = async () => (await sql<{ id: number; layout: unknown }[]>`select id, layout from plates order by id`).map((p) => JSON.stringify(p));
    const before = await plates();
    expect(await j(req("/api/parts/4211865", { method: "PATCH", cookie, json: { holeMm: 0.3 } }))).toMatchObject({ ok: true, holeMm: 0.3 });
    expect(await hole()).toBe(0.3);
    expect(await plates()).toEqual(before);
    expect((await req("/api/parts/4211865", { method: "PATCH", cookie, json: { holeMm: 2 } })).status).toBe(400);
    expect((await req("/api/parts/4211865", { method: "PATCH", cookie, json: { holeMm: 0 } })).status).toBe(200);
    expect(await hole()).toBe(0);
    // Bambu's per-object hole compensation, on the pieces of that part and no others.
    const pieces = [{ elem: "a", x: 50, y: 50, rot: 0, down: "-z" as Down }, { elem: "b", x: 120, y: 50, rot: 0, down: "-z" as Down }, { elem: "a", x: 50, y: 120, rot: 0, down: "-z" as Down }];
    const meshes = new Map([["a", box(8, 8, 24)], ["b", box(8, 8, 24)]]);
    const tmf = write3mf({ model: "x1c", preset: "strength", scale: 2.5, filament: { name: "x", hex: "#000000" }, bedType: "Textured PEI Plate", pieces, meshes, holes: new Map([["a", 0.3]]), title: "t" }, "seed");
    const objects = strFromU8(unzipSync(tmf)["Metadata/model_settings.config"]).split("<object ").slice(1);
    expect(objects.map((o) => /value="(\w)\.stl"/.exec(o)![1] + (/key="xy_hole_compensation" value="([\d.]+)"/.exec(o)?.[1] ?? ""))).toEqual(["a0.3", "b", "a0.3"]);
  });

  it("the colour mapping is editable and plates follow it", async () => {
    expect((await req("/api/colours/Tan", { method: "PUT", cookie, json: { code: "10201" } })).status).toBe(200);
    const [pl] = await sql<{ filament_code: string }[]>`select filament_code from plates where 'Tan' = any(lego_colours) and status = 'queued' limit 1`;
    expect(pl.filament_code).toBe("10201");
  });
});

describe("filament shelf (PARSEC-REQ-006, PARSEC-T-14.1)", () => {
  let cookie = "";
  beforeAll(async () => {
    cookie = (await signIn()).cookie;
  });
  it("starts from the old per-project count, takes finished plates' grams off a spool, and gives them back on undo", async () => {
    const [p] = await sql<{ id: number; filament_code: string; grams: number; printer_id: number }[]>`
      select id, filament_code, grams, printer_id from plates where status = 'queued' and project_id = 1 order by position limit 1`;
    await sql`update plates set status = 'queued' where printer_id = ${p.printer_id} and status = 'printing'`;
    const code = p.filament_code;
    const row = async () => ((await j(req("/api/stock", { cookie }))) as { code: string; onHand: number; short: boolean; low: boolean; tracked: boolean; needAllProjects: number }[]).find((r) => r.code === code)!;
    const shelf = async () => j(req("/api/shelf", { cookie }));

    // The old per-project stock is offered as the starting count; nothing is charged until the shelf is set up.
    await sql`insert into stock_moves (project_id, code, kind, grams) values (1, ${code}, 'count', 100)`;
    let sh = await shelf();
    expect(sh.started).toBe(false);
    expect(sh.starting.find((x: { code: string }) => x.code === code)).toMatchObject({ grams: 100 });
    // No spools logged: shown as not enough, but its plates aren't held back (PARSEC-T-33.7).
    expect(await row()).toMatchObject({ tracked: false, onHand: 0, low: true, short: false });
    expect((await req("/api/shelf/start", { method: "POST", cookie, json: { counts: [{ code, grams: 100 }] } })).status).toBe(200);
    expect((await req("/api/shelf/start", { method: "POST", cookie, json: { counts: [] } })).status).toBe(400);
    sh = await shelf();
    expect(sh.started).toBe(true);
    expect(sh.spools).toEqual([expect.objectContaining({ code, grams: 100, left: 100, status: "open", note: "Starting count" })]);
    expect((await row())).toMatchObject({ tracked: true, onHand: 100, short: true });
    expect((await row()).needAllProjects).toBeGreaterThan(0);

    // Ten sealed 10 kg spools: no longer short.
    const { ids } = await j(req("/api/shelf/spools", { method: "POST", cookie, json: { code, grams: 10_000, count: 10 } }));
    expect(ids).toHaveLength(10);
    expect((await row())).toMatchObject({ onHand: 100_100, short: false, low: false });

    // Done: the open spool goes first (least left), then the oldest sealed one, which opens.
    const done = await j(req(`/api/plates/${p.id}/done`, { method: "POST", cookie }));
    expect((await row()).onHand).toBeCloseTo(100_100 - p.grams, 6);
    sh = await shelf();
    const left = (id: number) => sh.spools.find((s: { id: number }) => s.id === id);
    const start = sh.spools.find((s: { note: string }) => s.note === "Starting count");
    expect(start.left).toBeCloseTo(Math.max(0, 100 - p.grams), 6);
    if (p.grams > 100) expect(left(ids[0])).toMatchObject({ status: "open", plates: 1 });
    expect(left(ids[1])).toMatchObject({ status: "sealed", left: 10_000 });
    await req(`/api/events/${done.eventId}/undo`, { method: "POST", cookie });
    expect((await row()).onHand).toBe(100_100);

    // Weighing a spool resets what's left; one nothing printed from can be removed.
    expect((await req(`/api/shelf/spools/${ids[1]}`, { method: "PATCH", cookie, json: { grams: 800 } })).status).toBe(200);
    expect((await row()).onHand).toBe(100_100 - 9_200);
    expect((await req(`/api/shelf/spools/${ids[2]}`, { method: "PATCH", cookie, json: { status: "empty" } })).status).toBe(200);
    expect((await row()).onHand).toBe(100_100 - 19_200);
    expect((await req(`/api/shelf/spools/${ids[3]}`, { method: "DELETE", cookie })).status).toBe(200);
    expect((await row()).onHand).toBe(100_100 - 29_200);
    expect((await req(`/api/stock`, { method: "POST", cookie, json: { code, kind: "add", grams: 1000 } })).status).toBe(410);
  });

  it("scanning: an unknown barcode asks once, then every box of it is one scan (PARSEC-T-14.2)", async () => {
    const shelf = async () => j(req("/api/shelf", { cookie }));
    const before = (await shelf()).spools.length;
    // A 12-digit UPC-A and its 13-digit EAN reading are the same barcode.
    const first = await j(req("/api/shelf/scan", { method: "POST", cookie, json: { text: " 012345678905\n" } }));
    expect(first).toEqual({ text: "0012345678905", known: null, spoolId: null });
    expect((await shelf()).spools.length).toBe(before);
    expect((await req("/api/shelf/barcodes", { method: "POST", cookie, json: { text: "012345678905", code: "99999", grams: 1000 } })).status).toBe(400);
    const learnt = await j(req("/api/shelf/barcodes", { method: "POST", cookie, json: { text: "012345678905", format: "UPC-A", code: "33102", grams: 1000 } }));
    expect(learnt.text).toBe("0012345678905");
    let sh = await shelf();
    expect(sh.spools.find((x: { id: number }) => x.id === learnt.spoolId)).toMatchObject({ code: "33102", grams: 1000, status: "sealed" });
    expect(sh.barcodes).toEqual([expect.objectContaining({ text: "0012345678905", format: "UPC-A", code: "33102", grams: 1000, spools: 1 })]);

    const again = await j(req("/api/shelf/scan", { method: "POST", cookie, json: { text: "0012345678905" } }));
    expect(again.known).toMatchObject({ code: "33102", name: "Black", material: "petg-hf" });
    expect(again.spoolId).toBeGreaterThan(learnt.spoolId);
    sh = await shelf();
    expect(sh.spools.length).toBe(before + 2);
    expect(sh.barcodes[0].spools).toBe(2);

    expect((await req("/api/shelf/scan", { method: "POST", cookie, json: { text: "   " } })).status).toBe(400);
    // The page may compile the WebAssembly barcode reader (iPhone Safari has no BarcodeDetector), and still not eval.
    const csp = (await req("/healthz")).headers.get("content-security-policy")!;
    expect(csp).toMatch(/script-src 'self' 'wasm-unsafe-eval'/);
    expect(csp).not.toMatch(/'unsafe-eval'(?!-)/);
    expect((await req("/api/shelf/barcodes", { method: "DELETE", cookie, json: { text: "012345678905" } })).status).toBe(200);
    expect((await j(req("/api/shelf/scan", { method: "POST", cookie, json: { text: "012345678905" } }))).known).toBeNull();
  });

  it("scanning a Bambu box: the built-in list knows it, and what you say goes before the list", async () => {
    const scan = (text: string) => j(req("/api/shelf/scan", { method: "POST", cookie, json: { text } }));
    const shelf = async () => j(req("/api/shelf", { cookie }));
    const before = (await shelf()).spools.length;
    const box = await scan("6975337030379");
    expect(box.known).toMatchObject({ code: "40600", name: "Blue", material: "bambu-abs", grams: 1000, spools: 0, builtIn: true });
    // The 12-digit number on the spool's own label is the same filament.
    const label = await scan("921087642059");
    expect(label.known).toMatchObject({ code: "40600", builtIn: true });
    // It isn't one you named.
    expect((await shelf()).barcodes.map((b: { text: string }) => b.text)).not.toContain("6975337030379");

    const mine = await j(req("/api/shelf/barcodes", { method: "POST", cookie, json: { text: "6975337030379", code: "33102", grams: 500 } }));
    const now = await scan("6975337030379");
    expect(now.known).toMatchObject({ code: "33102", grams: 500 });
    expect(now.known.builtIn).toBeUndefined();
    expect((await req("/api/shelf/barcodes", { method: "DELETE", cookie, json: { text: "6975337030379" } })).status).toBe(200);
    const back = await scan("6975337030379");
    expect(back.known).toMatchObject({ code: "40600", builtIn: true });

    // A gradient has no color on the shelf: named, asked about, nothing added.
    const count = (await shelf()).spools.length;
    expect(await scan("6977252429696")).toEqual({ text: "6977252429696", known: null, spoolId: null, blend: "Bambu PLA Silk Aurora Purple", grams: 1000 });
    expect((await shelf()).spools.length).toBe(count);

    for (const id of [box.spoolId, label.spoolId, mine.spoolId, now.spoolId, back.spoolId]) expect((await req(`/api/shelf/spools/${id}`, { method: "DELETE", cookie })).status).toBe(200);
    expect((await shelf()).spools.length).toBe(before);
  });

  it("spools on the way: ordered, changed, ticked off by a scan or by hand, and back when a scan is undone (PARSEC-T-43.2)", async () => {
    const orders = async () => ((await j(req("/api/shelf", { cookie }))).orders as { code: string }[]).map((o) => o.code).sort();
    expect((await req("/api/shelf/orders", { method: "POST", cookie, json: { items: [{ code: "99999", count: 1 }] } })).status).toBe(400);
    await req("/api/shelf/orders", { method: "POST", cookie, json: { items: [{ code: "33102", count: 3 }, { code: "10100", count: 1 }] } });
    expect(await orders()).toEqual(["10100", "33102", "33102", "33102"]);
    expect((await req("/api/shelf/orders/33102", { method: "PUT", cookie, json: { count: 2 } })).status).toBe(200);
    expect(await orders()).toEqual(["10100", "33102", "33102"]);

    const { ids } = await j(req("/api/shelf/spools", { method: "POST", cookie, json: { code: "33102" } }));
    expect(await orders()).toEqual(["10100", "33102"]);
    expect((await req(`/api/shelf/spools/${ids[0]}`, { method: "DELETE", cookie })).status).toBe(200);
    expect(await orders()).toEqual(["10100", "33102", "33102"]);

    expect(await j(req("/api/shelf/orders/arrived", { method: "POST", cookie, json: { codes: ["33102"] } }))).toMatchObject({ added: 2 });
    expect(await orders()).toEqual(["10100"]);
    expect((await req("/api/shelf/orders/10100", { method: "PUT", cookie, json: { count: 0 } })).status).toBe(200);
    expect(await orders()).toEqual([]);
  });

  it("two makers can each have a White, and one can't have two (PARSEC-T-43.4)", async () => {
    const add = (maker: string | null, name = "Workshop White") => req("/api/filament-colours", { method: "POST", cookie, json: { material: "pla-basic", name, hex: "#FAFAFA", maker } });
    const a = await j(add("eSUN"));
    expect(a).toMatchObject({ maker: "eSUN", line: "PLA Basic", kind: "PLA", mine: true });
    expect((await add("Polymaker")).status).toBe(200);
    expect((await add("esun")).status).toBe(400);
    expect((await req(`/api/filament-colours/${a.code}`, { method: "PATCH", cookie, json: { name: "Shop White", maker: "SUNLU" } })).status).toBe(200);
    expect(((await j(req("/api/filament-colours?material=pla-basic", { cookie }))) as { code: string }[]).find((c) => c.code === a.code)).toMatchObject({ name: "Shop White", maker: "SUNLU" });
    // One that's on the way is in use.
    await req("/api/shelf/orders", { method: "POST", cookie, json: { items: [{ code: a.code, count: 1 }] } });
    expect((await req(`/api/filament-colours/${a.code}`, { method: "DELETE", cookie })).status).toBe(400);
    await req(`/api/shelf/orders/${a.code}`, { method: "PUT", cookie, json: { count: 0 } });
    expect((await req(`/api/filament-colours/${a.code}`, { method: "DELETE", cookie })).status).toBe(200);
  });
});

describe("assembly (PARSEC-REQ-007)", () => {
  let cookie = "";
  beforeAll(async () => {
    cookie = (await signIn()).cookie;
  });
  it("has all 1379 steps and a buildable-to that follows the printed pieces", async () => {
    const r = await j(req("/api/steps"));
    expect(r.steps).toHaveLength(1379);
    expect(r.buildableTo).toBeLessThan(1379);
  });
  it("dry-fit, then glued; gluing an un-dry-fit step needs confirmation", async () => {
    expect((await req("/api/steps/2/glued", { method: "POST", cookie, json: {} })).status).toBe(409);
    expect((await req("/api/steps/2/glued", { method: "POST", cookie, json: { confirm: true } })).status).toBe(200);
    expect((await req("/api/steps/1/dryfit", { method: "POST", cookie, json: {} })).status).toBe(200);
    expect((await req("/api/steps/1/glued", { method: "POST", cookie, json: {} })).status).toBe(200);
    const r = await j(req("/api/steps"));
    expect(r.glued).toBe(2);
    await req("/api/steps/2/clear", { method: "POST", cookie, json: {} });
    expect((await j(req("/api/steps"))).glued).toBe(1);
  });
});

describe("posts", () => {
  it("owner posts a photo; it shows up publicly", async () => {
    const cookie = (await signIn()).cookie;
    const sharp = (await import("sharp")).default;
    const png = await sharp({ create: { width: 50, height: 40, channels: 3, background: "#468" } }).png().toBuffer();
    const fd = new FormData();
    fd.set("title", "First plate");
    fd.append("photos", new File([new Uint8Array(png)], "a.png", { type: "image/png" }));
    const res = await app.request("/api/posts", { method: "POST", body: fd, headers: { ...ORIGIN, Cookie: cookie } });
    expect(res.status).toBe(200);
    const posts = await j(req("/api/posts"));
    expect(posts[0].title).toBe("First plate");
    expect((await req(`/api/photos/${posts[0].photos[0].thumb}`)).status).toBe(200);
  });
});

describe("dormice card", () => {
  it("serves slim public stats", async () => {
    const s = await j(req("/api/public/stats"));
    expect(s).toHaveProperty("percent");
    expect(s.total).toBe(7505);
  });
  it("is the README's numbers", () => {
    expect(readFileSync("seed/print-order.md", "utf8")).toContain("7,505 pieces");
  });
});

describe("projects, sharing and printers as data (P-5: PARSEC-REQ-019..021)", () => {
  let owner = "";
  let friend = "";
  let slug = "";
  const FRIEND = { email: "friend@parsec.test", password: "friend-password-1234" };
  const pieces = async (s = "") => (await j(req(`/api${s}/overview`, { cookie: owner }))).progress.of as number;

  beforeAll(async () => {
    owner = (await signIn()).cookie;
  });

  it("the root is still the v1 build, and it's project 1 with 7,505 pieces", async () => {
    const p = await j(req("/api/project"));
    expect(p).toMatchObject({ id: 1, slug: "freighter", kind: "falcon", public: true, isDefault: true, role: null });
    expect(p.printers.map((x: { code: string }) => x.code)).toEqual(["x1c", "h2s"]);
    expect(await pieces()).toBe(7505);
    expect(await pieces("/p/freighter")).toBe(7505);
  });

  it("the owner creates a second, private, empty project next to it", async () => {
    const res = await j(req("/api/projects", { method: "POST", cookie: owner, json: { name: "Trench run" } }));
    slug = res.slug;
    expect(slug).toBe("trench-run");
    const list = await j(req("/api/projects", { cookie: owner }));
    expect(list.map((p: { slug: string; role: string }) => [p.slug, p.role])).toEqual([
      ["freighter", "owner"],
      ["trench-run", "owner"],
    ]);
    const o = await j(req(`/api/p/${slug}/overview`, { cookie: owner }));
    expect(o.progress.of).toBe(0);
    expect(o.printers.map((p: { code: string }) => p.code)).toEqual(["x1c", "h2s"]);
    expect(await pieces()).toBe(7505);
    // Private: a visitor can't tell it exists.
    expect((await req(`/api/p/${slug}/overview`)).status).toBe(404);
    expect((await j(req("/api/projects"))).map((p: { slug: string }) => p.slug)).toEqual(["freighter"]);
  });

  it("an invite link signs a friend up with view access to that project only", async () => {
    const inv = await j(req(`/api/p/${slug}/invites`, { method: "POST", cookie: owner, json: { role: "view", note: "for Sam" } }));
    const token = new URL(inv.url).pathname.split("/").pop()!;
    expect(await j(req(`/api/invites/${token}`))).toMatchObject({ projectName: "Trench run", role: "view", canCreateProjects: false });
    const res = await req("/api/auth/signup", { method: "POST", json: { invite: token, ...FRIEND, human: "t" } });
    expect(res.status).toBe(200);
    friend = (res.headers.get("set-cookie") ?? "").split(";")[0];
    // Single use.
    expect((await req("/api/auth/signup", { method: "POST", json: { invite: token, email: "other@parsec.test", password: "another-password-12", human: "t" } })).status).toBe(404);
    const list = await j(req("/api/projects", { cookie: friend }));
    expect(list.map((p: { slug: string; role: string | null }) => [p.slug, p.role])).toEqual([
      ["trench-run", "view"],
      ["freighter", null],
    ]);
    const s = await j(req("/api/auth/session", { cookie: friend }));
    expect(s).toMatchObject({ authenticated: true, isAdmin: false, canCreateProjects: false, totpEnrolled: false });
  });

  it("view-only can read but not change anything, here or on the v1 build", async () => {
    expect((await req(`/api/p/${slug}/overview`, { cookie: friend })).status).toBe(200);
    expect((await req(`/api/p/${slug}/plan`, { method: "POST", cookie: friend })).status).toBe(403);
    expect((await req(`/api/p/${slug}/settings`, { method: "PATCH", cookie: friend, json: { scale: 1 } })).status).toBe(403);
    expect((await req("/api/plan", { method: "POST", cookie: friend })).status).toBe(403);
    expect((await req("/files/booklet", { cookie: friend })).status).toBe(403);
    expect((await req("/api/projects", { method: "POST", cookie: friend, json: { name: "Mine" } })).status).toBe(403);
    expect((await req("/api/invites", { method: "POST", cookie: friend, json: {} })).status).toBe(403);
    expect((await req(`/api/p/${slug}/members`, { cookie: friend })).status).toBe(403);
  });

  it("the owner can raise them to edit, and then they can run the build", async () => {
    const { members } = await j(req(`/api/p/${slug}/members`, { cookie: owner }));
    const sam = members.find((m: { email: string }) => m.email === FRIEND.email);
    expect((await req(`/api/p/${slug}/members/${sam.userId}`, { method: "PATCH", cookie: owner, json: { role: "edit" } })).status).toBe(200);
    expect((await req(`/api/p/${slug}/plan`, { method: "POST", cookie: friend })).status).toBe(200);
    // A project keeps at least one owner.
    const me = members.find((m: { email: string }) => m.email === EMAIL);
    expect((await req(`/api/p/${slug}/members/${me.userId}`, { method: "PATCH", cookie: owner, json: { role: "view" } })).status).toBe(403);
  });

  it("an admin invite lets them create their own project", async () => {
    const inv = await j(req("/api/invites", { method: "POST", cookie: owner, json: { note: "own projects" } }));
    const token = new URL(inv.url).pathname.split("/").pop()!;
    expect((await req(`/api/invites/${token}/accept`, { method: "POST", cookie: friend })).status).toBe(200);
    const mine = await j(req("/api/projects", { method: "POST", cookie: friend, json: { name: "Trench run", public: true } }));
    expect(mine.slug).toBe("trench-run-2");
    // They have no printers yet, so nothing fits.
    expect((await j(req(`/api/p/${mine.slug}/project`, { cookie: friend }))).printers).toEqual([]);
    expect((await req(`/api/p/${mine.slug}/overview`)).status).toBe(200);
    expect(await j(req("/api/me/storage", { cookie: friend }))).toMatchObject({ quota: 10737418240, used: 0 });
  });

  it("adding an A1 puts it in the project's queues and fit check", async () => {
    const lib = await j(req("/api/printer-library"));
    expect(lib.map((p: { key: string }) => p.key)).toEqual(expect.arrayContaining(["x1c", "h2s", "a1", "a1-mini", "p1s", "h2d"]));
    const a1 = await j(req("/api/printers", { method: "POST", cookie: owner, json: { model: "a1" } }));
    expect(a1).toMatchObject({ code: "a1", name: "A1", bed: { x: 256, y: 256, z: 256 } });
    // Someone else's printer can't be put on your project.
    const theirs = await j(req("/api/printers", { method: "POST", cookie: friend, json: { model: "p1s" } }));
    expect((await req("/api/project/printers", { method: "PUT", cookie: owner, json: { printerIds: [1, 2, theirs.id] } })).status).toBe(403);

    const r = await j(req("/api/project/printers", { method: "PUT", cookie: owner, json: { printerIds: [1, 2, a1.id] } }));
    expect(r.plates).toBeGreaterThan(0);
    const q = await j(req("/api/queues"));
    expect(q.printers.map((p: { code: string }) => p.code)).toEqual(["x1c", "h2s", "a1"]);
    expect(q.printers[2].queued.length).toBeGreaterThan(0);
    const parts = (await j(req("/api/parts"))).parts as { printers: string[] }[];
    expect(parts.filter((p) => p.printers.includes("a1")).length).toBeGreaterThan(600);
    expect(await pieces()).toBe(7505);
    const [{ n }] = await sql<{ n: number }[]>`select coalesce(sum(i.count), 0)::int as n from plate_items i join plates p on p.id = i.plate_id where p.project_id = 1`;
    expect(n).toBe(7489);
    // A printer with printed plates stays on the project; one without can go.
    expect((await req("/api/project/printers", { method: "PUT", cookie: owner, json: { printerIds: [1, a1.id] } })).status).toBe(403);
    expect((await req("/api/project/printers", { method: "PUT", cookie: owner, json: { printerIds: [1, 2] } })).status).toBe(200);
    expect((await req(`/api/printers/${a1.id}`, { method: "DELETE", cookie: owner })).status).toBe(200);
  });

  it("pausing a printer moves its queued plates to the others and keeps what it printed (PARSEC-T-13.2)", async () => {
    const kept = async () => (await sql<{ n: number }[]>`select count(*)::int as n from plates where project_id = 1 and printer_id = 2 and status <> 'queued'`)[0].n;
    const before = await kept();
    expect(before).toBeGreaterThan(0);
    const r = await j(req("/api/project/printers", { method: "PUT", cookie: owner, json: { printerIds: [1, 2], paused: [2] } }));
    expect(r.plates).toBeGreaterThan(0);
    // The H2S-only parts wait for it rather than being called too big.
    expect(r.waiting.length).toBeGreaterThan(0);
    expect(r.needsSplit).toHaveLength(3);
    let q = await j(req("/api/queues"));
    expect(q.printers.map((p: { code: string; paused: boolean }) => [p.code, p.paused])).toEqual([["x1c", false], ["h2s", true]]);
    expect(q.printers[1].queued).toHaveLength(0);
    expect(q.printers[0].queued.length).toBeGreaterThan(0);
    expect(await kept()).toBe(before);
    expect((await j(req("/api/project"))).printers.find((p: { id: number }) => p.id === 2).paused).toBe(true);
    // Every printer paused: nothing queued, and nothing called too big.
    const none = await j(req("/api/project/printers", { method: "PUT", cookie: owner, json: { printerIds: [1, 2], paused: [1, 2] } }));
    expect(none).toMatchObject({ plates: 0, needsSplit: [] });
    // Resumed, it takes its share again.
    await j(req("/api/project/printers", { method: "PUT", cookie: owner, json: { printerIds: [1, 2] } }));
    q = await j(req("/api/queues"));
    expect(q.printers[1]).toMatchObject({ paused: false });
    expect(q.printers[1].queued.length).toBeGreaterThan(0);
    expect(await pieces()).toBe(7505);
  });

  it("removing someone takes their access away", async () => {
    const { members } = await j(req(`/api/p/${slug}/members`, { cookie: owner }));
    const sam = members.find((m: { email: string }) => m.email === FRIEND.email);
    expect((await req(`/api/p/${slug}/members/${sam.userId}`, { method: "PATCH", cookie: owner, json: { role: null } })).status).toBe(200);
    expect((await req(`/api/p/${slug}/overview`, { cookie: friend })).status).toBe(404);
  });
});

describe("the workshop: due dates, order, archive, workspace and schedule (PARSEC-T-16.3)", () => {
  let owner = "";
  let trench = 0;
  const P = "/api/p/trench-run";
  beforeAll(async () => {
    owner = (await signIn()).cookie;
    trench = (await j(req("/api/projects", { cookie: owner }))).find((p: { slug: string }) => p.slug === "trench-run").id;
  });

  it("a project takes a due date, and checks it", async () => {
    expect((await req(`${P}/project`, { method: "PATCH", cookie: owner, json: { dueDate: "2026-12-20" } })).status).toBe(200);
    const got = await j(req(`${P}/project`, { cookie: owner }));
    expect(got).toMatchObject({ dueDate: "2026-12-20", archivedAt: null });
    // No high/normal/low any more: the list order is the priority.
    expect(got).not.toHaveProperty("priority");
    expect((await req(`${P}/project`, { method: "PATCH", cookie: owner, json: { dueDate: "20 Dec" } })).status).toBe(400);
    expect((await req(`${P}/project`, { method: "PATCH", cookie: owner, json: { dueDate: "2026-02-31" } })).status).toBe(400);
    expect((await req(`${P}/project`, { method: "PATCH", cookie: owner, json: { dueDate: null } })).status).toBe(200);
    expect((await j(req(`${P}/project`, { cookie: owner }))).dueDate).toBe(null);
  });

  it("the owner sets the order their projects are listed (and mixed) in", async () => {
    expect((await req("/api/projects/order", { method: "PUT", cookie: owner, json: { ids: [trench, 1] } })).status).toBe(200);
    const mine = (await j(req("/api/projects", { cookie: owner }))).filter((p: { role: string | null }) => p.role);
    expect(mine.slice(0, 2).map((p: { slug: string }) => p.slug)).toEqual(["trench-run", "freighter"]);
    expect((await req("/api/projects/order", { method: "PUT", cookie: owner, json: { ids: [999_999] } })).status).toBe(403);
    expect((await req("/api/projects/order", { method: "PUT", json: { ids: [1] } })).status).toBe(401);
    await req("/api/projects/order", { method: "PUT", cookie: owner, json: { ids: [1, trench] } });
  });

  it("the workspace shows each project's health, the printers and what needs you", async () => {
    expect((await req("/api/workspace")).status).toBe(401);
    const w = await j(req("/api/workspace", { cookie: owner }));
    const byslug = new Map(w.projects.map((p: { slug: string }) => [p.slug, p]));
    expect(byslug.get("freighter")).toMatchObject({ kind: "falcon", tooBig: expect.any(Number) });
    expect(byslug.get("trench-run")).toMatchObject({ status: "waiting", eta: null });
    expect(w.printers.map((p: { code: string }) => p.code)).toEqual(["x1c", "h2s"]);
    // The freighter has queued plates, so each printer has a next plate (or is printing).
    for (const pr of w.printers) expect(pr.printing !== null || pr.next.length > 0).toBe(true);
    const kinds = w.attention.map((a: { kind: string }) => a.kind);
    expect(kinds).toContain("empty");
    // Worst first.
    const sev = w.attention.map((a: { severity: string }) => ({ bad: 0, warn: 1, info: 2 })[a.severity]);
    expect([...sev].sort((a, b) => a - b)).toEqual(sev);
  });

  it("a late project is at risk and says so", async () => {
    await req("/api/p/freighter/project", { method: "PATCH", cookie: owner, json: { dueDate: "2026-01-01" } });
    const w = await j(req("/api/workspace", { cookie: owner }));
    const f = w.projects.find((p: { slug: string }) => p.slug === "freighter");
    expect(f.late).toBe(true);
    expect(["at_risk", "blocked", "paused"]).toContain(f.status);
    expect(w.attention.some((a: { kind: string; projectId: number }) => a.kind === "late" && a.projectId === 1)).toBe(true);
    await req("/api/p/freighter/project", { method: "PATCH", cookie: owner, json: { dueDate: null } });
  });

  it("archiving takes a project out of the workshop but keeps it", async () => {
    expect((await req(`${P}/project`, { method: "PATCH", cookie: owner, json: { archived: true } })).status).toBe(200);
    const w = await j(req("/api/workspace", { cookie: owner }));
    expect(w.projects.some((p: { slug: string }) => p.slug === "trench-run")).toBe(false);
    expect(w.archived.map((p: { slug: string }) => p.slug)).toContain("trench-run");
    expect((await j(req(`${P}/project`, { cookie: owner }))).archivedAt).not.toBe(null);
    expect((await req(`${P}/project`, { method: "PATCH", cookie: owner, json: { archived: false } })).status).toBe(200);
    expect((await j(req(`${P}/project`, { cookie: owner }))).archivedAt).toBe(null);
  });

  it("the schedule lays each printer's plates out across projects, with swaps and jobs (PARSEC-T-16.5)", async () => {
    expect((await req("/api/schedule")).status).toBe(401);
    const s = await j(req("/api/schedule?days=2", { cookie: owner }));
    expect(s.days).toBe(2);
    expect(s.printers.map((p: { code: string }) => p.code)).toEqual(["x1c", "h2s"]);
    const x1c = s.printers[0];
    expect(x1c.slots.length).toBeGreaterThan(0);
    expect(x1c.slots[0]).toMatchObject({ seq: expect.any(Number), slug: "freighter", filament: expect.any(String), hex: expect.stringMatching(/^#/), swap: expect.any(Boolean), materialChange: false, why: expect.any(String) });
    // Each plate starts in hands-on hours (default: every day 08:00-23:00 New York), after the one before, within the
    // two days asked for (the last plate may run past the end).
    const nyHour = (iso: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(new Date(iso)));
    for (let i = 1; i < x1c.slots.length; i++) {
      expect(x1c.slots[i].start >= x1c.slots[i - 1].end).toBe(true);
      expect(nyHour(x1c.slots[i].start)).toBeGreaterThanOrEqual(8);
      expect(nyHour(x1c.slots[i].start)).toBeLessThan(23);
    }
    expect(new Date(x1c.slots.at(-1).start).getTime()).toBeLessThan(Date.now() + 2 * 86400_000);
    // Around all day: back to back.
    expect((await req("/api/me/hands-on", { method: "PUT", cookie: owner, json: { tz: "UTC", week: Array(7).fill([[600, 500]]) } })).status).toBe(400);
    const allDay = await j(req("/api/me/hands-on", { method: "PUT", cookie: owner, json: { tz: "UTC", week: Array(7).fill([[0, 1440]]) } }));
    expect(allDay.week[3]).toEqual([[0, 1440]]);
    const s2 = await j(req("/api/schedule?days=2", { cookie: owner }));
    for (let i = 1; i < s2.printers[0].slots.length; i++) expect(s2.printers[0].slots[i].start).toBe(s2.printers[0].slots[i - 1].end);
    // The finish date follows: the overview's comes from the same queues.
    const o = await j(req("/api/p/freighter/overview", { cookie: owner }));
    expect(o.eta.handsOn).toBe(true);
    await req("/api/me/hands-on", { method: "PUT", cookie: owner, json: { tz: "America/New_York", week: Array(7).fill([[480, 1380]]) } });
    expect((await j(req("/api/me/hands-on", { cookie: owner }))).tz).toBe("America/New_York");
    // Outside hands-on hours the first plate waits, and its job gives the time the timeline does, not now (PARSEC-T-33.7).
    const opens = ((new Date().getUTCHours() + 3) % 24) * 60;
    await req("/api/me/hands-on", { method: "PUT", cookie: owner, json: { tz: "UTC", week: Array(7).fill([[opens, opens + 60]]) } });
    const s3 = await j(req("/api/schedule?days=2", { cookie: owner }));
    const starts = new Map(s3.printers.flatMap((p: { slots: { id: number; start: string }[] }) => p.slots.map((x) => [x.id, x.start])));
    expect(s3.jobs.length).toBeGreaterThan(0);
    for (const job of s3.jobs) expect(job.at).toBe(starts.get(job.plate.id));
    expect(Date.parse(s3.jobs[0].at)).toBeGreaterThan(Date.now() + 3600_000);
    await req("/api/me/hands-on", { method: "PUT", cookie: owner, json: { tz: "America/New_York", week: Array(7).fill([[480, 1380]]) } });
    // A plate goes on a printer, so the first job on each is to start it or clear the bed for it.
    expect(s.jobs.length).toBeGreaterThan(0);
    expect(["start", "clear", "swap", "material"]).toContain(s.jobs[0].kind);
    expect(s.projects.map((p: { slug: string }) => p.slug)).toContain("freighter");
  });

  it("a printer sticks to a colour a project gives it, until it's finished", async () => {
    const info = async () => (await j(req("/api/p/freighter/project", { cookie: owner }))).printers as { id: number; focus: string | null; paused: boolean }[];
    const ids = (await info()).map((p) => p.id);
    const [x1c, h2s] = ids;
    const black = "10101";
    const put = (more: object, printerIds = ids) => req("/api/p/freighter/project/printers", { method: "PUT", cookie: owner, json: { printerIds, ...more } });
    expect((await info()).map((p) => p.focus)).toEqual(ids.map(() => null));
    expect((await put({ focus: [{ id: x1c, code: "nope" }] })).status).toBe(404);
    expect((await put({ focus: [{ id: 999_999, code: black }] })).status).toBe(404);
    expect((await j(put({ focus: [{ id: h2s, code: black }] }))).plates).toBeGreaterThan(0);
    // Pausing another printer, or saving the list again, leaves it alone.
    await j(put({ paused: [x1c] }));
    await j(put({}));
    expect((await info()).map((p) => p.focus)).toEqual([null, black]);
    const card = async () => (await j(req("/api/workspace", { cookie: owner }))).printers.find((p: { id: number }) => p.id === h2s).focus;
    expect(await card()).toMatchObject([{ slug: "freighter", plates: expect.any(Number), grams: expect.any(Number) }]);
    expect((await card())[0].plates).toBeGreaterThan(0);
    const s = await j(req("/api/schedule?days=2", { cookie: owner }));
    const first = s.printers[1].slots[0];
    expect(first).toMatchObject({ slug: "freighter", filamentCode: black, why: "focus" });
    // Its last plate in the colour done: back to the usual order.
    await sql`update plates set status = 'printing', started_at = now() where id = ${first.id}`;
    const rest = await sql<{ id: number }[]>`
      update plates set filament_code = '10100' where printer_id = ${h2s} and status in ('queued', 'printing') and filament_code = ${black} and id <> ${first.id} returning id`;
    expect((await req(`/api/p/freighter/plates/${first.id}/done`, { method: "POST", cookie: owner })).status).toBe(200);
    expect((await info()).map((p) => p.focus)).toEqual([null, null]);
    expect(await card()).toEqual([]);
    await sql`update plates set filament_code = ${black} where id = any(${rest.map((r) => r.id)}::int[])`;
  });

  it("a project moved to the top of the list still lets one with plates print", async () => {
    const plain = await j(req("/api/schedule?days=2", { cookie: owner }));
    expect(plain.printers[0].slots[0].slug).toBe("freighter");
    // The empty Trench run project at the top has nothing to print: the freighter still goes first.
    await req("/api/projects/order", { method: "PUT", cookie: owner, json: { ids: [trench, 1] } });
    const again = await j(req("/api/schedule?days=2", { cookie: owner }));
    expect(again.printers[0].slots[0].slug).toBe("freighter");
    await req("/api/projects/order", { method: "PUT", cookie: owner, json: { ids: [1, trench] } });
  });

  it("a new project can start with a due date, and goes to the bottom of the list", async () => {
    const p = await j(req("/api/projects", { method: "POST", cookie: owner, json: { name: "Gift box", dueDate: "2026-12-24" } }));
    expect(await j(req(`/api/p/${p.slug}/project`, { cookie: owner }))).toMatchObject({ dueDate: "2026-12-24" });
    const mine = (await j(req("/api/projects", { cookie: owner }))).filter((x: { role: string | null }) => x.role);
    expect(mine.at(-1).slug).toBe(p.slug);
  });
});

describe("STL folder import (P-6: PARSEC-REQ-022..024)", () => {
  let owner = "";
  const P = "/api/p/trench-run";
  const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
  const put = (id: string, offset: number, bytes: Uint8Array) =>
    app.request(`${P}/uploads/${id}?offset=${offset}`, { method: "PUT", body: bytes, headers: { ...ORIGIN, Cookie: owner, "Content-Type": "application/octet-stream" } });
  async function upload(name: string, bytes: Uint8Array): Promise<string> {
    const s = await j(req(`${P}/uploads`, { method: "POST", cookie: owner, json: { name, size: bytes.length, sha256: sha(bytes) } }));
    if (s.duplicate) return s.duplicate.path;
    expect((await put(s.id, s.received, bytes.subarray(s.received))).status).toBe(200);
    return (await j(req(`${P}/uploads/${s.id}/complete`, { method: "POST", cookie: owner }))).path;
  }
  const fake: SliceBackend = { name: "fake", slice: async () => ({ grams: 12.5, seconds: 1800 }) };
  async function sliceAll(backend = fake) {
    for (;;) {
      const [job] = await sql<{ id: number; project_id: number; elem: string; model: string; scale: number; preset: "strength" | "standard"; attempts: number }[]>`
        update slice_jobs set status = 'running', attempts = attempts + 1 where id = (select id from slice_jobs where status = 'queued' order by id limit 1)
        returning id, project_id, elem, model, scale, preset, attempts`;
      if (!job) return;
      await runJob(sql, job, backend, "seed");
    }
  }

  beforeAll(async () => {
    owner = (await signIn()).cookie;
  });

  it("uploads in chunks, resumes after a reload, and spots the same bytes twice", async () => {
    const wall = new Uint8Array(writeStl(box(40, 30, 10)));
    const s = await j(req(`${P}/uploads`, { method: "POST", cookie: owner, json: { name: "Segment 3/wall_x4.stl", size: wall.length, sha256: sha(wall) } }));
    expect(s).toMatchObject({ received: 0 });
    expect((await put(s.id, 0, wall.subarray(0, 500))).status).toBe(200);
    // A chunk at the wrong offset says where to carry on.
    const wrong = await put(s.id, 100, wall.subarray(100, 200));
    expect(wrong.status).toBe(409);
    expect((await j(wrong)).received).toBe(500);
    // "Reload": asking again resumes the same upload.
    const again = await j(req(`${P}/uploads`, { method: "POST", cookie: owner, json: { name: "Segment 3/wall_x4.stl", size: wall.length, sha256: sha(wall) } }));
    expect(again).toMatchObject({ id: s.id, received: 500 });
    expect((await put(s.id, 500, wall.subarray(500))).status).toBe(200);
    expect(await j(req(`${P}/uploads/${s.id}/complete`, { method: "POST", cookie: owner }))).toEqual({ path: "Segment 3/wall_x4.stl", duplicate: false });
    const dup = await j(req(`${P}/uploads`, { method: "POST", cookie: owner, json: { name: "copy/wall.stl", size: wall.length, sha256: sha(wall) } }));
    expect(dup.duplicate.path).toBe("Segment 3/wall_x4.stl");
    // Only the project's editors, and only file types Parsec reads.
    expect((await req(`${P}/uploads`, { method: "POST", json: { name: "a.stl", size: 10 } })).status).toBe(401);
    expect((await req(`${P}/uploads`, { method: "POST", cookie: owner, json: { name: "../../etc/passwd.stl", size: 10 } })).status).toBe(403);
    expect((await req(`${P}/uploads`, { method: "POST", cookie: owner, json: { name: "run.sh", size: 10 } })).status).toBe(403);
  });

  it("reads a CSV, a zip and a 3MF into one draft: measured, oriented, fit-checked", async () => {
    const tower = await upload("towers/tower.stl", new Uint8Array(writeStl(box(30, 30, 60))));
    const csv = await upload("manifest.csv", strToU8("file,qty,filament,section\ntower.stl,2,Beige,Towers\n"));
    const zip = await upload("greebles.zip", zipSync({ "bits/pipe_x6.stl": new Uint8Array(writeStl(box(5, 5, 20))), "bits/huge.stl": new Uint8Array(writeStl(box(400, 400, 10))), "__MACOSX/._junk.stl": new Uint8Array(4) }));
    const tmf = await upload("turret.3mf", write3mf({ model: "x1c", preset: "standard", scale: 1, filament: { name: "x", hex: "#000000" }, bedType: "Textured PEI Plate", pieces: [{ elem: "turret", x: 50, y: 50, rot: 0, down: "-z" }, { elem: "turret", x: 120, y: 50, rot: 0, down: "-z" }], meshes: new Map([["turret", box(20, 20, 10)]]), title: "t" }, "seed"));
    const d = await j(req(`${P}/imports`, { method: "POST", cookie: owner, json: { paths: ["Segment 3/wall_x4.stl", tower, csv, zip, tmf] } }));
    const draft = await j(req(`${P}/imports/${d.id}`, { cookie: owner }));
    const by = Object.fromEntries(draft.parts.map((p: { name: string }) => [p.name, p]));
    expect(Object.keys(by).sort()).toEqual(["huge", "pipe", "tower", "turret", "wall"]);
    expect(by.wall).toMatchObject({ qty: 4, section: "Segment 3", down: "-z" });
    expect(by.tower, JSON.stringify(by.tower)).toMatchObject({ qty: 2, section: "Towers", filament: "10201" });
    expect(by.pipe).toMatchObject({ qty: 6, section: "bits" });
    expect(by.turret).toMatchObject({ qty: 2 });
    expect(by.tower.down).toMatch(/[-+][xy]/); // a tall box lies down
    expect(by.huge).toMatchObject({ needsSplit: true, printers: [] });
    expect(by.wall.printers).toEqual(["x1c", "h2s"]);
    // Sliced on the server before commit; until then, volume estimates.
    expect(by.wall.slicing).toBe("slicing");
    await sliceAll();
    const sliced = Object.fromEntries((await j(req(`${P}/imports/${d.id}`, { cookie: owner }))).parts.map((p: { name: string }) => [p.name, p]));
    expect(sliced.wall).toMatchObject({ slicing: "done", estSource: "sliced", grams: 12.5, hours: 0.5 });
    // Drafts are never planned.
    expect((await j(req(`${P}/overview`, { cookie: owner }))).progress.of).toBe(0);
  });

  it("review edits stick, a new orientation re-slices, and commit plans plates", async () => {
    const [{ id }] = await sql<{ id: number }[]>`select id from imports where status = 'draft' order by id desc limit 1`;
    const draft = await j(req(`${P}/imports/${id}`, { cookie: owner }));
    const wall = draft.parts.find((p: { name: string }) => p.name === "wall");
    const huge = draft.parts.find((p: { name: string }) => p.name === "huge");
    expect((await req(`${P}/imports/${id}/parts/${wall.elem}`, { method: "PATCH", cookie: owner, json: { qty: 8, name: "Trench wall", preset: "strength", down: "+z" } })).status).toBe(200);
    const after = (await j(req(`${P}/imports/${id}`, { cookie: owner }))).parts.find((p: { elem: string }) => p.elem === wall.elem);
    expect(after).toMatchObject({ qty: 8, name: "Trench wall", preset: "strength", down: "+z", slicing: "slicing" });
    expect((await req(`${P}/imports/${id}/drop`, { method: "POST", cookie: owner, json: { elems: [huge.elem] } })).status).toBe(200);
    await sliceAll();
    const r = await j(req(`${P}/imports/${id}/commit`, { method: "POST", cookie: owner }));
    expect(r.plates).toBeGreaterThan(0);
    const o = await j(req(`${P}/overview`, { cookie: owner }));
    expect(o.progress.of).toBe(8 + 2 + 6 + 2);
    expect(o.byColour.map((c: { colour: string }) => c.colour).sort()).toEqual(["Beige", "Black"]);
    expect(o.byFilament.map((f: { name: string }) => f.name).sort()).toEqual(["Beige", "Black"]);
    // The v1 build didn't move.
    expect((await j(req("/api/overview"))).progress.of).toBe(7505);
  });

  it("sets the filament for a whole section, and plates follow", async () => {
    const r = await j(req(`${P}/materials`, { method: "PUT", cookie: owner, json: { section: "Segment 3", code: "10201" } }));
    expect(r.changed).toBe(1);
    const [pl] = await sql<{ filament_code: string }[]>`
      select p.filament_code from plates p join plate_items i on i.plate_id = p.id join parts pt on pt.project_id = p.project_id and pt.elem = i.elem
      where pt.name = 'Trench wall' and p.status = 'queued' limit 1`;
    expect(pl.filament_code).toBe("10201");
    expect((await req("/api/materials", { method: "PUT", cookie: owner, json: { section: "x", code: "10101" } })).status).toBe(400);
  });

  it("a slice that fails stays failed through re-plans, and goes again once the part changes", async () => {
    const [pt] = await sql<{ project_id: number; elem: string }[]>`select project_id, elem from parts where name = 'Trench wall'`;
    const broken: SliceBackend = {
      name: "broken",
      slice: async () => {
        throw new SliceError("floating cantilever");
      },
    };
    const jobs = async (status: string) =>
      (await sql<{ n: number }[]>`select count(*)::int as n from slice_jobs where project_id = ${pt.project_id} and elem = ${pt.elem} and status = ${status}`)[0].n;
    // A new brim re-slices it, and the slicer fails it.
    await j(req(`${P}/parts/${pt.elem}`, { method: "PATCH", cookie: owner, json: { noBrim: true } }));
    expect(await jobs("queued")).toBeGreaterThan(0);
    await sliceAll(broken);
    const failed = await jobs("failed");
    expect(failed).toBeGreaterThan(0);
    // Re-plans (each drained queue makes one) leave it failed rather than queue it again.
    await j(req(`${P}/plan`, { method: "POST", cookie: owner }));
    await j(req(`${P}/plan`, { method: "POST", cookie: owner }));
    expect(await jobs("queued")).toBe(0);
    expect(await jobs("failed")).toBe(failed);
    // Changed again, it's sliced afresh.
    await j(req(`${P}/parts/${pt.elem}`, { method: "PATCH", cookie: owner, json: { noBrim: false } }));
    expect(await jobs("failed")).toBe(0);
    expect(await jobs("queued")).toBeGreaterThan(0);
    await sliceAll();
    expect(await jobs("queued")).toBe(0);
  });
});

describe("steps board and stage pipelines (P-7: PARSEC-T-7.1..7.4)", () => {
  // Continues the trench-run project the import tests built: Segment 3 (8 walls), Towers (2), bits (6 pipes), a turret.
  let owner = "";
  const P = "/api/p/trench-run";
  type B = { stages: { id: number; name: string; pieces: number; steps: number }[]; sections: { id: number; name: string; steps: { id: number; name: string; parts: { elem: string; qty: number; reached: number[] }[]; complete: boolean[] }[] }[]; parts: { elem: string; name: string }[]; unassigned: unknown[] };
  const board = async (): Promise<B> => j(req(`${P}/board`, { cookie: owner }));
  const elemOf = async (name: string) => (await board()).parts.find((p) => p.name === name)!.elem;
  const stepIn = async (section: string) => (await board()).sections.find((s) => s.name === section)!.steps[0];

  beforeAll(async () => {
    owner = (await signIn()).cookie;
  });

  it("an import lands on the board: a section per folder, one step each, every piece placed", async () => {
    const b = await board();
    // In the order the importers read them: the 3MF's plate, the zip's folder, then the loose files.
    expect(b.sections.map((s) => s.name)).toEqual(["turret plate 1", "bits", "Segment 3", "Towers"]);
    expect(b.sections.every((s) => s.steps.length === 1)).toBe(true);
    expect(b.unassigned).toEqual([]);
    expect(b.stages.map((s) => s.name)).toEqual(["Printed", "Assembled"]);
    // Read-only to the public; only editors change it.
    expect((await req(`${P}/board/sections`, { method: "POST", json: { name: "x" } })).status).toBe(401);
  });

  it("a new section, some walls dragged into it, and it moved to the front: the queue follows", async () => {
    const wall = await elemOf("Trench wall");
    const sec = await j(req(`${P}/board/sections`, { method: "POST", cookie: owner, json: { name: "Tower B" } }));
    const from = (await stepIn("Segment 3")).id;
    expect((await req(`${P}/board/move`, { method: "POST", cookie: owner, json: { moves: [{ elem: wall, from, to: sec.stepId, qty: 3 }] } })).status).toBe(200);
    // More than there are is refused, and nothing moves.
    expect((await req(`${P}/board/move`, { method: "POST", cookie: owner, json: { moves: [{ elem: wall, from, to: sec.stepId, qty: 9 }] } })).status).toBe(403);
    let b = await board();
    expect((await stepIn("Segment 3")).parts.find((p) => p.elem === wall)!.qty).toBe(5);
    expect((await stepIn("Tower B")).parts).toEqual([{ elem: wall, qty: 3, reached: [0, 0] }]);
    const layout = b.sections.map((s) => ({ id: s.id, steps: s.steps.map((x) => x.id) }));
    const front = [layout[layout.length - 1], ...layout.slice(0, -1)];
    // A stale layout that leaves a step out is refused.
    expect((await req(`${P}/board/arrange`, { method: "PUT", cookie: owner, json: { sections: front.slice(1) } })).status).toBe(403);
    // New projects plan in colour runs (PARSEC-T-7.5); in build order the queue follows the steps as arranged.
    expect((await j(req(`${P}/settings`, { cookie: owner }))).settings).toMatchObject({ colourRuns: true, spoolGrams: 1000 });
    expect((await req(`${P}/settings`, { method: "PATCH", cookie: owner, json: { colourRuns: false } })).status).toBe(200);
    const r = await j(req(`${P}/board/arrange`, { method: "PUT", cookie: owner, json: { sections: front } }));
    expect(r.plates).toBeGreaterThan(0);
    b = await board();
    expect(b.sections[0].name).toBe("Tower B");
    // The first plate planned is for Tower B's walls, and it says so.
    const [first] = await sql<{ step_id: number }[]>`select step_id from plates where project_id = (select id from projects where slug = 'trench-run') and status = 'queued' order by id limit 1`;
    expect(first.step_id).toBe(sec.stepId);
    const q = await j(req(`${P}/queues`, { cookie: owner }));
    const plates = q.printers.flatMap((p: { queued: { step: unknown }[] }) => p.queued);
    expect(plates.some((p: { step: { section: string } | null }) => p.step?.section === "Tower B")).toBe(true);
    expect((await req(`${P}/settings`, { method: "PATCH", cookie: owner, json: { colourRuns: true } })).status).toBe(200);
  });

  it("a painting pipeline, and bulk-advancing 12 printed pieces through it", async () => {
    const st = await j(req(`${P}/stages`, { cookie: owner }));
    const saved = await j(req(`${P}/stages`, { method: "PUT", cookie: owner, json: { stages: [{ id: st[0].id, name: "Printed" }, { name: "Supports off" }, { name: "Primed" }, { name: "Painted" }, { name: "Placed" }] } }));
    expect(saved.map((s: { name: string }) => s.name)).toEqual(["Printed", "Supports off", "Primed", "Painted", "Placed"]);
    // Print everything.
    await sql`update plates set status = 'done', started_at = now(), done_at = now() where project_id = (select id from projects where slug = 'trench-run') and status <> 'done'`;
    const [wall, pipe, tower] = [await elemOf("Trench wall"), await elemOf("pipe"), await elemOf("tower")];
    const [seg, towerB, bits, towers] = [await stepIn("Segment 3"), await stepIn("Tower B"), await stepIn("bits"), await stepIn("Towers")];
    const off = saved[1].id, primed = saved[2].id, placed = saved[4].id;
    const r = await j(req(`${P}/progress/advance`, { method: "POST", cookie: owner, json: { stageId: off, items: [{ stepId: bits.id, elem: pipe }, { stepId: seg.id, elem: wall, n: 5 }, { stepId: towerB.id, elem: wall, n: 1 }] } }));
    expect(r.moved).toBe(12);
    // A stage can't run ahead of the one before it.
    expect((await j(req(`${P}/progress/advance`, { method: "POST", cookie: owner, json: { stageId: primed, items: [{ stepId: bits.id, elem: pipe, n: 10 }] } }))).moved).toBe(6);
    // Printed is counted from plates, not by hand.
    expect((await req(`${P}/progress/advance`, { method: "POST", cookie: owner, json: { stageId: saved[0].id, items: [{ stepId: bits.id, elem: pipe }] } })).status).toBe(403);
    // A whole step at once; skipping stages needs confirming.
    // A step's note is for people on the project.
    expect((await req(`${P}/board/steps/${towers.id}`, { method: "PATCH", cookie: owner, json: { note: "Two screws" } })).status).toBe(200);
    const noted = (await j(req(`${P}/board`, { cookie: owner }))).sections.flatMap((s: { steps: unknown[] }) => s.steps).find((s: { id: number }) => s.id === towers.id);
    expect(noted).toMatchObject({ note: "Two screws", name: towers.name });
    expect((await req(`${P}/board/steps/${towers.id}/mark`, { method: "POST", cookie: owner, json: { stageId: placed, on: true } })).status).toBe(409);
    expect((await req(`${P}/board/steps/${towers.id}/mark`, { method: "POST", cookie: owner, json: { stageId: placed, on: true, confirm: true } })).status).toBe(200);
    expect((await stepIn("Towers")).parts.find((p) => p.elem === tower)!.reached).toEqual([2, 2, 2, 2, 2]);
    // The public overview shows progress by stage.
    const o = await j(req(`${P}/overview`, { cookie: owner }));
    expect(o.stages.map((s: { name: string; pieces: number }) => [s.name, s.pieces])).toEqual([
      ["Printed", 18],
      ["Supports off", 14],
      ["Primed", 8],
      ["Painted", 2],
      ["Placed", 2],
    ]);
    // Correcting a count below a mark takes the step back off from there.
    await req(`${P}/progress`, { method: "PUT", cookie: owner, json: { stageId: placed, stepId: towers.id, elem: tower, n: 1 } });
    expect((await stepIn("Towers")).complete).toEqual([true, true, true, true, false]);
  });

  it("the v1 build keeps its booklet order, read-only, with printed → dry-fit → glued and its v1 numbers", async () => {
    const b = await j(req("/api/board"));
    expect(b.editable).toBe(false);
    expect(b.sections).toHaveLength(1);
    expect(b.sections[0].steps).toHaveLength(1379);
    expect(b.stages.map((s: { name: string }) => s.name)).toEqual(["Printed", "Dry-fit", "Glued"]);
    const steps = await j(req("/api/steps"));
    expect(b.stages[2].steps).toBe(steps.glued);
    const o = await j(req("/api/overview"));
    expect(o.stages[0].pieces).toBe(o.progress.pieces);
    expect(o.progress.of).toBe(7505);
    const layout = b.sections.map((s: { id: number; steps: { id: number }[] }) => ({ id: s.id, steps: s.steps.map((x) => x.id).reverse() }));
    expect((await req("/api/board/arrange", { method: "PUT", cookie: owner, json: { sections: layout } })).status).toBe(400);
  });
});

describe("plate editor, pins and outline nesting (P-8: PARSEC-T-8.1..8.4)", () => {
  // The trench-run project again: put its plates back in the queue, two pieces to a plate (each piece slices to 0.5 h).
  let owner = "";
  const P = "/api/p/trench-run";
  type Plate = { id: number; seq: number; pinned: boolean; filament: { code: string }; preset: string; pieces: number; layout: { elem: string; x: number; y: number; rot: number; down: string }[]; footprints: Record<string, [number, number][][]>; scale: number; bed: { x: number; y: number }; exclude: { x: number; y: number; w: number; h: number }[] };
  const plate = async (id: number): Promise<Plate> => j(req(`${P}/plates/${id}`, { cookie: owner }));
  const queued = async () => sql<{ id: number; filament_code: string; preset: string; pinned: boolean; pieces: number }[]>`
    select id, filament_code, preset, pinned, pieces from plates where project_id = (select id from projects where slug = 'trench-run') and status = 'queued' order by id`;
  let a = 0, b = 0;

  beforeAll(async () => {
    owner = (await signIn()).cookie;
    await sql`update plates set status = 'queued', started_at = null, done_at = null where project_id = (select id from projects where slug = 'trench-run')`;
    expect((await req(`${P}/settings`, { method: "PATCH", cookie: owner, json: { targetPlateHours: 1 } })).status).toBe(200);
    const q = await queued();
    const pair = q.find((x) => q.some((y) => y.id !== x.id && y.filament_code === x.filament_code && y.preset === x.preset))!;
    [a, b] = [pair.id, q.find((y) => y.id !== pair.id && y.filament_code === pair.filament_code && y.preset === pair.preset)!.id];
  });

  it("a plate comes with each piece's outline, to draw it to scale", async () => {
    const p = await plate(a);
    expect(p.pinned).toBe(false);
    for (const l of p.layout) expect(p.footprints[`${l.elem}|${l.down}`]?.[0].length).toBeGreaterThanOrEqual(4);
  });

  it("a plate's pieces come with their part's name, not just its id (PARSEC-T-33.7)", async () => {
    const { items } = await j(req(`${P}/plates/${a}`, { cookie: owner }));
    expect(items.length).toBeGreaterThan(0);
    for (const i of items as { elem: string; name: string }[]) {
      const [part] = await sql<{ name: string }[]>`select name from parts where elem = ${i.elem} and project_id = (select id from projects where slug = 'trench-run')`;
      expect(part.name).not.toBe("");
      expect(i.name).toBe(part.name);
    }
    expect((await req(`${P}/plates/99999999`, { cookie: owner })).status).toBe(404);
  });

  it("rearranging by hand: any angle is fine, touching or off the bed isn't, and the plate is pinned", async () => {
    const p = await plate(a);
    const items = p.layout.map((l, i) => ({ i, x: l.x, y: l.y, rot: l.rot }));
    const bad = await req(`${P}/plates/${a}/layout`, { method: "PUT", cookie: owner, json: { items: items.map((it) => ({ ...it, x: 128, y: 128 })) } });
    expect(bad.status).toBe(400);
    expect((await j(bad)).problems[0]).toMatchObject({ kind: "overlap" });
    expect((await req(`${P}/plates/${a}/layout`, { method: "PUT", cookie: owner, json: { items: [{ ...items[0], x: -50 }, ...items.slice(1)] } })).status).toBe(400);
    const moved = [{ ...items[0], x: 70, y: 150, rot: 37 }, ...items.slice(1)];
    expect((await req(`${P}/plates/${a}/layout`, { method: "PUT", cookie: owner, json: { items: moved } })).status).toBe(200);
    const after = await plate(a);
    expect(after.layout[0]).toMatchObject({ x: 70, y: 150, rot: 37 });
    expect(after.pinned).toBe(true);
  });

  it("on a two-nozzle printer, saving and moving keep a plate inside one nozzle's reach", async () => {
    const p = await plate(a);
    const [row] = await sql<{ printer_id: number }[]>`select printer_id from plates where id = ${a}`;
    const [was] = await sql<{ model: string; bed_x: number; bed_y: number; exclude: unknown }[]>`select model, bed_x, bed_y, exclude from printers where id = ${row.printer_id}`;
    const [before] = await sql<{ layout: unknown }[]>`select layout from plates where id = ${a}`;
    await sql`update printers set model = 'h2d', bed_x = 350, bed_y = 320, exclude = '[]' where id = ${row.printer_id}`;
    try {
      expect(p.layout.length).toBeGreaterThan(1);
      expect((await j(req(`${P}/plates/${a}`, { cookie: owner }))).reach).toEqual([[0, 325], [25, 350]]);
      // Each piece against its own edge of the bed: neither nozzle reaches both.
      const edge = (l: { elem: string; down: string }) => Math.max(...p.footprints[`${l.elem}|${l.down}`].flat().map(([x]) => x)) * p.scale + 1;
      const put = (xs: number[]) => req(`${P}/plates/${a}/layout`, { method: "PUT", cookie: owner, json: { items: p.layout.map((l, i) => ({ i, x: xs[i] ?? 175, y: i < 2 ? 60 : 60 + 90 * (i - 1), rot: 0 })) } });
      const [l, r] = [edge(p.layout[0]), 350 - edge(p.layout[1])];
      const bad = await put([l, r]);
      expect(bad.status).toBe(400);
      expect((await j(bad)).problems).toMatchObject([{ kind: "reach" }]);
      expect((await put([l, r - 25])).status).toBe(200);
      expect((await put([l + 25, r])).status).toBe(200);
      // A plate already spread too wide takes nothing more until it's rearranged; its own pieces can leave.
      const wide = p.layout.map((x, i) => ({ ...x, x: [l, r][i] ?? 175, y: i < 2 ? 60 : 60 + 90 * (i - 1), rot: 0 }));
      await sql`update plates set layout = ${sql.json(wide as never)} where id = ${a}`;
      const more = await req(`${P}/plates/${b}/move`, { method: "POST", cookie: owner, json: { pieces: [0], to: a } });
      expect(more.status).toBe(409);
      expect((await j(more)).error).toMatch(/rearrange it first/);
    } finally {
      await sql`update plates set layout = ${sql.json(before.layout as never)} where id = ${a}`;
      await sql`update printers set model = ${was.model}, bed_x = ${was.bed_x}, bed_y = ${was.bed_y}, exclude = ${sql.json(was.exclude as never)} where id = ${row.printer_id}`;
    }
  });

  it("the 3MF places every piece exactly where the layout says", async () => {
    const p = await plate(a);
    const res = await req(`${P}/plates/${a}/3mf`, { cookie: owner });
    // Where every piece sits in the picture, for tapping the ones that failed (PARSEC-T-39.4).
    const [{ pieces }] = await sql<{ pieces: number }[]>`select pieces from plates where id = ${a}`;
    const { spots } = await j(req(`${P}/plates/${a}/spots`, { cookie: owner }));
    expect(spots).toHaveLength(pieces);
    expect(spots.flat().every((v: number) => v >= 0 && v <= 1)).toBe(true);
    // Taken: it's probably printing from Bambu Studio, so the plate remembers (PARSEC-T-39.3).
    expect((await sql`select 1 from plates where id = ${a} and downloaded_at is not null`).length).toBe(1);
    expect(res.status).toBe(200);
    const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
    const model = strFromU8(files["3D/3dmodel.model"]);
    const transforms = [...model.matchAll(/<item [^>]*transform="([^"]+)"/g)].map((m) => m[1].split(" ").map(Number));
    expect(transforms).toHaveLength(p.layout.length);
    // Rotation, scale and x, y exactly as the layout dictates (z is each piece's own half-height).
    for (const [i, l] of p.layout.entries())
      expect(transforms[i].slice(0, 11)).toEqual(itemTransform(p.scale, l.down as Down, l.rot, l.x, l.y, 0).split(" ").slice(0, 11).map(Number));
    expect(p.layout.some((l) => l.rot === 37)).toBe(true);
  });

  it("shows the plate in 3D: every piece where the layout puts it, standing on the bed (Home)", async () => {
    const p = await plate(a);
    for (const q of ["", "?bed=1"]) {
      const pic = await req(`${P}/plates/${a}/picture.png${q}`, { cookie: owner });
      expect(pic.status).toBe(200);
      expect(pic.headers.get("content-type")).toBe("image/png");
      expect(Buffer.from(await pic.arrayBuffer()).subarray(1, 4).toString()).toBe("PNG");
    }
    const res = await req(`${P}/plates/${a}/preview.bin`, { cookie: owner });
    expect(res.status).toBe(200);
    const m = decodePreview(await res.arrayBuffer());
    expect(m.triangles.length).toBeGreaterThan(0);
    // On the bed, and spread over the layout's spots.
    expect(m.min[2]).toBeCloseTo(0, 0);
    const xs = p.layout.map((l: { x: number }) => l.x);
    expect(m.min[0]).toBeLessThanOrEqual(Math.min(...xs));
    expect(m.max[0]).toBeGreaterThanOrEqual(Math.max(...xs));
    // In its filament (PARSEC-T-22.7): one colour, every triangle in it.
    expect(m.palette).toHaveLength(1);
    expect(new Set(m.colours)).toEqual(new Set([0]));
    // Made once per layout: a re-plan's new plate with the same pieces in the same places shows the same file.
    const [row] = await sql<PlateRow[]>`select * from plates where id = ${a}`;
    const [pj] = await sql<Project[]>`select * from projects where id = ${row.project_id}`;
    const dirs = { filesDir: projectDirs(pj).files, dataDir: projectDirs(pj).data };
    const made = await platePreview(sql, row, dirs);
    expect(await platePreview(sql, { ...row, id: row.id + 100_000 }, dirs)).toBe(made);
    expect(await platePreview(sql, { ...row, layout: row.layout.map((l) => ({ ...l, x: l.x + 1 })) }, dirs)).not.toBe(made);
  });

  it("moving a piece to another plate, and one to a new plate, pins both ends", async () => {
    const before = (await plate(b)).pieces;
    const r = await j(req(`${P}/plates/${a}/move`, { method: "POST", cookie: owner, json: { pieces: [0], to: b } }));
    expect(r.to).toBe(b);
    const into = await plate(b);
    expect(into.pieces).toBe(before + 1);
    expect(into.pinned).toBe(true);
    const n = await j(req(`${P}/plates/${b}/move`, { method: "POST", cookie: owner, json: { pieces: [0], to: null } }));
    const fresh = await plate(n.to);
    expect(fresh).toMatchObject({ pieces: 1, pinned: true });
    // A different filament isn't a valid target.
    const other = (await queued()).find((x) => x.filament_code !== into.filament.code);
    if (other) expect((await req(`${P}/plates/${b}/move`, { method: "POST", cookie: owner, json: { pieces: [0], to: other.id } })).status).toBe(403);
  });

  it("moving a whole plate to the project's other printer: laid out for that bed, next in line there, pinned (PARSEC-T-8.5)", async () => {
    const [pr] = await sql<{ printer_id: number }[]>`select printer_id from plates where id = ${b}`;
    const others = await sql<{ printer_id: number; bed_x: number; bed_y: number }[]>`
      select pp.printer_id, p.bed_x, p.bed_y from project_printers pp join printers p on p.id = pp.printer_id
      where pp.project_id = (select id from projects where slug = 'trench-run') and pp.printer_id <> ${pr.printer_id} and not pp.paused`;
    expect(others.length).toBeGreaterThan(0);
    const to = others[0];
    const pieces = (await plate(b)).pieces;
    // On the printer it's on already, it only changes place (PARSEC-T-41.2).
    const order = async () => (await sql<{ id: number }[]>`select id from plates where project_id = (select project_id from plates where id = ${b}) and printer_id = ${pr.printer_id} and status = 'queued' order by position`).map((x) => x.id);
    expect((await req(`${P}/plates/${b}/printer`, { method: "POST", cookie: owner, json: { printerId: pr.printer_id, at: "last" } })).status).toBe(200);
    expect((await order()).at(-1)).toBe(b);
    expect((await req(`${P}/plates/${b}/printer`, { method: "POST", cookie: owner, json: { printerId: pr.printer_id } })).status).toBe(200);
    expect((await order())[0]).toBe(b);
    expect((await req(`${P}/plates/${b}/printer`, { method: "POST", cookie: owner, json: { printerId: 99999 } })).status).toBe(403);
    const r = await j(req(`${P}/plates/${b}/printer`, { method: "POST", cookie: owner, json: { printerId: to.printer_id, at: "next" } }));
    expect(r).toMatchObject({ id: b, printerId: to.printer_id, seq: expect.any(Number) });
    const moved = await plate(b);
    expect(moved).toMatchObject({ pieces, pinned: true });
    expect(moved.bed).toMatchObject({ x: to.bed_x, y: to.bed_y });
    for (const l of moved.layout) {
      expect(l.x).toBeGreaterThan(0);
      expect(l.x).toBeLessThan(to.bed_x);
      expect(l.y).toBeLessThan(to.bed_y);
    }
    // Next in line on that printer, and a re-plan leaves it there.
    const [first] = await sql<{ id: number }[]>`select id from plates where project_id = (select id from projects where slug = 'trench-run') and printer_id = ${to.printer_id} and status = 'queued' order by position limit 1`;
    expect(first.id).toBe(b);
    // And back again, to the end of the first printer's queue.
    expect((await req(`${P}/plates/${b}/printer`, { method: "POST", cookie: owner, json: { printerId: pr.printer_id, at: "last" } })).status).toBe(200);
    const [last] = await sql<{ id: number }[]>`select id from plates where project_id = (select id from projects where slug = 'trench-run') and printer_id = ${pr.printer_id} and status = 'queued' order by position desc limit 1`;
    expect(last.id).toBe(b);
  });

  it("a new filament reaches a pinned plate: it keeps its printer and pin, and takes the colour (PARSEC-T-6.5)", async () => {
    const before = await plate(b);
    expect(before.pinned).toBe(true);
    const elems = [...new Set(before.layout.map((l) => l.elem))];
    const [{ material }] = await sql<{ material: string }[]>`select material from projects where slug = 'trench-run'`;
    const [other] = await sql<{ code: string }[]>`select code from filaments where material = ${material} and code <> ${before.filament.code} order by code limit 1`;
    const [{ printer_id }] = await sql<{ printer_id: number }[]>`select printer_id from plates where id = ${b}`;
    // Pieces of the same parts on other kept plates follow too, so give every one of them the new filament.
    const r = await j(req(`${P}/materials`, { method: "PUT", cookie: owner, json: { code: other.code, elems } }));
    expect(r.changed).toBe(elems.length);
    expect(r.recoloured + r.unpinned).toBeGreaterThan(0);
    const after = await sql<{ filament_code: string; pinned: boolean; printer_id: number }[]>`select filament_code, pinned, printer_id from plates where id = ${b}`;
    if (after.length && after[0].pinned) expect(after[0]).toMatchObject({ filament_code: other.code, printer_id });
    await j(req(`${P}/materials`, { method: "PUT", cookie: owner, json: { code: before.filament.code, elems } }));
  });

  it("re-plan shows the change first, then keeps every pinned plate as it is", async () => {
    const pinned = (await queued()).filter((x) => x.pinned);
    expect(pinned.length).toBeGreaterThanOrEqual(2);
    const layouts = await Promise.all(pinned.map((x) => plate(x.id).then((p) => JSON.stringify(p.layout))));
    const count = (await queued()).length;
    const dry = await j(req(`${P}/plan`, { method: "POST", cookie: owner, json: { dryRun: true } }));
    expect(dry).toMatchObject({ dryRun: true, kept: pinned.length });
    expect(dry.before.plates).toBe(count - pinned.length);
    expect(dry.after).toMatchObject({ plates: expect.any(Number), grams: expect.any(Number), hours: expect.any(Number) });
    // Settings can be tried the same way: bigger pieces take more filament, and nothing is saved.
    const bigger = await j(req(`${P}/plan`, { method: "POST", cookie: owner, json: { dryRun: true, settings: { scale: 1.5 } } }));
    expect(bigger.after.grams).toBeGreaterThan(dry.after.grams);
    expect((await j(req(`${P}/settings`, { cookie: owner }))).settings.scale).toBe(1);
    expect((await req(`${P}/plan`, { method: "POST", cookie: owner, json: { settings: { scale: 1.5 } } })).status).toBe(400);
    expect((await queued()).length).toBe(count); // nothing written
    const r = await j(req(`${P}/plan`, { method: "POST", cookie: owner, json: {} }));
    expect(r.kept).toBe(pinned.length);
    for (const [k, x] of pinned.entries()) expect(JSON.stringify((await plate(x.id)).layout)).toBe(layouts[k]);
    // Unpinned, a plate goes back into the pool.
    await req(`${P}/plates/${pinned[0].id}/pin`, { method: "POST", cookie: owner, json: { pinned: false } });
    expect((await j(req(`${P}/plan`, { method: "POST", cookie: owner, json: { dryRun: true } }))).kept).toBe(pinned.length - 1);
  });

  it("activity says what happened in words, and a visitor sees only what people wrote", async () => {
    const fd = new FormData();
    fd.set("title", "Wings are on");
    fd.set("body", "They fit.");
    expect((await app.request(`${P}/posts`, { method: "POST", headers: { ...ORIGIN, Cookie: owner }, body: fd })).status).toBeLessThan(300);
    const all = await j(req(`${P}/activity?limit=5`, { cookie: owner }));
    expect(all.items[0]).toMatchObject({ kind: "post", title: "Wings are on", detail: "They fit." });
    expect(all.items).toHaveLength(5);
    // Page after page, nothing comes twice and nothing is lost.
    const keys: string[] = all.items.map((x: { key: string }) => x.key);
    for (let before = all.more; before; ) {
      const p = await j(req(`${P}/activity?limit=5&before=${encodeURIComponent(before)}`, { cookie: owner }));
      keys.push(...p.items.map((x: { key: string }) => x.key));
      before = p.more;
    }
    expect(new Set(keys).size).toBe(keys.length);
    expect((await j(req(`${P}/activity?limit=100`, { cookie: owner }))).items.slice(0, keys.length).map((x: { key: string }) => x.key)).toEqual(keys.slice(0, 100));
    const changes = await j(req(`${P}/activity?kind=changes`, { cookie: owner }));
    expect(new Set(changes.items.map((x: { kind: string }) => x.kind))).toEqual(new Set(["change"]));
    expect((await req(`${P}/activity?before=yesterday`, { cookie: owner })).status).toBe(400);
    await sql`update projects set public = true where slug = 'trench-run'`;
    const seen = await j(req(`${P}/activity`));
    expect(new Set(seen.items.map((x: { kind: string }) => x.kind))).toEqual(new Set(["post"]));
    await sql`update projects set public = false where slug = 'trench-run'`;
  });

  it("pinning a part keeps the plates it's on", async () => {
    const [x] = await sql<{ id: number; elem: string }[]>`
      select p.id, i.elem from plates p join plate_items i on i.plate_id = p.id where p.project_id = (select id from projects where slug = 'trench-run') and p.status = 'queued' and not p.pinned limit 1`;
    await req(`${P}/parts/${encodeURIComponent(x.elem)}/pin`, { method: "POST", cookie: owner, json: { pinned: true } });
    await req(`${P}/plan`, { method: "POST", cookie: owner, json: {} });
    expect((await queued()).some((q) => q.id === x.id)).toBe(true);
    await req(`${P}/parts/${encodeURIComponent(x.elem)}/pin`, { method: "POST", cookie: owner, json: { pinned: false } });
  });

  it("outline nesting plans plates that pass the editor's own checks", async () => {
    await sql`update plates set pinned = false where project_id = (select id from projects where slug = 'trench-run')`;
    expect((await req(`${P}/settings`, { method: "PATCH", cookie: owner, json: { nesting: "outline", targetPlateHours: 20 } })).status).toBe(200);
    for (const q of await queued()) {
      const p = await plate(q.id);
      const pieces = p.layout.map((l) => ({ outline: place(p.footprints[`${l.elem}|${l.down}`], l.x, l.y, l.rot, p.scale) }));
      expect(problems(pieces, p.bed, p.exclude, 4 - 1e-6)).toEqual([]);
    }
    await req(`${P}/settings`, { method: "PATCH", cookie: owner, json: { nesting: "box" } });
  });
});

describe("printer watching over the LAN (P-9: PARSEC-T-9.1, PARSEC-T-9.2)", () => {
  // A stand-in X1C: an MQTT broker over TLS with a self-signed certificate, checking user bblp and the access code
  // the way the printer does. The watcher connects to it with the real client.
  const SERIAL = "00M09A350100123";
  const CODE = "12345678";
  let owner = "";
  let broker: Aedes;
  let server: tls.Server;
  let watch: ReturnType<typeof startWatcher>;
  const fromParsec: { topic: string; payload: string }[] = [];
  const subscribed: string[] = [];
  const waitFor = async <T,>(f: () => Promise<T | undefined | null | false>, ms = 8000): Promise<T> => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await f();
      if (v) return v as T;
      if (Date.now() > end) throw new Error("timed out");
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  const report = (print: Record<string, unknown>) =>
    new Promise<void>((res) => broker.publish({ cmd: "publish", qos: 0, dup: false, retain: false, topic: `device/${SERIAL}/report`, payload: Buffer.from(JSON.stringify({ print })) }, () => res()));
  const status = async (id: number) => (await sql<{ status: string }[]>`select status from plates where id = ${id}`)[0]?.status;
  const jobName = async (path: string) => {
    const res = await req(`${path}/3mf`, { cookie: owner });
    return /filename="([^"]+)\.3mf"/.exec(res.headers.get("content-disposition") ?? "")![1];
  };

  beforeAll(async () => {
    owner = (await signIn()).cookie;
    const dir = mkdtempSync(join(tmpdir(), "parsec-printer-"));
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", `/CN=${SERIAL}`, "-days", "1", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")], { stdio: "ignore" });
    broker = await Aedes.createBroker({ authenticate: (_c, user, pass, done) => done(null, user === "bblp" && pass?.toString() === CODE) });
    broker.on("publish", (packet, client) => client && fromParsec.push({ topic: packet.topic, payload: packet.payload.toString() }));
    broker.on("subscribe", (subs) => subscribed.push(...subs.map((s) => s.topic)));
    server = tls.createServer({ key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) }, broker.handle);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  });

  afterAll(async () => {
    await watch?.stop();
    await new Promise<void>((r) => broker.close(() => r()));
    server.close();
  });

  it("LAN settings: the printer must be on the local network, and the access code never comes back", async () => {
    expect((await req("/api/printers/1/lan", { method: "PUT", cookie: owner, json: { host: "8.8.8.8", serial: SERIAL, accessCode: CODE, enabled: true } })).status).toBe(403);
    expect((await req("/api/printers/1/lan", { method: "PUT", json: { host: "x1c.local", serial: SERIAL, accessCode: CODE, enabled: true } })).status).toBe(401);
    const r = await req("/api/printers/1/lan", { method: "PUT", cookie: owner, json: { host: "x1c.local", serial: SERIAL, accessCode: CODE, enabled: true } });
    const text = await r.text();
    expect(r.status).toBe(200);
    expect(text).not.toContain(CODE);
    const [row] = await sql<{ access_code: string }[]>`select access_code from printer_lan where printer_id = 1`;
    expect(row.access_code).not.toContain(CODE);
  });

  it("reads the serial from the printer's certificate when it's left blank, and says when it can't reach the printer", async () => {
    const addr = server.address() as { port: number };
    Object.assign(serialProbe, { host: "127.0.0.1", port: addr.port });
    try {
      const r = await j(req("/api/printers/1/lan", { method: "PUT", cookie: owner, json: { host: "x1c.local", serial: "", enabled: true } }));
      expect(r.lan.serial).toBe(SERIAL);
      Object.assign(serialProbe, { port: 1, timeoutMs: 1500 });
      const bad = await req("/api/printers/1/lan", { method: "PUT", cookie: owner, json: { host: "x1c.local", enabled: true } });
      expect(bad.status).toBe(403);
      expect(((await bad.json()) as { error: string }).error).toMatch(/couldn't read the serial: (couldn't reach|no answer from) x1c\.local/);
    } finally {
      Object.assign(serialProbe, { host: null, port: 8883, timeoutMs: 6000 });
    }
    expect(lanError("connack timeout", "192.168.1.198")).toMatch(/^no answer from 192\.168\.1\.198 on port 8883/);
    expect(lanError("Connection refused: Not authorized", "h")).toBe("the printer refused the access code");
  });

  it("a plate starts when the printer starts its job, and is done when the printer finishes", async () => {
    const addr = server.address() as { port: number };
    watch = startWatcher(sql, config.secretKey, { pollMs: 200, port: addr.port, host: "127.0.0.1", log: () => {} });
    await waitFor(async () => subscribed.includes(`device/${SERIAL}/report`));
    const [pl] = await sql<{ id: number }[]>`select id from plates where project_id = (select id from projects where slug = 'trench-run') and printer_id = 1 and status = 'queued' order by position limit 1`;
    const job = await jobName(`/api/p/trench-run/plates/${pl.id}`);
    expect(job).toMatch(/^parsec-trench-run-X1C-\d{4}-/);
    await report({ gcode_state: "PREPARE", subtask_name: job, mc_percent: 0 });
    await waitFor(async () => (await status(pl.id)) === "printing");
    // Partial updates merge into what the printer said before.
    await report({ gcode_state: "RUNNING" });
    await report({ mc_percent: 40, mc_remaining_time: 95, layer_num: 12, total_layer_num: 30 });
    const live = await waitFor(async () => {
      const q = await j(req("/api/p/trench-run/queues", { cookie: owner }));
      const l = q.printers.find((p: { id: number }) => p.id === 1).live;
      return l?.percent === 40 && l;
    });
    expect(live).toMatchObject({ connected: true, state: "RUNNING", percent: 40, remainingMin: 95, layer: 12, layers: 30, ask: null });
    await report({ gcode_state: "FINISH", mc_percent: 100 });
    await waitFor(async () => (await status(pl.id)) === "done");
    const [ev] = await sql<{ action: string; user_id: string | null }[]>`select action, user_id from events where plate_id = ${pl.id} order by id desc limit 1`;
    expect(ev).toEqual({ action: "done", user_id: null });
  });

  it("a failed print asks the owner instead of deciding, and answering clears the question", async () => {
    const [pl] = await sql<{ id: number; seq: number }[]>`select id, seq from plates where project_id = (select id from projects where slug = 'trench-run') and printer_id = 1 and status = 'queued' order by position limit 1`;
    const job = await jobName(`/api/p/trench-run/plates/${pl.id}`);
    await report({ gcode_state: "RUNNING", subtask_name: job, mc_percent: 10 });
    await waitFor(async () => (await status(pl.id)) === "printing");
    await report({ gcode_state: "FAILED", print_error: 50348044 });
    const ask = await waitFor(async () => (await j(req("/api/p/trench-run/queues", { cookie: owner }))).printers.find((p: { id: number }) => p.id === 1).live?.ask);
    expect(ask).toEqual({ kind: "failed", plateId: pl.id, seq: pl.seq });
    expect(await status(pl.id)).toBe("printing");
    expect((await req(`/api/p/trench-run/plates/${pl.id}/failed`, { method: "POST", cookie: owner })).status).toBe(200);
    expect((await j(req("/api/p/trench-run/queues", { cookie: owner }))).printers.find((p: { id: number }) => p.id === 1).live.ask).toBeNull();
  });

  it("shows the whole report on the Printers page, live and saved (PARSEC-T-17.2)", async () => {
    await report({ gcode_state: "RUNNING", stg_cur: 2, nozzle_temper: 219.6, nozzle_target_temper: 220, bed_temper: 54.8, bed_target_temper: 55, chamber_temper: 30, cooling_fan_speed: "15", spd_lvl: 3, spd_mag: 124, wifi_signal: "-51dBm", ams: { tray_now: "1", ams: [{ id: "0", humidity: "3", tray: [{ id: "0", tray_type: "PLA", tray_color: "FFFFFFFF", remain: 80 }, { id: "1", tray_type: "PETG", tray_color: "000000FF", remain: 20 }] }] }, hms: [{ attr: 0x07002300, code: 0x00030001 }] });
    // A partial update to one tray keeps the rest of the AMS.
    await report({ ams: { ams: [{ id: "0", tray: [{ id: "1", remain: 19 }] }] } });
    const p = await waitFor(async () => {
      const all = await j(req("/api/printers/live", { cookie: owner }));
      const x = all.find((q: { id: number }) => q.id === 1);
      return x?.telemetry?.ams.units[0]?.trays[1]?.remain === 19 && x;
    });
    expect(p).toMatchObject({ code: "x1c", watched: true, connected: true });
    expect(p.telemetry).toMatchObject({ state: "RUNNING", stage: { label: "Heating the bed" }, temps: { nozzle: { current: 220, target: 220 }, chamber: { current: 30, target: null } }, fans: { part: 100 }, speed: { name: "Sport", percent: 124 }, wifiDbm: -51 });
    expect(p.telemetry.ams.units[0].trays[0]).toMatchObject({ colour: "#FFFFFF", remain: 80, active: false });
    expect(p.telemetry.ams.active).toEqual({ unit: 0, slot: 1 });
    expect(p.telemetry.hms[0]).toMatchObject({ code: "0700_2300_0003_0001" });
    // A state change saves the report, so it's there after a restart.
    const saved = await waitFor(async () => (await sql<{ report: { gcode_state: string } | null }[]>`select report from printer_status where printer_id = 1`)[0]?.report?.gcode_state === "RUNNING");
    expect(saved).toBe(true);
    expect((await j(req("/api/printers/1/report", { cookie: owner }))).report.ams.tray_now).toBe("1");
    expect((await req("/api/printers/live")).status).toBe(401);
    expect((await req("/api/printers/9999/report", { cookie: owner })).status).toBe(404);
  });

  it("streams printers as they report", async () => {
    const res = await req("/api/printers/live/stream", { cookie: owner });
    expect(res.headers.get("content-type")).toMatch(/text\/event-stream/);
    const reader = res.body!.getReader();
    let text = "";
    const read = async (until: (t: string) => boolean) => {
      while (!until(text)) {
        const { value, done } = await reader.read();
        if (done) break;
        text += new TextDecoder().decode(value);
      }
    };
    await read((t) => t.includes("event: printer"));
    expect(text).toContain('"code":"x1c"');
    text = "";
    await report({ mc_percent: 77 });
    await read((t) => t.includes('"percent":77'));
    expect(text).toContain('"percent":77');
    await reader.cancel();
  });

  it("the camera: streams added to go2rtc from the LAN settings, frames only for the owner (PARSEC-T-17.3)", async () => {
    // A stand-in go2rtc: keeps streams in memory and, like the real one with a read-only config, says it couldn't save.
    const streams = new Map<string, string>();
    const calls: string[] = [];
    const fake: Server = createServer((rq, rs) => {
      const u = new URL(rq.url!, "http://x");
      calls.push(`${rq.method} ${u.pathname}`);
      if (u.pathname === "/api/streams" && rq.method === "GET") return rs.end(JSON.stringify(Object.fromEntries([...streams.keys()].map((k) => [k, {}]))));
      if (u.pathname === "/api/streams" && (rq.method === "PUT" || rq.method === "PATCH")) {
        streams.set(u.searchParams.get("name")!, u.searchParams.get("src")!);
        rs.statusCode = rq.method === "PUT" ? 400 : 200;
        return rs.end(rq.method === "PUT" ? "open /config/go2rtc.yaml: read-only file system" : "");
      }
      if (u.pathname === "/api/streams" && rq.method === "DELETE") return streams.delete(u.searchParams.get("src")!), rs.end();
      if (u.pathname === "/api/frame.jpeg") return rs.setHeader("Content-Type", "image/jpeg"), rs.end(Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
      rs.statusCode = 404;
      rs.end();
    });
    await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
    const was = process.env.GO2RTC_URL;
    process.env.GO2RTC_URL = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;
    try {
      streams.set("p999", "rtspx://old"); // a printer that's gone
      await syncCameras(sql, config.secretKey, () => {});
      expect(streams.get("p1")).toBe(`rtspx://bblp:${CODE}@x1c.local:322/streaming/live/1`);
      expect(streams.get("p1-mjpeg")).toBe("ffmpeg:p1#video=mjpeg#width=1280");
      expect(streams.has("p999")).toBe(false);
      // Unchanged settings: nothing added again.
      const before = calls.length;
      await syncCameras(sql, config.secretKey, () => {});
      expect(calls.slice(before).filter((c) => !c.startsWith("GET"))).toEqual([]);
      const frame = await req("/api/printers/1/camera/frame.jpg", { cookie: owner });
      expect(frame.status).toBe(200);
      expect(frame.headers.get("content-type")).toBe("image/jpeg");
      expect(frame.headers.get("cache-control")).toBe("no-store");
      // The page shows it from an object URL: the CSP has to allow blob: images, or it draws nothing (2026-12-08).
      expect(frame.headers.get("content-security-policy")).toMatch(/img-src 'self' data: blob:/);
      // The frame is kept: asking again doesn't wake the camera; Refresh (?fresh=1) does.
      const frames = () => calls.filter((c) => c.endsWith("/api/frame.jpeg")).length;
      const asked = frames();
      const again = await req("/api/printers/1/camera/frame.jpg", { cookie: owner });
      expect(frames()).toBe(asked);
      expect(again.headers.get("x-frame-at")).toBe(frame.headers.get("x-frame-at"));
      await req("/api/printers/1/camera/frame.jpg?fresh=1", { cookie: owner });
      expect(frames()).toBe(asked + 1);
      expect((await req("/api/printers/1/camera/frame.jpg")).status).toBe(401);
      expect((await req("/api/printers/2/camera/frame.jpg", { cookie: owner })).status).toBe(404); // no LAN settings
      // The live view's WebSocket: refused without a session, or from another site.
      const ws: Server = createServer();
      ws.on("upgrade", (rq, sock, head) => void cameraUpgrade(sql, rq, sock, head));
      await new Promise<void>((r) => ws.listen(0, "127.0.0.1", r));
      const upgrade = (headers: Record<string, string>) =>
        new Promise<number>((res) => {
          const r = httpRequest({ host: "127.0.0.1", port: (ws.address() as { port: number }).port, path: "/api/printers/1/camera/ws", headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==", "Sec-WebSocket-Version": "13", ...headers } });
          r.on("response", (x) => res(x.statusCode!));
          r.on("upgrade", (x, s2) => (s2.destroy(), res(x.statusCode!)));
          r.end();
        });
      expect(await upgrade({})).toBe(401);
      expect(await upgrade({ Cookie: owner, Origin: "https://evil.example" })).toBe(403);
      ws.close();
    } finally {
      process.env.GO2RTC_URL = was;
      if (was === undefined) delete process.env.GO2RTC_URL;
      fake.close();
    }
  });

  it("is read-only: Parsec only ever asks the printer for its status report and firmware list", () => {
    expect(fromParsec.length).toBeGreaterThan(0);
    for (const m of fromParsec) {
      expect(m.topic).toBe(`device/${SERIAL}/request`);
      expect([{ pushing: { sequence_id: "0", command: "pushall" } }, { info: { sequence_id: "0", command: "get_version" } }]).toContainEqual(JSON.parse(m.payload));
    }
  });

  it("controls the printer, only as its state allows, and logs every command (PARSEC-T-17.4)", async () => {
    setWatcher(watch);
    try {
      await report({ gcode_state: "RUNNING", fun: "20011830F9CFB", subtask_id: "77", print_error: 0 });
      await waitFor(async () => (await j(req("/api/printers/live", { cookie: owner }))).find((p: { id: number }) => p.id === 1)?.telemetry?.state === "RUNNING");
      const send = (cmd: unknown, cookie = owner) => req("/api/printers/1/command", { method: "POST", cookie, json: cmd });
      const before = fromParsec.length;
      expect((await send({ kind: "pause" })).status).toBe(200);
      expect((await send({ kind: "light", on: false })).status).toBe(200);
      expect((await send({ kind: "temp", heater: "bed", target: 60 })).status).toBe(200);
      const sent = await waitFor(async () => fromParsec.length >= before + 3 && fromParsec.slice(before));
      expect(sent.map((m) => m.topic)).toEqual(Array(3).fill(`device/${SERIAL}/request`));
      expect(JSON.parse(sent[0].payload)).toMatchObject({ print: { command: "pause", param: "" } });
      expect(JSON.parse(sent[1].payload)).toMatchObject({ system: { command: "ledctrl", led_node: "chamber_light", led_mode: "off" } });
      expect(JSON.parse(sent[2].payload).print).toMatchObject({ command: "gcode_line", param: "M140 S60\n" });
      // Each carries its own sequence id.
      expect(new Set(sent.map((m) => JSON.parse(m.payload)[Object.keys(JSON.parse(m.payload))[0]].sequence_id)).size).toBe(3);
      // Refused: stop without confirming; a jog mid-print; nobody signed in.
      expect((await send({ kind: "stop" })).status).toBe(400);
      const jog = await send({ kind: "move", axis: "x", mm: 10 });
      expect(jog.status).toBe(409);
      expect((await j(jog)).error).toMatch(/not while a print is on/);
      expect((await req("/api/printers/1/command", { method: "POST", json: { kind: "pause" } })).status).toBe(401);
      expect(fromParsec.length).toBe(before + 3);
      const log = await j(req("/api/printers/1/commands", { cookie: owner }));
      expect(log.slice(0, 4).map((l: { label: string; ok: boolean }) => [l.label, l.ok])).toEqual([
        ["Moved X +10 mm", false],
        ["Set the bed to 60°", true],
        ["Chamber light off", true],
        ["Paused the print", true],
      ]);
    } finally {
      setWatcher(null);
    }
  });

  it("keeps the printer's job history as jobs start and end (PARSEC-T-17.5)", async () => {
    await report({ gcode_state: "IDLE", subtask_name: "" });
    await report({ gcode_state: "PREPARE", subtask_name: "Benchy_Benchy" });
    await report({ gcode_state: "RUNNING" });
    await report({ gcode_state: "FINISH" });
    await report({ gcode_state: "RUNNING", subtask_name: "Clip" });
    await report({ gcode_state: "IDLE" });
    const jobs = await waitFor(async () => {
      const r = await j(req("/api/printers/1/jobs", { cookie: owner }));
      return r.find((x: { name: string; result: string | null }) => x.name === "Clip" && x.result) && r;
    });
    expect(jobs.slice(0, 2).map((x: { name: string; result: string }) => [x.name, x.result])).toEqual([
      ["Clip", "stopped"],
      ["Benchy", "finished"],
    ]);
    expect((await req("/api/printers/1/jobs")).status).toBe(401);
  });

  it("sending a plate: the owner says the bed is clear, and the printer has to be free (PARSEC-T-17.5)", async () => {
    const [pl] = await sql<{ id: number; slug: string }[]>`select p.id, pj.slug from plates p join projects pj on pj.id = p.project_id where p.printer_id = 1 and p.status = 'queued' order by p.id limit 1`;
    const send = (b: unknown) => req(`/api/p/${pl.slug}/plates/${pl.id}/send`, { method: "POST", cookie: owner, json: b });
    expect((await send({ tray: "external" })).status).toBe(400);
    await report({ gcode_state: "RUNNING", subtask_name: "Clip" });
    await waitFor(async () => (await j(req("/api/printers/live", { cookie: owner }))).find((p: { id: number }) => p.id === 1)?.telemetry?.state === "RUNNING");
    const busy = await send({ bedClear: true, tray: { unit: 0, slot: 0 } });
    expect(busy.status).toBe(409);
    expect((await j(busy)).error).toMatch(/busy with a print/);
    await report({ gcode_state: "IDLE" });
  });

  it("raises alerts from what the printer reports (PARSEC-T-17.6)", async () => {
    const got: { title: string; kind: string }[] = [];
    // The test before leaves a "Clip" job stopping; its alert can land after this one starts listening.
    const on = (_id: number, alerts: { title: string; kind: string; key: string }[]) => got.push(...alerts.filter((a) => !a.key.endsWith(":Clip")));
    printerEvents.on("alerts", on);
    try {
      await report({ gcode_state: "RUNNING", subtask_name: "Gear", hms: [] });
      await report({ gcode_state: "RUNNING", hms: [{ attr: 0x07002300, code: 0x00030001 }] });
      await report({ gcode_state: "FINISH", hms: [] });
      await waitFor(async () => got.some((a) => a.kind === "finished") && got);
      expect(got.map((a) => a.kind)).toEqual(["errors", "finished"]);
      expect(got[1].title).toBe("X1 Carbon finished Gear");
    } finally {
      printerEvents.off("alerts", on);
    }
  });

  it("alert settings: the Bark URL is sealed and never comes back; browsers subscribe; tokens can't touch it (PARSEC-T-17.6)", async () => {
    const bark = "https://bark.lab.example/AbCdEfGh12345678";
    expect((await req("/api/me/alerts", { method: "PUT", cookie: owner, json: { barkUrl: "http://plain.example/AbCdEfGh12345678" } })).status).toBe(400);
    expect((await req("/api/me/alerts", { method: "PUT", cookie: owner, json: { barkUrl: bark, bark: { errors: true, failed: true, finished: true } } })).status).toBe(200);
    const got = await req("/api/me/alerts", { cookie: owner });
    const text = await got.text();
    expect(text).not.toContain("AbCdEfGh12345678");
    const a = JSON.parse(text);
    expect(a.bark).toEqual({ set: true, server: "https://bark.lab.example", errors: true, failed: true, finished: true });
    expect(a.vapidPublicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
    const [row] = await sql<{ bark_url: string }[]>`select bark_url from alert_settings limit 1`;
    expect(row.bark_url).not.toContain("AbCdEfGh12345678");
    const sub = { endpoint: "https://push.example/abc123", keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" }, label: "Mac" };
    expect((await req("/api/me/alerts/devices", { method: "POST", cookie: owner, json: sub })).status).toBe(200);
    const dev = (await j(req("/api/me/alerts", { cookie: owner }))).devices;
    expect(dev).toMatchObject([{ label: "Mac", channels: { errors: true, failed: true, finished: true } }]);
    // Each browser picks for itself, and only its owner can change it.
    const only = { errors: true, failed: false, finished: false };
    const [theirs] = await sql<{ id: string }[]>`
      insert into push_subscriptions (user_id, endpoint, p256dh, auth) select id, 'https://push.example/theirs', 'k', 'a' from users where id <> (select owner_id from printers where id = 1) limit 1 returning id`;
    expect((await req(`/api/me/alerts/devices/${theirs.id}`, { method: "PATCH", cookie: owner, json: { channels: only } })).status).toBe(404);
    expect((await req(`/api/me/alerts/devices/${dev[0].id}`, { method: "PATCH", cookie: owner, json: { channels: only } })).status).toBe(200);
    expect((await j(req("/api/me/alerts", { cookie: owner }))).devices[0].channels).toEqual(only);
    expect((await req(`/api/me/alerts/devices/${dev[0].id}`, { method: "DELETE", cookie: owner })).status).toBe(200);
    expect((await req("/api/me/alerts/test", { method: "POST", cookie: owner, json: { channel: "web" } })).status).toBe(409);
    expect((await req("/api/me/alerts")).status).toBe(401);
  });

  it("quiet hours: what isn't let through waits, and comes as one message when they end (PARSEC-T-46.1)", async () => {
    const [{ id: userId }] = await sql<{ id: string }[]>`select owner_id as id from printers where id = 1`;
    const put = (quiet: unknown) => req("/api/me/alerts", { method: "PUT", cookie: owner, json: { quiet } });
    expect((await put({ from: 60, to: 60, through: [] })).status).toBe(400);
    expect((await put({ from: 23 * 60, to: 7 * 60, through: ["failed"] })).status).toBe(200);
    expect(await j(req("/api/me/alerts", { cookie: owner }))).toMatchObject({ quiet: { from: 1380, to: 420, through: ["failed"] }, tz: "America/New_York" });
    // Bark's own server is the only thing outside: what would have gone to it.
    const sent: { title: string; body: string }[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = async (url, init) => (String(url).startsWith("https://bark.lab.example/") ? (sent.push(JSON.parse(String(init!.body))), new Response("{}")) : real(url, init));
    try {
      const ctx = { secretKey: config.secretKey, baseUrl: "http://localhost:5183" };
      const [night, dawn, day] = ["2026-12-23T08:00:00Z", "2026-12-23T11:59:00Z", "2026-12-23T12:00:00Z"].map((x) => new Date(x));
      const tell = (kind: "failed" | "finished" | "note", title: string, now: Date) => deliver(sql, ctx, userId, { kind, title, body: "b", key: title }, "http://localhost:5183/", now);
      await tell("finished", "One", night);
      await tell("failed", "Broken", night);
      await tell("note", "Shared", night);
      expect(sent.map((x) => x.title)).toEqual(["Broken"]);
      await releaseHeld(sql, ctx, dawn);
      expect(sent).toHaveLength(1);
      await releaseHeld(sql, ctx, day);
      await releaseHeld(sql, ctx, day);
      expect(sent.slice(1)).toMatchObject([{ title: "While it was quiet: 1 finished, 1 message", body: "One\nShared" }]);
      await tell("finished", "Two", day);
      expect(sent.at(-1)!.title).toBe("Two");
    } finally {
      globalThis.fetch = real;
      await put(null);
    }
    expect((await j(req("/api/me/alerts", { cookie: owner }))).quiet).toBeNull();
  });

  it("pins the printer's certificate, and says so when the code is wrong or the certificate changes", async () => {
    const [pin] = await sql<{ cert_sha256: string | null }[]>`select cert_sha256 from printer_lan where printer_id = 1`;
    expect(pin.cert_sha256).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    await req("/api/printers/1/lan", { method: "PUT", cookie: owner, json: { host: "x1c.local", serial: SERIAL, accessCode: "87654321", enabled: true } });
    await watch.sync();
    const refused = await waitFor(async () => (await j(req("/api/printers/1/lan", { cookie: owner }))).status?.error);
    expect(refused).toMatch(/refused the access code|Not authorized/);
    // Right code again, then pretend the pinned certificate was a different one.
    await req("/api/printers/1/lan", { method: "PUT", cookie: owner, json: { host: "x1c.local", serial: SERIAL, accessCode: CODE, enabled: true } });
    await watch.sync();
    await waitFor(async () => (await j(req("/api/printers/1/lan", { cookie: owner }))).status?.connected);
    await sql`update printer_lan set cert_sha256 = 'AA:BB' where printer_id = 1`;
    await req("/api/printers/1/lan", { method: "PUT", cookie: owner, json: { host: "x1c.local", serial: SERIAL, enabled: true } });
    await watch.sync();
    expect(await waitFor(async () => (await j(req("/api/printers/1/lan", { cookie: owner }))).status?.error)).toMatch(/certificate changed/);
    expect((await req("/api/printers/1/lan", { method: "DELETE", cookie: owner })).status).toBe(200);
  });
});

describe("API tokens, one-request uploads and the MCP endpoint (P-12: PARSEC-T-12.1..12.3)", () => {
  let owner = "";
  let write = "";
  let read = "";
  const as = (token: string, path: string, init: RequestInit & { json?: unknown } = {}) =>
    app.request(path, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}) }, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
  let rpcId = 0;
  const rpc = async (token: string | null, method: string, params?: unknown) => {
    const res = await app.request("/mcp", { method: "POST", headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }) });
    return { status: res.status, body: await j(res) };
  };
  const tool = async (token: string, name: string, args: unknown) => {
    const r = await rpc(token, "tools/call", { name, arguments: args });
    const out = r.body.result;
    return { error: out?.isError ? out.content[0].text : null, data: out && !out.isError ? JSON.parse(out.content[0].text) : null, raw: r.body };
  };
  const fake: SliceBackend = { name: "fake", slice: async () => ({ grams: 20, seconds: 3600 }) };
  async function sliceAll() {
    for (;;) {
      const [job] = await sql<{ id: number; project_id: number; elem: string; model: string; scale: number; preset: "strength" | "standard"; attempts: number }[]>`
        update slice_jobs set status = 'running', attempts = attempts + 1 where id = (select id from slice_jobs where status = 'queued' order by id limit 1)
        returning id, project_id, elem, model, scale, preset, attempts`;
      if (!job) return;
      await runJob(sql, job, fake, "seed");
    }
  }

  beforeAll(async () => {
    owner = (await signIn()).cookie;
  });

  it("tokens are made in the browser, shown once, and act as their user", async () => {
    const w = await j(req("/api/me/tokens", { method: "POST", cookie: owner, json: { name: "Claude", scope: "write" } }));
    const r = await j(req("/api/me/tokens", { method: "POST", cookie: owner, json: { name: "Dashboard", scope: "read", days: 30 } }));
    write = w.token;
    read = r.token;
    expect(write).toMatch(/^pst_/);
    const list = await j(req("/api/me/tokens", { cookie: owner }));
    expect(list.map((t: { name: string }) => t.name).sort()).toEqual(["Claude", "Dashboard"]);
    expect(JSON.stringify(list)).not.toContain(write); // only the prefix is ever shown again
    const [row] = await sql<{ token_hash: string }[]>`select token_hash from api_tokens where name = 'Claude'`;
    expect(row.token_hash).not.toContain(write.slice(4));
    // Reading as the owner works with either; a private project is visible to its owner's token.
    expect((await j(as(read, "/api/projects"))).some((p: { slug: string }) => p.slug === "trench-run")).toBe(true);
    expect((await as(write, "/api/p/trench-run/overview")).status).toBe(200);
    expect((await as("pst_nonsense", "/api/projects")).status).toBe(401);
  });

  it("read tokens only read; no token reaches passwords, tokens, invites, members or LAN codes", async () => {
    expect((await as(read, "/api/projects", { method: "POST", json: { name: "Nope" } })).status).toBe(403);
    for (const [method, path] of [
      ["POST", "/api/auth/password"],
      ["POST", "/api/auth/logout"],
      ["GET", "/api/me/tokens"],
      ["POST", "/api/me/tokens"],
      ["GET", "/api/p/trench-run/members"],
      ["POST", "/api/p/trench-run/invites"],
      ["POST", "/api/invites"],
      ["GET", "/api/printers/1/lan"],
      ["PUT", "/api/printers/1/lan"],
    ]) {
      expect((await as(write, path, { method, json: method === "GET" ? undefined : {} })).status, `${method} ${path}`).toBe(403);
    }
  });

  it("a whole file in one request, streamed, deduplicated; an import keeps its source", async () => {
    const p = await j(as(write, "/api/projects", { method: "POST", json: { name: "Office storage" } }));
    expect(p.slug).toBe("office-storage");
    const bin = new Uint8Array(writeStl(box(80, 40, 30)));
    const up = await j(as(write, `/api/p/${p.slug}/source-files?name=${encodeURIComponent("Gridfinity/bin_x3.stl")}`, { method: "POST", body: bin }));
    expect(up).toEqual({ path: "Gridfinity/bin_x3.stl", duplicate: false, size: bin.length });
    expect((await j(as(write, `/api/p/${p.slug}/source-files?name=again.stl`, { method: "POST", body: bin }))).duplicate).toBe(true);
    expect((await as(write, `/api/p/${p.slug}/source-files?name=run.sh`, { method: "POST", body: bin })).status).toBe(403);
    expect((await as(read, `/api/p/${p.slug}/source-files?name=x.stl`, { method: "POST", body: bin })).status).toBe(403);
    const source = { url: "https://makerworld.com/en/models/123456", title: "Storage bin", designer: "Someone", license: "CC BY 4.0" };
    const d = await j(as(write, `/api/p/${p.slug}/imports`, { method: "POST", json: { paths: [up.path], source } }));
    expect(d.source).toEqual(source);
    expect((await as(write, `/api/p/${p.slug}/imports`, { method: "POST", json: { paths: [up.path], source: { url: "javascript:alert(1)" } } })).status).toBe(400);
    await sliceAll();
    await j(as(write, `/api/p/${p.slug}/imports/${d.id}/commit`, { method: "POST" }));
    expect(await j(as(read, `/api/p/${p.slug}/sources`))).toMatchObject([{ id: d.id, source, parts: 1 }]);
  });

  it("MCP: tools for the token's scope, the import flow end to end, errors as tool results", async () => {
    expect((await rpc(null, "initialize", {})).status).toBe(401);
    const init = await rpc(write, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.body.result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "parsec" } });
    expect(init.body.result.instructions).toContain("upload_command");
    expect(init.body.result.instructions).toContain("8 MB pieces");
    const note = await app.request("/mcp", { method: "POST", headers: { Authorization: `Bearer ${write}`, "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) });
    expect(note.status).toBe(202);
    const all = (await rpc(write, "tools/list")).body.result.tools.map((t: { name: string }) => t.name);
    const ro = (await rpc(read, "tools/list")).body.result.tools.map((t: { name: string }) => t.name);
    expect(all).toEqual(expect.arrayContaining(["create_project", "start_import", "commit_import", "project_summary", "queue"]));
    expect(ro).toContain("project_summary");
    expect(ro).not.toContain("commit_import");
    expect(all).toContain("pause_printer");
    expect(ro).not.toContain("pause_printer");
    expect((await tool(read, "create_project", { name: "x" })).raw.error.message).toContain("write token");

    // A MakerWorld model: uploaded by curl (upload_command), imported with its source, reviewed, edited, committed.
    // The command sends 8 MB pieces through the resumable upload (PARSEC-T-25.4); test/uploadLimits.test.ts runs one.
    const upCmd = (await tool(write, "upload_command", { project: "office-storage", file: "/Users/me/Downloads/Drawer bins.3mf" })).data.command;
    expect(upCmd).toContain("/api/p/office-storage'");
    expect(upCmd).toContain('"$u/uploads/$id?offset=$off"');
    expect(upCmd).toContain('{"name":"Drawer bins.3mf","size":');
    const bins = new Uint8Array(writeStl(box(120, 80, 40)));
    const up = await j(as(write, "/api/p/office-storage/source-files?name=drawer_bin_x2.stl", { method: "POST", body: bins }));
    const started = await tool(write, "start_import", { project: "office-storage", paths: [up.path], source: { url: "https://makerworld.com/en/models/654321", designer: "Maker" } });
    expect(started.error).toBeNull();
    expect(started.data).toMatchObject({ parts: 1 });
    await sliceAll();
    const review = (await tool(read, "review_import", { project: "office-storage", importId: started.data.importId })).data;
    expect(review).toMatchObject({ stillSlicing: 0, totals: { pieces: 2, kg: 0.04, printHours: 2 }, source: { designer: "Maker" } });
    expect(review.parts[0]).toMatchObject({ name: "drawer bin", qty: 2, filament: "Black", estimate: "sliced" });
    expect((await tool(write, "edit_import_part", { project: "office-storage", importId: started.data.importId, elem: review.parts[0].elem, qty: 5 })).error).toBeNull();
    expect((await tool(write, "commit_import", { project: "office-storage", importId: started.data.importId })).data.committed).toBe(true);
    const sum = (await tool(read, "project_summary", { project: "office-storage" })).data;
    expect(sum.progress.pieces).toBe(3 + 5);
    expect(sum.printers.reduce((a: number, p: { platesQueued: number }) => a + p.platesQueued, 0)).toBeGreaterThan(0);
    const q = (await tool(read, "queue", { project: "office-storage", limit: 3 })).data;
    expect(q[0].next[0]).toMatchObject({ filament: "Black" });
    expect((await tool(read, "model_sources", { project: "office-storage" })).data).toHaveLength(2);
    // Someone else's private project, or a bad id: a tool error the model can read, not a crash.
    expect((await tool(write, "project_summary", { project: "nowhere" })).error).toBe("no such project");
    expect((await tool(write, "review_import", { project: "office-storage", importId: 99999 })).error).toBe("no such import");
    expect((await rpc(write, "nonsense")).body.error.code).toBe(-32601);
  });

  it("a revoked token stops at once", async () => {
    const [t] = await sql<{ id: number }[]>`select id from api_tokens where name = 'Claude'`;
    expect((await req(`/api/me/tokens/${t.id}`, { method: "DELETE", cookie: owner })).status).toBe(200);
    expect((await as(write, "/api/projects")).status).toBe(401);
    expect((await rpc(write, "tools/list")).status).toBe(401);
  });
});

describe("materials: PLA Basic or PETG HF per project (P-13: PARSEC-T-13.1)", () => {
  let owner = "";
  let P = "";
  // What the slicer was asked to slice: the filament profile and bed in each job's 3MF.
  const seen: { filament: string; type: string; bed: string }[] = [];
  const capture: SliceBackend = {
    name: "capture",
    slice: async (tmf) => {
      const cfg = JSON.parse(strFromU8(unzipSync(tmf)["Metadata/project_settings.config"]));
      seen.push({ filament: cfg.filament_settings_id[0], type: cfg.filament_type[0], bed: cfg.curr_bed_type });
      return { grams: 10, seconds: 600 };
    },
  };
  async function sliceAll() {
    for (;;) {
      const [job] = await sql<{ id: number; project_id: number; elem: string; model: string; scale: number; preset: "strength" | "standard"; material: "pla-basic" | "petg-hf"; attempts: number }[]>`
        update slice_jobs set status = 'running', attempts = attempts + 1 where id = (select id from slice_jobs where status = 'queued' order by id limit 1)
        returning id, project_id, elem, model, scale, preset, material, attempts`;
      if (!job) return;
      await runJob(sql, job, capture, "seed");
    }
  }
  beforeAll(async () => {
    owner = (await signIn()).cookie;
  });

  it("lists PETG HF colours with Bambu's codes, by material", async () => {
    const petg = await j(req("/api/filaments?material=PETG%20HF"));
    expect(petg.length).toBe(14);
    expect(petg.every((f: { material: string; materialName: string }) => f.material === "petg-hf" && f.materialName === "PETG HF")).toBe(true);
    const by = Object.fromEntries(petg.map((f: { name: string; code: string }) => [f.name, f.code]));
    expect(by).toMatchObject({ Black: "33102", White: "33100", Gray: "33101", "Dark Gray": "33103", Orange: "33300", Blue: "33600", Red: "33200", Green: "33500", Yellow: "33400" });
    const all = await j(req("/api/filaments"));
    expect(all.find((f: { code: string }) => f.code === "10101")).toMatchObject({ name: "Black", material: "pla-basic" });
    expect((await req("/api/filaments?material=abs")).status).toBe(400);
  });

  it("a PETG HF project: manifest colours resolve in PETG HF, jobs slice with PETG HF profiles on Textured PEI, plates carry them", async () => {
    expect((await req("/api/projects", { method: "POST", cookie: owner, json: { name: "Console", material: "nylon" } })).status).toBe(400);
    const p = await j(req("/api/projects", { method: "POST", cookie: owner, json: { name: "Console", material: "PETG HF" } }));
    expect(p.material).toBe("petg-hf");
    P = `/api/p/${p.slug}`;
    expect(await j(req(`${P}/project`, { cookie: owner }))).toMatchObject({ material: "petg-hf", materialName: "PETG HF" });
    const files = {
      "rail.stl": writeStl(box(60, 20, 10)),
      "clip.stl": writeStl(box(10, 10, 5)),
      "panel.stl": writeStl(box(50, 50, 3)),
      "chute.stl": writeStl(box(30, 30, 40)),
      "foot.stl": writeStl(box(20, 20, 8)),
    };
    for (const [name, bytes] of Object.entries(files)) await req(`${P}/source-files?name=${name}`, { method: "POST", cookie: owner, body: new Uint8Array(bytes) });
    const csv = "file,qty,filament\nrail.stl,2,33103\nclip.stl,10,PETG HF Orange\npanel.stl,1,white\nchute.stl,1,10101\nfoot.stl,4,10104\n";
    await req(`${P}/source-files?name=manifest.csv`, { method: "POST", cookie: owner, body: strToU8(csv) });
    const d = await j(req(`${P}/imports`, { method: "POST", cookie: owner, json: { paths: [...Object.keys(files), "manifest.csv"] } }));
    const draft = await j(req(`${P}/imports/${d.id}`, { cookie: owner }));
    const fil = Object.fromEntries(draft.parts.map((x: { name: string; filament: string }) => [x.name, x.filament]));
    // Codes and names in PETG HF; PLA Basic Black is PETG HF Black; PLA Basic Light Gray (no PETG HF one) the nearest, Gray.
    expect(fil).toEqual({ rail: "33103", clip: "33300", panel: "33100", chute: "33102", foot: "33101" });
    const warnings = draft.warnings.join("\n");
    expect(warnings).toMatch(/'10101' is PLA Basic Black; this project prints PETG HF, so PETG HF Black \(33102\)/);
    expect(warnings).toMatch(/'10104' is PLA Basic Light Gray; .* PETG HF Gray \(33101\), the nearest color/);
    expect(warnings).not.toMatch(/no Bambu PLA Basic/);
    // Only PETG HF colours can be picked for a PETG HF project.
    expect((await req(`${P}/imports/${d.id}/parts/${draft.parts[0].elem}`, { method: "PATCH", cookie: owner, json: { filament: "10101" } })).status).toBe(403);
    const jobs = await sql<{ material: string }[]>`select distinct material from slice_jobs where project_id = ${p.id}`;
    expect(jobs.map((x) => x.material)).toEqual(["petg-hf"]);
    seen.length = 0;
    await sliceAll();
    expect(seen.length).toBeGreaterThan(0);
    for (const s of seen) {
      expect(s.filament).toMatch(/^Bambu PETG HF @BBL (X1C|H2S)$/);
      expect(s).toMatchObject({ type: "PETG", bed: "Textured PEI Plate" });
    }
    await j(req(`${P}/imports/${d.id}/commit`, { method: "POST", cookie: owner }));
    const q = await j(req(`${P}/queues`, { cookie: owner }));
    const plate = q.printers.flatMap((x: { queued: unknown[] }) => x.queued)[0] as { id: number; filament: { code: string } };
    expect(plate.filament.code).toMatch(/^33/);
    const res = await req(`${P}/plates/${plate.id}/3mf`, { cookie: owner });
    expect(res.status).toBe(200);
    const cfg = JSON.parse(strFromU8(unzipSync(new Uint8Array(await res.arrayBuffer()))["Metadata/project_settings.config"]));
    expect(cfg.filament_settings_id[0]).toMatch(/^Bambu PETG HF @BBL /);
    expect(cfg.filament_density).toEqual(["1.28"]);
    expect(cfg.curr_bed_type).toBe("Textured PEI Plate");
    expect((await j(req(`${P}/overview`, { cookie: owner }))).material).toEqual({ id: "petg-hf", name: "PETG HF" });
    // Its Filament page lists PETG HF colours, against the owner's shelf.
    const stock = (await j(req(`${P}/stock`, { cookie: owner }))) as { code: string }[];
    expect(stock.length).toBeGreaterThan(0);
    expect(stock.every((r) => r.code.startsWith("33"))).toBe(true);
  });

  it("switching to PLA Basic takes each colour across, re-slices with PLA profiles, and the v1 build stays PLA", async () => {
    const r = await j(req(`${P}/project`, { method: "PATCH", cookie: owner, json: { material: "pla-basic" } }));
    expect(r.plates).toBeGreaterThan(0);
    const parts = await sql<{ name: string; filament_code: string; colour: string }[]>`
      select name, filament_code, colour from parts where project_id = (select id from projects where slug = ${P.split("/").pop()!}) order by name`;
    expect(Object.fromEntries(parts.map((x) => [x.name, [x.filament_code, x.colour]]))).toEqual({
      chute: ["10101", "Black"],
      clip: ["10300", "Orange"],
      foot: ["10103", "Gray"],
      panel: ["10100", "Jade White"],
      rail: ["10105", "Dark Gray"],
    });
    seen.length = 0;
    await sliceAll();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((s) => s.filament.startsWith("Bambu PLA Basic @BBL ") && s.type === "PLA")).toBe(true);
    expect((await req("/api/project", { method: "PATCH", cookie: owner, json: { material: "petg-hf" } })).status).toBe(403);
    expect((await j(req("/api/project"))).material).toBe("pla-basic");
  });
});

describe("drop-off links (PARSEC-REQ-032)", () => {
  let owner = "";
  let P = "";
  let S = "";
  const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
  /** An upload the way the share page sends it: no cookie, just the link. */
  async function send(name: string, bytes: Uint8Array) {
    const s = await j(req(`${S}/uploads`, { method: "POST", json: { name, size: bytes.length, sha256: sha(bytes) } }));
    if (s.error) return s;
    if (s.duplicate) return { path: s.duplicate.path };
    const put = await app.request(`${S}/uploads/${s.id}?offset=0`, { method: "PUT", body: bytes, headers: { ...ORIGIN, "Content-Type": "application/octet-stream" } });
    expect(put.status).toBe(200);
    return j(req(`${S}/uploads/${s.id}/complete`, { method: "POST" }));
  }
  const bracket = writeStl(box(30, 20, 10));

  beforeAll(async () => {
    owner = (await signIn()).cookie;
    const p = await j(req("/api/projects", { method: "POST", cookie: owner, json: { name: "Dad's prints" } }));
    P = `/api/p/${p.slug}`;
  });

  it("only the owner makes links; the link works without an account and shows the project", async () => {
    expect((await req(`${P}/share-links`, { method: "POST", json: { name: "Dad" } })).status).toBe(401);
    const made = await j(req(`${P}/share-links`, { method: "POST", cookie: owner, json: { name: "Dad" } }));
    expect(made.url).toMatch(/^http:\/\/localhost:5183\/s\/[A-Za-z0-9_-]{32}$/);
    S = `/api/share/${made.url.split("/s/")[1]}`;
    HUMAN = "";
    HUMAN = (await j(req(`${S}/human`, { method: "POST", json: { human: "t" } }))).pass;
    const links = await j(req(`${P}/share-links`, { cookie: owner }));
    expect(links).toMatchObject([{ name: "Dad", url: made.url, sends: 0 }]);
    // And in the list of every project's links (PARSEC-T-45.3), for people who own one.
    expect((await req("/api/dropoffs")).status).toBe(401);
    expect((await j(req("/api/dropoffs", { cookie: owner }))).links).toMatchObject([{ name: "Dad", url: made.url, project: "Dad's prints", sends: 0, waiting: 0 }]);
    const v = await j(req(S));
    expect(v).toMatchObject({ project: "Dad's prints", sender: "Dad", material: "PLA Basic", sends: [] });
    expect(v.printers.map((x: { name: string }) => x.name)).toEqual(["X1 Carbon", "H2S"]);
    expect(v.filaments.find((f: { name: string }) => f.name === "Red")).toMatchObject({ code: "10200" });
    expect((await req("/api/share/not-a-real-token-at-all-xxxxxxx")).status).toBe(404);
    // Freighter's files come from its own folder.
    expect((await req("/api/share-links", { method: "POST", cookie: owner, json: { name: "x" } })).status).toBe(403);
  });

  it("sends a file into the queue in the chosen colour and copies, and shows how it's printing", async () => {
    expect((await send("run.sh", new Uint8Array(10))).error).toMatch(/\.stl, \.3mf or \.zip/);
    expect((await send("parts.csv", new Uint8Array(10))).error).toMatch(/\.stl, \.3mf or \.zip/);
    const up = await send("../../bracket.stl", bracket);
    expect(up.path).toBe("From Dad/bracket.stl");
    expect((await req(`${S}/sends`, { method: "POST", json: { paths: [up.path], filament: "33102" } })).status).toBe(403);
    const r = await j(req(`${S}/sends`, { method: "POST", json: { paths: [up.path], filament: "10200", copies: 3, note: "for the shed" } }));
    expect(r.parts).toBe(1);
    const [part] = await sql<{ qty: number; steps: string; filament_code: string; import_id: number | null; from_import: number }[]>`
      select qty, steps, filament_code, import_id, from_import from parts where project_id = (select id from projects where slug = ${P.split("/").pop()!})`;
    expect(part).toMatchObject({ qty: 3, steps: "Dad · bracket", filament_code: "10200", import_id: null, from_import: r.id });
    let v = await j(req(S));
    expect(v.sends).toHaveLength(1);
    expect(v.sends[0]).toMatchObject({ note: "for the shed", files: ["bracket.stl"], pieces: 3, printed: 0 });
    expect(v.sends[0].parts[0]).toMatchObject({ name: "bracket", qty: 3, printed: 0, queued: 3, state: "queued", filament: { name: "Red" } });
    // The owner prints it.
    await sql`update plates set status = 'done', started_at = now(), done_at = now() where project_id = (select id from projects where slug = ${P.split("/").pop()!})`;
    v = await j(req(S));
    expect(v.sends[0]).toMatchObject({ printed: 3 });
    expect(v.sends[0].parts[0]).toMatchObject({ printed: 3, state: "printed" });
  });

  it("can't import files it didn't send, or the same file twice, and revoking stops it", async () => {
    // The owner's own upload in the same project.
    const own = writeStl(box(12, 12, 12));
    const s = await j(req(`${P}/uploads`, { method: "POST", cookie: owner, json: { name: "mine.stl", size: own.length } }));
    await app.request(`${P}/uploads/${s.id}?offset=0`, { method: "PUT", body: own, headers: { ...ORIGIN, Cookie: owner, "Content-Type": "application/octet-stream" } });
    const mine = await j(req(`${P}/uploads/${s.id}/complete`, { method: "POST", cookie: owner }));
    expect((await req(`${S}/sends`, { method: "POST", json: { paths: [mine.path] } })).status).toBe(404);
    // Nor resume the owner's upload.
    expect((await req(`${S}/uploads/${s.id}`)).status).toBe(404);
    // The same bytes again (under another name) are already a part.
    const again = await send("bracket copy.stl", bracket);
    expect(again.path).toBe("From Dad/bracket.stl");
    const dup = await req(`${S}/sends`, { method: "POST", json: { paths: [again.path] } });
    expect(dup.status).toBe(403);
    expect(((await dup.json()) as { error: string }).error).toMatch(/already has/);
    expect((await j(req(S))).sends).toHaveLength(1);
    // Revoked: the link is dead, the owner's list is empty, what was sent stays in the project.
    const [{ id }] = await j(req(`${P}/share-links`, { cookie: owner }));
    expect((await req(`${P}/share-links/${id}`, { method: "DELETE", cookie: owner })).status).toBe(200);
    const off = await req(S);
    expect([off.status, ((await off.json()) as { error: string }).error]).toEqual([410, "this link has been turned off"]);
    expect((await req(`${S}/uploads`, { method: "POST", json: { name: "x.stl", size: 10 } })).status).toBe(410);
    expect(await j(req(`${P}/share-links`, { cookie: owner }))).toEqual([]);
    // Still in the owner's list, to turn back on: the same address works again, and what came through it is counted.
    const listed = async () => (await j(req("/api/dropoffs", { cookie: owner }))).links.find((l: { id: number }) => l.id === id);
    expect(await listed()).toMatchObject({ sends: 1, pieces: 3, printed: 3, revokedAt: expect.any(String) });
    expect((await req(`${P}/share-links/${id}`, { method: "PATCH", cookie: owner, json: { days: 7 } })).status).toBe(403);
    expect((await req(`${P}/share-links/${id}`, { method: "PATCH", json: { on: true } })).status).toBe(401);
    expect((await req(`${P}/share-links/${id}`, { method: "PATCH", cookie: owner, json: { on: true } })).status).toBe(200);
    expect(await listed()).toMatchObject({ revokedAt: null, endsAt: null });
    expect((await req(S)).status).toBe(200);
  });

  it("ends by itself: it takes nothing new, but still shows how the pieces sent through it are doing", async () => {
    const [{ id }] = await j(req(`${P}/share-links`, { cookie: owner }));
    const { endsAt } = await j(req(`${P}/share-links/${id}`, { method: "PATCH", cookie: owner, json: { days: 30 } }));
    expect(Math.round((Date.parse(endsAt) - Date.now()) / 86400_000)).toBe(30);
    expect(await j(req(S))).toMatchObject({ ended: false, endsAt });
    await sql`update share_links set ends_at = now() - interval '1 minute' where id = ${id}`;
    const v = await j(req(S));
    expect(v).toMatchObject({ ended: true, sends: [{ files: ["bracket.stl"] }] });
    for (const x of ["human", "uploads", "sends"]) expect((await req(`${S}/${x}`, { method: "POST", json: {} })).status, x).toBe(410);
    // Its own pieces have pictures; the rest of the project's don't, through this link.
    const pic = await req(`${S}/pieces/${v.sends[0].parts[0].id}.png`);
    expect([pic.status, pic.headers.get("content-type")]).toEqual([200, "image/png"]);
    const [other] = await sql<{ elem: string }[]>`select elem from parts where project_id = 1 limit 1`;
    expect((await req(`${S}/pieces/${encodeURIComponent(other.elem)}.png`)).status).toBe(404);
    expect((await req(`${P}/share-links/${id}`, { method: "DELETE", cookie: owner })).status).toBe(200);
  });

  it("takes how many of each file: 3 of one part, 1 of another; a file with nothing new stops the whole send", async () => {
    const made = await j(req(`${P}/share-links`, { method: "POST", cookie: owner, json: { name: "Dad" } }));
    S = `/api/share/${made.url.split("/s/")[1]}`;
    HUMAN = "";
    HUMAN = (await j(req(`${S}/human`, { method: "POST", json: { human: "t" } }))).pass;
    const hinge = await send("hinge.stl", writeStl(box(14, 9, 6)));
    const clip = await send("clip.stl", writeStl(box(8, 5, 4)));
    const old = await send("bracket.stl", bracket);
    const pid = (await sql<{ id: number }[]>`select id from projects where slug = ${P.split("/").pop()!}`)[0].id;
    const count = async () => (await sql<{ n: number }[]>`select count(*)::int as n from parts where project_id = ${pid}`)[0].n;
    const before = await count();
    // The bracket is already a part: nothing from this send goes in, the hinge included.
    const dup = await req(`${S}/sends`, { method: "POST", json: { paths: [hinge.path, old.path], perFile: { [hinge.path]: 3 } } });
    expect(dup.status).toBe(403);
    expect(((await dup.json()) as { error: string }).error).toMatch(/already has everything in bracket\.stl/);
    expect(await count()).toBe(before);
    const r = await j(req(`${S}/sends`, { method: "POST", json: { paths: [hinge.path, clip.path], filament: "10200", perFile: { [hinge.path]: 3, [clip.path]: 1 } } }));
    expect(r.parts).toBe(2);
    const rows = await sql<{ name: string; qty: number; steps: string }[]>`select name, qty, steps from parts where project_id = ${pid} and name in ('hinge', 'clip') order by name`;
    expect(rows).toEqual([
      { name: "clip", qty: 1, steps: "Dad · clip" },
      { name: "hinge", qty: 3, steps: "Dad · hinge" },
    ]);
    const v = await j(req(S));
    expect(v.sends.map((x: { files: string[]; pieces: number }) => [x.files[0], x.pieces]).sort()).toEqual([
      ["clip.stl", 1],
      ["hinge.stl", 3],
    ]);
  });
});

describe("Bambu project 3MF import (PARSEC-T-6.4)", () => {
  let owner = "";
  let P = "";
  let pid = 0;
  const seen: Record<string, string>[] = [];
  const capture: SliceBackend = {
    name: "capture",
    slice: async (tmf) => {
      const z = unzipSync(tmf);
      seen.push({ settings: strFromU8(z["Metadata/model_settings.config"]), files: Object.keys(z).join(" ") });
      return { grams: 10, seconds: 600 };
    },
  };

  beforeAll(async () => {
    owner = (await signIn()).cookie;
    const p = await j(req("/api/projects", { method: "POST", cookie: owner, json: { name: "Deer" } }));
    P = `/api/p/${p.slug}`;
    pid = p.id;
  });

  it("keeps each piece as laid on its plate, its colour, supports, brim and connector hole, named by its plate", async () => {
    const up = await j(req(`${P}/source-files?name=deer.3mf`, { method: "POST", cookie: owner, body: bambuProject() }));
    const d = await j(req(`${P}/imports`, { method: "POST", cookie: owner, json: { paths: [up.path] } }));
    const draft = await j(req(`${P}/imports/${d.id}`, { cookie: owner }));
    const by = Object.fromEntries(draft.parts.map((p: { name: string }) => [p.name, p]));
    expect(Object.keys(by).sort()).toEqual(["Belly & Back", "Nose & Tip"]);
    expect(by["Belly & Back"]).toMatchObject({ section: "Plate 1: Belly & Back", qty: 1, down: "-z", filament: "10800" });
    expect(by["Belly & Back"].size.map(Math.round)).toEqual([30, 10, 40]);
    expect(by["Nose & Tip"]).toMatchObject({ section: "deer plate 2", qty: 2, filament: "10200" });
    const rows = await sql<{ name: string; fixed_down: boolean; supports: boolean; no_brim: boolean; cutter_stl: string | null }[]>`
      select name, fixed_down, supports, no_brim, cutter_stl from parts where project_id = ${pid} order by name`;
    expect(rows.map((r) => [r.name, r.fixed_down, r.supports, r.no_brim, r.cutter_stl !== null])).toEqual([
      ["Belly & Back", true, true, true, true],
      ["Nose & Tip", true, false, false, false],
    ]);
    // Sliced with its supports and its hole, as it will print.
    for (;;) {
      const [job] = await sql<{ id: number; project_id: number; elem: string; model: string; scale: number; preset: "strength" | "standard"; material: "pla-basic"; attempts: number }[]>`
        update slice_jobs set status = 'running', attempts = attempts + 1 where id = (select id from slice_jobs where status = 'queued' and project_id = ${pid} order by id limit 1)
        returning id, project_id, elem, model, scale, preset, material, attempts`;
      if (!job) break;
      await runJob(sql, job, capture, "seed");
    }
    const body = seen.filter((s) => s.settings.includes("negative_part"));
    expect(body.length).toBeGreaterThan(0);
    expect(body.every((s) => s.settings.includes('key="enable_support" value="1"') && s.settings.includes('value="no_brim"'))).toBe(true);
    expect(seen.filter((s) => !s.settings.includes("negative_part")).every((s) => !s.settings.includes("enable_support"))).toBe(true);
    // Committed: the body's plate 3MF carries the negative part too.
    await j(req(`${P}/imports/${d.id}/commit`, { method: "POST", cookie: owner }));
    const q = await j(req(`${P}/queues`, { cookie: owner }));
    const plates = q.printers.flatMap((x: { queued: { id: number; filament: { code: string } }[] }) => x.queued);
    const brown = plates.find((p: { filament: { code: string } }) => p.filament.code === "10800");
    const res = await req(`${P}/plates/${brown.id}/3mf`, { cookie: owner });
    expect(res.status).toBe(200);
    const z = unzipSync(new Uint8Array(await res.arrayBuffer()));
    expect(strFromU8(z["Metadata/model_settings.config"])).toMatch(/subtype="negative_part"/);
  });
});

describe("the guided New project flow (PARSEC-T-6.7)", () => {
  let owner = "";
  beforeAll(async () => {
    owner = (await signIn()).cookie;
  });

  it("keeps a project hidden while it's set up, previews its plates, sets filaments per file colour, then creates it", async () => {
    const p = await j(req("/api/projects", { method: "POST", cookie: owner, json: { name: "Wizard deer", public: true, setup: true } }));
    const P = `/api/p/${p.slug}`;
    // Hidden: not listed, not on the workshop, not public, but resumable.
    expect((await j(req("/api/projects", { cookie: owner }))).some((x: { slug: string }) => x.slug === p.slug)).toBe(false);
    expect((await j(req("/api/workspace", { cookie: owner }))).projects.some((x: { slug: string }) => x.slug === p.slug)).toBe(false);
    expect((await req(`${P}/project`)).status).toBe(404);
    expect(await j(req(`${P}/project`, { cookie: owner }))).toMatchObject({ setup: true });
    expect((await j(req("/api/projects/setup", { cookie: owner }))).map((x: { slug: string }) => x.slug)).toContain(p.slug);

    const up = await j(req(`${P}/source-files?name=deer.3mf`, { method: "POST", cookie: owner, body: bambuProject() }));
    const d = await j(req(`${P}/imports`, { method: "POST", cookie: owner, json: { paths: [up.path] } }));
    const draft = await j(req(`${P}/imports/${d.id}`, { cookie: owner }));
    const colours = [...new Set(draft.parts.map((x: { sourceColour: string | null }) => x.sourceColour))];
    expect(colours.length).toBe(2);
    expect(colours.every((c) => /^#[0-9A-F]{6}$/.test(c as string))).toBe(true);

    // The plates it would make, before anything is planned for real.
    const plan = await j(req(`${P}/imports/${d.id}/plan?outlines=1`, { cookie: owner }));
    expect(plan.plates.length).toBeGreaterThan(0);
    expect(plan.printers.length).toBeGreaterThan(0);
    const pieces = plan.plates.reduce((a: number, x: { pieces: number }) => a + x.pieces, 0);
    expect(pieces).toBe(draft.parts.reduce((a: number, x: { qty: number }) => a + x.qty, 0));
    expect(plan.plates[0]).toMatchObject({ filament: { code: expect.any(String), hex: expect.stringMatching(/^#/) }, items: expect.any(Array), layout: expect.any(Array) });
    expect(plan.plates[0].items[0].section).toMatch(/plate/i);
    expect(Object.keys(plan.footprints).length).toBeGreaterThan(0);
    // Nothing was written: no plates, still a draft.
    expect((await sql`select 1 from plates where project_id = ${p.id}`).length).toBe(0);
    expect((await j(req(`${P}/imports/${d.id}`, { cookie: owner }))).status).toBe("draft");

    // One file colour to Red: every piece of that colour follows, and the preview with it.
    const first = draft.parts.filter((x: { sourceColour: string }) => x.sourceColour === colours[0]).map((x: { elem: string }) => x.elem);
    expect((await req(`${P}/materials`, { method: "PUT", cookie: owner, json: { code: "10200", elems: first } })).status).toBe(200);
    const again = await j(req(`${P}/imports/${d.id}/plan`, { cookie: owner }));
    const red = again.plates.filter((x: { filament: { code: string } }) => x.filament.code === "10200");
    expect(red.flatMap((x: { items: { elem: string }[] }) => x.items.map((i) => i.elem))).toEqual(expect.arrayContaining(first));

    // Create it: committed, planned, listed at the bottom.
    expect((await req(`${P}/setup/finish`, { method: "POST", cookie: owner, json: { importId: d.id } })).status).toBe(200);
    expect((await j(req(`${P}/project`, { cookie: owner }))).setup).toBe(false);
    expect((await sql`select 1 from plates where project_id = ${p.id}`).length).toBeGreaterThan(0);
    const mine = (await j(req("/api/projects", { cookie: owner }))).filter((x: { role: string | null; archivedAt: string | null }) => x.role && !x.archivedAt);
    expect(mine.at(-1).slug).toBe(p.slug);
    expect((await req(`${P}/project`)).status).toBe(200);
    // A created project can't be thrown away through the flow, nor finished twice.
    expect((await req(`${P}/setup`, { method: "DELETE", cookie: owner })).status).toBe(403);
    expect((await req(`${P}/setup/finish`, { method: "POST", cookie: owner, json: {} })).status).toBe(409);
  });

  it("promises the date it ends up with, moves nobody else's plates, and takes its address from its last name (PARSEC-T-42.1)", async () => {
    const p = await j(req("/api/projects", { method: "POST", cookie: owner, json: { name: "deer final v3", setup: true } }));
    const P = `/api/p/${p.slug}`;
    const up = await j(req(`${P}/source-files?name=badge.3mf`, { method: "POST", cookie: owner, body: paintedProject() }));
    const d = await j(req(`${P}/imports`, { method: "POST", cookie: owner, json: { paths: [up.path] } }));
    const I = `${P}/imports/${d.id}`;
    const everyPlate = () => sql`select id, project_id, printer_id, position, status, filament_code, seq from plates order by id`;
    const before = await everyPlate();
    const plan = await j(req(`${I}/plan`, { cookie: owner }));
    expect(await everyPlate()).toEqual(before);
    expect((await sql<{ setup: boolean }[]>`select setup from projects where id = ${p.id}`)[0].setup).toBe(true);
    expect(plan.now).toBeNull();
    expect(plan.footprints).toBeUndefined();
    expect(plan.plates.every((x: { added: boolean }) => x.added)).toBe(true);
    expect(Date.parse(plan.finish)).toBeGreaterThan(Date.now());
    const need = plan.filaments.reduce((a: number, f: { grams: number }) => a + f.grams, 0);
    expect(need).toBeCloseTo(plan.plates.reduce((a: number, x: { grams: number }) => a + x.grams, 0), 0);

    // A picture of a plate that isn't saved anywhere.
    const first = plan.plates[0];
    const pic = await req(`${I}/picture`, { method: "POST", cookie: owner, json: { printerId: first.printerId, filaments: (first.filaments ?? [first.filament]).map((f: { code: string }) => f.code), layout: first.layout } });
    expect(pic.headers.get("content-type")).toBe("image/png");
    expect((await req(`${I}/picture`, { method: "POST", json: {} })).status).toBe(401);

    // One of the file's colours to another filament: the painted badge's slot follows, and so does the plain cube.
    type P = { name: string; elem: string; filament: string; palette: { code: string }[] | null; sourceColour: string; sourcePalette: string[] | null; supports: boolean; fixedDown: boolean };
    const parts = async (): Promise<P[]> => (await j(req(I, { cookie: owner }))).parts;
    const badge = (await parts()).find((x) => x.sourcePalette)!;
    const cube = (await parts()).find((x) => !x.sourcePalette)!;
    expect(badge.sourcePalette).toContain(cube.sourceColour);
    const at = badge.sourcePalette!.indexOf(cube.sourceColour);
    const set = (filaments: unknown[]) => req(I, { method: "PATCH", cookie: owner, json: { filaments } });
    expect((await set([{ colour: cube.sourceColour, code: "10200" }])).status).toBe(200);
    expect((await parts()).find((x) => x.elem === cube.elem)!.filament).toBe("10200");
    expect((await parts()).find((x) => x.elem === badge.elem)!.palette![at].code).toBe("10200");
    // All of it in one, then one colour of the badge back on its own.
    expect((await set([{ code: "10101" }])).status).toBe(200);
    expect((await parts()).every((x) => x.filament === "10101" && x.palette === null)).toBe(true);
    expect((await set([{ elems: [badge.elem], slot: at + 1, code: "10200" }])).status).toBe(200);
    expect((await parts()).find((x) => x.elem === badge.elem)!.palette!.map((x) => x.code)).toEqual(badge.sourcePalette!.map((_, i) => (i === at ? "10200" : "10101")));
    expect((await set([{ code: "nope" }])).status).toBe(403);
    expect((await set([{ elems: [cube.elem], slot: 4, code: "10200" }])).status).toBe(403);
    // How one prints, and whom to thank.
    expect((await req(`${I}/parts/${encodeURIComponent(cube.elem)}`, { method: "PATCH", cookie: owner, json: { supports: true, noBrim: true } })).status).toBe(200);
    expect((await parts()).find((x) => x.elem === cube.elem)).toMatchObject({ supports: true, noBrim: true });
    expect((await req(I, { method: "PATCH", cookie: owner, json: { source: { url: "https://example.com/badge", designer: "Someone" } } })).status).toBe(200);

    // Another filament: colours are matched again from the file.
    expect((await req(`${P}/project`, { method: "PATCH", cookie: owner, json: { name: "Deer badge", material: "petg-hf" } })).status).toBe(200);
    expect((await parts()).every((x) => /^33/.test(x.filament))).toBe(true);

    const last = await j(req(`${I}/plan`, { cookie: owner }));
    const made = await j(req(`${P}/setup/finish`, { method: "POST", cookie: owner, json: { importId: d.id } }));
    expect(made).toEqual({ slug: "deer-badge", plates: last.platesLeft });
    const o = await j(req(`/api/p/${made.slug}/overview`, { cookie: owner }));
    expect(Math.abs(Date.parse(o.eta.date) - Date.parse(last.finish))).toBeLessThan(60_000);
    expect((await req(I, { method: "PATCH", cookie: owner, json: { source: null } })).status).toBe(404);

    // More files for it: the date beside the one it has now, and only the new pieces' filament.
    const Q = `/api/p/${made.slug}`;
    const more = await j(req(`${Q}/source-files?name=deer.3mf`, { method: "POST", cookie: owner, body: bambuProject() }));
    const add = await j(req(`${Q}/imports`, { method: "POST", cookie: owner, json: { paths: [more.path] } }));
    const added = await j(req(`${Q}/imports/${add.id}/plan`, { cookie: owner }));
    expect(added.now.plates).toBe(last.platesLeft);
    expect(Math.abs(Date.parse(added.now.finish) - Date.parse(o.eta.date))).toBeLessThan(60_000);
    expect(Date.parse(added.finish)).toBeGreaterThanOrEqual(Date.parse(added.now.finish) - 60_000);
    expect(added.platesLeft).toBeGreaterThan(last.platesLeft);
    expect(added.plates.some((x: { added: boolean }) => x.added)).toBe(true);
    expect((await sql`select 1 from plates where project_id = ${p.id} and status = 'queued'`).length).toBe(last.platesLeft);
  });

  it("cancelling deletes the project and its uploads", async () => {
    const p = await j(req("/api/projects", { method: "POST", cookie: owner, json: { name: "Never mind", setup: true } }));
    const P = `/api/p/${p.slug}`;
    await j(req(`${P}/source-files?name=deer.3mf`, { method: "POST", cookie: owner, body: bambuProject() }));
    const dir = projectDirs({ id: p.id, kind: "generic" }).files;
    expect(existsSync(dir)).toBe(true);
    expect((await req(`${P}/setup`, { method: "DELETE" })).status).toBe(401);
    expect((await req(`${P}/setup`, { method: "DELETE", cookie: owner })).status).toBe(200);
    expect((await req(`${P}/project`, { cookie: owner })).status).toBe(404);
    expect(existsSync(dir)).toBe(false);
  });
});

describe("the shelf goes to projects in list order", () => {
  let owner = "";
  beforeAll(async () => {
    owner = (await signIn()).cookie;
  });

  it("a project is only blocked on a filament it needs next, after the projects above it take theirs", async () => {
    const a = await j(req("/api/projects", { method: "POST", cookie: owner, json: { name: "Claims first" } }));
    const b = await j(req("/api/projects", { method: "POST", cookie: owner, json: { name: "Claims second" } }));
    const code = "10300"; // a PLA filament no other test queues
    const [pr] = await sql<{ id: number }[]>`select printer_id as id from project_printers where project_id = ${a.id} limit 1`;
    const plate = (pid: number, grams: number, pos: number) =>
      sql`insert into plates (project_id, printer_id, filament_code, lego_colours, preset, position, seq, scale, grams, seconds, min_page, pieces, layout)
        values (${pid}, ${pr.id}, ${code}, ${[]}, 'standard', ${pos}, ${pos}, 1, ${grams}, 3600, 1, 1, ${sql.json([])})`;
    await plate(a.id, 110, 1);
    for (let i = 1; i <= 3; i++) await plate(b.id, 1000, i);
    await req("/api/shelf/start", { method: "POST", cookie: owner, json: { counts: [] } });
    await req("/api/shelf/spools", { method: "POST", cookie: owner, json: { code, grams: 2000, count: 1 } });
    const row = async (slug: string) => ((await j(req(`/api/p/${slug}/stock`, { cookie: owner }))) as { code: string; short: boolean; needNext: number; needAhead: number }[]).find((r) => r.code === code)!;
    const mine = (await j(req("/api/projects", { cookie: owner }))).filter((x: { role: string | null }) => x.role).map((x: { id: number }) => x.id);
    const others = mine.filter((id: number) => id !== a.id && id !== b.id);

    // 110 g + 3 kg is more than the 2 kg on the shelf, but the first project's 110 g comes first: only the second waits.
    await req("/api/projects/order", { method: "PUT", cookie: owner, json: { ids: [a.id, b.id, ...others] } });
    expect(await row(a.slug)).toMatchObject({ needNext: 110, needAhead: 0, short: false });
    expect(await row(b.slug)).toMatchObject({ needNext: 3000, needAhead: 110, short: true });
    const w = await j(req("/api/workspace", { cookie: owner }));
    expect(w.projects.find((x: { id: number }) => x.id === a.id).short).toEqual([]);
    expect(w.projects.find((x: { id: number }) => x.id === b.id).short).toEqual([expect.objectContaining({ code, need: 3000, ahead: 110 })]);

    // Swapped: the 3 kg project goes first, so now the small one waits behind it too.
    await req("/api/projects/order", { method: "PUT", cookie: owner, json: { ids: [b.id, a.id, ...others] } });
    expect(await row(a.slug)).toMatchObject({ needAhead: 3000, short: true });
    expect(await row(b.slug)).toMatchObject({ needAhead: 0, short: true });

    // Archived, the first project is on hold: nothing to buy for it, and it doesn't claim the shelf ahead of the other.
    const onShelf = async () => (await j(req("/api/shelf", { cookie: owner }))).filaments.find((f: { code: string }) => f.code === code);
    const archive = (archived: boolean) => req(`/api/p/${b.slug}/project`, { method: "PATCH", cookie: owner, json: { archived } });
    const before = await onShelf();
    expect(before.short).toBe(true);
    expect((await archive(true)).status).toBe(200);
    const after = await onShelf();
    expect(after).toMatchObject({ needNext: before.needNext - 3000, needAll: before.needAll - 3000, short: false });
    expect(after.projects.map((p: { id: number }) => p.id)).toContain(a.id);
    expect(after.projects.map((p: { id: number }) => p.id)).not.toContain(b.id);
    expect(await row(a.slug)).toMatchObject({ needAhead: 0, needAllProjects: after.needAll, short: false });
    // Its own page still counts what it needs.
    expect(await row(b.slug)).toMatchObject({ needAll: 3000, needAllProjects: before.needAll });
    // Taken back out of the archive, it counts again.
    expect((await archive(false)).status).toBe(200);
    expect(await onShelf()).toMatchObject({ needAll: before.needAll, short: true });

    // A filament it doesn't need next never blocks it.
    await sql`delete from plates where project_id = ${a.id}`;
    expect((await row(a.slug))?.short ?? false).toBe(false);
    await sql`delete from plates where project_id in (${a.id}, ${b.id})`;
  });
});

describe("common prints and run-out prints (PARSEC-T-14.3)", () => {
  let owner = "";
  const sliced: SliceBackend = { name: "fixed", slice: async () => ({ grams: 40, seconds: 3600 }) };
  const drain = async () => {
    for (;;) {
      const [job] = await sql<{ id: number; project_id: number; elem: string; model: string; scale: number; preset: "strength" | "standard"; material: "pla-basic"; attempts: number }[]>`
        update slice_jobs set status = 'running', attempts = attempts + 1
        where id = (select id from slice_jobs where status = 'queued' and project_id in (select id from projects where runout) order by id limit 1)
        returning id, project_id, elem, model, scale, preset, material, attempts`;
      if (!job) break;
      await runJob(sql, job, sliced, "seed");
    }
  };
  beforeAll(async () => {
    owner = (await signIn()).cookie;
  });

  it("a model goes on the list for every material, sliced, and queues nothing", async () => {
    const res = await req("/api/common/items?name=Small+Storage+Bin.3mf", { method: "POST", cookie: owner, body: bambuProject() });
    expect(res.status).toBe(200);
    const item = await j(res);
    expect(item).toMatchObject({ title: "Small Storage Bin", pieces: 3 });
    expect(Object.keys(item.est).sort()).toEqual(["petg-hf", "pla-basic"]);
    await drain();
    const r = await j(req("/api/common", { cookie: owner }));
    expect(r.threshold).toBe(15);
    const it = r.items.find((x: { id: number }) => x.id === item.id);
    expect(it.est["pla-basic"]).toMatchObject({ grams: 120, hours: 3, sliced: true });
    expect(it.est["pla-basic"].printers.length).toBeGreaterThan(0);
    expect(r.plates).toEqual([]);
    // Hidden: not on the project list or the workspace, and nothing queued.
    const listed = await j(req("/api/projects", { cookie: owner }));
    expect(listed.some((p: { name: string }) => p.name.startsWith("Common prints"))).toBe(false);
    const w = await j(req("/api/workspace", { cookie: owner }));
    expect(w.projects.some((p: { name: string }) => p.name.startsWith("Common prints"))).toBe(false);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from plates p join projects pj on pj.id = p.project_id where pj.runout`;
    expect(n).toBe(0);
    // The same file twice is refused.
    expect((await req("/api/common/items?name=again.3mf", { method: "POST", cookie: owner, body: bambuProject() })).status).toBe(403);
    // One file downloads as it was uploaded, under its own name.
    const dl = await req(`/api/common/items/${item.id}/download`, { cookie: owner });
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-disposition")).toContain('filename="Small Storage Bin.3mf"');
    expect(new Uint8Array(await dl.arrayBuffer())).toEqual(new Uint8Array(bambuProject()));
    expect((await req(`/api/common/items/${item.id}/download`)).status).toBe(401);
    expect((await req(`/api/common/items/999999/download`, { cookie: owner })).status).toBe(404);
  });

  it("a common print takes another file and a new name; its pieces print together", async () => {
    const [item] = (await j(req("/api/common", { cookie: owner }))).items;
    const lid = new Uint8Array(writeStl(box(60, 40, 4)));
    const res = await req(`/api/common/items/${item.id}/files?name=lid.stl`, { method: "POST", cookie: owner, body: lid });
    expect(res.status).toBe(200);
    const after = await j(res);
    expect(after.pieces).toBe(item.pieces + 1);
    expect(after.files).toEqual(expect.arrayContaining(["lid.stl"]));
    await drain();
    expect((await req(`/api/common/items/${item.id}`, { method: "PATCH", cookie: owner, json: { title: "Bin with lid" } })).status).toBe(200);
    const again = (await j(req("/api/common", { cookie: owner }))).items[0];
    expect(again).toMatchObject({ title: "Bin with lid", pieces: 4 });
    expect(again.est["pla-basic"]).toMatchObject({ grams: 160, sliced: true });
    // Two files: a zip of both, named after the print.
    const dl = await req(`/api/common/items/${item.id}/download`, { cookie: owner });
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-type")).toBe("application/zip");
    expect(dl.headers.get("content-disposition")).toContain('filename="Bin with lid.zip"');
    const zip = unzipSync(new Uint8Array(await dl.arrayBuffer()));
    expect(Object.keys(zip)).toEqual(["Small Storage Bin.3mf", "lid.stl"]);
    expect(zip["lid.stl"]).toEqual(lid);
  });

  it("print it first: a piece in the low spool's filament, pinned to that printer, ahead of every project", async () => {
    const [item] = (await j(req("/api/common", { cookie: owner }))).items;
    const printerId = item.est["pla-basic"].printers[0];
    const code = "10300";
    const res = await req("/api/common/print", { method: "POST", cookie: owner, json: { itemId: item.id, printerId, filamentCode: code } });
    expect(res.status).toBe(200);
    const out = await j(res);
    expect(out.plates.length).toBeGreaterThan(0);
    const plates = await sql<{ printer_id: number; pinned: boolean; filament_code: string; status: string }[]>`select printer_id, pinned, filament_code, status from plates where id = any(${out.plates}::int[])`;
    expect(plates.every((p) => p.printer_id === printerId && p.pinned && p.filament_code === code && p.status === "queued")).toBe(true);
    const parts = await sql<{ elem: string; qty: number; filament_code: string }[]>`
      select elem, qty, filament_code from parts where project_id = (select id from projects where runout and material = 'pla-basic') and qty > 0 order by elem`;
    expect(parts.every((p) => p.elem.endsWith(`-${code}`) && p.filament_code === code)).toBe(true);
    expect(parts.reduce((a, p) => a + p.qty, 0)).toBe(4);
    // The schedule puts it first on that printer, and says why.
    const sch = await j(req("/api/schedule", { cookie: owner }));
    const first = sch.printers.find((p: { id: number }) => p.id === printerId).slots[0];
    expect(first).toMatchObject({ why: "common print", filamentCode: code });
    const r = await j(req("/api/common", { cookie: owner }));
    expect(r.plates.map((p: { id: number }) => p.id).sort()).toEqual([...out.plates].sort());

    // Changed my mind: the plate goes and so do its pieces.
    for (const id of out.plates) expect((await req(`/api/common/plates/${id}`, { method: "DELETE", cookie: owner })).status).toBe(200);
    const [{ left }] = await sql<{ left: number }[]>`select coalesce(sum(qty), 0)::int as left from parts where project_id = (select id from projects where runout and material = 'pla-basic')`;
    expect(left).toBe(0);
    expect((await j(req("/api/common", { cookie: owner }))).plates).toEqual([]);
  });

  it("says when it would print before you ask, and the schedule agrees after (PARSEC-T-44.1)", async () => {
    const [item] = (await j(req("/api/common", { cookie: owner }))).items;
    expect(item).toMatchObject({ printed: 0, lastFilament: null });
    const when = await j(req(`/api/common/items/${item.id}/when?count=1&material=pla-basic`, { cookie: owner }));
    const said = when.find((w: { printerId: number }) => w.printerId === item.est["pla-basic"].printers[0]);
    const out = await j(req("/api/common/print", { method: "POST", cookie: owner, json: { itemId: item.id, printerId: said.printerId, filamentCode: "10300" } }));
    const slots = (await j(req("/api/schedule", { cookie: owner }))).printers.find((p: { id: number }) => p.id === said.printerId).slots;
    const near = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) < 60_000;
    expect(near(slots[0].start, said.start)).toBe(true);
    expect(near(slots[out.plates.length - 1].end, said.end)).toBe(true);
    if (said.before) expect(slots[out.plates.length]).toMatchObject({ slug: said.before.slug, seq: said.before.seq });
    expect((await req(`/api/common/items/${item.id}/when?material=pla-basic`)).status).toBe(401);
    // Printed: it counts, with the color it was last made in.
    await sql`update plates set status = 'done', done_at = now() where id = any(${out.plates}::int[])`;
    expect((await j(req("/api/common", { cookie: owner }))).items[0]).toMatchObject({ printed: 1, lastFilament: { code: "10300" } });
    await sql`delete from plates where id = any(${out.plates}::int[])`;
    await sql`update parts set qty = 0 where project_id in (select id from projects where runout)`;
    const pic = await req(`/api/common/items/${item.id}/picture.png?hex=101820`, { cookie: owner });
    expect(pic.headers.get("content-type")).toBe("image/png");
  });

  it("goes into a project as an import to look over, and a project's piece onto the list (PARSEC-T-44.4)", async () => {
    const [item] = (await j(req("/api/common", { cookie: owner }))).items;
    const made = await j(req(`/api/common/items/${item.id}/project`, { method: "POST", cookie: owner, json: { name: "From the library" } }));
    expect(made).toMatchObject({ name: "From the library", setup: true });
    const d = await j(req(`/api/p/${made.slug}/imports/${made.importId}`, { cookie: owner }));
    expect(d.parts.reduce((a: number, p: { qty: number }) => a + p.qty, 0)).toBe(item.pieces);
    expect((await req(`/api/common/items/${item.id}/project`, { method: "POST", cookie: owner, json: { slug: "no-such" } })).status).toBe(404);

    const [part] = await sql<{ elem: string }[]>`select elem from parts where project_id = (select id from projects where slug = ${made.slug}) order by size_x limit 1`;
    await sql`update parts set import_id = null, fit_scale = '{1.2,1,1}' where elem = ${part.elem} and project_id = (select id from projects where slug = ${made.slug})`;
    const { id } = await j(req(`/api/p/${made.slug}/parts/${encodeURIComponent(part.elem)}/common`, { method: "POST", cookie: owner, json: { title: "Just this piece" } }));
    expect((await j(req("/api/common", { cookie: owner }))).items.find((i: { id: number }) => i.id === id)).toMatchObject({ title: "Just this piece", pieces: 1 });
    // At the size it prints there.
    const [size] = await sql<{ was: number; now: number }[]>`
      select (select size_x from parts where elem = ${part.elem} and project_id = (select id from projects where slug = ${made.slug})) as was,
        (select p.size_x from runout_templates t join parts p on p.project_id = t.project_id and p.elem = t.parts->0->>'elem' where t.item_id = ${id} limit 1) as now`;
    expect(size.now).toBeCloseTo(size.was * 1.2, 1);
    expect((await req(`/api/common/items/${id}`, { method: "DELETE", cookie: owner })).status).toBe(200);
    await sql`delete from projects where slug = ${made.slug}`;
  });

  it("taken off the list", async () => {
    const [item] = (await j(req("/api/common", { cookie: owner }))).items;
    expect((await req(`/api/common/items/${item.id}`, { method: "DELETE", cookie: owner })).status).toBe(200);
    expect((await j(req("/api/common", { cookie: owner }))).items).toEqual([]);
    expect((await req(`/api/common/items/${item.id}`, { method: "DELETE", cookie: owner })).status).toBe(404);
  });
});

describe("deleting a part", () => {
  // The trench-run project once more: every plate back in the queue, then one of the walls' plates printed.
  let owner = "";
  const P = "/api/p/trench-run";
  const project = sql`select id from projects where slug = 'trench-run'`;
  const part = async (elem: string) => (await sql<{ qty: number }[]>`select qty from parts where project_id = (${project}) and elem = ${elem}`)[0];
  const inSteps = async (elem: string) => (await sql<{ n: number }[]>`select coalesce(sum(qty), 0)::int as n from step_parts where project_id = (${project}) and elem = ${elem}`)[0].n;
  const onQueued = async (elem: string) =>
    (await sql<{ n: number }[]>`select count(*)::int as n from plate_items i join plates p on p.id = i.plate_id where i.project_id = (${project}) and i.elem = ${elem} and p.status = 'queued'`)[0].n;

  beforeAll(async () => {
    owner = (await signIn()).cookie;
    await sql`update plates set status = 'queued', started_at = null, done_at = null where project_id = (${project})`;
    await sql`update plate_items set scrapped = 0 where project_id = (${project})`;
    // Two pieces to a plate (each slices to 0.5 h), so a part spans plates.
    expect((await req(`${P}/settings`, { method: "PATCH", cookie: owner, json: { targetPlateHours: 1, colourRuns: false } })).status).toBe(200);
  });

  it("the Falcon's parts are the booklet's, and other people can't", async () => {
    expect((await req("/api/parts/4121715", { method: "DELETE", cookie: owner })).status).toBe(403);
    expect((await req(`${P}/parts/nope`, { method: "DELETE", cookie: owner })).status).toBe(404);
    expect((await req(`${P}/parts/nope`, { method: "DELETE" })).status).toBe(401);
  });

  it("how many of a part: more join its last step and get planned, fewer come out, never below what's printed", async () => {
    const [wall] = await sql<{ elem: string; qty: number }[]>`select elem, qty from parts where project_id = (${project}) and name = 'Trench wall'`;
    const set = (qty: number) => req(`${P}/parts/${wall.elem}`, { method: "PATCH", cookie: owner, json: { qty } });
    const pieces = async () => (await sql<{ n: number }[]>`select coalesce(sum(i.count - i.scrapped), 0)::int as n from plate_items i where i.project_id = (${project}) and i.elem = ${wall.elem}`)[0].n;
    const steps = await inSteps(wall.elem);
    expect((await set(wall.qty + 3)).status).toBe(200);
    expect((await part(wall.elem)).qty).toBe(wall.qty + 3);
    expect(await inSteps(wall.elem)).toBe(steps + 3);
    expect(await pieces()).toBe(wall.qty + 3);
    // Back down, even off a pinned plate.
    await sql`update plates set pinned = true where project_id = (${project}) and status = 'queued'`;
    expect((await set(wall.qty)).status).toBe(200);
    expect(await inSteps(wall.elem)).toBe(steps);
    expect(await pieces()).toBe(wall.qty);
    await sql`update plates set pinned = false where project_id = (${project})`;
    const [plate] = await sql<{ id: number; count: number }[]>`select p.id, i.count from plates p join plate_items i on i.plate_id = p.id where p.project_id = (${project}) and i.elem = ${wall.elem} order by p.id limit 1`;
    await sql`update plates set status = 'done', started_at = now(), done_at = now() where id = ${plate.id}`;
    if (plate.count > 1) expect((await set(plate.count - 1)).status).toBe(403);
    await sql`update plates set status = 'queued', started_at = null, done_at = null where id = ${plate.id}`;
    expect((await set(0)).status).toBe(400);
    // The booklet says how many its build needs: only more, and back to that.
    const n = (await j(req("/api/parts"))).parts.find((p: { elem: string }) => p.elem === "4121715").qty as number;
    const falcon = (qty: number) => req("/api/parts/4121715", { method: "PATCH", cookie: owner, json: { qty } });
    expect((await falcon(n - 1)).status).toBe(403);
    expect((await falcon(n + 2)).status).toBe(200);
    expect((await falcon(n - 1)).status).toBe(403);
    expect((await falcon(n)).status).toBe(200);
  });

  it("which side goes on the bed, and the one printer to use", async () => {
    type V = { elem: string; name: string; down: string; printer: string | null; printers: string[] };
    const view = async () => (await j(req(`${P}/parts`, { cookie: owner }))) as { printers: { id: number; code: string }[]; parts: V[] };
    const before = await view();
    const wall = before.parts.find((p) => p.name === "Trench wall")!;
    const patch = (json: unknown) => req(`${P}/parts/${wall.elem}`, { method: "PATCH", cookie: owner, json });
    const side = wall.down === "+z" ? "-z" : "+z";
    expect((await patch({ down: side })).status).toBe(200);
    expect((await patch({ down: "sideways" })).status).toBe(400);
    const now = (await view()).parts.find((p) => p.elem === wall.elem)!;
    expect(now).toMatchObject({ down: side, printer: null });
    const only = before.printers.find((p) => now.printers.includes(p.code))!;
    expect((await patch({ printerId: only.id })).status).toBe(200);
    expect((await view()).parts.find((p) => p.elem === wall.elem)).toMatchObject({ printer: only.code, printers: [only.code] });
    const on = await sql<{ printer_id: number }[]>`select distinct p.printer_id from plates p join plate_items i on i.plate_id = p.id where p.project_id = (${project}) and i.elem = ${wall.elem} and p.status = 'queued'`;
    expect(on.map((x) => x.printer_id)).toEqual([only.id]);
    expect((await patch({ printerId: 9999 })).status).toBe(400);
    expect((await patch({ printerId: null, down: wall.down })).status).toBe(200);
    expect((await view()).parts.find((p) => p.elem === wall.elem)).toMatchObject({ printer: null, down: wall.down });
  });

  it("a part's STL comes as it was added, or at the size it prints", async () => {
    const [{ id }] = await project;
    const [wall] = await sql<{ elem: string; stl: string }[]>`select elem, stl from parts where project_id = ${id} and name = 'Trench wall'`;
    const get = async (q = "") => {
      const res = await req(`/files${P.replace("/api", "")}/stl/${wall.elem}.stl${q}`, { cookie: owner });
      expect(res.status).toBe(200);
      return { size: bounds(parseStl(Buffer.from(await res.arrayBuffer()))).size, as: res.headers.get("content-disposition") };
    };
    const plain = await get();
    expect((await get("?size=print")).size).toEqual(plain.size);
    const [was] = await sql<{ settings: { scale: number } }[]>`select settings from projects where id = ${id}`;
    await sql`update projects set settings = settings || '{"scale": 2.5}'::jsonb where id = ${id}`;
    await sql`update parts set fit_scale = '{0.95,1,1}' where project_id = ${id} and elem = ${wall.elem}`;
    try {
      const big = await get("?size=print");
      [0.95 * 2.5, 2.5, 2.5].forEach((f, k) => expect(big.size[k]).toBeCloseTo(plain.size[k] * f, 3));
      expect(big.as).toContain("250 percent.stl");
      expect((await get()).size).toEqual(plain.size);
    } finally {
      await sql`update projects set settings = ${sql.json(was.settings)} where id = ${id}`;
      await sql`update parts set fit_scale = null where project_id = ${id} and elem = ${wall.elem}`;
    }
    expect((await req(`/files${P.replace("/api", "")}/stl/${wall.elem}.stl?size=print`)).status).toBe(401);
  });

  it("a part with some printed keeps just those; the rest leave its steps and the queue", async () => {
    const [wall] = await sql<{ elem: string; qty: number }[]>`select elem, qty from parts where project_id = (${project}) and name = 'Trench wall'`;
    const [plate] = await sql<{ id: number; count: number }[]>`
      select p.id, i.count from plates p join plate_items i on i.plate_id = p.id where p.project_id = (${project}) and i.elem = ${wall.elem} order by p.id limit 1`;
    expect(plate.count).toBeLessThan(wall.qty);
    await sql`update plates set status = 'done', started_at = now(), done_at = now() where id = ${plate.id}`;
    const r = await j(req(`${P}/parts/${wall.elem}`, { method: "DELETE", cookie: owner }));
    expect(r).toMatchObject({ removed: wall.qty - plate.count, kept: plate.count });
    expect((await part(wall.elem)).qty).toBe(plate.count);
    expect(await inSteps(wall.elem)).toBe(plate.count);
    expect(await onQueued(wall.elem)).toBe(0);
    // Nothing left to take out.
    expect((await req(`${P}/parts/${wall.elem}`, { method: "DELETE", cookie: owner })).status).toBe(403);
  });

  it("a part with nothing printed goes entirely, even off a pinned plate", async () => {
    const [pipe] = await sql<{ elem: string }[]>`select elem from parts where project_id = (${project}) and name = 'pipe'`;
    const [plate] = await sql<{ id: number }[]>`
      select p.id from plates p join plate_items i on i.plate_id = p.id where p.project_id = (${project}) and i.elem = ${pipe.elem} and p.status = 'queued' limit 1`;
    await sql`update plates set pinned = true where id = ${plate.id}`;
    const r = await j(req(`${P}/parts/${pipe.elem}`, { method: "DELETE", cookie: owner }));
    expect(r.kept).toBe(0);
    expect(r.removed).toBeGreaterThan(0);
    expect(await part(pipe.elem)).toBeUndefined();
    expect(await onQueued(pipe.elem)).toBe(0);
    const b = await j(req(`${P}/board`, { cookie: owner }));
    expect(b.parts.some((p: { elem: string }) => p.elem === pipe.elem)).toBe(false);
    const ev = await sql`select 1 from events where project_id = (${project}) and action = 'part_delete'`;
    expect(ev.length).toBe(2);
  });

  it("a part whose printed pieces were all sent back for a reprint keeps its plate history and no pieces", async () => {
    const [floor] = await sql<{ elem: string }[]>`select elem from parts where project_id = (${project}) and qty > 0 and name not in ('Trench wall', 'pipe') order by elem limit 1`;
    const [plate] = await sql<{ id: number }[]>`
      select p.id from plates p join plate_items i on i.plate_id = p.id where p.project_id = (${project}) and i.elem = ${floor.elem} and p.status = 'queued' order by p.id limit 1`;
    await sql`update plates set status = 'done', started_at = now(), done_at = now() where id = ${plate.id}`;
    await sql`update plate_items set scrapped = count where plate_id = ${plate.id} and elem = ${floor.elem}`;
    const res = await req(`${P}/parts/${floor.elem}`, { method: "DELETE", cookie: owner });
    expect(res.status).toBe(200);
    expect((await j(res)).kept).toBe(0);
    expect((await part(floor.elem)).qty).toBe(0);
    expect(await inSteps(floor.elem)).toBe(0);
    expect(await onQueued(floor.elem)).toBe(0);
    // The re-plan queues nothing more of it.
    const [{ id }] = await project;
    await replan(sql, id);
    expect(await onQueued(floor.elem)).toBe(0);
  });
});
