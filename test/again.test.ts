import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { seedDemo } from "../src/demo/seed.ts";
import { SEED_DIR } from "../src/routes/api.ts";
import { answerRun, pendingRuns } from "../src/domain/service.ts";
import { today } from "../src/domain/today.ts";
import { applyReport, type PrintReport, type Seen } from "../src/domain/watcher.ts";
import { workspace } from "../src/domain/workspace.ts";
import { createApp } from "../src/server.ts";

/** Following the printer: a file printed again there, and prints that aren't Parsec's, on demo data and no printer. */

let owner = "", printer = 0, project = 0, slug = "", code = "", first = 0;
let seen: Seen;
let password = "";
const app = createApp(() => null);

const says = async (r: PrintReport) => {
  seen = await applyReport(sql, printer, seen, { mc_percent: 50, mc_remaining_time: 90, task_id: "6002", ...r }, () => {}, r as never);
};
const fileOf = (seq: number) => `parsec-${slug}-${code.toUpperCase()}-${String(seq).padStart(4, "0")}-gray`;
const print = async (name: string, end = "FINISH") => {
  await says({ gcode_state: "PREPARE", subtask_name: name });
  await says({ gcode_state: "RUNNING", subtask_name: name });
  if (end) await says({ gcode_state: end, subtask_name: name });
};
const plate = async (id: number) => (await sql<{ status: string; seq: number; scrapped: number }[]>`select status, seq, (select sum(scrapped)::int from plate_items where plate_id = ${id}) as scrapped from plates where id = ${id}`)[0];
const used = async (id: number) => (await sql<{ g: number }[]>`select coalesce(sum(grams), 0)::float as g from spool_charges where plate_id = ${id}`)[0].g;
const lastJob = async () => (await sql<{ id: number; plate_id: number | null; again: string | null; result: string | null; task_id: string | null }[]>`select id::int, plate_id, again, result, task_id from printer_jobs where printer_id = ${printer} and source = 'watcher' order by id desc limit 1`)[0];
/** Another plate like `first` (or not), waiting or in the books as printing. */
const add = async (status = "queued", grams = 0) => {
  const [p] = await sql<{ id: number }[]>`
    insert into plates (project_id, printer_id, filament_code, lego_colours, preset, position, seq, scale, grams, seconds, min_page, pieces, layout, step_id, status, started_at)
    select project_id, printer_id, filament_code, lego_colours, preset, position + 1000, (select max(seq) + 1 from plates where project_id = ${project} and printer_id = ${printer}), scale, ${grams || sql`grams`}, 14400, min_page, pieces, layout, step_id,
      ${status}, case when ${status} = 'printing' then now() end from plates where id = ${first} returning id`;
  await sql`insert into plate_items (plate_id, project_id, elem, count) select ${p.id}, project_id, elem, count from plate_items where plate_id = ${first}`;
  return p.id;
};

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
  const demo = await seedDemo(sql, { seedDir: SEED_DIR, secretKey: config.secretKey, pepper: config.pepper, baseUrl: config.baseUrl });
  password = demo.password;
  const [p] = await sql<{ id: number; project_id: number; printer_id: number; slug: string; code: string; owner: string }[]>`
    select p.id, p.project_id, p.printer_id, pj.slug, pr.code, pr.owner_id as owner from plates p join projects pj on pj.id = p.project_id join printers pr on pr.id = p.printer_id
      join project_members m on m.project_id = pj.id and m.user_id = pr.owner_id and m.role = 'owner'
    where p.status = 'done' and p.filaments is null and pj.archived_at is null and pj.kind <> 'falcon' and exists (select 1 from spool_charges c where c.plate_id = p.id)
      and not exists (select 1 from parts x join plate_items i on i.elem = x.elem and i.project_id = x.project_id where i.plate_id = p.id and x.import_id is not null)
    order by p.id limit 1`;
  ({ id: first, project_id: project, printer_id: printer, slug, code, owner } = p);
  await sql`update users set shelf_started_at = coalesce(shelf_started_at, now()) where id = ${owner}`;
  await sql`update printers set connection = 'cloud' where id = ${printer}`;
}, 90_000);
afterAll(() => sql.end());

beforeEach(async () => {
  seen = { state: "IDLE", job: null, plateId: null, jobId: null };
  await sql`delete from printer_jobs where printer_id = ${printer} and source = 'watcher'`;
  await sql`delete from plates where printer_id = ${printer} and status <> 'done'`;
  await sql`delete from plates where printer_id = ${printer} and project_id = ${project} and id > ${first} and seq > (select seq from plates where id = ${first}) and status = 'done'`;
  await sql`update plate_items set scrapped = 0 where plate_id = ${first}`;
});

