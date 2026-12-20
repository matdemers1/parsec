import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { edition } from "../edition.ts";

/**
 * Whose `cf-connecting-ip` to believe (PARSEC-T-25.5). Behind cloudflared the header is the visitor's address, which
 * sign-in limits and logs use; but anything else on the network could send the same header and pose as any address.
 * PARSEC_TRUSTED_PROXY names the tunnel (a compose service name such as `tunnel`, or addresses, comma-separated): the
 * header counts only on connections from there. Names are looked up again every 30 seconds, since a container's
 * address changes when it's recreated. Unset: self-hosted believes it from anywhere (as before); hosted never does.
 */
const REFRESH_MS = 30_000;
let names: string[] = [];
let trusted = new Set<string>();
let refreshed = 0;
let configured = false;

const plain = (addr: string) => addr.replace(/^::ffff:/i, "");

export function setTrustedProxies(list: string | undefined) {
  names = (list ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  configured = names.length > 0;
  trusted = new Set(names.filter((n) => isIP(n)).map(plain));
  refreshed = 0;
}
setTrustedProxies(process.env.PARSEC_TRUSTED_PROXY);

/** Looks the names up again (at most every 30 seconds); addresses already known stay trusted if a lookup fails. */
export async function refreshTrustedProxies(force = false) {
  if (!configured || (!force && Date.now() - refreshed < REFRESH_MS)) return;
  refreshed = Date.now();
  const next = new Set(names.filter((n) => isIP(n)).map(plain));
  for (const n of names.filter((n) => !isIP(n))) {
    try {
      for (const a of await lookup(n, { all: true })) next.add(plain(a.address));
    } catch {
      for (const a of trusted) next.add(a);
    }
  }
  trusted = next;
}

/** Whether a connection from `remote` may tell us the visitor's address. */
export function trustsForwarding(remote: string | undefined): boolean {
  if (!configured) return edition() === "self";
  void refreshTrustedProxies();
  return !!remote && trusted.has(plain(remote));
}
