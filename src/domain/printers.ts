import tls from "node:tls";
import { capabilities, HOSTED_PRINTERS } from "../edition.ts";
import { requireLiveRoom } from "./plans.ts";
import type { Sql } from "../db/index.ts";
import { encryptSecret } from "../auth/totp.ts";
import { Forbidden, NotFound } from "./projects.ts";
import { isLanHost } from "./watcher.ts";
import { printerFromRow, type PrinterProfile } from "./settings.ts";
import { reachablePrinters, type PrinterAccess } from "./sharing.ts";
import { relayHub } from "./relay.ts";

/**
 * Printers as data (PARSEC-REQ-021). seed/printer-library.json is every Bambu printer Bambu Studio ships a 0.4
 * nozzle profile for (tools/profiles/flatten.py); a user adds one of those as their printer, and a project prints on
 * some of its owner's printers.
 */

export { printerLibrary, type LibraryPrinter } from "./bambuProfiles.ts";
import { NOZZLE_TYPES, nozzlesFor, printerLibrary } from "./bambuProfiles.ts";

/**
 * Your printers, then those shared with you (PARSEC-P-19), with `access` and whose they are. `projects` lists only
 * projects you can see (on a printer shared with you: yours; on yours: every project it prints for).
 */
export async function userPrinters(sql: Sql, userId: string): Promise<(PrinterProfile & { projects: string[]; access: PrinterAccess; ownerId: string; owner: string; shares: number; connection: ConnectionKind })[]> {
  const rows = await sql<(Parameters<typeof printerFromRow>[0] & { projects: string[]; access: PrinterAccess; owner_id: string; owner: string; shares: number; connection: ConnectionKind })[]>`
    select p.*,
      case when p.owner_id = ${userId} then 'owner' when me.role = 'viewer' then 'watch' else sh.access end as access,
      coalesce(nullif(o.display_name, ''), o.email) as owner,
      (select count(*)::int from printer_shares x where x.printer_id = p.id) as shares,
      coalesce(array_agg(pr.name || case when pp.paused then ' (paused)' else '' end order by pr.id)
        filter (where pr.id is not null and not pr.runout and (p.owner_id = ${userId} or exists (select 1 from project_members m where m.project_id = pr.id and m.user_id = ${userId}))), '{}') as projects
    from printers p join users o on o.id = p.owner_id join users me on me.id = ${userId}
    left join printer_shares sh on sh.printer_id = p.id and sh.user_id = ${userId}
    left join project_printers pp on pp.printer_id = p.id left join projects pr on pr.id = pp.project_id
    where p.id in ${reachablePrinters(sql, userId)}
    group by p.id, o.id, me.id, sh.access order by (p.owner_id = ${userId}) desc, p.id`;
  return rows.map((r) => ({ ...printerFromRow(r), projects: r.projects, access: r.access, ownerId: r.owner_id, owner: r.owner, shares: r.shares, connection: r.connection }));
}

/** Add a printer from the library. The code defaults to the model key, numbered if the user already has one. */
export async function addPrinter(sql: Sql, seedDir: string, userId: string, input: { model: string; name?: string }): Promise<PrinterProfile> {
  const lib = printerLibrary(seedDir).find((p) => p.key === input.model);
  if (!lib) throw new NotFound(`no printer model ${input.model}`);
  const taken = new Set((await sql<{ code: string }[]>`select code from printers where owner_id = ${userId}`).map((r) => r.code));
  let code = lib.key.slice(0, 16);
  for (let i = 2; taken.has(code); i++) code = `${lib.key.slice(0, 13)}-${i}`;
  const [row] = await sql<Parameters<typeof printerFromRow>[0][]>`
    insert into printers (owner_id, code, name, model, bed_x, bed_y, bed_z, exclude, nozzle)
    values (${userId}, ${code}, ${input.name?.trim() || lib.name}, ${lib.key}, ${lib.bed.x}, ${lib.bed.y}, ${lib.bed.z}, ${sql.json(lib.exclude as never)}, ${lib.nozzle})
    returning *`;
  return printerFromRow(row);
}

