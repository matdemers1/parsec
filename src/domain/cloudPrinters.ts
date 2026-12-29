import { audit } from "../auth/rbac.ts";
import * as bambu from "../bambu/cloud.ts";
import { BambuError, type Device, type Task } from "../bambu/cloud.ts";
import type { Sql } from "../db/index.ts";
import { logger } from "../obs/log.ts";
import { accessToken, accountRow, markNeedsSignIn } from "./bambuAccounts.ts";
import { diag } from "./diag.ts";
import { addPrinter, printerLibrary, setConnection, type LibraryPrinter } from "./printers.ts";
import { Forbidden, NotFound } from "./projects.ts";
import { jobName } from "./telemetry.ts";
import { MODEL_CODES } from "../lan/bambu.ts";
import { CLOUD_OFFLINE, plateForJob, printerEvents } from "./watcher.ts";
import { BRAND } from "../brand.ts";

/**
 * Printers on a person's Bambu account, in Parsec (PARSEC-T-21.4). A device is attached to a Parsec printer (an
 * existing one with the same serial keeps its plates and history) or added as a new one; either way the LAN access
 * code Bambu reports is dropped. Every 10 minutes Parsec reads each account's printer list (who's online) and print
 * history, which back-fills jobs the watcher didn't see.
 */

const log = logger("bambu-cloud");

const norm = (s: string) => s.toLowerCase().replace(/bambu\s*lab/g, "").replace(/[^a-z0-9]/g, "");

/** Which of Parsec's printer models a Bambu device is, or null to ask. */
export function libraryKeyFor(d: Pick<Device, "productName" | "modelCode">, lib: LibraryPrinter[]): string | null {
  if (d.productName) {
    const want = norm(d.productName);
    const hit = lib.find((p) => norm(p.name) === want || norm(p.model) === want || p.key.replace(/-/g, "") === want);
    if (hit) return hit.key;
  }
  const byCode = d.modelCode ? MODEL_CODES[d.modelCode] : undefined;
  return byCode && lib.some((p) => p.key === byCode) ? byCode : null;
}

async function linkedAccount(sql: Sql, secretKey: string, userId: string) {
  const a = await accountRow(sql, userId);
  if (!a) throw new NotFound("link your Bambu account first (Settings → Connections)");
  const token = accessToken(a, secretKey);
  if (!token) throw new Forbidden("sign in to Bambu again first (Settings → Connections)");
  return { a, token };
}

async function fetchDevices(sql: Sql, a: { id: number; region: bambu.Region }, token: string): Promise<Device[]> {
  try {
    return (await bambu.devices(a.region, token)).map(({ accessCode: _drop, ...d }) => d);
  } catch (e) {
    if (e instanceof BambuError && e.kind === "unauthorized") await markNeedsSignIn(sql, a.id, e.message);
    throw e;
  }
}

export interface AccountDevice extends Omit<Device, "accessCode"> {
  /** Parsec's model for it, when known. */
  libraryKey: string | null;
  /** The Parsec printer it's attached to. */
  attached: { id: number; name: string; using: boolean } | null;
  /** One of your printers with the same serial over the LAN: attach to it to keep its history. */
  sameSerial: { id: number; name: string } | null;
}

