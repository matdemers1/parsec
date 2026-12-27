import { diag } from "./diag.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { z } from "zod";
import type { Sql } from "../db/index.ts";
import { plate3mf } from "./assets.ts";
import type { PlateRow } from "./service.ts";
import type { SliceBackend } from "./slicing.ts";
import { uploadToPrinter } from "./printerFiles.ts";
import type { Telemetry } from "../shared/telemetry.ts";
import { BRAND } from "../brand.ts";
import type { LayoutItem } from "./planner.ts";
import { aimLayout } from "./feeds.ts";
import type { Rect } from "./settings.ts";

/**
 * Send a plate to its printer and start it (PARSEC-T-17.5): slice the plate's 3MF into a printable one (Bambu Studio's
 * CLI, the same slicer that estimates), put it on the printer over FTPS, then tell the printer to print it with the
 * plate's filament mapped to the AMS slot (or external spool) the owner picked. Named like every Parsec plate file, so
 * the watcher knows the job and starts and finishes the plate itself.
 *
 * Slicing can take minutes, longer than a web request may, so a send is a row (printer_sends) the page follows.
 */

const Tray = z.union([z.object({ unit: z.number().int().min(0).max(255), slot: z.number().int().min(0).max(3) }), z.literal("external")]);
export const SendInput = z.object({
  // The owner says the bed is clear: Parsec can't see that, and the printer would print onto whatever is there.
  bedClear: z.literal(true),
  tray: Tray,
  // A multi-colour plate (PARSEC-T-22.5): a tray for each of its filaments, in slot order; `tray` is the first.
  trays: z.array(Tray).min(1).max(16).optional(),
  bedLeveling: z.boolean().default(true),
  flowCali: z.boolean().default(false),
  timelapse: z.boolean().default(false),
});
export type SendInput = z.infer<typeof SendInput>;

const SDCARD = new Set(["00M", "03W", "01S", "01P"]);

/** The printer's own start command for a file Parsec put on it. */
export const traysOf = (input: SendInput) => (input.trays?.length ? input.trays : [input.tray]);

export function projectFile(prefix: string, file: string, input: SendInput): Record<string, unknown> {
  const trays = traysOf(input);
  const ams = trays.every((t) => t !== "external") ? (trays as { unit: number; slot: number }[]) : null;
  return {
    print: {
      command: "project_file",
      param: "Metadata/plate_1.gcode",
      // X1 and P1 printers read from the SD card; the rest (H2, A1, P2S) from their FTP root.
      url: SDCARD.has(prefix) ? `file:///sdcard/${file}` : `ftp:///${file}`,
      subtask_name: file.replace(/\.3mf$/, ""),
      bed_type: "auto",
      timelapse: input.timelapse,
      bed_leveling: input.bedLeveling,
      auto_bed_leveling: input.bedLeveling ? 1 : 0,
      flow_cali: input.flowCali,
      extrude_cali_flag: input.flowCali ? 1 : 0,
      vibration_cali: true,
      layer_inspect: true,
      use_ams: !!ams,
      // Filament n → its tray, as ams*4 + slot (an AMS HT has one slot and its own id); one entry on most plates.
      ams_mapping: ams ? ams.map((a) => (a.unit >= 128 ? a.unit : a.unit * 4 + a.slot)) : [],
      ...(ams ? { ams_mapping2: ams.map((a) => ({ ams_id: a.unit, slot_id: a.unit >= 128 ? 0 : a.slot })) } : {}),
      project_id: "0",
      profile_id: "0",
      task_id: "0",
      subtask_id: "0",
    },
  };
}

/**
 * On a two-nozzle printer (H2D) each AMS feeds one nozzle, so a filament has to print from the nozzle its tray's AMS is
 * on (PARSEC-T-22.6): 1 = left, 2 = right, as in Bambu Studio's filament_map. Undefined (the slicer chooses) on a
 * one-nozzle printer, or when a tray is the external spool or its AMS doesn't say which nozzle it feeds.
 */
