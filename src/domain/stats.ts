import type { Sql } from "../db/index.ts";
import type { JobDetail, JobEnergy, JobSummary, PrinterSeries, StatsCheck, StatsJob, StatsPrinter, StatsResponse } from "../shared/stats.ts";
import { DEFAULT_POWER_RATE, roughEnergy } from "./power.ts";
import { lastSync } from "./printerArchive.ts";
import type { RawArchive } from "./history.ts";
import { paces } from "./pace.ts";
import { reachablePrinters } from "./sharing.ts";
import { cleanedFor } from "./upkeep.ts";
import { familyPrefix, printErrorIssue } from "./telemetry.ts";
import { BRAND } from "../brand.ts";
import { hours, plateNo } from "../shared/format.ts";

/**
 * The Stats page (PARSEC-P-20): every job on the printers you can see (watched live, rebuilt from their cards), Parsec's
 * own plates and spools, the printers' counters and errors, and checks of the two against each other.
 */

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/** Jobs on the printers this person can see; project names only where they can see the project (PARSEC-P-19). */
async function jobsFor(sql: Sql, userId: string, opts: { printerIds?: number[]; jobId?: number } = {}): Promise<StatsJob[]> {
  const see = sql`(pr.owner_id = ${userId} or pj.public or exists (select 1 from project_access m where m.project_id = pj.id and m.user_id = ${userId}))`;
  const rows = await sql<Record<string, unknown>[]>`
    select j.*, pr.model, coalesce(l.serial, pc.serial) as serial,
      pf.meta->>'thumbnail' = 'true' as thumb,
      pl.id as pl_id, pl.seq as pl_seq, pl.status as pl_status, pl.seconds as pl_seconds, pl.grams as pl_grams, pl.pieces as pl_pieces,
      pl.started_at as pl_started, pl.done_at as pl_done, f.name as pl_filament, f.hex as pl_hex,
      case when ${see} then pj.slug else '' end as pj_slug,
      case when pj.id is null or ${see} then pj.name else 'Someone else''s project' end as pj_name,
      (select sum(c.grams) from spool_charges c where c.plate_id = pl.id and c.job_id is null) as pl_charged
    from printer_jobs j join printers pr on pr.id = j.printer_id left join printer_lan l on l.printer_id = pr.id left join printer_cloud pc on pc.printer_id = pr.id
      left join printer_files pf on pf.id = j.file_id
      left join plates pl on pl.id = j.plate_id left join projects pj on pj.id = pl.project_id left join filaments f on f.code = pl.filament_code
    where pr.id in ${reachablePrinters(sql, userId)}
      ${opts.printerIds?.length ? sql`and j.printer_id = any(${opts.printerIds}::int[])` : sql``}
      ${opts.jobId ? sql`and j.id = ${opts.jobId}` : sql``}
    order by j.started_at desc`;
  return rows.map((r) => {
    const pe = r.print_error ? printErrorIssue(Number(r.print_error), familyPrefix(String(r.model), (r.serial as string) ?? null)) : null;
    return {
      id: Number(r.id),
      printerId: Number(r.printer_id),
      name: String(r.name),
      source: r.source as StatsJob["source"],
      startedAt: iso(r.started_at as Date)!,
      endedAt: iso(r.ended_at as Date | null),
      endedInferred: !!r.ended_inferred,
      runningAt: iso(r.running_at as Date | null),
      result: (r.result as StatsJob["result"]) ?? null,
      printError: pe ? `${pe.code}${pe.text ? `: ${pe.text}` : ""}` : null,
      layers: (r.layers as number) ?? null,
      lastLayer: (r.last_layer as number) ?? null,
      lastPercent: (r.last_percent as number) ?? null,
      firstRemainingMin: (r.first_remaining_min as number) ?? null,
      estSeconds: (r.est_seconds as number) ?? null,
      estGrams: (r.est_grams as number) ?? null,
      filaments: (r.filaments as StatsJob["filaments"]) ?? null,
      cost: (r.cost as number) ?? null,
      energy: energyOf(r),
      fileId: r.file_id ? Number(r.file_id) : null,
      thumb: !!r.thumb,
      timelapseId: r.timelapse_id ? Number(r.timelapse_id) : null,
      plate: r.pl_id
        ? {
            id: Number(r.pl_id),
            seq: Number(r.pl_seq),
            slug: String(r.pj_slug ?? ""),
            project: String(r.pj_name ?? ""),
            status: String(r.pl_status),
            planSeconds: Number(r.pl_seconds),
            planGrams: Number(r.pl_grams),
            filament: (r.pl_filament as string) ?? null,
            hex: (r.pl_hex as string) ?? null,
            pieces: Number(r.pl_pieces),
            startedAt: iso(r.pl_started as Date | null),
            doneAt: iso(r.pl_done as Date | null),
            charged: r.pl_charged === null ? null : Number(r.pl_charged),
          }
        : null,
      summary: (r.summary as StatsJob["summary"]) ?? {},
    };
  });
}

