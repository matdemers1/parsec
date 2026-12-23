import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { isIP } from "node:net";
import type { Discovery } from "./discover.ts";
import type { Relay, RelayStatus } from "./relay.ts";

/**
 * The relay's setup page (PARSEC-T-23.5), on port 8796 of the machine it runs on: pair with Parsec, add printers
 * (found on the network, or by address) with their access codes, see what's connected. Plain HTML, no build step.
 * The same routes answer JSON, for `parsec-relay pair|add|remove|status` on the command line.
 *
 * It's for the people on this network, so it has no login, but it never shows an access code or the relay's secret,
 * refuses forms posted from other sites (the Origin check) and pages reached through someone else's domain name (the
 * Host check, against DNS rebinding). Set PARSEC_RELAY_PAGE=127.0.0.1 to keep it to the machine itself.
 */

/** Parsec's model keys as people write them: x1c → X1C, a1-mini → A1 mini. */
export const modelLabel = (m: string | null) => (m ? m.toUpperCase().replace(/-MINI$/, " mini") : null);

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** A Host header this page answers to: an address, localhost, or a name on the local network. */
export function localHost(host: string | undefined): boolean {
  if (!host) return false;
  const name = host.replace(/^\[(.*)\](:\d+)?$/, "$1").replace(/:\d+$/, "");
  if (isIP(name) || name === "localhost") return true;
  return !name.includes(".") || /\.(local|lan|home|internal|localhost)$/i.test(name);
}

async function body(req: IncomingMessage): Promise<Record<string, string>> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > 64 * 1024) throw new Error("too much");
    chunks.push(c as Buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if ((req.headers["content-type"] ?? "").includes("json")) return text ? (JSON.parse(text) as Record<string, string>) : {};
  return Object.fromEntries(new URLSearchParams(text));
}

export function startPage(relay: Relay, discovery: Discovery, opts: { port: number; host?: string }): Promise<Server> {
  const server = createServer((req, res) => void handle(req, res).catch(() => send(res, 500, { error: "something went wrong" })));

  function send(res: ServerResponse, status: number, data: unknown) {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(data));
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    if (!localHost(req.headers.host)) return send(res, 421, { error: "open the setup page by the relay's address or name on your network" });
    const url = new URL(req.url ?? "/", "http://relay");
    const json = (req.headers.accept ?? "").includes("application/json") || (req.headers["content-type"] ?? "").includes("json");
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY", "content-security-policy": "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'" });
      res.end(html(relay.status(), discovery, url.searchParams));
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/status") return send(res, 200, { ...relay.status(), found: discovery.list(), discovery: discovery.error });
    if (req.method !== "POST") return send(res, 404, { error: "not found" });
    // A form on another site can post here from someone's browser: only this page's own forms are taken.
    const origin = req.headers.origin;
    if (origin && origin !== "null" && new URL(origin).host !== req.headers.host) return send(res, 403, { error: "that came from another site" });
    if (origin === "null") return send(res, 403, { error: "that came from another site" });

    const done = (ok: string | null, error: string | null, status = 200) => {
      if (json) return send(res, error ? status : 200, error ? { error } : { ok, status: relay.status() });
      res.writeHead(303, { location: `/?${new URLSearchParams(error ? { error } : { ok: ok ?? "" })}` });
      res.end();
    };
    try {
      const b = await body(req);
      const m = /^\/api\/printers\/([A-Z0-9]{6,32})\/remove$/.exec(url.pathname);
      if (url.pathname === "/api/pair") {
        if (!b.server || !b.code) return done(null, "the Parsec address and the pairing code are both needed", 400);
        await relay.pair(b.server, b.code, b.name);
        return done("Paired. Parsec now lists this relay in Settings → Connections.", null);
      }
      if (url.pathname === "/api/unpair") {
        relay.unpair();
        return done("Unpaired. Remove it in Parsec's Settings → Connections too.", null);
      }
      if (url.pathname === "/api/printers") {
        const found = b.serial ? discovery.get(b.serial) : undefined;
        const p = await relay.addPrinter({ host: b.host || found?.host || "", code: b.code ?? "", name: b.name || found?.name, model: b.model || found?.model });
        return done(`Added ${p.name ?? p.serial}. In Parsec, open the printer's connection settings and pick this relay.`, null);
      }
      if (m) {
        relay.removePrinter(m[1]);
        return done("Removed.", null);
      }
      return send(res, 404, { error: "not found" });
    } catch (e) {
      return done(null, (e as Error).message, 400);
    }
  }

  return new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(opts.port, opts.host ?? "0.0.0.0", () => ok(server));
  });
}

