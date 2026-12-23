import { Discovery } from "./discover.ts";
import { startPage } from "./page.ts";
import { Relay, RELAY_VERSION, type RelayStatus } from "./relay.ts";
import { Store } from "./store.ts";

/**
 * parsec-relay (PARSEC-T-23.5).
 *
 *   parsec-relay                         run the relay and its setup page (port 8796)
 *   parsec-relay pair <parsec> <code>    pair with a Parsec: the code is from its Settings → Connections
 *   parsec-relay add <address> <code>    add a printer by address and access code
 *   parsec-relay remove <serial>         remove a printer
 *   parsec-relay status                  what it's connected to
 *
 * The commands talk to the running relay through its setup page, so it must be running.
 * Settings: PARSEC_RELAY_DATA (where it keeps its file; /data in Docker), PARSEC_RELAY_PORT (8796),
 * PARSEC_RELAY_PAGE (the address the page listens on: 0.0.0.0, or 127.0.0.1 for this machine only),
 * PARSEC_RELAY_NAME (the name it pairs with).
 */

const PORT = Number(process.env.PARSEC_RELAY_PORT ?? 8796);
const USAGE = `parsec-relay ${RELAY_VERSION}
  parsec-relay                         run the relay and its setup page (port ${PORT})
  parsec-relay pair <parsec> <code>    pair with a Parsec, e.g. pair parsecprint.com ABCD-EFGH
  parsec-relay add <address> <code>    add a printer by its address and access code
  parsec-relay remove <serial>         remove a printer
  parsec-relay status                  what it's connected to`;

async function call(path: string, data?: Record<string, string>) {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, {
    method: data ? "POST" : "GET",
    headers: { accept: "application/json", ...(data ? { "content-type": "application/json" } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  }).catch(() => {
    throw new Error(`the relay isn't running here (nothing on port ${PORT}): start it first`);
  });
  const body = (await res.json()) as Record<string, unknown>;
  if (!res.ok) throw new Error(String(body.error ?? res.status));
  return body;
}

async function run() {
  const store = new Store();
  const relay = new Relay(store);
  const discovery = new Discovery();
  await discovery.start();
  if (discovery.error) console.log(`[relay] ${discovery.error}`);
  relay.start();
  const page = await startPage(relay, discovery, { port: PORT, host: process.env.PARSEC_RELAY_PAGE });
  console.log(`[relay] parsec-relay ${RELAY_VERSION}; setup page on port ${PORT}; data in ${store.file}`);
  if (!store.state.token) console.log(`[relay] not paired yet: open http://<this machine>:${PORT}, or run: parsec-relay pair <parsec> <code>`);
  const quit = () => {
    relay.stop();
    discovery.stop();
    page.close();
    setTimeout(() => process.exit(0), 300).unref();
  };
  process.on("SIGTERM", quit);
  process.on("SIGINT", quit);
}

async function main(args: string[]) {
  const [cmd, ...rest] = args;
  switch (cmd) {
    case undefined:
    case "run":
      return run();
    case "pair": {
      const [server, code, ...name] = rest;
      if (!server || !code) throw new Error(USAGE);
      await call("/api/pair", { server, code, name: name.join(" ") });
      const s = (await call("/api/status")) as { server: string; name: string };
      console.log(`paired with ${s.server} as "${s.name}"`);
      return;
    }
    case "add": {
      const [host, code, ...name] = rest;
      if (!host || !code) throw new Error(USAGE);
      console.log((await call("/api/printers", { host, code, name: name.join(" ") })).ok);
      return;
    }
    case "remove": {
      if (!rest[0]) throw new Error(USAGE);
      await call(`/api/printers/${encodeURIComponent(rest[0].toUpperCase())}/remove`, {});
      console.log("removed");
      return;
    }
    case "status": {
      const s = (await call("/api/status")) as unknown as RelayStatus & { found: { serial: string; name: string | null; host: string }[] };
      console.log(s.paired ? `Parsec: ${s.server} as "${s.name}", ${s.parsec.connected ? "connected" : `not connected${s.parsec.error ? `: ${s.parsec.error}` : ""}`}` : `not paired${s.parsec.error ? `: ${s.parsec.error}` : ""}`);
      for (const p of s.printers) console.log(`  ${p.serial} ${p.name ?? ""} at ${p.host}: ${!p.watched ? "not used in Parsec yet" : p.connected ? "connected" : (p.error ?? "connecting")}`);
      const found = s.found.filter((f) => !s.printers.some((p) => p.serial === f.serial));
      if (found.length) console.log(`found, not added: ${found.map((f) => `${f.name ?? f.serial} (${f.host})`).join(", ")}`);
      return;
    }
    case "version":
    case "--version":
      console.log(RELAY_VERSION);
      return;
    default:
      console.log(USAGE);
      if (cmd !== "help" && cmd !== "--help") process.exitCode = 1;
  }
}

main(process.argv.slice(2)).catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