/** From the job's readings when it has them, else its length × its material's usual draw. */
function energyOf(r: Record<string, unknown>): JobEnergy | null {
  const measured = (r.summary as Partial<JobSummary> | null)?.energy;
  if (measured) return measured;
  const s = r.ended_at ? ((r.ended_at as Date).getTime() - (r.started_at as Date).getTime()) / 1000 : ((r.est_seconds as number) ?? null);
  const material = (r.filaments as { type: string | null }[] | null)?.find((f) => f.type)?.type ?? null;
  return roughEnergy(s, String(r.model), material);
}

/** What electricity costs this person, $/kWh (Settings → Costs), or the US average until they say. */
export async function powerRate(sql: Sql, userId: string) {
  const [r] = await sql<{ power_rate: number | null }[]>`select power_rate from users where id = ${userId}`;
  return r?.power_rate != null ? { rate: Number(r.power_rate), set: true } : { rate: DEFAULT_POWER_RATE, set: false };
}

const dur = (j: StatsJob) => (j.endedAt ? (Date.parse(j.endedAt) - Date.parse(j.startedAt)) / 1000 : null);
const hrs = (s: number) => hours(s / 3600);
const pct = (a: number, b: number) => `${Math.round(((a - b) / b) * 100)}%`;

/**
 * Parsec's records against the printers' (PARSEC-T-20.5). Each check says what doesn't line up, plainly; most are
 * worth a look rather than wrong. Watched-era checks only count from when the watcher first saw that printer.
 */
/** A gap in words: "40 min", "3.5 h", "31 days". */
export const span = (ms: number) => hours(ms / 3600_000);
const utc = (iso: string) => `${new Date(iso).toISOString().slice(0, 16).replace("T", " ")} UTC`;

