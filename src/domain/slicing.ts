import { execFile, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Sql } from "../db/index.ts";
import { partCutters, stlPath } from "./assets.ts";
import { orientationFor } from "./fit.ts";
import { DEFAULT_MATERIAL, type Material, materialName } from "./materials.ts";
import { cannotPrint, ensureTemplate, type ProfileSource, type TemplateRequest } from "./bambuProfiles.ts";
import { printerLibrary } from "./printers.ts";
import { projectById, projectDirs } from "./projects.ts";
import { centreX, fitBed, getSettings, parseSliceKey, projectPrinters, reachOf, sliceKey, towerSpot, type Preset } from "./settings.ts";
import { libraryFilePath } from "./library.ts";
import { fitMesh, fitSize, readStl, readStlIndexed, type Down, type FitScale, type FitZones } from "./stl.ts";
import { write3mf, write3mfFile } from "./threemf.ts";
import type { PartPaint } from "./paint.ts";

/**
 * Slicing on the server (PARSEC-REQ-023, PARSEC-T-6.1). Every part of a generic project gets sliced for each printer
 * model it prints on, in both presets, at the project's scale: one piece per 3MF, written by Parsec's own writer, so
 * the numbers are what Bambu Studio says for that exact file. Jobs queue in Postgres; a worker in the app runs a few
 * at a time against a backend: the slicer service on Nebula (SLICER_URL) or a local Bambu Studio (BAMBU_CLI, the Mac).
 * The v1 build keeps the Mac-sliced seed numbers and is never queued.
 */

export interface SliceResult {
  grams: number;
  seconds: number;
  /** Grams per filament slot, when the plate has more than one filament (PARSEC-T-22.5). */
  each?: number[];
}

export interface SliceBackend extends Partial<ProfileSource> {
  name: string;
  slice(threeMf: Uint8Array): Promise<SliceResult>;
  /** Slice and return the printable 3MF (with Metadata/plate_1.gcode), for sending to a printer (PARSEC-T-17.5). */
  exportPrintable?(threeMf: Uint8Array): Promise<Uint8Array>;
}

export class SliceError extends Error {}

/**
 * Which slicer takes the next job (PARSEC-T-25.5). Hosted runs several single-job slicer containers; slices, exports
 * for sends and templates all claim one the same way, so an export waits its turn instead of starting a second Bambu
 * Studio in a container sized for one. A slicer says how many slots are free (/healthz) and turns a job away with
 * 503 {busy} when it's full; an older slicer that just queues the job is treated as free. Works across processes
 * (the web and the worker) because the claim is the slicer's own.
 */
export class SlicerPool {
  private next = 0;
  constructor(
    readonly urls: string[],
    private opts: { pollMs?: number; fetch?: typeof fetch } = {},
  ) {
    if (!urls.length) throw new Error("no slicer URLs");
  }

  private async free(url: string): Promise<boolean> {
    try {
      const r = await (this.opts.fetch ?? fetch)(new URL("/healthz", url), { signal: AbortSignal.timeout(5000) });
      const b = (await r.json()) as { free?: number };
      return r.ok && (b.free === undefined || b.free > 0);
    } catch {
      return false;
    }
  }