describe("a finished plate's file printed again", () => {
  it("counts for the next plate just like it, each time, and takes its filament", async () => {
    const a = await add(), b = await add();
    const seq = (await plate(first)).seq;
    await says({ gcode_state: "PREPARE", subtask_name: fileOf(seq) });
    expect((await plate(a)).status).toBe("printing");
    // The printer goes on naming the first plate's file, doubled at times; the run stays the second one's.
    await says({ gcode_state: "RUNNING", subtask_name: `${fileOf(seq)}_${fileOf(seq)}` });
    expect((await sql`select plate_id from printer_status where printer_id = ${printer}`)[0].plate_id).toBe(a);
    await says({ gcode_state: "FINISH", subtask_name: `${fileOf(seq)}_${fileOf(seq)}` });
    expect((await plate(a)).status).toBe("done");
    expect(await used(a)).toBeGreaterThan(0);
    expect((await sql`select checked_at from plates where id = ${a}`)[0].checked_at).toBeNull();
    expect((await plate(b)).status).toBe("queued");
    await print(fileOf(seq));
    expect((await plate(b)).status).toBe("done");
    expect(await pendingRuns(sql, owner)).toEqual([]);
  });

  it("keeps the run's plate after a restart", async () => {
    const a = await add();
    const name = fileOf((await plate(first)).seq);
    await print(name, "");
    seen = { state: null, job: null, plateId: null };
    await says({ gcode_state: "RUNNING", subtask_name: name });
    await says({ gcode_state: "FINISH", subtask_name: name });
    expect((await plate(a)).status).toBe("done");
    expect((await sql`select 1 from printer_jobs where printer_id = ${printer} and source = 'watcher'`).length).toBe(1);
  });

  it("goes to the one someone already marked started to stand for it", async () => {
    const waiting = await add(), marked = await add("printing");
    await print(fileOf((await plate(first)).seq));
    expect((await plate(marked)).status).toBe("done");
    expect((await plate(waiting)).status).toBe("queued");
  });

  it("asks what it was for when none is waiting: filament once, and the copy counts when more were needed", async () => {
    const before = await used(first);
    const name = fileOf((await plate(first)).seq);
    await print(name, "");
    const ws = (await workspace(sql, owner)).printers.find((p) => p.id === printer)!;
    expect(ws.printing).toBeNull();
    expect(ws.outside).toMatchObject({ name: null, plate: { id: first } });
    await says({ gcode_state: "FINISH", subtask_name: name });
    const job = await lastJob();
    expect(job).toMatchObject({ again: "ask", plate_id: first, result: "finished" });
    expect(await used(first)).toBeCloseTo(before * 2, 3);
    const t = (await today(sql, owner)).todo.find((x) => x.kind === "again")!;
    expect(t).toMatchObject({ off: { id: first }, run: { jobId: job.id, reprint: 0 } });

    const qty = async () => (await sql<{ n: number }[]>`select sum(qty)::int as n from parts where project_id = ${project}`)[0].n;
    const [{ pieces }] = await sql<{ pieces: number }[]>`select sum(count)::int as pieces from plate_items where plate_id = ${first}`;
    const wanted = await qty();
    await answerRun(sql, project, job.id, "more", owner);
    expect(await qty()).toBe(wanted + pieces);
    const copy = (await lastJob()).plate_id!;
    expect(copy).not.toBe(first);
    expect((await plate(copy)).status).toBe("done");
    expect(await used(first)).toBeCloseTo(before, 3);
    expect(await used(copy)).toBeCloseTo(before, 3);
    await expect(answerRun(sql, project, job.id, "extra", owner)).rejects.toThrow(/answer already/);
  });

  it("takes back the pieces waiting to print again when it replaces a bad one, and changes nothing for an extra", async () => {
    await sql`update plate_items set scrapped = 1 where plate_id = ${first} and elem = (select min(elem) from plate_items where plate_id = ${first})`;
    const name = fileOf((await plate(first)).seq);
    await print(name);
    await answerRun(sql, project, (await lastJob()).id, "extra", owner);
    expect((await plate(first)).scrapped).toBe(1);
    await print(name);
    expect((await pendingRuns(sql, owner))[0]).toMatchObject({ id: first, reprint: 1 });
    await answerRun(sql, project, (await lastJob()).id, "replace", owner);
    expect((await plate(first)).scrapped).toBe(0);
  });

  it("doesn't ask about one that failed", async () => {
    const before = await used(first);
    await print(fileOf((await plate(first)).seq), "FAILED");
    expect(await pendingRuns(sql, owner)).toEqual([]);
    expect(await used(first)).toBeCloseTo(before, 3);
  });

  it("is answered over the API by someone who can edit the project, once", async () => {
    await print(fileOf((await plate(first)).seq));
    const { id } = await lastJob();
    const post = (cookie: string, json: unknown) => app.request(`/api/p/${slug}/runs/${id}/answer`, { method: "POST", headers: { Origin: "http://localhost:5183", "Content-Type": "application/json", Cookie: cookie, "cf-connecting-ip": "10.55.0.1" }, body: JSON.stringify(json) });
    expect([401, 403]).toContain((await post("", { answer: "extra" })).status);
    const [{ email }] = await sql<{ email: string }[]>`select email from users where id = ${owner}`;
    const login = await app.request("/api/auth/login", { method: "POST", headers: { Origin: "http://localhost:5183", "Content-Type": "application/json", "cf-connecting-ip": "10.55.0.2" }, body: JSON.stringify({ email, password }) });
    const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
    expect((await post(cookie, { answer: "whatever" })).status).toBe(400);
    expect((await post(cookie, { answer: "extra" })).status).toBe(200);
    expect((await post(cookie, { answer: "extra" })).status).toBe(409);
  });
});