export function buildChecks(input: {
  jobs: StatsJob[];
  plates: StatsResponse["plates"];
  printers: StatsPrinter[];
  counters: StatsResponse["counters"];
  unmatchedFiles: { printerId: number; path: string; at: string }[];
  now?: number;
}): StatsCheck[] {
  const out: StatsCheck[] = [];
  const now = input.now ?? Date.now();
  const watchedSince = new Map(input.printers.map((p) => [p.id, p.watchedSince ? Date.parse(p.watchedSince) : null]));
  const name = (id: number) => input.printers.find((p) => p.id === id)?.name ?? `printer ${id}`;
  const plateHref = (slug: string, id: number) => (slug ? `/p/${slug}/plates/${id}` : null);
  const byPlate = new Map<number, StatsJob[]>();
  for (const j of input.jobs) if (j.plate) byPlate.set(j.plate.id, [...(byPlate.get(j.plate.id) ?? []), j]);

  // Plates checked off while the printer was watched, with no job that finished them.
  for (const p of input.plates) {
    const since = watchedSince.get(p.printerId);
    if (!since || Date.parse(p.doneAt) < since) continue;
    const jobs = byPlate.get(p.id) ?? [];
    if (!jobs.some((j) => j.result === "finished"))
      out.push({
        kind: "done-without-job",
        severity: "warn",
        title: `${p.project} ${plateNo(p.seq)} marked done, but ${name(p.printerId)} never reported finishing it`,
        detail: jobs.length ? `The printer's jobs for it ended ${jobs.map((j) => j.result ?? "without an end").join(", ")}.` : "No job on the printer matched its file name: printed from another file, on another printer, or checked off by hand.",
        at: p.doneAt,
        printerId: p.printerId,
        jobId: jobs[0]?.id ?? null,
        plateId: p.id,
        href: plateHref(p.slug, p.id),
      });
  }

  for (const j of input.jobs) {
    const d = dur(j);
    const plate = j.plate;
    if (plate && j.result === "finished" && plate.status !== "done" && !(byPlate.get(plate.id) ?? []).some((o) => o.startedAt > j.startedAt))
      out.push({ kind: "finished-not-done", severity: "warn", title: `${name(j.printerId)} finished ${plate.project} ${plateNo(plate.seq)}, but ${BRAND.name} still has it ${plate.status}`, detail: `Job ended ${j.endedAt}.`, at: j.endedAt, printerId: j.printerId, jobId: j.id, plateId: plate.id, href: plateHref(plate.slug, plate.id) });
    if (plate && (j.result === "failed" || j.result === "stopped") && plate.status === "done" && !(byPlate.get(plate.id) ?? []).some((o) => o.result === "finished"))
      out.push({ kind: "failed-but-done", severity: "info", title: `${plate.project} ${plateNo(plate.seq)} is done, but its only job on ${name(j.printerId)} ${j.result}`, detail: `Stopped near the end and kept, or printed again without ${BRAND.name} seeing it.`, at: j.endedAt, printerId: j.printerId, jobId: j.id, plateId: plate.id, href: plateHref(plate.slug, plate.id) });
    if (plate && j.result === "finished" && plate.doneAt && j.endedAt && Math.abs(Date.parse(plate.doneAt) - Date.parse(j.endedAt)) > 45 * 60_000)
      out.push({ kind: "time-mismatch", severity: "info", title: `${plate.project} ${plateNo(plate.seq)}: marked done ${span(Math.abs(Date.parse(plate.doneAt) - Date.parse(j.endedAt)))} ${Date.parse(plate.doneAt) > Date.parse(j.endedAt) ? "after" : "before"} the printer finished`, detail: `Printer finished ${utc(j.endedAt)}; marked done in ${BRAND.name} ${utc(plate.doneAt)}.`, at: j.endedAt, printerId: j.printerId, jobId: j.id, plateId: plate.id, href: plateHref(plate.slug, plate.id) });
    if (plate && j.result === "finished" && d && plate.planSeconds > 0 && (d / plate.planSeconds > 2 || d / plate.planSeconds < 0.5))
      out.push({ kind: "plan-off", severity: "info", title: `${plate.project} ${plateNo(plate.seq)} took ${hrs(d)}; ${BRAND.name} planned ${hrs(plate.planSeconds)}`, detail: `${pct(d, plate.planSeconds)} off the plan.${j.estSeconds ? ` The slicer said ${hrs(j.estSeconds)}.` : ""}`, at: j.endedAt, printerId: j.printerId, jobId: j.id, plateId: plate.id, href: plateHref(plate.slug, plate.id) });
    if (plate && j.estGrams && plate.planGrams > 0 && Math.abs(j.estGrams - plate.planGrams) / plate.planGrams > 0.15)
      out.push({ kind: "grams-off", severity: "info", title: `${plate.project} ${plateNo(plate.seq)}: the print file weighs ${Math.round(j.estGrams)} g; ${BRAND.name} planned ${Math.round(plate.planGrams)} g`, detail: `${pct(j.estGrams, plate.planGrams)} off. Spools were charged ${plate.charged === null ? "nothing" : `${Math.round(plate.charged)} g`}.`, at: j.startedAt, printerId: j.printerId, jobId: j.id, plateId: plate.id, href: plateHref(plate.slug, plate.id) });
    if (plate && plate.status === "done" && plate.charged !== null && j.estGrams && j.result === "finished" && Math.abs(plate.charged - j.estGrams) / j.estGrams > 0.15)
      out.push({ kind: "charge-off", severity: "info", title: `${plate.project} ${plateNo(plate.seq)}: spools were charged ${Math.round(plate.charged)} g for a ${Math.round(j.estGrams)} g print`, detail: `Charges use ${BRAND.name}'s plan; the print file is what the slicer actually made.`, at: j.endedAt, printerId: j.printerId, jobId: j.id, plateId: plate.id, href: plateHref(plate.slug, plate.id) });
    // AMS: the drop in each spool's % during the job, times its weight, against the print file.
    const trays = j.summary.trays;
    if (j.result === "finished" && j.estGrams && j.estGrams > 80 && trays) {
      const used = Object.values(trays).reduce((a, t) => a + (t.start !== null && t.end !== null && t.start > t.end ? t.start - t.end : 0), 0) * 10;
      if (used > 0 && Math.abs(used - j.estGrams) / j.estGrams > 0.35)
        out.push({ kind: "ams-off", severity: "info", title: `${j.name}: the AMS says about ${Math.round(used)} g came off its spools; the print file says ${Math.round(j.estGrams)} g`, detail: "The AMS counts in whole percent of a 1 kg spool (10 g steps), so small prints read rough.", at: j.endedAt, printerId: j.printerId, jobId: j.id, plateId: plate?.id ?? null, href: null });
    }
    const since = watchedSince.get(j.printerId);
    if (j.source === "watcher" && !plate && since && Date.parse(j.startedAt) >= since)
      out.push({ kind: "outside-parsec", severity: "info", title: `${name(j.printerId)} printed “${j.name}”, which isn't a ${BRAND.name} plate`, detail: `${j.result ?? "still running"}${d ? `, ${hrs(d)}` : ""}${j.estGrams ? `, ${Math.round(j.estGrams)} g` : ""}.`, at: j.startedAt, printerId: j.printerId, jobId: j.id, plateId: null, href: null });
    if (j.source === "watcher" && !j.endedAt && now - Date.parse(j.startedAt) > 48 * 3600_000)
      out.push({ kind: "open-job", severity: "warn", title: `“${j.name}” on ${name(j.printerId)} has been open for ${Math.round((now - Date.parse(j.startedAt)) / 86400_000)} days`, detail: "The watcher never saw it end.", at: j.startedAt, printerId: j.printerId, jobId: j.id, plateId: plate?.id ?? null, href: null });
  }

  // The printer's own hour counter against the jobs Parsec saw over the same time.
  for (const p of input.printers) {
    const cs = input.counters.filter((c) => c.printerId === p.id).sort((a, b) => a.at.localeCompare(b.at));
    if (cs.length < 2) continue;
    const from = Date.parse(cs[0].at);
    const to = Date.parse(cs[cs.length - 1].at);
    const counted = cs[cs.length - 1].printHours - cs[0].printHours;
    if (counted <= 0) continue;
    const seen =
      input.jobs
        .filter((j) => j.printerId === p.id && j.source === "watcher")
        .reduce((a, j) => {
          const s = Math.max(from, Date.parse(j.runningAt ?? j.startedAt));
          const e = Math.min(to, j.endedAt ? Date.parse(j.endedAt) : now);
          return a + Math.max(0, e - s);
        }, 0) / 3600_000;
    const off = Math.abs(seen - counted);
    out.push({
      kind: "hour-counter",
      severity: off > Math.max(2, counted * 0.15) ? "warn" : "info",
      title: `${p.name}'s own counter went up ${hours(counted)}; ${BRAND.name}'s jobs account for ${hours(seen)}`,
      detail: off > Math.max(2, counted * 0.15) ? `More than the counter's rounding: jobs ${BRAND.name} didn't see, or time the printer counts differently (heating, calibration).` : "Within the counter's whole-hour rounding.",
      at: cs[cs.length - 1].at,
      printerId: p.id,
      jobId: null,
      plateId: null,
      href: null,
    });
  }

  for (const f of input.unmatchedFiles)
    out.push({ kind: "file-not-printed", severity: "info", title: `${f.path.replace(/^\//, "")} went onto ${name(f.printerId)}'s card but no job used it`, detail: `Sent without printing, or printed while ${BRAND.name} wasn't watching.`, at: f.at, printerId: f.printerId, jobId: null, plateId: null, href: null });

  return out.sort((a, b) => (a.severity === b.severity ? (b.at ?? "").localeCompare(a.at ?? "") : a.severity === "warn" ? -1 : 1));
}

