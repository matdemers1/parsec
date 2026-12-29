import { serve } from "@hono/node-server";
import { bridgeConsole, log } from "./obs/log.ts";
import { startDiagPrune } from "./domain/diag.ts";
import { startHousekeeping } from "./ops/health.ts";
import { startAccountChecks } from "./domain/bambuAccounts.ts";
import { startCloudSync } from "./domain/cloudPrinters.ts";
import { config } from "./config.ts";
import { capabilities, edition } from "./edition.ts";
import { migrate } from "./db/index.ts";
import { createOidcClient, type OidcClient } from "./auth/oidc.ts";
import { bootstrap } from "./boot.ts";
import { sql } from "./db/index.ts";
import { replan } from "./domain/service.ts";
import { backendFromEnv, setSliceSeedDir, startSliceWorker } from "./domain/slicing.ts";
import { loadCatalogue } from "./domain/bambuProfiles.ts";
import { checkInPath, printerEvents, startWatcher } from "./domain/watcher.ts";
import { startReturns } from "./domain/away.ts";
import { notify, startQuietHours, type Alert } from "./domain/alerts.ts";
import { cameraUpgrade, startCameraSync } from "./domain/camera.ts";
import { RawArchive } from "./domain/history.ts";
import { relayHub } from "./domain/relay.ts";
import { startCardSync } from "./domain/printerArchive.ts";
import { startInstallPing } from "./domain/installPing.ts";
import { join } from "node:path";
import { SEED_DIR, setWatcher } from "./routes/api.ts";
import { setRawArchive } from "./routes/stats.ts";
import { createApp } from "./server.ts";
import { refreshTrustedProxies } from "./net/trustedProxy.ts";
import { role } from "./work/jobs.ts";
import { drainSends, failInterruptedSends, sendsRunning } from "./domain/sendPlate.ts";

// Structured logs (PARSEC-T-21.2): the server's console.* lines come out as JSON with a component and request id.
bridgeConsole();
await migrate();
// Look the tunnel's address up before the first request (PARSEC-T-25.5).
await refreshTrustedProxies(true);
// The v1 build's catalogue is this install's own project; a hosted server starts empty (PARSEC-T-23.3, T-24.2).
await bootstrap(SEED_DIR);
// Sends the last process was in the middle of can't finish now (PARSEC-T-25.8).
const interrupted = await failInterruptedSends(sql);
if (interrupted) console.warn(`[send] ${interrupted} send(s) were cut off by the restart and are marked failed`);
let oidc: OidcClient | null = null;
const app = createApp(() => oidc);
const server = serve({ fetch: app.fetch, port: config.port }, (i) => console.log(`[http] listening on :${i.port}`));
// Two WebSockets: the camera's live view (PARSEC-T-17.3) and relays (PARSEC-T-23.4); nothing else upgrades.
server.on("upgrade", (req, socket, head) => {
  const relay = /^\/api\/relay\/ws(?:\?|$)/.test(req.url ?? "");
  void (relay ? relayHub.handleUpgrade(sql, req, socket, head) : cameraUpgrade(sql, req, socket, head)).catch(() => socket.destroy());
});
// D3 Auth stays dormant until configured; discovery never blocks the password path.
void createOidcClient({ ...config.d3auth, baseUrl: config.baseUrl }).then((c) => {
  oidc = c;
  if (c) console.log(`[auth] Sign in with D3 Auth: ${c.issuer}`);
});
// Server-side slicing (PARSEC-REQ-023): off unless SLICER_URL (Nebula) or BAMBU_CLI (a Mac with Bambu Studio) is set.
const backend = backendFromEnv();
setSliceSeedDir(SEED_DIR);
// Bambu Studio's printers, nozzles and filaments, from the slicer (PARSEC-T-22.1); the seed's if there's none.
void loadCatalogue(backend?.catalog && backend.template ? (backend as Required<Pick<typeof backend, "catalog" | "template">>) : null, config.dataDir, SEED_DIR);
// On hosted the worker container runs the slice queue (PARSEC-T-25.3); the web only serves and sends.
if (role() === "web") console.log("[work] web process: imports, re-plans and slicing run on the worker");
else if (backend)
  startSliceWorker(sql, backend, { seedDir: SEED_DIR, concurrency: Number(process.env.SLICE_CONCURRENCY ?? 2), onDrained: (id) => replan(sql, id, null, "slices ready") });
