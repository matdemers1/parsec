import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { MESHWORK, type MeshWork } from "../domain/meshwork.ts";

/**
 * Drawing plates, tracing outlines, planning and writing 3MFs take from tenths of a second to many seconds of pure computing. On
 * the web server's own thread that holds up everyone's every request, so they run on threads of their own: one for
 * plate files, one for pictures and outlines, one for planning, so a big download doesn't keep a page's pictures waiting.
 * Each does one thing at a time, which also keeps memory to about what it was. A thread nobody has needed for a minute stops.
 *
 * The threads run the built bundle (dist/meshWorker.js). In development and tests there's none, and the work is done
 * right here.
 */
type Lane = "files" | "pictures" | "plans";
const LANE: Record<keyof MeshWork, Lane> = { plateFile: "files", plate3d: "pictures", picture: "pictures", render: "pictures", outline: "pictures", plan: "plans", printStl: "files" };
const IDLE_MS = 60_000;

let script = fileURLToPath(new URL("./meshWorker.js", import.meta.url));
/** Whether mesh work has threads of its own here (the built app), so work nobody is waiting for yet holds nothing up. */
export const hasThreads = () => existsSync(script);
/** Tests only: a bundle made for them. */
export const setMeshWorker = (path: string) => void (script = path);

interface Thread {
  worker: Worker;
  waiting: Map<number, { resolve: (v: never) => void; reject: (e: Error) => void }>;
  idle?: NodeJS.Timeout;
}
const threads = new Map<Lane, Thread>();
let calls = 0;

function thread(lane: Lane): Thread {
  const old = threads.get(lane);
  if (old) return old;
  const t: Thread = { worker: new Worker(script), waiting: new Map() };
  threads.set(lane, t);
  const over = (e: Error) => {
    if (threads.get(lane) === t) threads.delete(lane);
    clearTimeout(t.idle);
    for (const w of t.waiting.values()) w.reject(e);
    t.waiting.clear();
  };
  t.worker.on("message", (m: { id: number; ok: boolean; value?: never; error?: string }) => {
    const w = t.waiting.get(m.id);
    t.waiting.delete(m.id);
    if (!t.waiting.size) {
      t.worker.unref();
      t.idle = setTimeout(() => {
        threads.delete(lane);
        void t.worker.terminate();
      }, IDLE_MS);
      t.idle.unref();
    }
    if (m.ok) w?.resolve(m.value as never);
    else w?.reject(new Error(m.error));
  });
  t.worker.on("error", (e) => over(e instanceof Error ? e : new Error(String(e))));
  t.worker.on("exit", (code) => over(new Error(`the drawing thread stopped (${code})`)));
  return t;
}

/** The same file asked for twice at once is made once. */
const running = new Map<string, Promise<unknown>>();

/** Do a piece of mesh work away from the web server's thread. `key` is the file it makes, null when it makes none. */
export function offThread<K extends keyof MeshWork>(kind: K, key: string | null, job: Parameters<MeshWork[K]>[0]): Promise<ReturnType<MeshWork[K]>> {
  type Out = ReturnType<MeshWork[K]>;
  const same = key === null ? undefined : running.get(key);
  if (same) return same as Promise<Out>;
  const p = (async () => {
    if (!hasThreads()) return (MESHWORK[kind] as (j: typeof job) => Out)(job);
    const t = thread(LANE[kind]);
    clearTimeout(t.idle);
    // A command-line run waits for its answer; an idle thread doesn't keep it open.
    t.worker.ref();
    const id = ++calls;
    return new Promise<Out>((resolve, reject) => {
      t.waiting.set(id, { resolve, reject });
      t.worker.postMessage({ id, kind, job });
    });
  })().finally(() => key !== null && running.delete(key));
  if (key !== null) running.set(key, p);
  return p;
}