describe("a plate marked started that isn't what's printing", () => {
  it("goes back in line when another plate's file starts, and that one starts", async () => {
    const next = await add(), marked = await add("printing");
    await sql`update plate_items set count = count + 1 where plate_id = ${marked}`;
    await says({ gcode_state: "RUNNING", subtask_name: fileOf((await plate(next)).seq) });
    expect((await plate(marked)).status).toBe("queued");
    expect((await plate(next)).status).toBe("printing");
    expect((await sql`select 1 from events where plate_id = ${marked} and action = 'not_started'`).length).toBe(1);
  });

  it("is done when it did print and nobody saw it end", async () => {
    const next = await add(), was = await add("printing");
    await sql`update plate_items set count = count + 1 where plate_id = ${was}`;
    await sql`update plates set started_at = now() - interval '5 hours' where id = ${was}`;
    await sql`insert into printer_jobs (printer_id, name, plate_id, started_at) values (${printer}, ${fileOf((await plate(was)).seq)}, ${was}, now() - interval '5 hours')`;
    seen = { state: null, job: null, plateId: null };
    await says({ gcode_state: "RUNNING", subtask_name: fileOf((await plate(next)).seq) });
    expect((await plate(was)).status).toBe("done");
    expect((await plate(next)).status).toBe("printing");
  });
});

describe("a print from outside", () => {
  const mine = async () => (await workspace(sql, owner)).printers.find((p) => p.id === printer)!;
  const start = async () => (await today(sql, owner)).todo.find((t) => t.printer.id === printer && t.kind === "start");
  beforeEach(async () => {
    await add();
    await sql`update plates set checked_at = now() where status = 'done'`;
  });

  it("has the printer until it's done: nothing is planned there before then", async () => {
    await print("PTFE Tube Tool", "");
    const p = await mine();
    expect(p.outside).toMatchObject({ name: "PTFE Tube Tool", plate: null, percent: 50 });
    const end = Date.parse(p.outside!.finishAt);
    expect(Math.abs(end - Date.now() - 90 * 60_000)).toBeLessThan(10_000);
    for (const s of p.next) expect(Date.parse(s.start)).toBeGreaterThanOrEqual(end);
    expect(await start()).toBeUndefined();
    expect((await today(sql, owner)).printing).toBeGreaterThan(0);
  });

  it("lets go of the printer when it dropped off and the print must be over", async () => {
    await print("PTFE Tube Tool", "");
    await sql`update printer_status set connected = false, updated_at = now() - interval '2 hours' where printer_id = ${printer}`;
    expect((await mine()).outside).toBeNull();
  });

  it("isn't called stopped when the printer was gone when it ended", async () => {
    await print("PTFE Tube Tool", "");
    seen = { ...seen, lost: true };
    await says({ gcode_state: "IDLE", subtask_name: "" });
    expect((await lastJob()).result).toBe("unknown");
    await print("PTFE Tube Tool", "IDLE");
    expect((await lastJob()).result).toBe("stopped");
  });

  it("gets Bambu's id once it has one, not the 0 it starts with", async () => {
    await says({ gcode_state: "PREPARE", subtask_name: "PTFE Tube Tool", task_id: "0" });
    expect((await lastJob()).task_id).toBeNull();
    await says({ gcode_state: "RUNNING", subtask_name: "PTFE Tube Tool", task_id: "1636069974" });
    expect((await lastJob()).task_id).toBe("1636069974");
  });
});
