import { spawn, type ChildProcess } from "node:child_process";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { zipSync } from "fflate";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { upsertOwner } from "../src/auth/login.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { createDraft } from "../src/domain/imports.ts";
import { createProject, NotFound, type Project } from "../src/domain/projects.ts";
import { replan, seedFilaments } from "../src/domain/service.ts";
import { writeStl } from "../src/domain/stl.ts";
import { putFile } from "../src/domain/uploads.ts";
import { claimWork, jobAnswer, runWork, setRole, startWorkLoop, WorkPending } from "../src/work/jobs.ts";
import { createApp } from "../src/server.ts";

/** PARSEC-T-25.3: imports and re-plans leave the web process for the worker. */

const app = createApp(() => null);
let userId = "";
let cookie = "";
let project: Project;

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
  await seedFilaments(sql, "seed");
  userId = await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, "work@parsec.test", "work-test-password");
  const r = await app.request("/api/auth/login", { method: "POST", headers: { Origin: "http://localhost:5183", "Content-Type": "application/json" }, body: JSON.stringify({ email: "work@parsec.test", password: "work-test-password" }) });
  cookie = (r.headers.get("set-cookie") ?? "").split(";")[0];
  project = await createProject(sql, userId, { name: "Work test" });
}, 60_000);
afterEach(async () => {
  setRole(null);
  await sql`delete from work_jobs`;
});
afterAll(async () => {
  await sql.end();
});

/** A cube of `n` × `n` little squares on each face: 12 n² triangles. */
function bigStl(n: number): Buffer {
  const tris: number[] = [];
  const s = 50 / n;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++)
      for (const z of [0, 50]) {
        const [a, b] = [i * s, j * s];
        tris.push(a, b, z, a + s, b, z, a, b + s, z, a + s, b, z, a + s, b + s, z, a, b + s, z);
        tris.push(a, z, b, a + s, z, b, a, z, b + s, a + s, z, b, a + s, z, b + s, a, z, b + s);
        tris.push(z, a, b, z, a + s, b, z, a, b + s, z, a + s, b, z, a + s, b + s, z, a, b + s);
      }
  return writeStl(new Float32Array(tris));
}

async function upload(name: string, bytes: Uint8Array) {
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(bytes);
      c.close();
    },
  });
  return (await putFile(sql, project, userId, name, body, bytes.length)).path;
}

describe("work on the worker", () => {
  it("answers through the worker just as it would here", async () => {
    const path = await upload("cube.stl", bigStl(4));
    const here = await replan(sql, project.id, userId, "here", { dryRun: true });
    setRole("web");
    const stop = startWorkLoop(sql, { idleMs: 50 });
    try {
      expect(await replan(sql, project.id, userId, "there", { dryRun: true })).toEqual(JSON.parse(JSON.stringify(here)));
      const d = await createDraft(sql, project, userId, [path]);
      expect(d.elems).toHaveLength(1);
      // A Forbidden or NotFound on the worker is the same error here, so routes answer 403/404 as before.
      await expect(createDraft(sql, project, userId, ["missing.stl"])).rejects.toBeInstanceOf(NotFound);
      const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from work_jobs where status = 'done'`;
      expect(n).toBe(2);
    } finally {
      stop();
    }
  });

  it("answers 202 with the job when the worker takes longer than a request can wait, then the result", async () => {
    setRole("web");
    const pending = runWork(sql, "replan", { reason: "slow", dryRun: true }, { projectId: project.id, userId, waitMs: 200 });
    await expect(pending).rejects.toBeInstanceOf(WorkPending);
    const id = ((await pending.catch((e) => e)) as WorkPending).jobId;
    const poll = () => app.request(`/api/jobs/${id}`, { headers: { Cookie: cookie, Origin: "http://localhost:5183" } });
    expect((await poll()).status).toBe(202);
    const stop = startWorkLoop(sql, { idleMs: 50 });
    try {
      for (let i = 0; i < 50 && (await jobAnswer(sql, id)).status !== "done"; i++) await new Promise((r) => setTimeout(r, 100));
      const r = await poll();
      expect(r.status).toBe(200);
      expect(await r.json()).toMatchObject({ dryRun: true });
      // Someone else's job isn't theirs to read.
      expect((await app.request(`/api/jobs/${id}`)).status).toBe(401);
    } finally {
      stop();
    }
  });

  it("picks up a job once more when its worker dies, then gives up", async () => {
    setRole("web");
    void runWork(sql, "import", { paths: ["x.stl"] }, { projectId: project.id, userId, waitMs: 100 }).catch(() => {});
    await new Promise((r) => setTimeout(r, 50));
    const first = await claimWork(sql);
    expect(first).not.toBeNull();
    // The worker dies: its lease runs out.
    await sql`update work_jobs set lease_until = now() - interval '1 second' where id = ${first!.id}`;
    const again = await claimWork(sql);
    expect(again?.id).toBe(first!.id);
    await sql`update work_jobs set lease_until = now() - interval '1 second' where id = ${first!.id}`;
    expect(await claimWork(sql)).toBeNull();
    const a = await jobAnswer(sql, first!.id);
    expect(a.status).toBe("failed");
    expect(JSON.stringify(a.error)).toMatch(/stopped twice/);
  });
});

describe("the web's event loop", () => {
  let worker: ChildProcess | null = null;
  afterEach(() => {
    worker?.kill("SIGTERM");
    worker = null;
  });

  it("stays under 100 ms p95 while a separate worker reads a big import and re-plans", async () => {
    // About 200,000 triangles, zipped: tens of MB to read, measure and orient.
    const path = await upload("big.zip", zipSync({ "big.stl": bigStl(130) }));
    worker = spawn("npx", ["tsx", "src/worker.ts"], { env: { ...process.env, PARSEC_ROLE: "worker", SLICER_URL: "", BAMBU_CLI: "" }, stdio: "ignore" });
    setRole("web");
    const h = monitorEventLoopDelay({ resolution: 10 });
    h.enable();
    const t = Date.now();
    const d = await createDraft(sql, project, userId, [path]);
    await replan(sql, project.id, userId, "after the big import");
    h.disable();
    expect(d.elems).toHaveLength(1);
    expect(Date.now() - t).toBeGreaterThan(300);
    expect(h.percentile(95) / 1e6).toBeLessThan(100);
  }, 120_000);
});