export function nozzleMapFor(t: Telemetry | null, input: SendInput): (1 | 2)[] | undefined {
  if (!t) return undefined;
  const sides = traysOf(input).map((tr) => (tr === "external" ? null : (t.ams.units.find((u) => u.id === tr.unit)?.nozzle ?? null)));
  if (sides.some((x) => x === null)) return undefined;
  return sides.map((x) => (x === "left" ? 1 : 2));
}

/** What's wrong with the printer's storage card for a send, in words; null when it's fine or unknown. */
export function storageWords(storage: Telemetry["storage"]): string | null {
  if (storage === "none") return "the printer has no storage card in it, and a print sent over the network is saved there first: put one in and try again";
  if (storage === "abnormal") return "the printer can't use its storage card: format it on the printer, or try another card";
  if (storage === "readonly") return "the printer's storage card is read-only: check its lock switch, or format it on the printer";
  return null;
}

/** Why this plate can't go to this printer now, in words; null when it can. */
export function sendRefusal(plate: Pick<PlateRow, "status" | "filaments">, t: Telemetry | null, input: SendInput): string | null {
  if (plate.status !== "queued") return plate.status === "printing" ? "that plate is already printing" : "that plate is already printed";
  if (!t) return "the printer hasn't reported yet";
  if (t.commandsSigned) return "the printer only takes signed commands: turn on Developer Mode";
  if (t.state && ["RUNNING", "PAUSE", "PREPARE", "SLICING"].includes(t.state)) return "the printer is busy with a print";
  const card = storageWords(t.storage);
  if (card) return card;
  const trays = traysOf(input);
  const need = plate.filaments?.length || 1;
  if (trays.length !== need) return `that plate prints in ${need} filament${need === 1 ? "" : "s"}: pick a tray for each`;
  if (need > 1 && trays.includes("external")) return "a multi-color plate prints from the AMS: pick an AMS tray for each filament";
  const seen = new Set(trays.map((x) => JSON.stringify(x)));
  if (seen.size !== trays.length) return "each filament needs its own tray";
  for (const tr of trays) {
    if (tr === "external") {
      if (t.ams.external?.empty) return "nothing is loaded on the external spool holder";
    } else {
      const tray = t.ams.units.find((u) => u.id === tr.unit)?.trays.find((x) => x.slot === tr.slot);
      if (!tray) return "that AMS slot doesn't exist";
      if (tray.empty) return "that AMS slot is empty";
    }
  }
  return null;
}

/**
 * Why a one-filament plate can't print from the nozzle the picked tray feeds: some of it is past that nozzle's
 * reach, and moving the pieces over (aimLayout) doesn't help.
 */
export function reachRefusal(layout: LayoutItem[], p: { model: string; bed: { x: number; y: number }; exclude?: Rect[] }, nozzles: (1 | 2)[] | undefined): string | null {
  if (nozzles?.length !== 1) return null;
  if (aimLayout(layout, p, nozzles)) return null;
  const [side, other] = nozzles[0] === 1 ? ["left", "right"] : ["right", "left"];
  return `that tray feeds the ${side} nozzle, which can't reach every piece: pick a tray for the ${other} one, or rearrange the plate`;
}

export interface SendDeps {
  sql: Sql;
  secretKey: string;
  backend: SliceBackend | null;
  command: ((printerId: number, payloads: Record<string, unknown>[]) => Promise<void>) | null;
  paths: { filesDir: string; dataDir: string; seedDir: string; bedType: string };
}