export async function renamePrinter(sql: Sql, userId: string, id: number, name: string) {
  const r = await sql`update printers set name = ${name.trim()} where id = ${id} and owner_id = ${userId}`;
  if (r.count === 0) throw new NotFound("no such printer");
}

/**
 * Set a printer's nozzle (PARSEC-T-22.3): its size, one Bambu Studio has a profile for on that model, and what it's
 * made of. Returns the projects it prints for, which re-plan: parts slice afresh for the new size, and a filament the
 * nozzle can't take leaves the printer out of that project.
 */
export async function setNozzle(sql: Sql, seedDir: string, userId: string, id: number, input: { nozzle?: number; nozzleType?: string | null }): Promise<number[]> {
  const [p] = await sql<{ model: string; nozzle: number; nozzle_type: string | null }[]>`select model, nozzle, nozzle_type from printers where id = ${id} and owner_id = ${userId}`;
  if (!p) throw new NotFound("no such printer");
  const nozzle = input.nozzle ?? p.nozzle;
  if (!nozzlesFor(seedDir, p.model).includes(nozzle)) throw new Forbidden(`Bambu Studio has no ${nozzle} mm nozzle profile for this printer; pick one of ${nozzlesFor(seedDir, p.model).join(", ")} mm`);
  const type = input.nozzleType === undefined ? p.nozzle_type : input.nozzleType;
  if (type !== null && !NOZZLE_TYPES.includes(type)) throw new Forbidden(`a nozzle is one of ${NOZZLE_TYPES.join(", ")}`);
  if (nozzle === p.nozzle && type === p.nozzle_type) return [];
  await sql`update printers set nozzle = ${nozzle}, nozzle_type = ${type} where id = ${id}`;
  return (await sql<{ project_id: number }[]>`select project_id from project_printers where printer_id = ${id}`).map((r) => r.project_id);
}

/** Remove a printer that no project prints on and no plate ever used. */
export async function removePrinter(sql: Sql, userId: string, id: number) {
  const [p] = await sql`select 1 from printers where id = ${id} and owner_id = ${userId}`;
  if (!p) throw new NotFound("no such printer");
  const [used] = await sql`select 1 from plates where printer_id = ${id} limit 1`;
  if (used) throw new Forbidden("plates have been planned on this printer; take it off its projects instead");
  await sql`delete from printers where id = ${id}`;
}

/** A printer's LAN settings for watching it (PARSEC-T-9.2), without the access code, plus what it last said. */
export async function printerLan(sql: Sql, userId: string, id: number) {
  const [p] = await sql<{ connection: ConnectionKind }[]>`select connection from printers where id = ${id} and owner_id = ${userId}`;
  if (!p) throw new NotFound("no such printer");
  const [cloud] = await sql<{ serial: string; device_name: string | null; product_name: string | null; online: boolean | null; email: string; status: string }[]>`
    select c.serial, c.device_name, c.product_name, c.online, a.email, a.status from printer_cloud c join bambu_accounts a on a.id = c.bambu_account_id where c.printer_id = ${id}`;
  const [lan] = await sql<{ host: string; serial: string; enabled: boolean; cert_sha256: string | null }[]>`select host, serial, enabled, cert_sha256 from printer_lan where printer_id = ${id}`;
  const [relay] = await sql<{ relay_id: number; name: string; serial: string }[]>`
    select pr.relay_id, y.name, pr.serial from printer_relay pr join relays y on y.id = pr.relay_id where pr.printer_id = ${id} and y.revoked_at is null`;
  const [status] = await sql<{ connected: boolean; error: string | null; state: string | null; job: string | null; percent: number | null; updated_at: Date }[]>`
    select connected, error, state, job, percent, updated_at from printer_status where printer_id = ${id}`;
  return {
    connection: p.connection,
    lan: lan ? { host: lan.host, serial: lan.serial, enabled: lan.enabled, pinned: !!lan.cert_sha256, hasCode: true } : null,
    cloud: cloud ? { serial: cloud.serial, deviceName: cloud.device_name, productName: cloud.product_name, online: cloud.online, account: cloud.email, accountStatus: cloud.status } : null,
    // Through a relay (PARSEC-T-23.4): which one, which printer it reaches, and whether both ends are up now.
    relay: relay
      ? { relayId: relay.relay_id, relayName: relay.name, serial: relay.serial, relayConnected: relayHub.connected(relay.relay_id), printerConnected: relayHub.printerState(relay.relay_id, relay.serial)?.connected ?? null }
      : null,
    status: status ?? null,
  };
}

