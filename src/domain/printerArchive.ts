import { createWriteStream, existsSync, mkdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Client, FileInfo } from "basic-ftp";
import type { Sql } from "../db/index.ts";
import { openZip } from "./zipread.ts";
import { withPrinterFtp } from "./printerFiles.ts";
import { plateForJob } from "./watcher.ts";
import { jobName } from "./telemetry.ts";

/**
 * A printer's storage card, kept (PARSEC-T-20.3). The card holds the printer's own history: every print file sent to
 * it (the sliced .gcode.3mf, with the slicer's time, grams, filaments and settings inside), a timelapse per print while
 * timelapses were on (named with the time it started, written when it ended), and camera recordings. Parsec lists the
 * card, copies the print files, timelapses and their thumbnails into the data dir (they stay after the card is
 * cleared), reads each print file, and rebuilds the jobs from before Parsec watched the printer.
 */

export type CardKind = "print" | "timelapse" | "timelapse_thumb" | "recording" | "recording_thumb" | "other";

export function cardKind(path: string): CardKind {
  const p = path.toLowerCase();
  if (/^\/timelapse\/thumbnail\/[^/]+\.(jpg|png)$/.test(p)) return "timelapse_thumb";
  if (/^\/timelapse\/[^/]+\.(mp4|avi)$/.test(p)) return "timelapse";
  if (/^\/ipcam\/thumbnail\/[^/]+\.(jpg|png)$/.test(p)) return "recording_thumb";
  if (/^\/ipcam\/[^/]+\.(mp4|avi)$/.test(p)) return "recording";
  if (/\.(gcode\.3mf|3mf|gcode)$/.test(p) && !p.startsWith("/timelapse") && !p.startsWith("/ipcam")) return "print";
  return "other";
}