/** Start a send; returns its id at once and does the work in the background. */
export async function startSend(deps: SendDeps, plate: PlateRow, prefix: string, userId: string, input: SendInput, nozzleMap?: (1 | 2)[]): Promise<number> {
  const { sql } = deps;
  if (!deps.backend?.exportPrintable) throw new Error(`no slicer on this server: ${BRAND.name} can't slice a plate to send it`);
  if (!deps.command) throw new Error("printer watching is off on this server");
  const [row] = await sql<{ id: number }[]>`insert into printer_sends (printer_id, plate_id, user_id, status) values (${plate.printer_id}, ${plate.id}, ${userId}, 'slicing') returning id`;
  const run = runSend(deps, row.id, plate, prefix, userId, input, nozzleMap).finally(() => inflight.delete(run));
  inflight.add(run);
  return row.id;
}

/** Sends still running in this process: a deploy waits for them (PARSEC-T-25.8). */
const inflight = new Set<Promise<void>>();
export const sendsRunning = () => inflight.size;

/** Waits until every running send has finished, or `ms` has passed; true when none are left. */
export async function drainSends(ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (inflight.size && Date.now() < deadline) {
    await Promise.race([Promise.allSettled([...inflight]), new Promise((r) => setTimeout(r, Math.min(1000, deadline - Date.now())))]);
  }
  return inflight.size === 0;
}

/**
 * At boot, a send still slicing, uploading or starting belonged to the process that just stopped: nothing will finish
 * it, so it's marked failed with a reason instead of spinning forever (PARSEC-T-25.8).
 */
export async function failInterruptedSends(sql: Sql): Promise<number> {
  const rows = await sql<{ id: number }[]>`
    update printer_sends set status = 'failed', error = ${`${BRAND.name} restarted during this send; send the plate again`}, updated_at = now()
    where status in ('slicing', 'uploading', 'starting') returning id`;
  return rows.length;
}

async function runSend(deps: SendDeps, id: number, plate: PlateRow, prefix: string, userId: string, input: SendInput, nozzleMap?: (1 | 2)[]) {
  const { sql } = deps;
  const status = (s: string, extra: { file?: string; error?: string } = {}) =>
    sql`update printer_sends set status = ${s}, file = coalesce(${extra.file ?? null}, file), error = ${extra.error ?? null}, updated_at = now() where id = ${id}`;
  let file = "";
  try {
    // Sliced for the nozzles the picked trays feed, on an H2D; the map joins the file's key.
    const p3 = await plate3mf(sql, plate, { ...deps.paths, nozzleMap });
    file = p3.name;
    // Sliced once per plate file: the same key, the same G-code.
    const dir = join(deps.paths.dataDir, "printable");
    const cached = join(dir, basename(p3.path).replace(/\.3mf$/, ".gcode.3mf"));
    let bytes: Uint8Array;
    if (existsSync(cached)) bytes = readFileSync(cached);
    else {
      bytes = await deps.backend!.exportPrintable!(p3.bytes());
      mkdirSync(dir, { recursive: true });
      writeFileSync(cached, bytes);
    }
    await status("uploading", { file });
    await uploadToPrinter(sql, deps.secretKey, plate.printer_id, file, bytes);
    await status("starting");
    const payload = projectFile(prefix, file, input);
    await deps.command!(plate.printer_id, [payload]);
    await sql`insert into printer_commands (printer_id, user_id, kind, label, payload, ok) values (${plate.printer_id}, ${userId}, 'send', ${`Sent plate ${plate.seq} and started it`}, ${sql.json(payload as never)}, true)`;
    await status("sent");
  } catch (e) {
    const msg = (e as Error).message;
    await status("failed", { error: msg }).catch(() => {});
    // The send runs after its request returned; the request's context (and id) carries over (PARSEC-T-21.2).
    void diag(sql, "send.failed", { level: "error", printerId: plate.printer_id, userId, message: msg, detail: { sendId: id, plateId: plate.id, file, err: e } });
    await sql`insert into printer_commands (printer_id, user_id, kind, label, payload, ok, error) values (${plate.printer_id}, ${userId}, 'send', ${`Send plate ${plate.seq}`}, ${sql.json({ file } as never)}, false, ${msg})`.catch(() => {});
  }
}