export async function stats(sql: Sql, userId: string, raw?: RawArchive): Promise<StatsResponse> {
  const printerRows = await sql<Record<string, unknown>[]>`
    select p.id, p.name, p.model, p.code, p.clock_offset_min, p.connection, s.connected, s.report, coalesce(l.serial, pc.serial) as serial,
      (select min(started_at) from printer_jobs j where j.printer_id = p.id and j.source = 'watcher') as watched_since
    from printers p left join printer_status s on s.printer_id = p.id left join printer_lan l on l.printer_id = p.id left join printer_cloud pc on pc.printer_id = p.id
    where p.id in ${reachablePrinters(sql, userId)} order by p.id`;
  const ids = printerRows.map((r) => Number(r.id));
  const files = ids.length
    ? await sql<Record<string, unknown>[]>`
      select printer_id, kind, count(*)::int as n, count(*) filter (where gone_at is not null)::int as gone, sum(bytes)::float8 as bytes,
        count(archived)::int as copied, coalesce(sum(bytes) filter (where archived is not null), 0)::float8 as copied_bytes,
        min(named_at) as oldest
      from printer_files where printer_id = any(${ids}::int[]) group by 1, 2`
    : [];
  const counts = ids.length
    ? await sql<{ printer_id: number; samples: number; log: number }[]>`
      select p.id as printer_id, (select count(*)::int from printer_samples s where s.printer_id = p.id) as samples, (select count(*)::int from printer_log g where g.printer_id = p.id) as log
      from printers p where p.id = any(${ids}::int[])`
    : [];
  const printHoursRows = ids.length
    ? await sql<{ printer_id: number; at: Date; h: number }[]>`
      select printer_id, at, coalesce((detail->>'to')::float8, (detail->>'printHours')::float8) as h from printer_log
      where printer_id = any(${ids}::int[]) and kind in ('print_hours', 'connected') and coalesce(detail->>'to', detail->>'printHours') is not null order by at`
    : [];
  const counters = printHoursRows.map((r) => ({ printerId: r.printer_id, at: r.at.toISOString(), printHours: r.h }));

  const cleaned = await cleanedFor(sql, ids);
  const pace = await paces(sql, ids);

  const printers: StatsPrinter[] = printerRows.map((r) => {
    const id = Number(r.id);
    const rep = (r.report ?? {}) as Record<string, unknown>;
    const mine = files.filter((f) => Number(f.printer_id) === id);
    const kept = mine.filter((f) => ["print", "timelapse", "timelapse_thumb"].includes(String(f.kind)));
    const rec = mine.find((f) => f.kind === "recording");
    const tl = mine.find((f) => f.kind === "timelapse");
    const days = raw?.days(id) ?? [];
    const last = lastSync.get(id);
    const ph = (rep.printer as { print_time?: number } | undefined)?.print_time ?? null;
    const lastCounter = counters.filter((c) => c.printerId === id).at(-1);
    const modules = (Array.isArray(rep._modules) ? rep._modules : []) as { name?: string; sw_ver?: string }[];
    const nozzleInfo = ((rep.device as Record<string, unknown> | undefined)?.nozzle as { info?: { diameter?: number; type?: string }[] } | undefined)?.info?.[0];
    return {
      id,
      name: String(r.name),
      model: String(r.model),
      code: String(r.code),
      printHours: typeof ph === "number" ? ph : (lastCounter?.printHours ?? null),
      printHoursAt: lastCounter?.at ?? null,
      firmware: modules.find((m) => m.name === "ota")?.sw_ver ?? null,
      nozzle: nozzleInfo ? `${nozzleInfo.diameter ?? (rep.nozzle_diameter as string) ?? ""} mm ${nozzleInfo.type ?? ""}`.trim() : rep.nozzle_diameter ? `${rep.nozzle_diameter} mm ${rep.nozzle_type ?? ""}`.trim() : null,
      care: Object.fromEntries(((Array.isArray(rep.care) ? rep.care : []) as { id: string; info: string }[]).map((c) => [c.id, String(c.info)])),
      clockOffsetMin: (r.clock_offset_min as number) ?? null,
      connected: !!r.connected,
      watchedSince: iso(r.watched_since as Date | null),
      storage: typeof rep.sdcard === "boolean" ? (rep.sdcard ? "card" : "no card") : null,
      cleaned: cleaned.has(id) ? { at: cleaned.get(id)!.at.toISOString(), hours: cleaned.get(id)!.hours } : null,
      pace: pace.get(id) ?? null,
      archive: {
        files: mine.reduce((a, f) => a + Number(f.n) - Number(f.gone), 0),
        filesGone: mine.reduce((a, f) => a + Number(f.gone), 0),
        copied: kept.reduce((a, f) => a + Number(f.copied), 0),
        copiedBytes: kept.reduce((a, f) => a + Number(f.copied_bytes), 0),
        pending: kept.reduce((a, f) => a + Number(f.n) - Number(f.gone) - Number(f.copied), 0),
        pendingBytes: kept.reduce((a, f) => a + Number(f.bytes) - Number(f.copied_bytes), 0),
        recordings: rec ? Number(rec.n) - Number(rec.gone) : 0,
        recordingBytes: rec ? Number(rec.bytes) : 0,
        rawDays: days.length,
        rawBytes: days.reduce((a, d) => a + d.bytes, 0),
        samples: counts.find((c) => c.printer_id === id)?.samples ?? 0,
        logEntries: counts.find((c) => c.printer_id === id)?.log ?? 0,
        oldestTimelapse: iso(tl?.oldest as Date | null),
        lastSync: last ? { at: last.at.toISOString(), error: last.error, copied: last.report?.copied ?? 0, errors: last.report?.errors.slice(0, 5) ?? [] } : null,
      },
    };
  });

  const jobs = await jobsFor(sql, userId);

  // Plates Parsec marked done on these printers, in projects this person can see.
  const plateRows = ids.length
    ? await sql<Record<string, unknown>[]>`
      select pl.id, pl.seq, pl.printer_id, pl.done_at, pl.started_at, pl.seconds, pl.grams, pl.pieces, pj.name as project, pj.slug, f.name as filament, f.hex,
        (select j.id from printer_jobs j where j.plate_id = pl.id order by j.started_at desc limit 1) as job_id
      from plates pl join projects pj on pj.id = pl.project_id left join filaments f on f.code = pl.filament_code
      where pl.status = 'done' and pl.done_at is not null and pl.printer_id = any(${ids}::int[])
        and exists (select 1 from project_access m where m.project_id = pj.id and m.user_id = ${userId})
      order by pl.done_at`
    : [];
  const plates = plateRows.map((r) => ({
    id: Number(r.id),
    seq: Number(r.seq),
    printerId: Number(r.printer_id),
    doneAt: iso(r.done_at as Date)!,
    startedAt: iso(r.started_at as Date | null),
    seconds: Number(r.seconds),
    grams: Number(r.grams),
    pieces: Number(r.pieces),
    project: String(r.project),
    slug: String(r.slug),
    filament: (r.filament as string) ?? null,
    hex: (r.hex as string) ?? null,
    jobId: r.job_id ? Number(r.job_id) : null,
  }));

  const shelf = (
    await sql<Record<string, unknown>[]>`
      select f.code, f.name, f.hex, f.material,
        coalesce((select sum(c.grams) from spool_charges c where c.code = f.code and c.owner_id = ${userId}), 0)::float8 as charged,
        coalesce((select sum(greatest(0, s.grams - coalesce((select sum(c.grams) from spool_charges c where c.spool_id = s.id and c.at >= s.weighed_at), 0)))
          from spools s where s.code = f.code and s.owner_id = ${userId} and s.status <> 'empty'), 0)::float8 as on_hand,
        (select count(*)::int from spools s where s.code = f.code and s.owner_id = ${userId} and s.status = 'empty') as emptied,
        (select count(*)::int from spools s where s.code = f.code and s.owner_id = ${userId} and s.status = 'open') as open
      from filaments f
      where exists (select 1 from spool_charges c where c.code = f.code and c.owner_id = ${userId}) or exists (select 1 from spools s where s.code = f.code and s.owner_id = ${userId})
      order by 5 desc`
  ).map((r) => ({ code: String(r.code), name: String(r.name), hex: (r.hex as string) ?? null, material: String(r.material), charged: Number(r.charged), onHand: Number(r.on_hand), spoolsEmptied: Number(r.emptied), spoolsOpen: Number(r.open) }));

  const hms = ids.length
    ? (
        await sql<Record<string, unknown>[]>`
        select detail->>'code' as code, max(detail->>'severity') as severity, max(detail->>'text') as text, count(*)::int as n, array_agg(distinct printer_id) as printers, max(at) as last
        from printer_log where kind = 'hms_on' and printer_id = any(${ids}::int[]) group by 1 order by 4 desc`
      ).map((r) => ({ code: String(r.code), severity: String(r.severity ?? ""), text: (r.text as string) ?? null, count: Number(r.n), printers: (r.printers as number[]).map(Number), last: iso(r.last as Date)! }))
    : [];

  const spoolEvents = ids.length
    ? (
        await sql<Record<string, unknown>[]>`
        select printer_id, at, kind, detail from printer_log where printer_id = any(${ids}::int[]) and kind in ('spool_in', 'spool_out', 'spool_swap', 'tray') order by at`
      ).map((r) => {
        const d = r.detail as Record<string, unknown>;
        const sp = (d.to && typeof d.to === "object" ? d.to : d.spool && typeof d.spool === "object" ? d.spool : d) as Record<string, unknown>;
        return { printerId: Number(r.printer_id), at: iso(r.at as Date)!, kind: String(r.kind), slot: (d.slot as string) ?? null, type: (sp.type as string) ?? null, colour: (sp.colour as string) ?? null };
      })
    : [];

  // Print files put on a card after watching began that no job used.
  const unmatched = ids.length
    ? await sql<{ printer_id: number; path: string; modified_at: Date }[]>`
      select f.printer_id, f.path, f.modified_at from printer_files f
      where f.printer_id = any(${ids}::int[]) and f.kind = 'print' and f.modified_at is not null
        and f.modified_at >= (select min(started_at) from printer_jobs j where j.printer_id = f.printer_id and j.source = 'watcher')
        and not exists (select 1 from printer_jobs j where j.file_id = f.id)
        -- A file that only just landed may be about to start.
        and f.modified_at < now() - interval '30 minutes'`
    : [];

  const checks = buildChecks({
    jobs,
    plates,
    printers,
    counters,
    unmatchedFiles: unmatched.map((u) => ({ printerId: u.printer_id, path: u.path, at: u.modified_at.toISOString() })),
  });
  const rate = await powerRate(sql, userId);
  return { printers, jobs, checks, plates, shelf, hms, counters, spoolEvents, powerRate: rate.rate, powerRateSet: rate.set, generatedAt: new Date().toISOString() };
}