/** Where the serial reader dials: the printer's own MQTT port, unless a test points it at a stand-in. */
export const serialProbe: { host: string | null; port: number; timeoutMs: number } = { host: null, port: 8883, timeoutMs: 6000 };

/**
 * A Bambu printer's serial number, read from the certificate its MQTT port presents (PARSEC-T-9.2): Bambu's CA issues
 * each printer a certificate whose common name is its serial (for example 00M09A350100456). No login is needed,
 * so the serial field can be left blank. Null with a reason when the printer can't be reached or doesn't say.
 */
export function readPrinterSerial(host: string): Promise<{ serial: string } | { error: string }> {
  return new Promise((resolve) => {
    const done = (r: { serial: string } | { error: string }) => {
      sock.destroy();
      resolve(r);
    };
    const sock = tls.connect({ host: serialProbe.host ?? host, port: serialProbe.port, rejectUnauthorized: false, timeout: serialProbe.timeoutMs }, () => {
      const cn = sock.getPeerCertificate()?.subject?.CN;
      const serial = Array.isArray(cn) ? cn[0] : cn;
      done(serial && /^[A-Z0-9]{8,32}$/.test(serial) ? { serial } : { error: `the printer at ${host} didn't name its serial; type it in` });
    });
    sock.on("timeout", () => done({ error: `no answer from ${host} on port ${serialProbe.port}: check the address, that the printer is on, and that Parsec's server can reach your printers' network` }));
    sock.on("error", (e) => done({ error: `couldn't reach ${host} on port ${serialProbe.port} (${(e as NodeJS.ErrnoException).code ?? e.message}): check the address and that Parsec's server can reach your printers' network` }));
  });
}

/**
 * Save LAN settings. The access code is sealed before it's stored and never sent back; leave it out to keep the one
 * stored. A new host or code forgets the pinned certificate, so the next connection pins afresh. Leave the serial out
 * to have it read from the printer.
 */
export async function savePrinterLan(sql: Sql, secretKey: string, userId: string, id: number, input: { host: string; serial?: string; accessCode?: string; enabled: boolean }) {
  const [p] = await sql`select 1 from printers where id = ${id} and owner_id = ${userId}`;
  if (!p) throw new NotFound("no such printer");
  if (!capabilities().lan) throw new Forbidden(HOSTED_PRINTERS);
  if (!isLanHost(input.host)) throw new Forbidden("the printer's address must be on your local network (e.g. 192.168.1.40 or x1c.local)");
  let serial = input.serial?.trim().toUpperCase() ?? "";
  if (!serial) {
    const r = await readPrinterSerial(input.host);
    if ("error" in r) throw new Forbidden(`couldn't read the serial: ${r.error}`);
    serial = r.serial;
  }
  const [cur] = await sql<{ host: string }[]>`select host from printer_lan where printer_id = ${id}`;
  if (!cur && !input.accessCode) throw new Forbidden("the access code is needed the first time");
  const sealed = input.accessCode ? encryptSecret(input.accessCode, secretKey) : null;
  if (!cur) {
    await sql`insert into printer_lan (printer_id, host, serial, access_code, enabled) values (${id}, ${input.host}, ${serial}, ${sealed!}, ${input.enabled})`;
    await lanSwitched(sql, id, input.enabled);
    return;
  }
  const fresh = cur.host !== input.host || sealed !== null;
  await sql`
    update printer_lan set host = ${input.host}, serial = ${serial}, enabled = ${input.enabled}, access_code = coalesce(${sealed}, access_code),
      cert_sha256 = ${fresh ? null : sql`cert_sha256`}, updated_at = now()
    where printer_id = ${id}`;
  await lanSwitched(sql, id, input.enabled);
}

