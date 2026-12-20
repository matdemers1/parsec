import { bridgeConsole } from "./obs/log.ts";
import { migrate, sql } from "./db/index.ts";
import { loadCatalogue } from "./domain/bambuProfiles.ts";
import { replan } from "./domain/service.ts";
import { backendFromEnv, setSliceSeedDir, startSliceWorker } from "./domain/slicing.ts";
import "./domain/imports.ts";
import { config } from "./config.ts";
import { SEED_DIR } from "./routes/api.ts";
import { setRole, startWorkLoop } from "./work/jobs.ts";

/**
 * The worker container (PARSEC-T-25.3): `node dist/worker.js`, PARSEC_ROLE=worker. It reads imports and re-plans
 * projects for the web process (work_jobs), and runs the slice queue against the slicers. No HTTP server, no printer
 * connections: sends stay in the web, which holds the relays' sockets.
 */
setRole("worker");
bridgeConsole();
await migrate();
const backend = backendFromEnv();
setSliceSeedDir(SEED_DIR);
await loadCatalogue(backend?.catalog && backend.template ? (backend as Required<Pick<typeof backend, "catalog" | "template">>) : null, config.dataDir, SEED_DIR);
const stopSlices = backend
  ? startSliceWorker(sql, backend, { seedDir: SEED_DIR, concurrency: Number(process.env.SLICE_CONCURRENCY ?? 2), onDrained: (id) => replan(sql, id, null, "slices ready") })
  : (console.log("[slice] no SLICER_URL or BAMBU_CLI: parts without slices are estimated from their volume"), () => {});
const stopWork = startWorkLoop(sql, { concurrency: Number(process.env.WORK_CONCURRENCY ?? 2) });

// Stopped (a deploy): take nothing new and hand running work back to the queue at once, so the next worker picks it
// up without waiting out the lease. Each hand-back still counts as a try.
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, () => {
    stopSlices();
    stopWork();
    void sql`update work_jobs set status = 'queued', lease_until = null where status = 'running' and attempts < 2`
      .catch(() => {})
      .finally(() => process.exit(0));
  });