export async function jobDetail(sql: Sql, userId: string, jobId: number): Promise<JobDetail | null> {
  const [job] = await jobsFor(sql, userId, { jobId });
  if (!job) return null;
  const end = job.endedAt ? new Date(job.endedAt) : new Date();
  const samples = await sql<Record<string, unknown>[]>`
    select * from printer_samples where printer_id = ${job.printerId} and at >= ${new Date(job.startedAt)} and at <= ${end} order by at`;
  const log = await sql<{ at: Date; kind: string; detail: Record<string, unknown> }[]>`
    select at, kind, detail from printer_log where printer_id = ${job.printerId} and at >= ${new Date(new Date(job.startedAt).getTime() - 60_000)} and at <= ${new Date(end.getTime() + 60_000)} order by at`;
  const [file] = job.fileId ? await sql<{ id: number; path: string; meta: unknown }[]>`select id, path, meta from printer_files where id = ${job.fileId}` : [];
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    job,
    samples: samples.map((s) => ({
      at: (s.at as Date).toISOString(),
      state: (s.state as string) ?? null,
      stage: n(s.stage),
      percent: n(s.percent),
      layer: n(s.layer),
      nozzle: n(s.nozzle),
      nozzleTarget: n(s.nozzle_target),
      bed: n(s.bed),
      bedTarget: n(s.bed_target),
      chamber: n(s.chamber),
      fanPart: n(s.fan_part),
      fanAux: n(s.fan_aux),
      fanChamber: n(s.fan_chamber),
      speed: n(s.speed_level),
      wifi: n(s.wifi_dbm),
      remainingMin: n(s.remaining_min),
      tray: n(s.tray_now),
      ams: (s.ams as JobDetail["samples"][number]["ams"]) ?? [],
    })),
    log: log.map((l) => ({ at: l.at.toISOString(), kind: l.kind, detail: l.detail })),
    file: file ? { id: Number(file.id), path: file.path, meta: file.meta } : null,
  };
}