/** The account's printers, each with what it is in Parsec. Never includes LAN access codes. */
export async function accountDevices(sql: Sql, secretKey: string, seedDir: string, userId: string): Promise<AccountDevice[] | null> {
  const a = await accountRow(sql, userId);
  if (!a) return null;
  const token = accessToken(a, secretKey);
  if (!token) throw new BambuError("unauthorized", "sign in to Bambu again first");
  const devices = await fetchDevices(sql, a, token);
  const lib = printerLibrary(seedDir);
  const attached = await sql<{ serial: string; id: number; name: string; connection: string }[]>`
    select c.serial, p.id, p.name, p.connection from printer_cloud c join printers p on p.id = c.printer_id where c.bambu_account_id = ${a.id}`;
  const lan = await sql<{ serial: string; id: number; name: string }[]>`
    select l.serial, p.id, p.name from printer_lan l join printers p on p.id = l.printer_id where p.owner_id = ${userId}`;
  return devices.map((d) => {
    const at = attached.find((x) => x.serial === d.serial);
    const same = lan.find((x) => x.serial.toUpperCase() === d.serial.toUpperCase());
    return {
      ...d,
      libraryKey: libraryKeyFor(d, lib),
      attached: at ? { id: at.id, name: at.name, using: at.connection === "cloud" } : null,
      sameSerial: same && !at ? { id: same.id, name: same.name } : null,
    };
  });
}

/**
 * Watch one of your Parsec printers through the cloud, as this device on your Bambu account. Bambu is asked first, so
 * only a printer really on the account can be attached. `use` switches the printer to the cloud straight away.
 */
export async function attachDevice(sql: Sql, secretKey: string, userId: string, serial: string, printerId: number, use = true) {
  const { a, token } = await linkedAccount(sql, secretKey, userId);
  const [p] = await sql<{ id: number; name: string }[]>`select id, name from printers where id = ${printerId} and owner_id = ${userId}`;
  if (!p) throw new NotFound("no such printer");
  const d = (await fetchDevices(sql, a, token)).find((x) => x.serial === serial);
  if (!d) throw new NotFound("that printer isn't on your Bambu account");
  const [lan] = await sql<{ serial: string }[]>`select serial from printer_lan where printer_id = ${printerId}`;
  if (lan && lan.serial.toUpperCase() !== serial.toUpperCase()) throw new Forbidden(`${p.name}'s LAN settings are for printer ${lan.serial}, not ${serial}: attach the matching one, or add it as a new printer`);
  const [other] = await sql<{ name: string }[]>`
    select p.name from printer_cloud c join printers p on p.id = c.printer_id where c.bambu_account_id = ${a.id} and c.serial = ${serial} and c.printer_id <> ${printerId}`;
  if (other) throw new Forbidden(`that Bambu printer is already attached to ${other.name}`);
  await sql`
    insert into printer_cloud (printer_id, bambu_account_id, serial, device_name, model_code, product_name, online)
    values (${printerId}, ${a.id}, ${serial}, ${d.name}, ${d.modelCode}, ${d.productName}, ${d.online})
    on conflict (printer_id) do update set bambu_account_id = excluded.bambu_account_id, serial = excluded.serial, device_name = excluded.device_name,
      model_code = excluded.model_code, product_name = excluded.product_name, online = excluded.online, attached_at = now(), updated_at = now()`;
  await audit(sql, { actorId: userId, action: "printer.cloud_attached", detail: { printerId, printer: p.name, serial, device: d.name } });
  void diag(sql, "cloud.attached", { printerId, bambuAccountId: a.id, message: `attached ${d.name} (${serial})`, detail: { product: d.productName, online: d.online } });
  if (use) await setConnection(sql, userId, printerId, "cloud");
  return { printerId, name: p.name };
}

/** Add a device on your Bambu account as a new Parsec printer, watched through the cloud. */
export async function addDevice(sql: Sql, secretKey: string, seedDir: string, userId: string, serial: string, input: { model?: string; name?: string }) {
  const { a, token } = await linkedAccount(sql, secretKey, userId);
  const d = (await fetchDevices(sql, a, token)).find((x) => x.serial === serial);
  if (!d) throw new NotFound("that printer isn't on your Bambu account");
  const [taken] = await sql<{ name: string }[]>`select p.name from printer_cloud c join printers p on p.id = c.printer_id where c.bambu_account_id = ${a.id} and c.serial = ${serial}`;
  if (taken) throw new Forbidden(`that Bambu printer is already in ${BRAND.name} as ${taken.name}`);
  const model = input.model ?? libraryKeyFor(d, printerLibrary(seedDir));
  if (!model) throw new Forbidden(`${BRAND.name} doesn't know which model "${d.productName ?? d.modelCode ?? "this"}" is: pick it`);
  const printer = await addPrinter(sql, seedDir, userId, { model, name: input.name ?? d.name });
  await audit(sql, { actorId: userId, action: "printer.added", detail: { model, name: printer.name, from: "bambu" } });
  await attachDevice(sql, secretKey, userId, serial, printer.id, true);
  return printer;
}

