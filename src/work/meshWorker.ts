import { parentPort } from "node:worker_threads";
import { MESHWORK, type MeshWork } from "../domain/meshwork.ts";

/** What the threads of offThread.ts run: one job at a time, no database. */
parentPort!.on("message", ({ id, kind, job }: { id: number; kind: keyof MeshWork; job: never }) => {
  try {
    parentPort!.postMessage({ id, ok: true, value: MESHWORK[kind](job) });
  } catch (e) {
    parentPort!.postMessage({ id, ok: false, error: e instanceof Error ? e.message : String(e) });
  }
});