/** A printer's readings over the last `days`, in buckets sized to keep the chart a few hundred points long. */
export async function printerSeries(sql: Sql, printerId: number, days: number): Promise<PrinterSeries> {
  // Bucket by the readings that exist, not the range asked for: early on there are only a few days of them.
  const [{ first }] = await sql<{ first: Date | null }[]>`select min(at) as first from printer_samples where printer_id = ${printerId} and at >= now() - make_interval(days => ${days})`;
  const have = first ? Math.min(days, (Date.now() - first.getTime()) / 86400_000) : days;
  const bucketMin = have <= 1 ? 5 : have <= 7 ? 30 : have <= 31 ? 120 : 360;
  const rows = await sql<Record<string, unknown>[]>`
    select to_timestamp(floor(extract(epoch from at) / ${bucketMin * 60}) * ${bucketMin * 60}) as b,
      avg(nozzle)::float8 as nozzle, avg(bed)::float8 as bed, avg(chamber)::float8 as chamber, avg(wifi_dbm)::float8 as wifi, min(wifi_dbm)::float8 as wifi_min,
      avg(case when state in ('PREPARE', 'RUNNING', 'PAUSE') then 1 else 0 end)::float8 as printing,
      jsonb_agg(ams order by at desc) filter (where ams is not null and jsonb_array_length(ams) > 0) as ams
    from printer_samples where printer_id = ${printerId} and at >= now() - make_interval(days => ${days}) group by 1 order by 1`;
  return {
    printerId,
    bucketMin,
    points: rows.map((r) => {
      const units = new Map<number, { h: number[]; l: number[]; t: number[] }>();
      for (const snap of ((r.ams as { id: number; humidity: number | null; level: number | null; temp: number | null }[][] | null) ?? []).slice(0, 30))
        for (const u of snap) {
          const e = units.get(u.id) ?? { h: [], l: [], t: [] };
          if (u.humidity !== null) e.h.push(u.humidity);
          if (u.level !== null) e.l.push(u.level);
          if (u.temp !== null) e.t.push(u.temp);
          units.set(u.id, e);
        }
      const avg = (a: number[]) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : null);
      const r1 = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v) * 10) / 10);
      return {
        at: (r.b as Date).toISOString(),
        nozzle: r1(r.nozzle),
        bed: r1(r.bed),
        chamber: r1(r.chamber),
        wifi: r1(r.wifi),
        wifiMin: r1(r.wifi_min),
        printing: Math.round(Number(r.printing) * 100) / 100,
        ams: [...units].map(([id, e]) => ({ id, humidity: avg(e.h), level: avg(e.l), temp: avg(e.t) })),
      };
    }),
  };
}