/** The printer-clock time in a file's name ("video_2024-11-28_07-42-13.mp4", "ipcam-record.2026-12-07_09-13-40.93.mp4"), read as if UTC. */
export function nameClock(name: string): Date | null {
  const m = /(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/.exec(name);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * How far the printer's clock (in file names) is ahead of UTC, in minutes, rounded to 15. Recording thumbnails are
 * written when their recording starts, so name minus write time is the offset; a recording itself is written up to 5
 * minutes after its name. Null when the card has neither.
 */
export function clockOffset(files: { kind: CardKind; path: string; modified_at: Date | null }[]): number | null {
  const diffs = (kind: CardKind, lag: number) =>
    files
      .filter((f) => f.kind === kind && f.modified_at)
      .map((f) => {
        const n = nameClock(basename(f.path));
        return n ? (n.getTime() - f.modified_at!.getTime()) / 60_000 + lag : null;
      })
      .filter((d): d is number => d !== null)
      .sort((a, b) => a - b);
  const d = diffs("recording_thumb", 0).length ? diffs("recording_thumb", 0) : diffs("recording", 2.5);
  if (!d.length) return null;
  const median = d[Math.floor(d.length / 2)];
  return Math.round(median / 15) * 15;
}

export interface PrintFileMeta {
  plate: number | null;
  /** The slicer's estimate, in seconds, and the weight in grams. */
  predictionS: number | null;
  weightG: number | null;
  firstLayerS: number | null;
  printerModelId: string | null;
  printerModel: string | null;
  nozzle: string | null;
  supportUsed: boolean | null;
  slicer: string | null;
  filaments: { id: number; type: string | null; colour: string | null; grams: number; metres: number; trayInfo: string | null; costPerKg: number | null; profile: string | null }[];
  objects: string[];
  warnings: string[];
  settings: {
    layerHeight: number | null;
    printProfile: string | null;
    printerProfile: string | null;
    infill: string | null;
    infillPattern: string | null;
    walls: number | null;
    supports: boolean | null;
    supportType: string | null;
    bedType: string | null;
  };
  model: { title: string | null; designer: string | null; designModelId: string | null; application: string | null; created: string | null };
  gcode: { layers: number | null; totalS: number | null; maxZ: number | null };
  cost: number | null;
  thumbnail: boolean;
}

const attr = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`).exec(tag)?.[1] ?? null;
const n = (v: string | null | undefined) => (v === null || v === undefined || v.trim() === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const unXml = (s: string | null) => (s === null ? null : s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&"));

/** "1h 32m 38s" / "2d 3h 4m 5s" → seconds. */
export function hms(s: string): number | null {
  let total = 0;
  let any = false;
  for (const m of s.matchAll(/(\d+)\s*([dhms])/g)) {
    any = true;
    total += Number(m[1]) * { d: 86400, h: 3600, m: 60, s: 1 }[m[2] as "d" | "h" | "m" | "s"];
  }
  return any ? total : null;
}

/** Read what a sliced print file says about itself: Bambu Studio's slice_info, project settings, model metadata, G-code header. */
export function parseSliceInfo(sliceInfo: string, settings: Record<string, unknown> | null, model: string | null, gcodeHead: string | null, plateJson: Record<string, unknown> | null): PrintFileMeta {
  const plate = /<plate>([\s\S]*?)<\/plate>/.exec(sliceInfo)?.[1] ?? "";
  const meta = (key: string) => unXml(new RegExp(`<metadata key="${key}" value="([^"]*)"`).exec(plate)?.[1] ?? null);
  const arr = (k: string) => (Array.isArray(settings?.[k]) ? (settings![k] as unknown[]).map(String) : typeof settings?.[k] === "string" ? [String(settings![k])] : []);
  const one = (k: string) => (typeof settings?.[k] === "string" ? String(settings![k]) : Array.isArray(settings?.[k]) ? String((settings![k] as unknown[])[0] ?? "") || null : null);
  const costs = arr("filament_cost").map((c) => n(c));
  const profiles = arr("filament_settings_id");
  const filaments = [...plate.matchAll(/<filament\b[^>]*\/?>/g)].map((m) => {
    const id = n(attr(m[0], "id")) ?? 0;
    return {
      id,
      type: attr(m[0], "type"),
      colour: attr(m[0], "color"),
      grams: n(attr(m[0], "used_g")) ?? 0,
      metres: n(attr(m[0], "used_m")) ?? 0,
      trayInfo: attr(m[0], "tray_info_idx"),
      costPerKg: costs[id - 1] ?? null,
      profile: profiles[id - 1] ?? null,
    };
  });
  const cost = filaments.length && filaments.every((f) => f.costPerKg !== null) ? Math.round(filaments.reduce((a, f) => a + (f.grams / 1000) * f.costPerKg!, 0) * 100) / 100 : null;
  const md = (name: string) => unXml(model ? (new RegExp(`<metadata name="${name}">([^<]*)</metadata>`).exec(model)?.[1] ?? null) : null) || null;
  const head = gcodeHead ?? "";
  const total = /total estimated time:\s*([^;\n]+)/.exec(head)?.[1];
  const support = meta("support_used");
  const enableSupport = one("enable_support");
  return {
    plate: n(meta("index")),
    predictionS: n(meta("prediction")),
    weightG: n(meta("weight")),
    firstLayerS: n(meta("first_layer_time")) === null ? null : Math.round(n(meta("first_layer_time"))!),
    printerModelId: meta("printer_model_id") || null,
    printerModel: one("printer_model"),
    nozzle: meta("nozzle_diameters") || null,
    supportUsed: support === null ? null : support === "true",
    slicer: /X-BBL-Client-Version" value="([^"]+)"/.exec(sliceInfo)?.[1] ?? null,
    filaments,
    objects: [...plate.matchAll(/<object\b[^>]*\/?>/g)].map((m) => unXml(attr(m[0], "name")) ?? "").filter(Boolean),
    warnings: [...plate.matchAll(/<warning\b[^>]*\/?>/g)].map((m) => attr(m[0], "msg") ?? "").filter(Boolean),
    settings: {
      layerHeight: n(one("layer_height")),
      printProfile: one("print_settings_id"),
      printerProfile: one("printer_settings_id"),
      infill: one("sparse_infill_density"),
      infillPattern: one("sparse_infill_pattern"),
      walls: n(one("wall_loops")),
      supports: enableSupport === null ? null : enableSupport === "1" || enableSupport === "true",
      supportType: one("support_type"),
      bedType: (typeof plateJson?.bed_type === "string" ? plateJson.bed_type : null) ?? one("curr_bed_type"),
    },
    model: { title: md("Title"), designer: md("Designer"), designModelId: md("DesignModelId"), application: md("Application"), created: md("CreationDate") },
    gcode: { layers: n(/total layer number:\s*(\d+)/.exec(head)?.[1]), totalS: total ? hms(total) : null, maxZ: n(/max_z_height:\s*([\d.]+)/.exec(head)?.[1]) },
    cost,
    thumbnail: false,
  };
}

/** Read a copied print file. `thumbTo` gets the plate's picture when there is one. */
export async function readPrintFile(path: string, thumbTo?: string): Promise<PrintFileMeta> {
  const z = openZip(path);
  try {
    const sliceInfo = await z.text("Metadata/slice_info.config");
    if (!sliceInfo || !sliceInfo.includes("<plate>")) throw new Error("not a sliced print file (no plate in slice_info)");
    const idx = /<metadata key="index" value="(\d+)"/.exec(sliceInfo)?.[1] ?? "1";
    let settings: Record<string, unknown> | null = null;
    try {
      settings = JSON.parse((await z.text("Metadata/project_settings.config")) ?? "null");
    } catch {
      /* older files */
    }
    let plateJson: Record<string, unknown> | null = null;
    try {
      plateJson = JSON.parse((await z.text(`Metadata/plate_${idx}.json`)) ?? "null");
    } catch {
      /* none */
    }
    // The model file of a sliced 3MF holds only metadata; still, read just its head.
    let model = "";
    for await (const c of z.chunks("3D/3dmodel.model")) {
      model += c;
      if (model.length > 16_000) break;
    }
    let head = "";
    for await (const c of z.chunks(`Metadata/plate_${idx}.gcode`)) {
      head += c;
      if (head.length > 4_000) break;
    }
    const meta = parseSliceInfo(sliceInfo, settings, model, head.slice(0, 4_000), plateJson);
    if (thumbTo && z.bytes) {
      const png = (await z.bytes(`Metadata/plate_${idx}.png`)) ?? (await z.bytes(`Metadata/plate_${idx}_small.png`));
      if (png) {
        mkdirSync(dirname(thumbTo), { recursive: true });
        writeFileSync(thumbTo, png);
        meta.thumbnail = true;
      }
    }
    return meta;
  } finally {
    z.close();
  }
}

/** Where a printer's card copy lives. */
export const historyDir = (dataDir: string, printerId: number) => join(dataDir, "printer-history", String(printerId));
const safeRel = (p: string) => p.replace(/^\/+/, "").split("/").filter((s) => s && s !== "..").join("/");
export const copyPath = (dataDir: string, printerId: number, path: string) => join(historyDir(dataDir, printerId), "card", safeRel(path));
export const thumbPath = (dataDir: string, printerId: number, fileId: number) => join(historyDir(dataDir, printerId), "thumbs", `${fileId}.png`);

interface CardRow {
  id: number;
  path: string;
  kind: CardKind;
  bytes: number;
  modified_at: Date | null;
  archived: string | null;
  meta: PrintFileMeta | null;
}

/** List the whole card (folders two deep), with each file's time from the printer where the listing lacks it. */
async function listCard(c: Client, known: Map<string, { bytes: number; modified: Date | null }>): Promise<{ path: string; bytes: number; modified: Date | null }[]> {
  const out: { path: string; bytes: number; modified: Date | null }[] = [];
  const walk = async (dir: string, depth: number) => {
    let list: FileInfo[];
    try {
      list = await c.list(dir);
    } catch {
      return;
    }
    for (const f of list) {
      const path = `${dir === "/" ? "" : dir}/${f.name}`;
      if (f.isDirectory) {
        if (depth > 0 && f.name !== "certificate" && !f.name.startsWith(".")) await walk(path, depth - 1);
        continue;
      }
      if (!f.isFile) continue;
      const prev = known.get(path);
      // The listing's own times are to the minute at best (to the day for old files): ask the printer for the second,
      // once per file (again only if its size changed).
      let modified = prev && prev.bytes === f.size ? prev.modified : null;
      if (!modified) modified = await c.lastMod(path).catch(() => f.modifiedAt ?? null);
      out.push({ path, bytes: f.size, modified: modified && !Number.isNaN(modified.getTime()) ? modified : null });
    }
  };
  await walk("/", 2);
  return out;
}

export interface CardSyncReport {
  printerId: number;
  files: number;
  added: number;
  gone: number;
  copied: number;
  copiedBytes: number;
  read: number;
  errors: string[];
  clockOffsetMin: number | null;
  jobs: ReconcileReport;
  /** Files still to copy, and their size. */
  pending: { files: number; bytes: number };
}

/** Which card files are kept: print files, timelapses and their thumbnails. Camera recordings are listed only. */
const KEEP: CardKind[] = ["print", "timelapse_thumb", "timelapse"];

/**
 * Sync one printer's card: list it, copy what's new (up to `budgetBytes` this time; one file per FTPS session, so a
 * send to the printer can go between them), read new print files, and rebuild jobs.
 */
export async function syncCard(sql: Sql, secretKey: string, dataDir: string, printerId: number, opts: { budgetBytes?: number; log?: (s: string) => void } = {}): Promise<CardSyncReport> {
  const log = opts.log ?? (() => {});
  const report: CardSyncReport = { printerId, files: 0, added: 0, gone: 0, copied: 0, copiedBytes: 0, read: 0, errors: [], clockOffsetMin: null, jobs: emptyReconcile(), pending: { files: 0, bytes: 0 } };
  const known = new Map(
    (await sql<{ path: string; bytes: number; modified_at: Date | null }[]>`select path, bytes, modified_at from printer_files where printer_id = ${printerId} and gone_at is null`).map((r) => [
      r.path,
      { bytes: Number(r.bytes), modified: r.modified_at },
    ]),
  );
  const listed = await withPrinterFtp(sql, secretKey, printerId, (c) => listCard(c, known), 10 * 60_000);
  report.files = listed.length;
  const seen = new Set<string>();
  for (const f of listed) {
    seen.add(f.path);
    const kind = cardKind(f.path);
    const [row] = await sql<{ inserted: boolean }[]>`
      insert into printer_files (printer_id, path, kind, bytes, modified_at)
      values (${printerId}, ${f.path}, ${kind}, ${f.bytes}, ${f.modified})
      on conflict (printer_id, path) do update set
        bytes = excluded.bytes, modified_at = coalesce(excluded.modified_at, printer_files.modified_at), last_seen = now(), gone_at = null,
        -- A file replaced on the card (same name, new contents) is copied and read again.
        archived = case when printer_files.bytes <> excluded.bytes then null else printer_files.archived end,
        meta = case when printer_files.bytes <> excluded.bytes then null else printer_files.meta end
      returning (xmax = 0) as inserted`;
    if (row?.inserted) report.added++;
  }
  if (listed.length) {
    const gone = await sql`update printer_files set gone_at = now() where printer_id = ${printerId} and gone_at is null and not (path = any(${[...seen]}::text[])) returning id`;
    report.gone = gone.length;
  }

  // The printer's clock, from its recordings.
  const all = await sql<CardRow[]>`select id, path, kind, bytes, modified_at, archived, meta from printer_files where printer_id = ${printerId}`;
  const offset = clockOffset(all);
  const [pr] = await sql<{ clock_offset_min: number | null }[]>`select clock_offset_min from printers where id = ${printerId}`;
  report.clockOffsetMin = offset ?? pr?.clock_offset_min ?? null;
  if (offset !== null && offset !== pr?.clock_offset_min) await sql`update printers set clock_offset_min = ${offset} where id = ${printerId}`;
  const off = (report.clockOffsetMin ?? 0) * 60_000;
  for (const f of all) {
    const nc = nameClock(basename(f.path));
    if (nc) await sql`update printer_files set named_at = ${new Date(nc.getTime() - off)} where id = ${f.id} and named_at is distinct from ${new Date(nc.getTime() - off)}`;
  }

  // Copy: print files first (they carry the most), then thumbnails, then timelapses, newest first.
  const toCopy = all
    .filter((f) => KEEP.includes(f.kind) && !f.archived && seen.has(f.path))
    .sort((a, b) => KEEP.indexOf(a.kind) - KEEP.indexOf(b.kind) || (b.modified_at?.getTime() ?? 0) - (a.modified_at?.getTime() ?? 0));
  let budget = opts.budgetBytes ?? 250 * 1024 * 1024;
  for (const f of toCopy) {
    if (Number(f.bytes) > budget && report.copied > 0) {
      report.pending.files++;
      report.pending.bytes += Number(f.bytes);
      continue;
    }
    const dest = copyPath(dataDir, printerId, f.path);
    const part = `${dest}.part`;
    try {
      mkdirSync(dirname(dest), { recursive: true });
      await withPrinterFtp(
        sql,
        secretKey,
        printerId,
        async (c) => {
          const ws = createWriteStream(part);
          await c.downloadTo(ws, f.path);
        },
        30 * 60_000,
        120_000,
      );
      if (statSync(part).size !== Number(f.bytes)) throw new Error(`copied ${statSync(part).size} of ${f.bytes} bytes`);
      renameSync(part, dest);
      budget -= Number(f.bytes);
      report.copied++;
      report.copiedBytes += Number(f.bytes);
      await sql`update printer_files set archived = ${dest.slice(dataDir.length).replace(/^\/+/, "")}, archived_at = now(), error = null where id = ${f.id}`;
      f.archived = dest;
      log(`[card] printer ${printerId}: copied ${f.path} (${f.bytes} bytes)`);
    } catch (e) {
      const m = (e as Error).message;
      report.errors.push(`${f.path}: ${m}`);
      await sql`update printer_files set error = ${m} where id = ${f.id}`;
      // A printer that stops answering won't answer the next file either.
      if (/didn't answer|couldn't reach|stopped answering/.test(m)) break;
    }
  }

  // Read print files that are copied but not read.
  report.read = await readPending(sql, dataDir, printerId, report.errors);
  report.jobs = await reconcileJobs(sql, printerId);
  return report;
}

/** Read every copied print file that hasn't been read. */
export async function readPending(sql: Sql, dataDir: string, printerId: number, errors: string[] = []) {
  const rows = await sql<{ id: number; path: string; archived: string }[]>`
    select id, path, archived from printer_files where printer_id = ${printerId} and kind = 'print' and archived is not null and meta is null and error is null`;
  let read = 0;
  for (const r of rows) {
    const file = join(dataDir, r.archived);
    if (!existsSync(file)) continue;
    try {
      const meta = await readPrintFile(file, thumbPath(dataDir, printerId, r.id));
      await sql`update printer_files set meta = ${sql.json(meta as never)} where id = ${r.id}`;
      read++;
    } catch (e) {
      errors.push(`${r.path}: ${(e as Error).message}`);
      await sql`update printer_files set error = ${(e as Error).message} where id = ${r.id}`;
    }
  }
  return read;
}

export interface ReconcileReport {
  linkedFiles: number;
  linkedTimelapses: number;
  fromTimelapses: number;
  fromCard: number;
  linkedPlates: number;
}
const emptyReconcile = (): ReconcileReport => ({ linkedFiles: 0, linkedTimelapses: 0, fromTimelapses: 0, fromCard: 0, linkedPlates: 0 });

/** A print file's name as a job name: "a_a.gcode.3mf" → "a". */
export const printStem = (path: string) => jobName(basename(path).replace(/\.gcode\.3mf$|\.3mf$|\.gcode$/i, "")) ?? basename(path);

const estimates = (m: PrintFileMeta | null) => ({
  est_seconds: m?.predictionS ?? m?.gcode.totalS ?? null,
  est_grams: m?.weightG ?? null,
  filaments: m ? m.filaments.map((f) => ({ type: f.type, colour: f.colour, grams: f.grams, metres: f.metres, profile: f.profile })) : null,
  cost: m?.cost ?? null,
});

/**
 * Rebuild the printer's job history from its card (PARSEC-T-20.4), safely re-runnable:
 * 1. Jobs the watcher saw get their print file (by name) and its estimates; and their timelapse (by start time).
 * 2. Each timelapse no job has is a print from before: it started at the time in its name and ended when it was
 *    written. Its print file is the one put on the card last before it started.
 * 3. Each print file from before Parsec watched that no job has was printed at least once, around when it was put
 *    on the card (its end is the slicer's estimate).
 * Jobs named like Parsec's plate files are tied to their plate.
 */
export async function reconcileJobs(sql: Sql, printerId: number): Promise<ReconcileReport> {
  const r = emptyReconcile();
  const files = await sql<CardRow[]>`select id, path, kind, bytes, modified_at, archived, meta, named_at from printer_files where printer_id = ${printerId} and kind in ('print', 'timelapse')`;
  const prints = files.filter((f) => f.kind === "print").map((f) => ({ ...f, stem: printStem(f.path) }));
  const timelapses = files.filter((f) => f.kind === "timelapse") as (CardRow & { named_at: Date | null })[];
  type Job = { id: number; name: string; source: string; started_at: Date; ended_at: Date | null; file_id: number | null; timelapse_id: number | null; plate_id: number | null; est_seconds: number | null };
  const jobs = async () => sql<Job[]>`select id, name, source, started_at, ended_at, file_id, timelapse_id, plate_id, est_seconds from printer_jobs where printer_id = ${printerId} order by started_at`;

  // 1. Watcher jobs: print file and estimates.
  for (const j of await jobs()) {
    if (j.file_id && j.est_seconds !== null) continue;
    const own = j.file_id ? prints.find((p) => p.id === j.file_id) : undefined;
    const match = own ?? prints
      .filter((p) => p.stem === j.name || jobName(p.stem) === j.name)
      .filter((p) => !p.modified_at || p.modified_at.getTime() <= j.started_at.getTime() + 10 * 60_000)
      .sort((a, b) => (b.modified_at?.getTime() ?? 0) - (a.modified_at?.getTime() ?? 0))[0];
    if (!match) continue;
    const e = estimates(match.meta);
    // A rebuilt job made before its file was read has no end: the slicer's estimate gives one now.
    await sql`update printer_jobs set file_id = ${match.id}, est_seconds = coalesce(est_seconds, ${e.est_seconds}), est_grams = coalesce(est_grams, ${e.est_grams}),
        filaments = coalesce(filaments, ${e.filaments ? sql.json(e.filaments as never) : null}), cost = coalesce(cost, ${e.cost}),
        ended_at = case when ended_at is null and source <> 'watcher' and ${e.est_seconds}::int is not null then started_at + make_interval(secs => ${e.est_seconds}::int) else ended_at end
      where id = ${j.id}`;
    if (!j.file_id) r.linkedFiles++;
  }

  // 2. Timelapses.
  for (const t of timelapses) {
    if (!t.named_at) continue;
    const js = await jobs();
    if (js.some((j) => j.timelapse_id === t.id)) continue;
    const near = js.filter((j) => !j.timelapse_id && Math.abs(j.started_at.getTime() - t.named_at!.getTime()) < 20 * 60_000).sort((a, b) => Math.abs(a.started_at.getTime() - t.named_at!.getTime()) - Math.abs(b.started_at.getTime() - t.named_at!.getTime()))[0];
    if (near) {
      await sql`update printer_jobs set timelapse_id = ${t.id} where id = ${near.id}`;
      r.linkedTimelapses++;
      continue;
    }
    // The print file put on the card last before it started (within 12 hours).
    const file = prints
      .filter((p) => p.modified_at && p.modified_at.getTime() <= t.named_at!.getTime() + 10 * 60_000 && p.modified_at.getTime() >= t.named_at!.getTime() - 12 * 3600_000)
      .sort((a, b) => b.modified_at!.getTime() - a.modified_at!.getTime())[0];
    const e = estimates(file?.meta ?? null);
    const end = t.modified_at && t.modified_at > t.named_at && t.modified_at.getTime() - t.named_at.getTime() < 7 * 86400_000 ? t.modified_at : e.est_seconds ? new Date(t.named_at.getTime() + e.est_seconds * 1000) : null;
    await sql`insert into printer_jobs (printer_id, name, source, started_at, ended_at, ended_inferred, result, file_id, timelapse_id, est_seconds, est_grams, filaments, cost, summary)
      values (${printerId}, ${file?.stem ?? `Print on ${t.named_at.toISOString().slice(0, 10)}`}, 'timelapse', ${t.named_at}, ${end}, true, 'unknown', ${file?.id ?? null}, ${t.id},
        ${e.est_seconds}, ${e.est_grams}, ${e.filaments ? sql.json(e.filaments as never) : null}, ${e.cost}, '{}')`;
    r.fromTimelapses++;
  }

  // 3. Print files from before watching that no job has.
  const js = await jobs();
  const firstWatched = js.filter((j) => j.source === "watcher").map((j) => j.started_at.getTime())[0] ?? Date.now();
  const used = new Set(js.map((j) => j.file_id).filter(Boolean));
  for (const p of prints) {
    if (used.has(p.id) || !p.modified_at || p.modified_at.getTime() >= firstWatched) continue;
    const e = estimates(p.meta);
    await sql`insert into printer_jobs (printer_id, name, source, started_at, ended_at, ended_inferred, result, file_id, est_seconds, est_grams, filaments, cost, summary)
      values (${printerId}, ${p.stem}, 'card', ${p.modified_at}, ${e.est_seconds ? new Date(p.modified_at.getTime() + e.est_seconds * 1000) : null}, true, 'unknown', ${p.id},
        ${e.est_seconds}, ${e.est_grams}, ${e.filaments ? sql.json(e.filaments as never) : null}, ${e.cost}, '{}')`;
    r.fromCard++;
  }

  // Plates, by name, for any job that hasn't one.
  for (const j of await jobs()) {
    if (j.plate_id) continue;
    const plate = await plateForJob(sql, printerId, j.name);
    if (plate) {
      await sql`update printer_jobs set plate_id = ${plate.id} where id = ${j.id}`;
      r.linkedPlates++;
    }
  }
  return r;
}

/** The card syncer: every printer with live status, every so often, and soon after each job ends. */
let ctx: { sql: Sql; secretKey: string; dataDir: string; log: (s: string) => void } | null = null;
const running = new Map<number, Promise<CardSyncReport | null>>();
const soon = new Map<number, ReturnType<typeof setTimeout>>();
export const lastSync = new Map<number, { at: Date; report: CardSyncReport | null; error: string | null }>();

export function syncPrinterCard(printerId: number, budgetBytes?: number): Promise<CardSyncReport | null> {
  if (!ctx) return Promise.resolve(null);
  const busy = running.get(printerId);
  if (busy) return busy;
  const { sql, secretKey, dataDir, log } = ctx;
  const p = syncCard(sql, secretKey, dataDir, printerId, { budgetBytes, log })
    .then((report) => {
      lastSync.set(printerId, { at: new Date(), report, error: null });
      if (report.added || report.copied || report.gone || report.errors.length)
        log(`[card] printer ${printerId}: ${report.files} files (${report.added} new, ${report.gone} gone), copied ${report.copied}, read ${report.read}, jobs +${report.jobs.fromTimelapses + report.jobs.fromCard}${report.errors.length ? `, ${report.errors.length} errors` : ""}`);
      return report;
    })
    .catch((e) => {
      lastSync.set(printerId, { at: new Date(), report: null, error: (e as Error).message });
      return null;
    })
    .finally(() => running.delete(printerId));
  running.set(printerId, p);
  return p;
}

/** After a job ends: its print file and timelapse are on the card now. */
export function syncCardSoon(printerId: number, delayMs = 90_000) {
  if (!ctx) return;
  clearTimeout(soon.get(printerId));
  soon.set(
    printerId,
    setTimeout(() => {
      soon.delete(printerId);
      void syncPrinterCard(printerId);
    }, delayMs),
  );
}

export function startCardSync(sql: Sql, secretKey: string, dataDir: string, opts: { everyMs?: number; log?: (s: string) => void } = {}) {
  ctx = { sql, secretKey, dataDir, log: opts.log ?? console.log };
  const tick = async () => {
    const printers = await sql<{ printer_id: number }[]>`
      select l.printer_id from printer_lan l join printer_status s on s.printer_id = l.printer_id
      where l.enabled and s.connected and coalesce((s.report->>'sdcard')::boolean, true)`.catch(() => []);
    for (const p of printers) await syncPrinterCard(p.printer_id);
  };
  // A minute after starting, then every 20 minutes.
  const first = setTimeout(() => void tick(), 60_000);
  const timer = setInterval(() => void tick(), opts.everyMs ?? 20 * 60_000);
  return {
    stop() {
      clearTimeout(first);
      clearInterval(timer);
      for (const t of soon.values()) clearTimeout(t);
      ctx = null;
    },
  };
}
