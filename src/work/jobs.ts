import { hostname } from "node:os";
import type { Sql } from "../db/index.ts";

/**
 * Work that leaves the web process on hosted (PARSEC-T-25.3): reading imports, re-planning (nesting) projects and
 * trying out a draft import's plan.
 *
 * PARSEC_ROLE says what this process does: `all` (the default, and self-hosted: one process does everything, as
 * before), `web` (serves requests and sends plates; hands work to the worker) or `worker` (claims work, runs the slice
 * queue). The functions that do the work (createDraft, replan) call `runWork`, which either runs the handler here or,
 * on a web process, queues a work_jobs row and waits for the worker's answer, without blocking the event loop.
 */
export type Role = "all" | "web" | "worker";
export type WorkKind = "import" | "replan" | "draft";

let roleOverride: Role | null = null;
export function role(): Role {
  if (roleOverride) return roleOverride;
  const r = (process.env.PARSEC_ROLE ?? "all").trim().toLowerCase();
  return r === "web" || r === "worker" ? r : "all";
}
/** Tests only. */
export const setRole = (r: Role | null) => void (roleOverride = r);

export interface WorkJob {
  id: number;
  kind: WorkKind;
  projectId: number | null;
  userId: string | null;
  input: Record<string, unknown>;
}

type Handler = (sql: Sql, job: WorkJob) => Promise<unknown>;
const handlers = new Map<WorkKind, Handler>();
/** The module that does a kind of work registers it here, so this file imports no domain code. */
export const registerWork = (kind: WorkKind, h: Handler) => void handlers.set(kind, h);

/**
 * Errors cross the process boundary by a registered name (class names don't survive bundling), so a Forbidden in the
 * worker is still a 403 from the web.
 */
type Revive = (message: string, extra: Record<string, unknown>) => Error;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const revivers = new Map<string, { cls: abstract new (...a: any[]) => Error; revive: Revive }>();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const registerWorkError = (name: string, cls: abstract new (...a: any[]) => Error, revive: Revive) => void revivers.set(name, { cls, revive });
const errorName = (e: unknown) => [...revivers].find(([, r]) => e instanceof r.cls)?.[0] ?? "Error";

/** The web waited as long as a request can (Cloudflare closes at 100 s): the page polls /api/jobs/:id instead. */
export class WorkPending extends Error {
  constructor(readonly jobId: number) {
    super("still working on it");
  }
}

export interface RunWorkOptions {
  projectId?: number | null;
  userId?: string | null;
  /** How long a web request waits for the worker before answering 202 with the job. */
  waitMs?: number;
  pollMs?: number;
}

/** Runs a piece of work here, or on the worker when this is the web process. */
export async function runWork<T>(sql: Sql, kind: WorkKind, input: Record<string, unknown>, opts: RunWorkOptions = {}): Promise<T> {
  const job = { kind, projectId: opts.projectId ?? null, userId: opts.userId ?? null, input };
  if (role() !== "web") return (await handler(kind)(sql, { id: 0, ...job })) as T;
  const [row] = await sql<{ id: number }[]>`
    insert into work_jobs (kind, project_id, user_id, input) values (${kind}, ${job.projectId}, ${job.userId}, ${sql.json(input as never)}) returning id`;
  await sql`select pg_notify('work_jobs', ${String(row.id)})`;
  return (await waitFor(sql, row.id, opts.waitMs ?? 90_000, opts.pollMs ?? 200)) as T;
}

function handler(kind: WorkKind): Handler {
  const h = handlers.get(kind);
  if (!h) throw new Error(`no handler for ${kind} work`);
  return h;
}

/** Waits for a job's answer: its result, its error as the error it was, or WorkPending when time is up. */
export async function waitFor(sql: Sql, id: number, waitMs: number, pollMs = 200): Promise<unknown> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const answer = await jobAnswer(sql, id);
    if (answer.status === "done") return answer.result;
    if (answer.status === "failed") throw revive(answer.error);
    if (Date.now() >= deadline) throw new WorkPending(id);
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