/** Watching over the LAN turned on or off from the LAN form: on switches the printer to LAN, off to none (PARSEC-T-21.4). */
async function lanSwitched(sql: Sql, id: number, enabled: boolean) {
  await sql`update printers set connection = case when ${enabled} then 'lan' when connection = 'lan' then 'none' else connection end where id = ${id}`;
}

export type ConnectionKind = "none" | "lan" | "cloud" | "relay";

/**
 * Switch how a printer is watched (PARSEC-T-21.4). Both sets of settings are kept, so switching back is instant.
 * printer_lan.enabled follows (connection = 'lan'), which keeps the LAN-only features (camera, files, card sync,
 * controls) behind their existing checks.
 */
export async function setConnection(sql: Sql, userId: string, id: number, kind: ConnectionKind) {
  const [p] = await sql<{ connection: ConnectionKind }[]>`select connection from printers where id = ${id} and owner_id = ${userId}`;
  if (!p) throw new NotFound("no such printer");
  // Hosted Parsec (PARSEC-T-23.1): no direct LAN, no Bambu cloud. Switching a printer off them stays allowed.
  if ((kind === "lan" && !capabilities().lan) || (kind === "cloud" && !capabilities().bambuCloud)) throw new Forbidden(HOSTED_PRINTERS);
  if (kind === "relay" && !capabilities().relay) throw new Forbidden("relays are off on this server");
  // Hosted plans (PARSEC-T-23.2): a live printer needs Farm, with room in its allowance.
  if (kind !== "none" && kind !== p.connection) await requireLiveRoom(sql, userId, id);
  if (kind === "lan") {
    const [l] = await sql`select 1 from printer_lan where printer_id = ${id}`;
    if (!l) throw new Forbidden("set up its LAN settings first (address and access code)");
  }
  if (kind === "cloud") {
    const [c] = await sql<{ status: string }[]>`select a.status from printer_cloud c join bambu_accounts a on a.id = c.bambu_account_id where c.printer_id = ${id}`;
    if (!c) throw new Forbidden("attach it to a printer on your Bambu account first (Settings → Bambu account)");
    if (c.status !== "linked") throw new Forbidden("sign in to Bambu again first (Settings → Bambu account)");
  }
  if (kind === "relay") {
    const [r] = await sql`select 1 from printer_relay pr join relays y on y.id = pr.relay_id where pr.printer_id = ${id} and y.revoked_at is null`;
    if (!r) throw new Forbidden("pick the relay and the printer it reaches first");
  }
  await sql.begin(async (tx) => {
    await tx`update printers set connection = ${kind} where id = ${id}`;
    await tx`update printer_lan set enabled = ${kind === "lan"} where printer_id = ${id}`;
    if (kind !== p.connection) await tx`update printer_status set connected = false, error = null, updated_at = now() where printer_id = ${id}`;
  });
  return { from: p.connection, to: kind };
}

export async function deletePrinterLan(sql: Sql, userId: string, id: number) {
  const [p] = await sql`select 1 from printers where id = ${id} and owner_id = ${userId}`;
  if (!p) throw new NotFound("no such printer");
  await sql`delete from printer_lan where printer_id = ${id}`;
  await sql`update printers set connection = 'none' where id = ${id} and connection = 'lan'`;
  await sql`delete from printer_status where printer_id = ${id}`;
}