/** Stop watching a printer through the cloud and forget which Bambu device it is. */
export async function detachDevice(sql: Sql, userId: string, printerId: number) {
  const [p] = await sql<{ name: string }[]>`select name from printers where id = ${printerId} and owner_id = ${userId}`;
  if (!p) throw new NotFound("no such printer");
  const [c] = await sql<{ serial: string; bambu_account_id: number }[]>`delete from printer_cloud where printer_id = ${printerId} returning serial, bambu_account_id`;
  if (!c) return false;
  await sql`update printers set connection = 'none' where id = ${printerId} and connection = 'cloud'`;
  await audit(sql, { actorId: userId, action: "printer.cloud_detached", detail: { printerId, printer: p.name, serial: c.serial } });
  void diag(sql, "cloud.detached", { printerId, bambuAccountId: c.bambu_account_id, message: `detached ${c.serial}` });
  return true;
}

// ---------- every 10 minutes: who's online, and the print history ----------

const RESULT: Record<number, "finished" | "failed"> = { 2: "finished", 3: "failed" };
const NEAR_MS = 10 * 60_000;

/** What's kept from a Bambu task beside the job (its cover link expires, so it's kept only for reference). */
const cloudDetail = (t: Task) => ({
  taskId: t.id,
  status: t.status,
  designTitle: t.designTitle,
  plateIndex: t.plateIndex,
  cover: t.cover,
  grams: t.grams,
  estSeconds: t.estSeconds,
  ams: (t.raw.amsDetailMapping as unknown) ?? null,
});

/**
 * Fold Bambu's print history into a printer's jobs. A task already seen by the watcher (same task id, or the same
 * printer starting within 10 minutes) gets Bambu's details added; a finished task Parsec never saw becomes a job of
 * its own (source 'cloud'). Running tasks are left to the watcher. Returns how many jobs were added.
 */
export async function backfillTasks(sql: Sql, printerId: number, tasks: Task[]): Promise<{ added: number; matched: number }> {
  let added = 0;
  let matched = 0;
  for (const t of tasks) {
    if (!t.startedAt || Number.isNaN(t.startedAt.getTime())) continue;
    const detail = sql.json(cloudDetail(t) as never);
    const name = jobName(t.title) ?? t.title;
    const [hit] = await sql<{ id: number }[]>`
      select id from printer_jobs where printer_id = ${printerId} and (task_id = ${String(t.id)}
        or (task_id is null and abs(extract(epoch from started_at - ${t.startedAt})) * 1000 < ${NEAR_MS}))
      order by (task_id = ${String(t.id)}) desc nulls last, abs(extract(epoch from started_at - ${t.startedAt})) limit 1`;
    if (hit) {
      await sql`update printer_jobs set task_id = coalesce(task_id, ${String(t.id)}), cloud = ${detail},
          est_seconds = coalesce(est_seconds, ${t.estSeconds}), est_grams = coalesce(est_grams, ${t.grams}) where id = ${hit.id}`;
      matched++;
      continue;
    }
    if (!t.endedAt || Number.isNaN(t.endedAt.getTime())) continue;
    const plate = await plateForJob(sql, printerId, name).catch(() => null);
    await sql`
      insert into printer_jobs (printer_id, name, plate_id, started_at, ended_at, result, source, task_id, est_seconds, est_grams, cloud)
      values (${printerId}, ${name}, ${plate?.id ?? null}, ${t.startedAt}, ${t.endedAt}, ${RESULT[t.status] ?? "unknown"}, 'cloud', ${String(t.id)}, ${t.estSeconds}, ${t.grams}, ${detail})`;
    added++;
  }
  return { added, matched };
}