interface StoredError {
  name: string;
  message: string;
  extra?: Record<string, unknown>;
}

function revive(e: StoredError | null): Error {
  if (!e) return new Error("the work failed");
  const r = revivers.get(e.name);
  return r ? r.revive(e.message, e.extra ?? {}) : new Error(e.message);
}

export async function jobAnswer(sql: Sql, id: number, userId?: string) {
  const [j] = await sql<{ status: string; result: unknown; error: StoredError | null; user_id: string | null }[]>`
    select status, result, error, user_id from work_jobs where id = ${id}`;
  if (!j || (userId !== undefined && j.user_id !== userId)) return { status: "missing" as const, result: null, error: null };
  return { status: j.status as "queued" | "running" | "done" | "failed", result: j.result, error: j.error };
}

const LEASE = "2 minutes";

/** The worker: claims queued jobs (and ones whose worker died, once), keeps a lease, writes the answer back. */
export function startWorkLoop(sql: Sql, opts: { concurrency?: number; idleMs?: number } = {}): () => void {
  let stopped = false;
  const me = `${hostname()}:${process.pid}`;
  let wake: (() => void) | null = null;
  const nap = (ms: number) => new Promise<void>((r) => ((wake = r), setTimeout(r, ms)));
  void sql.listen("work_jobs", () => wake?.()).catch(() => {});
  const loop = async () => {
    while (!stopped) {
      const job = await claimWork(sql).catch((e) => (console.error("[work] claim", e), null));
      if (!job) {
        await nap(opts.idleMs ?? 2000);
        continue;
      }
      await runClaimed(sql, job);
    }
  };
  console.log(`[work] worker ${me}: ${opts.concurrency ?? 2} at a time`);
  for (let i = 0; i < (opts.concurrency ?? 2); i++) void loop();
  // Finished jobs are only needed until the page has read them.
  const prune = setInterval(() => void sql`delete from work_jobs where status in ('done', 'failed') and updated_at < now() - interval '1 day'`.catch(() => {}), 3600_000);
  prune.unref();
  return () => {
    stopped = true;
    clearInterval(prune);
  };
}

/** One job: a queued one, or a running one whose lease ran out (its worker died) if it hasn't been tried twice. */
export async function claimWork(sql: Sql): Promise<WorkJob | null> {
  await sql`
    update work_jobs set status = 'failed', updated_at = now(),
      error = ${sql.json({ name: "Error", message: "the worker stopped twice while doing this; try again" } as never)}
    where status = 'running' and lease_until < now() and attempts >= 2`;
  const [j] = await sql<{ id: number; kind: WorkKind; project_id: number | null; user_id: string | null; input: Record<string, unknown> }[]>`
    update work_jobs set status = 'running', attempts = attempts + 1, lease_until = now() + ${LEASE}::interval, updated_at = now()
    where id = (select id from work_jobs where status = 'queued' or (status = 'running' and lease_until < now()) order by id for update skip locked limit 1)
    returning id, kind, project_id, user_id, input`;
  return j ? { id: j.id, kind: j.kind, projectId: j.project_id, userId: j.user_id, input: j.input } : null;
}

export async function runClaimed(sql: Sql, job: WorkJob) {
  const beat = setInterval(() => void sql`update work_jobs set lease_until = now() + ${LEASE}::interval where id = ${job.id} and status = 'running'`.catch(() => {}), 30_000);
  try {
    const result = await handler(job.kind)(sql, job);
    await sql`update work_jobs set status = 'done', result = ${sql.json((result ?? null) as never)}, lease_until = null, updated_at = now() where id = ${job.id}`;
  } catch (e) {
    const err = e as Error & Record<string, unknown>;
    const extra = Object.fromEntries(Object.entries(err).filter(([, v]) => ["string", "number", "boolean"].includes(typeof v)));
    await sql`update work_jobs set status = 'failed', error = ${sql.json({ name: errorName(err), message: err.message, extra } as never)}, lease_until = null, updated_at = now() where id = ${job.id}`;
  } finally {
    clearInterval(beat);
  }
}