function dot(on: boolean | null, label: string) {
  return `<span class="dot ${on === null ? "wait" : on ? "on" : "off"}"></span>${esc(label)}`;
}

function html(s: RelayStatus, d: Discovery, q: URLSearchParams): string {
  const added = new Set(s.printers.map((p) => p.serial));
  const found = d.list().filter((f) => !added.has(f.serial));
  const flash = q.get("error") ? `<p class="flash bad">${esc(q.get("error"))}</p>` : q.get("ok") ? `<p class="flash">${esc(q.get("ok"))}</p>` : "";
  const parsec = s.paired
    ? `<p>${dot(s.parsec.connected, s.parsec.connected ? "Connected" : "Not connected")} to <b>${esc(s.server)}</b> as <b>${esc(s.name)}</b>.</p>
       ${s.parsec.error && !s.parsec.connected ? `<p class="why">${esc(s.parsec.error)}</p>` : ""}
       <details><summary>Pair with another Parsec</summary>${pairForm(s.server)}</details>
       <form method="post" action="/api/unpair" onsubmit="return confirm('Unpair this relay? Parsec stops seeing its printers.')"><button class="quiet">Unpair</button></form>`
    : `${s.parsec.error ? `<p class="why">${esc(s.parsec.error)}</p>` : ""}<p>In Parsec, open <b>Settings → Connections</b> and choose <b>Pair a relay</b>. Type the code it shows here.</p>${pairForm(null)}`;
  const printers = s.printers.length
    ? `<table><tr><th>Printer</th><th>Address</th><th>Status</th><th></th></tr>${s.printers
        .map(
          (p) => `<tr><td><b>${esc(p.name ?? p.serial)}</b><br><small>${esc([modelLabel(p.model), p.serial].filter(Boolean).join(" · "))}</small></td><td>${esc(p.host)}</td>
          <td>${!s.parsec.connected ? dot(null, "waiting for Parsec") : !p.watched ? dot(null, "not used in Parsec yet") : p.connected ? dot(true, "connected") : dot(false, p.error ?? "connecting…")}</td>
          <td><form method="post" action="/api/printers/${esc(p.serial)}/remove" onsubmit="return confirm('Remove this printer from the relay?')"><button class="quiet">Remove</button></form></td></tr>`,
        )
        .join("")}</table>
       <p class="hint">To use one in Parsec: open the printer's connection settings there, choose <b>Relay</b>, and pick it.</p>`
    : `<p class="hint">No printers yet.</p>`;
  const foundList = found.length
    ? found
        .map(
          (f) => `<form method="post" action="/api/printers" class="row"><input type="hidden" name="serial" value="${esc(f.serial)}">
          <div><b>${esc(f.name ?? f.serial)}</b><br><small>${esc([modelLabel(f.model), f.host, f.connect === "lan" ? "LAN only" : f.connect === "cloud" ? "on Bambu's cloud" : null].filter(Boolean).join(" · "))}</small></div>
          <input name="code" placeholder="Access code" autocomplete="off" required><button>Add</button></form>`,
        )
        .join("")
    : `<p class="hint">${esc(d.error ?? "Listening for printers on this network… They announce themselves every few seconds; one that's off or on another network won't show up. Add it by address below.")}</p>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Parsec relay</title><style>
:root{color-scheme:dark light;--bg:#141414;--card:#1e1e1e;--line:#333;--text:#ececec;--mute:#9a9a9a;--accent:#5fb3a8;--bad:#e07070;--warn:#d9a441}
@media (prefers-color-scheme:light){:root{--bg:#f4f4f4;--card:#fff;--line:#ddd;--text:#1b1b1b;--mute:#666;--accent:#2f8a7e;--bad:#b83b3b;--warn:#a87410}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,sans-serif}
main{max-width:760px;margin:0 auto;padding:24px 16px 48px}h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:0 0 10px}
section{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px;margin:16px 0}
small,.hint,.ver{color:var(--mute)}.why{color:var(--warn)}.flash{background:var(--card);border-left:3px solid var(--accent);padding:8px 12px;border-radius:6px}.flash.bad{border-color:var(--bad)}
input{background:var(--bg);color:var(--text);border:1px solid var(--line);border-radius:6px;padding:7px 9px;font:inherit;min-width:0}
button{background:var(--accent);color:#fff;border:0;border-radius:6px;padding:7px 14px;font:inherit;cursor:pointer}button.quiet{background:none;color:var(--mute);border:1px solid var(--line)}
form.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;align-items:end}form.row{display:grid;grid-template-columns:1fr 150px auto;gap:8px;align-items:center;padding:8px 0;border-top:1px solid var(--line)}
label{display:grid;gap:3px;font-size:13px;color:var(--mute)}table{width:100%;border-collapse:collapse}th{text-align:left;font-size:12px;color:var(--mute);font-weight:500}td{padding:8px 6px 8px 0;border-top:1px solid var(--line);vertical-align:top}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;background:var(--mute)}.dot.on{background:var(--accent)}.dot.off{background:var(--bad)}details{margin:8px 0}summary{cursor:pointer;color:var(--mute)}
</style></head><body><main>
<h1>Parsec relay</h1><p class="ver">Version ${esc(s.version)} · connects the printers on this network to Parsec. Their access codes stay on this machine.</p>
${flash}
<section><h2>Parsec</h2>${parsec}</section>
<section><h2>Printers</h2>${printers}</section>
<section><h2>Found on this network</h2>${foundList}</section>
<section><h2>Add a printer by address</h2>
<form method="post" action="/api/printers" class="grid"><label>Address<input name="host" placeholder="192.168.1.40" required></label>
<label>Access code<input name="code" autocomplete="off" required></label><label>Name (optional)<input name="name"></label><button>Add</button></form>
<p class="hint">The address and access code are on the printer's screen, under its network or LAN settings.</p></section>
<section><h2>Before you add a printer</h2>
<p>For the relay to send plates and controls, turn on <b>LAN Only</b> mode and then <b>Developer Mode</b> in the printer's network settings.
Plainly: that takes the printer off Bambu's cloud, so <b>Bambu Handy and printing from the cloud stop working for it</b>. Bambu Studio still prints to it over this network, and Parsec reaches it through this relay.</p></section>
</main><script>
let last = null;
setInterval(async () => {
  if ([...document.querySelectorAll("input:not([type=hidden])")].some((i) => i.value || i === document.activeElement)) return;
  const r = await fetch("/api/status", { headers: { accept: "application/json" } }).catch(() => null);
  if (!r || !r.ok) return;
  const t = await r.text();
  const now = JSON.stringify((({ found, ...s }) => ({ ...s, found: found.map((f) => f.serial) }))(JSON.parse(t)));
  if (last && now !== last) location.replace("/");
  last = now;
}, 3000);
</script></body></html>`;
}

function pairForm(server: string | null) {
  return `<form method="post" action="/api/pair" class="grid"><label>Parsec address<input name="server" value="${esc(server ?? "https://parsecprint.com")}" required></label>
<label>Pairing code<input name="code" placeholder="ABCD-EFGH" autocomplete="off" required></label><label>This relay's name (optional)<input name="name"></label><button>Pair</button></form>`;
}