/** One pass over every linked account with printers in Parsec. */
export async function syncCloud(sql: Sql, secretKey: string) {
  const accounts = await sql<{ id: number; user_id: string; region: bambu.Region; access_token: string; status: "linked" | "needs_signin" | "error" }[]>`
    select a.id, a.user_id, a.region, a.access_token, a.status from bambu_accounts a join users u on u.id = a.user_id
    where a.status = 'linked' and u.status = 'active' and exists (select 1 from printer_cloud c where c.bambu_account_id = a.id)`;
  for (const a of accounts) {
    const token = accessToken(a, secretKey);
    if (!token) continue;
    const printers = await sql<{ printer_id: number; serial: string; online: boolean | null; connection: string }[]>`
      select c.printer_id, c.serial, c.online, p.connection from printer_cloud c join printers p on p.id = c.printer_id where c.bambu_account_id = ${a.id}`;
    try {
      const devices = await fetchDevices(sql, a, token);
      for (const p of printers) {
        const d = devices.find((x) => x.serial === p.serial);
        const online = d ? d.online : null;
        await sql`update printer_cloud set online = ${online}, device_name = coalesce(${d?.name ?? null}, device_name), updated_at = now() where printer_id = ${p.printer_id}`;
        if (p.connection === "cloud" && p.online !== online && p.online !== null)
          void diag(sql, online ? "cloud.online" : "cloud.offline", { level: online ? "info" : "warn", printerId: p.printer_id, bambuAccountId: a.id, userId: null, requestId: null, message: d ? `Bambu says the printer is ${online ? "online" : "offline"}` : "the printer is no longer on this Bambu account" });
        // A printer that lost its power says nothing; Bambu's list knows. One heard from just now is there, whatever the
        // list says: it can be a few minutes behind.
        if (p.connection === "cloud" && online === false) {
          const off = await sql`update printer_status set connected = false, error = ${CLOUD_OFFLINE}
            where printer_id = ${p.printer_id} and (not connected or updated_at < now() - interval '3 minutes')`;
          if (off.count) printerEvents.emit("status", p.printer_id);
        }
        if (p.connection === "cloud" && !d) await sql`update printer_status set connected = false, error = 'this printer is no longer on your Bambu account' where printer_id = ${p.printer_id}`;
      }
      const tasks = await bambu.tasks(a.region, token, { limit: 50 });
      let added = 0;
      for (const p of printers) added += (await backfillTasks(sql, p.printer_id, tasks.filter((t) => t.serial === p.serial))).added;
      await sql`update bambu_accounts set tasks_synced_at = now() where id = ${a.id}`;
      if (added) void diag(sql, "cloud.tasks", { bambuAccountId: a.id, userId: a.user_id, requestId: null, message: `added ${added} job${added === 1 ? "" : "s"} from Bambu's print history` });
    } catch (e) {
      // A refused token is already marked; anything else waits for the next pass.
      if (!(e instanceof BambuError && e.kind === "unauthorized"))
        void diag(sql, "cloud.sync.failed", { level: "warn", bambuAccountId: a.id, userId: a.user_id, requestId: null, message: (e as Error).message, detail: { kind: (e as BambuError).kind } });
      log.warn({ err: e, account: a.id }, "Bambu cloud sync failed");
    }
  }
}

export function startCloudSync(sql: Sql, secretKey: string) {
  const run = () => void syncCloud(sql, secretKey).catch((e) => log.warn({ err: e }, "Bambu cloud sync failed"));
  setTimeout(run, 90_000).unref();
  return setInterval(run, 10 * 60_000).unref();
}