else console.log("[slice] no SLICER_URL or BAMBU_CLI: parts without slices are estimated from their volume");
// Printer watching (PARSEC-T-9.2, T-21.4): over the LAN or through Bambu's cloud; PARSEC_WATCH=off turns it off.
// Printer history (PARSEC-P-20): every message the printers send, kept as it arrived, and their storage cards copied.
const raw = new RawArchive(join(config.dataDir, "printer-history"));
setRawArchive(raw);
// Hosted Parsec (PARSEC-T-23.1) reaches no printer directly and never signs in to Bambu: no card sync, cloud sync,
// account checks or camera. The watcher still runs: relay printers come to it through relayHub (PARSEC-T-23.4).
const caps = capabilities();
console.log(`[edition] ${edition()}: LAN ${caps.lan ? "on" : "off"}, Bambu cloud ${caps.bambuCloud ? "on" : "off"}, relays ${caps.relay ? "on" : "off"}, camera ${caps.camera ? "on" : "off"}`);
if (!caps.lan || !caps.bambuCloud)
  void sql<{ n: number }[]>`select count(*)::int as n from printers where (connection = 'lan' and ${!caps.lan}) or (connection = 'cloud' and ${!caps.bambuCloud})`
    .then(([r]) => r.n && console.warn(`[edition] ${r.n} printer(s) are set to watch over the LAN or Bambu's cloud, which this edition doesn't do: they show the plan only`))
    .catch(() => {});
if (process.env.PARSEC_WATCH !== "off") {
  setWatcher(startWatcher(sql, config.secretKey, { raw }));
  if (caps.lan) startCardSync(sql, config.secretKey, config.dataDir);
  // Cloud printers (PARSEC-T-21.4): who is online, and Bambu's print history, every 10 minutes.
  if (caps.bambuCloud) startCloudSync(sql, config.secretKey);
  void sql<{ id: number }[]>`select id from printers`.then((rows) => rows.forEach((r) => void raw.compress(r.id))).catch(() => {});
}
// Alerts (PARSEC-T-17.6): what the watcher sees go to each printer's owner by Bark and browser notification.
printerEvents.on("alerts", (printerId: number, alerts: Alert[]) => void notify(sql, config.secretKey, config.baseUrl, printerId, alerts, console.log, (job) => checkInPath(sql, printerId, job)));
// What waited out someone's quiet hours goes to them when those end (PARSEC-T-46.1).
startQuietHours(sql, { secretKey: config.secretKey, baseUrl: config.baseUrl });
// Live camera (PARSEC-T-17.3): off unless GO2RTC_URL points at the camera service.
if (caps.camera) startCameraSync(sql, config.secretKey);
process.on("unhandledRejection", (e) => log.error({ component: "unhandled", err: e }, "unhandled rejection"));
// Diagnostics are kept 30 days (PARSEC-T-21.2).
startDiagPrune(sql);
startHousekeeping(sql);
// Printers back from maintenance get their share of the plates again.
startReturns(sql);
// The install count (PARSEC-T-24.5): off unless PARSEC_INSTALL_PING=on, self-hosted only.
startInstallPing(sql);
// Linked Bambu accounts are checked every 6 hours (PARSEC-T-21.3).
if (caps.bambuCloud) startAccountChecks(sql, config.secretKey, config.baseUrl);
// A deploy stops this process: take no new requests, let running sends finish for up to 2 minutes (compose gives the
// app 2 m 15 s before it kills it), then exit (PARSEC-T-25.8).
let stopping = false;
for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, () => {
    if (stopping) process.exit(0);
    stopping = true;
    server.close();
    const n = sendsRunning();
    if (n) console.log(`[shutdown] waiting up to 2 minutes for ${n} running send(s)`);
    void drainSends(n ? 120_000 : 0).then((done) => {
      if (!done) console.warn("[shutdown] sends still running after 2 minutes; they'll be marked failed at the next start");
      process.exit(0);
    });
  });