  /**
   * Runs `call` against a slicer with a free slot, waiting for one up to `waitMs`. `call` returns null when the slicer
   * turned the job away as busy (another process got there first), and the claim goes on.
   */
  async claim<T>(call: (url: string) => Promise<T | null>, waitMs = 20 * 60_000, pollMs = this.opts.pollMs ?? 1500): Promise<T> {
    const deadline = Date.now() + waitMs;
    // Each claim starts at the next slicer along, taken before any await, so claims made together spread out.
    const start = this.next++ % this.urls.length;
    for (;;) {
      for (let i = 0; i < this.urls.length; i++) {
        const url = this.urls[(start + i) % this.urls.length];
        if (!(await this.free(url))) continue;
        const out = await call(url);
        if (out !== null) return out;
      }
      if (Date.now() > deadline) throw new SliceError("every slicer stayed busy; try again shortly");
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }
}

/** 503 {busy: true} from a slicer: someone else took its last slot. */
const isBusy = async (res: Response) => res.status === 503 && ((await res.clone().json().catch(() => ({}))) as { busy?: boolean }).busy === true;

/** The slicer service (slicer/server.py): one URL, or several separated by commas (PARSEC-T-25.5). */
export function httpBackend(urls: string, opts: { pollMs?: number; fetch?: typeof fetch } = {}): SliceBackend {
  const pool = new SlicerPool(
    urls
      .split(",")
      .map((u) => u.trim())
      .filter(Boolean),
    opts,
  );
  const f = opts.fetch ?? fetch;
  const url = pool.urls[0];
  return {
    name: pool.urls.join(", "),
    async slice(threeMf) {
      const res = await pool.claim(async (u) => {
        const r = await f(new URL("/slice", u), { method: "POST", body: Buffer.from(threeMf), headers: { "Content-Type": "model/3mf" }, signal: AbortSignal.timeout(20 * 60_000) });
        return (await isBusy(r)) ? null : r;
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; grams?: number; seconds?: number; each?: number[]; error?: string };
      if (!res.ok || !body.ok) throw new SliceError(body.error ?? `slicer said ${res.status}`);
      return saneSlice({ grams: body.grams!, seconds: body.seconds!, ...(body.each && body.each.length > 1 ? { each: body.each } : {}) });
    },
    async catalog() {
      const res = await f(new URL("/catalog", url), { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`slicer catalog: ${res.status}`);
      return (await res.json()) as Awaited<ReturnType<ProfileSource["catalog"]>>;
    },
    async template(req) {
      const res = await pool.claim(async (u) => {
        const r = await f(new URL("/template", u), { method: "POST", body: JSON.stringify(req), headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(5 * 60_000) });
        return (await isBusy(r)) ? null : r;
      }, 5 * 60_000);
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: string };
      if (!res.ok) throw new SliceError(body.error ?? `slicer said ${res.status}`);
      return body;
    },
    async exportPrintable(threeMf) {
      // A send: someone is waiting on it, so it looks for a free slicer more often than background slices do.
      const res = await pool.claim(
        async (u) => {
          const r = await f(new URL("/export", u), { method: "POST", body: Buffer.from(threeMf), headers: { "Content-Type": "model/3mf" }, signal: AbortSignal.timeout(20 * 60_000) });
          return (await isBusy(r)) ? null : r;
        },
        20 * 60_000,
        500,
      );
      if (!res.ok) throw new SliceError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `slicer said ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}

const run = promisify(execFile);
const UNITS: Record<string, number> = { d: 86400, h: 3600, m: 60, s: 1 };

/** Read grams and seconds from a Bambu G-code header: one weight per filament, comma-separated (PARSEC-T-22.5). */
export function parseGcodeHead(head: string): SliceResult | null {
  const g = /total filament weight \[g\] : ([\d.,]+)/.exec(head);
  const t = /model printing time: ([^;\n]+)/.exec(head);
  if (!g || !t) return null;
  const each = g[1].split(",").filter(Boolean).map(Number);
  const grams = Math.round(each.reduce((a, b) => a + b, 0) * 100) / 100;
  return { grams, seconds: [...t[1].matchAll(/(\d+)([dhms])/g)].reduce((a, m) => a + Number(m[1]) * UNITS[m[2]], 0), ...(each.length > 1 ? { each } : {}) };
}

/** The slicer service's own script, run from the command line for the catalogue and templates on a Mac. */
const SLICER_SCRIPT = fileURLToPath(new URL("../../slicer/server.py", import.meta.url));

function runScript(cli: string, args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn("python3", [SLICER_SCRIPT, ...args], { env: { ...process.env, BAMBU_CLI: cli }, timeout: 5 * 60_000 });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(out) : reject(new SliceError(err.trim().split("\n").at(-1) || `exit ${code}`))));
    p.stdin.end(input ?? "");
  });
}

/** A slice no printer could do (over 50 kg or 30 days) is a broken run, not a result: it fails and is retried. */
export function saneSlice(r: SliceResult): SliceResult {
  if (!(r.grams > 0 && r.grams < 50_000 && r.seconds > 0 && r.seconds < 30 * 86_400)) throw new SliceError(`the slicer gave ${Math.round(r.grams)} g and ${Math.round(r.seconds / 3600)} h, which can't be right`);
  return r;
}

/** A local Bambu Studio CLI: the same thing the service does, for development on the Mac. */
export function cliBackend(cli: string): SliceBackend {
  return {
    name: cli,
    async slice(threeMf) {
      const dir = mkdtempSync(join(tmpdir(), "parsec-slice-"));
      try {
        writeFileSync(join(dir, "in.3mf"), threeMf);
        // The CLI exits non-zero on warnings too; whether it wrote G-code decides. It keeps a temporary file in its
        // working directory, so each run gets its own: two at once in one folder once gave 2.7 tonnes of filament.
        await run(cli, ["--slice", "0", "--outputdir", dir, join(dir, "in.3mf")], { cwd: dir, timeout: 15 * 60_000, maxBuffer: 64 << 20 }).catch(() => {});
        const gcode = readdirSync(dir).find((f) => f.endsWith(".gcode"));
        if (!gcode) throw new SliceError("Bambu Studio wrote no G-code");
        const r = parseGcodeHead(readFileSync(join(dir, gcode), "utf8").slice(0, 8000));
        if (!r) throw new SliceError("no weight or time in the G-code header");
        return saneSlice(r);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    async catalog() {
      return JSON.parse(await runScript(cli, ["catalog"])) as Awaited<ReturnType<ProfileSource["catalog"]>>;
    },
    async template(req: TemplateRequest) {
      return JSON.parse(await runScript(cli, ["template"], JSON.stringify(req))) as Record<string, unknown>;
    },
    async exportPrintable(threeMf) {
      const dir = mkdtempSync(join(tmpdir(), "parsec-export-"));
      try {
        writeFileSync(join(dir, "in.3mf"), threeMf);
        // The CLI writes its temporary file in its working directory, so that has to be where the output goes.
        await run(cli, ["--slice", "0", "--outputdir", dir, "--export-3mf", "sliced.3mf", join(dir, "in.3mf")], { cwd: dir, timeout: 15 * 60_000, maxBuffer: 64 << 20 }).catch(() => {});
        if (!existsSync(join(dir, "sliced.3mf"))) throw new SliceError("Bambu Studio didn't write the sliced 3MF");
        return new Uint8Array(readFileSync(join(dir, "sliced.3mf")));
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}

export function backendFromEnv(): SliceBackend | null {
  if (process.env.SLICER_URL) return httpBackend(process.env.SLICER_URL);
  if (process.env.BAMBU_CLI) return cliBackend(process.env.BAMBU_CLI);
  return null;
}

/**
 * Queue every slice a generic project is missing: each part × each model of the project's printers that take it ×
 * both presets, at the project's scale. Returns how many jobs were added. One that failed isn't queued again until
 * the part changes (forgetSlices) or someone retries it: it would fail the same way, and every drained queue re-plans,
 * which queued it again (the Printer Console's step skins did that every few seconds for two days).
 */
/** Where the printer library lives for slicing's checks; the server sets it (main.ts), tests use the default. */
let SEED = "seed";
export const setSliceSeedDir = (dir: string) => void (SEED = dir);
export const sliceSeedDir = () => SEED;

export async function ensureSlices(sql: Sql, projectId: number): Promise<number> {
  const project = await projectById(sql, projectId);
  if (!project || project.kind === "falcon") return 0;
  const s = await getSettings(sql, projectId);
  const printers = await projectPrinters(sql, projectId);
  const parts = await sql<{ elem: string; size_x: number | null; size_y: number | null; size_z: number | null; down: Down; fit_scale: FitScale; fixed_down: boolean; library_file_id: number | null; preset: Preset; tris: number | null; slots: number }[]>`
    select elem, size_x, size_y, size_z, down, fit_scale, fixed_down, library_file_id, coalesce(preset_override, preset_auto) as preset, tris, coalesce(cardinality(palette), 1) as slots from parts where project_id = ${projectId}`;
  const have = new Set(
    (await sql<{ elem: string; model: string; preset: string }[]>`
      select elem, model, preset from part_slices where project_id = ${projectId} and scale = ${s.scale}
      union select elem, model, preset from slice_jobs where project_id = ${projectId} and scale = ${s.scale} and status in ('queued', 'running', 'failed')`).map(
      (r) => `${r.elem}|${r.model}|${r.preset}`,
    ),
  );
  let added = 0;
  for (const p of parts) {
    if (p.size_x === null) continue;
    // Too big for the slicer's memory (a 4M-triangle VAULT module needs ~4.5 GB): its grams and hours are estimated
    // from its volume, calibrated by the project's sliced parts. Its 3MF is still made in full.
    if ((p.tris ?? 0) > SLICE_MAX_TRIS) continue;
    const size = fitSize([p.size_x, p.size_y!, p.size_z!], p.fit_scale);
    // One slice per model and nozzle (sliceKey): printers of the same kind share it (PARSEC-T-22.3).
    const models = new Set(printers.filter((pr) => orientationFor(size, p.down, s.scale, fitBed(pr, p.slots), p.fixed_down) && !cannotPrint(SEED, pr, project.material)).map((pr) => sliceKey(pr)));
    // Library parts can be huge: slice only the preset they print in (the other falls back to a volume estimate).
    const presets: Preset[] = p.library_file_id ? [p.preset] : ["strength", "standard"];
    for (const model of models)
      for (const preset of presets) {
        if (have.has(`${p.elem}|${model}|${preset}`)) continue;
        const r = await sql`
          insert into slice_jobs (project_id, elem, model, scale, preset, material) values (${projectId}, ${p.elem}, ${model}, ${s.scale}, ${preset}, ${project.material})
          on conflict (project_id, elem, model, scale, preset) where status in ('queued', 'running') do nothing`;
        added += r.count;
      }
  }
  return added;
}

/** A part changed (orientation, fit, brim, holes): its numbers and any waiting or failed slices go, so it's sliced afresh. */
export async function forgetSlices(sql: Sql, projectId: number, elem: string) {
  await sql`delete from part_slices where project_id = ${projectId} and elem = ${elem}`;
  await sql`delete from slice_jobs where project_id = ${projectId} and elem = ${elem} and status in ('queued', 'failed')`;
}

interface Job {
  id: number;
  project_id: number;
  elem: string;
  model: string;
  scale: number;
  preset: Preset;
  /** What the project printed in when the job was queued (PLA Basic if not said). */
  material?: Material;
  attempts: number;
}

/** The single-piece 3MF a job slices: the part alone in the middle of that model's bed, in its print orientation. */
export async function jobThreeMf(sql: Sql, job: Job, seedDir: string): Promise<Uint8Array> {
  const project = await projectById(sql, job.project_id);
  if (!project) throw new SliceError("project is gone");
  const material = job.material ?? DEFAULT_MATERIAL;
  const [part] = await sql<
    { stl: string; size_x: number; size_y: number; size_z: number; down: Down; fit_scale: FitScale; fit_zones: FitZones; no_brim: boolean; fixed_down: boolean; supports: boolean; library_file_id: number | null; hole_mm: number; cutter_stl: string | null; palette: string[] | null; paint: string | null }[]
  >`
    select stl, size_x, size_y, size_z, down, fit_scale, fit_zones, no_brim, fixed_down, supports, library_file_id, hole_mm, cutter_stl, palette, paint from parts where project_id = ${job.project_id} and elem = ${job.elem}`;
  if (!part) throw new SliceError("part is gone");
  // A multi-colour part slices in all its filaments, so its grams come per filament (PARSEC-T-22.5).
  const paintFile = part.paint && part.palette && part.palette.length > 1 ? stlPath(projectDirs(project).files, part.paint) : null;
  const paint = paintFile ? (JSON.parse(readFileSync(paintFile, "utf8")) as PartPaint) : null;
  const slots = paint ? part.palette!.length : 1;
  const fils = paint
    ? await (async () => {
        const known = new Map((await sql<{ code: string; name: string; hex: string }[]>`select code, name, hex from filaments where code = any(${part.palette!}::text[])`).map((f) => [f.code, f]));
        return part.palette!.map((c) => known.get(c) ?? { name: c, hex: "#808080" });
      })()
    : undefined;
  // The job's key is the model, with the nozzle when it isn't 0.4 (sliceKey).
  const { model, nozzle } = parseSliceKey(job.model);
  const lib = printerLibrary(seedDir).find((p) => p.key === model);
  if (!lib) throw new SliceError(`no printer model ${model}`);
  try {
    await ensureTemplate(seedDir, { model, nozzle, preset: job.preset, material, slots });
  } catch (e) {
    throw new SliceError((e as Error).message);
  }
  const here = { model: lib.key, bed: lib.bed };
  const room = fitBed(here, slots);
  const o = orientationFor(fitSize([part.size_x, part.size_y, part.size_z], part.fit_scale), part.down, Number(job.scale), room, part.fixed_down);
  if (!o) throw new SliceError(`doesn't fit the ${lib.name}`);
  // Turned when it only fits that way round, and where a nozzle reaches all of it on a two-nozzle printer.
  const turned = o.w > room.x || o.d > room.y;
  const [w, d] = turned ? [o.d, o.w] : [o.w, o.d];
  const reach = reachOf(here, slots);
  let at = { x: centreX(reach, lib.bed, w), y: lib.bed.y / 2 };
  const rot = turned ? 90 : 0;
  if (part.library_file_id) {
    // A library part (PARSEC-T-10.3): read straight from the library, indexed as it streams in, and the 3MF streamed to disk.
    const src = await libraryFilePath(sql, part.library_file_id);
    if (!src) throw new SliceError(`library file for ${job.elem} is missing`);
    const dir = mkdtempSync(join(tmpdir(), "parsec-job-"));
    try {
      const out = join(dir, "job.3mf");
      write3mfFile(
        {
          model,
          nozzle,
          preset: job.preset,
          scale: Number(job.scale),
          filament: { name: materialName(material), hex: "#808080" },
          material,
          bedType: "Textured PEI Plate",
          pieces: [{ elem: job.elem, x: at.x, y: at.y, rot, down: o.down }],
          meshes: new Map([[job.elem, readStlIndexed(src)]]),
          noBrim: part.no_brim ? new Set([job.elem]) : undefined,
          supports: part.supports ? new Set([job.elem]) : undefined,
          title: job.elem,
        },
        seedDir,
        out,
      );
      return readFileSync(out);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  // A multi-colour piece shares the bed with the prime tower (PARSEC-T-22.6): the tower in its corner, the piece in the
  // middle of the rest when it's big enough to reach the corner.
  const tower = paint ? towerSpot(here) : undefined;
  if (tower) {
    const edge = reach[0][1];
    const clear = (x: number, y: number) => x - w / 2 >= tower.x + tower.w || y + d / 2 <= tower.y;
    if (!clear(at.x, at.y)) {
      const right = { x: Math.min(edge - w / 2 - 5, (tower.x + tower.w + edge) / 2), y: at.y };
      const front = { x: at.x, y: Math.max(d / 2 + 5, tower.y / 2) };
      at = clear(right.x, right.y) ? right : clear(front.x, front.y) ? front : at;
    }
  }
  const path = stlPath(projectDirs(project).files, part.stl);
  if (!path) throw new SliceError(`STL ${part.stl} is missing`);
  const mesh = fitMesh(readStl(path), part.fit_scale, part.fit_zones);
  const cutters = partCutters(projectDirs(project).files, part, mesh, Number(job.scale));
  return write3mf(
    {
      model,
      nozzle,
      preset: job.preset,
      scale: Number(job.scale),
      filament: { name: materialName(material), hex: "#808080" },
      material,
      bedType: "Textured PEI Plate",
      pieces: [{ elem: job.elem, x: at.x, y: at.y, rot, down: o.down }],
      meshes: new Map([[job.elem, mesh]]),
      ...(paint ? { filaments: fils, paint: new Map([[job.elem, new Map(paint.tris)]]), tower } : {}),
      noBrim: part.no_brim ? new Set([job.elem]) : undefined,
      // Supports and negative parts weigh in the slice as they will on the plate.
      supports: part.supports ? new Set([job.elem]) : undefined,
      holes: part.hole_mm ? new Map([[job.elem, part.hole_mm]]) : undefined,
      cutters: cutters ? new Map([[job.elem, cutters]]) : undefined,
      title: job.elem,
    },
    seedDir,
  );
}

export const MAX_ATTEMPTS = 3;
/** Parts with more triangles than this aren't sent to the slicer (see ensureSlices). */
export const SLICE_MAX_TRIS = Number(process.env.SLICE_MAX_TRIS ?? 2_000_000);

/** Take the next due job, or null. Skips locked rows, so several workers never take the same one. */
async function claim(sql: Sql): Promise<Job | null> {
  const [job] = await sql<Job[]>`
    update slice_jobs set status = 'running', started_at = now(), attempts = attempts + 1
    where id = (select id from slice_jobs where status = 'queued' and not_before <= now() order by id for update skip locked limit 1)
    returning id, project_id, elem, model, scale, preset, material, attempts`;
  return job ?? null;
}

/** Run one job to the end: a slice row on success, a retry later or 'failed' otherwise. */
export async function runJob(sql: Sql, job: Job, backend: SliceBackend, seedDir: string): Promise<boolean> {
  try {
    const r = await backend.slice(await jobThreeMf(sql, job, seedDir));
    return await sql.begin(async (tx) => {
      // The project changed material while this was slicing: the numbers are for the old one, and the job is dropped
      // (the change queued the part again).
      const [p] = await tx<{ material: Material }[]>`select material from projects where id = ${job.project_id}`;
      if (p && p.material !== (job.material ?? DEFAULT_MATERIAL)) {
        await tx`delete from slice_jobs where id = ${job.id}`;
        return false;
      }
      await tx`insert into part_slices (project_id, elem, model, scale, preset, grams, seconds, grams_each)
        values (${job.project_id}, ${job.elem}, ${job.model}, ${job.scale}, ${job.preset}, ${r.grams}, ${r.seconds}, ${r.each ?? null})
        on conflict (project_id, elem, model, scale, preset) do update set grams = excluded.grams, seconds = excluded.seconds, grams_each = excluded.grams_each`;
      await tx`update slice_jobs set status = 'done', finished_at = now(), error = null where id = ${job.id}`;
      return true;
    });
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    // A bad file won't get better; anything else (the service restarting, a timeout) gets two more tries.
    const final = e instanceof SliceError || job.attempts >= MAX_ATTEMPTS;
    await sql`update slice_jobs set status = ${final ? "failed" : "queued"}, error = ${msg}, finished_at = now(),
      not_before = now() + make_interval(secs => ${30 * 2 ** job.attempts}) where id = ${job.id}`;
    return false;
  }
}

/**
 * The worker: `concurrency` loops claiming jobs. When a project's queue drains, its plan is redone with the new
 * numbers (`onDrained`). Jobs left 'running' by a crash go back in the queue at start.
 */
export function startSliceWorker(sql: Sql, backend: SliceBackend, opts: { seedDir: string; concurrency: number; onDrained: (projectId: number) => Promise<unknown>; idleMs?: number }) {
  let stopped = false;
  const idle = opts.idleMs ?? 5000;
  const loop = async () => {
    while (!stopped) {
      const job = await claim(sql).catch((e) => (console.error("[slice] claim", e), null));
      if (!job) {
        await new Promise((r) => setTimeout(r, idle));
        continue;
      }
      await runJob(sql, job, backend, opts.seedDir);
      const [{ left }] = await sql<{ left: number }[]>`select count(*)::int as left from slice_jobs where project_id = ${job.project_id} and status in ('queued', 'running')`;
      if (left === 0) await opts.onDrained(job.project_id).catch((e) => console.error("[slice] re-plan", e));
    }
  };
  void sql`update slice_jobs set status = 'queued' where status = 'running'`.then(() => {
    console.log(`[slice] worker: ${backend.name}, ${opts.concurrency} at a time`);
    for (let i = 0; i < opts.concurrency; i++) void loop();
  });
  return () => {
    stopped = true;
  };
}

export async function sliceStatus(sql: Sql, projectId: number) {
  const counts = await sql<{ status: string; n: number }[]>`select status, count(*)::int as n from slice_jobs where project_id = ${projectId} group by status`;
  const failed = await sql<{ elem: string; model: string; preset: string; error: string | null }[]>`
    select elem, model, preset, error from slice_jobs where project_id = ${projectId} and status = 'failed' order by id desc limit 20`;
  const by = Object.fromEntries(counts.map((c) => [c.status, c.n]));
  return { queued: by.queued ?? 0, running: by.running ?? 0, done: by.done ?? 0, failed: by.failed ?? 0, failures: failed };
}

/** Put a project's failed jobs back in the queue. */
export async function retryFailed(sql: Sql, projectId: number): Promise<number> {
  const r = await sql`
    update slice_jobs j set status = 'queued', attempts = 0, not_before = now(), error = null
    where project_id = ${projectId} and status = 'failed'
      and not exists (select 1 from slice_jobs k where k.project_id = j.project_id and k.elem = j.elem and k.model = j.model
        and k.scale = j.scale and k.preset = j.preset and k.status in ('queued', 'running'))`;
  return r.count;
}
