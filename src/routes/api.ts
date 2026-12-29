import { connectionHealth, diag } from "../domain/diag.ts";
import { serverError } from "../obs/http.ts";
import { createReadStream, existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { Hono, type Context, type Next } from "hono";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { config } from "../config.ts";
import { sql } from "../db/index.ts";
import { ensureRender, plate3mf, stlPath } from "../domain/assets.ts";
import { hasThreads, offThread } from "../work/offThread.ts";
import { platePicture, platePreview, plateSpots } from "../domain/platePreview.ts";
import {
  colourReport,
  ConflictError,
  overview,
  plateAction,
  printedByElem,
  filamentMap,
  projectModel,
  replan,
  reprintPieces,
  checkInPlate, FAIL_REASONS,
  pendingCheckIns,
  setProjectMaterial,
  undo,
  UNDO_WINDOW_MS,
  type PlateAction,
  type PlateRow, AGAIN_ANSWERS, answerRun } from "../domain/service.ts";
import { DEFAULT_SETTINGS, projectPrinters, fitBed, reachOf, saveSettings, towerSpot, UNPLANNED_SETTINGS, type Rect } from "../domain/settings.ts";
import { shownName, visitorPlate, visitorPrinter, visitorStock } from "../domain/publicPage.ts";
import { projectActivity } from "../domain/activity.ts";
import { ACTIVITY_KINDS } from "../shared/activity.ts";
import { buildableTo, pagePath } from "../domain/booklet.ts";
import { MAX_PHOTO_BYTES, storePhoto, type StoredPhoto } from "../domain/photos.ts";
import { PlanRequired, requireLivePrinter } from "../domain/plans.ts";
import { addPrinter, deletePrinterLan, printerLan, printerLibrary, removePrinter, renamePrinter, savePrinterLan, setConnection, setNozzle, userPrinters } from "../domain/printers.ts";
import {
  atLeast,
  createInvite,
  createProject,
  defaultProject,
  deleteSetupProject,
  findInvite,
  finishSetup,
  Forbidden,
  listProjects,
  members,
  NotFound,
  orderProjects,
  pendingInvites,
  projectBySlug,
  projectDirs,
  redeemInvite,
  revokeInvite,
  roleIn,
  setMemberRole,
  setProjectPrinters,
  setupProjects,
  storageUsage,
  updateProject,
} from "../domain/projects.ts";
import { forgetSlices, retryFailed, sliceStatus } from "../domain/slicing.ts";
import { draftPlan } from "../domain/draftPlan.ts";
import { commitDraft, createDraft, discardDraft, draft, dropDraftParts, draftDir, editDraftPart, setDraftFilaments, setDraftSource, sources } from "../domain/imports.ts";
import { ZipError, ZipLimitError } from "../domain/zipread.ts";
import { jobAnswer, waitFor, WorkPending } from "../work/jobs.ts";
import { appendChunk, CHUNK_MAX, completeUpload, listFiles, putFile, startUpload, UploadConflict, uploadState } from "../domain/uploads.ts";
import { createToken, listTokens, revokeToken, TokenError } from "../auth/tokens.ts";
import { listSessions, revoke as revokeSession, revokeAllBut } from "../auth/sessions.ts";
import { groupNames, printerGroups, projectGroups, setPrinterGroup, setProjectGroup } from "../domain/access.ts";
import { deleteProject, exportAccount, exportProject, importProject } from "../domain/exportData.ts";
import { assertHolds } from "../auth/rbac.ts";
import { createWriteStream, mkdtempSync, rmSync as rmTmp } from "node:fs";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { pipeline as pipe } from "node:stream/promises";
import { buildParts } from "../domain/model.ts";
import { EDIT_MIN_GAP, followFilament, footprints, LayoutProblem, movePieces, movePlate, saveLayout, setPinned } from "../domain/plates.ts";
import type { Slice } from "../domain/estimate.ts";
import { allKits, itemPicture, itemToProject, itemUse, pieceToItem, whenNext } from "../domain/reprint.ts";
import { addFile, addItem, amsSpools, cancelPlate, itemFiles, listItems, loadedSpools, LOW_PERCENT, printFirst, removeItem, renameItem, runoutPlates } from "../domain/runout.ts";
import { addSpools, forgetBarcode, learnBarcode, listBarcodes, listSpools, listOrders, filamentShelf, ordersArrived, orderSpools, projectStock, removeSpool, scanBarcode, setOrdered, shelfStarted, ShelfError, startingCounts, startShelf, updateSpool } from "../domain/shelf.ts";
import { DOWNS, type Down, type FitScale, type FitZones } from "../domain/stl.ts";
import { orientationFor } from "../domain/fit.ts";
import { bad, body, edit, editOrHost, owner, param, pid, pub, sendFile, uid } from "./access.ts";
import { requireUser, type Env, clientIp } from "./auth.ts";
import { projectRoad } from "../domain/road.ts";
import { overviewWithFinish, schedule, workspace } from "../domain/workspace.ts";
import { printerForCommand, printerReport, printersLive } from "../domain/printerLive.ts";
import { buildCommand, Command, refusal } from "../domain/commands.ts";
import { downloadNozzles } from "../domain/feeds.ts";
import { reachRefusal, SendInput, sendRefusal, startSend, nozzleMapFor } from "../domain/sendPlate.ts";
import { attachRelayPrinter, createPairing, detachRelayPrinter, listRelays, renameRelay, revokeRelay } from "../domain/relay.ts";
import { addClean, removeClean } from "../domain/upkeep.ts";
import { bringBack, takeDown } from "../domain/away.ts";
import { handsOn, HandsOnSchema, saveHandsOn, type HandsOn, addAway, awayFor, removeAway } from "../domain/handsOn.ts";
import { powerRate } from "../domain/stats.ts";
import { holdPlate, today } from "../domain/today.ts";
import { alertSettings, parseBarkUrl, saveAlertSettings, sendBark, sendWeb, vapidKeys } from "../domain/alerts.ts";
import { downloadFromPrinter, listTimelapses, safeName } from "../domain/printerFiles.ts";
import { backendFromEnv } from "../domain/slicing.ts";
import { PassThrough } from "node:stream";
import { printerEvents } from "../domain/watcher.ts";
import { cameraBase, ownedPrinter, streamName, syncCamerasNow } from "../domain/camera.ts";
import { boardRoutes } from "./board.ts";
import { statsRoutes } from "./stats.ts";
import { disposition, libraryRoutes, zipStream } from "./library.ts";
import { libraryFilePath, thumbPath } from "../domain/library.ts";
import { dropEmptyParts, kitGroups, printKit, projectHardware, removeGroup, setGroupStatus } from "../domain/kitprint.ts";
import { deletePart, markStep, NeedsConfirm, setQuantity } from "../domain/steps.ts";
import { addColour, allMaterials, deleteColour, materialName, parseMaterial, scopedColour, updateColour, userColours } from "../domain/materials.ts";
import { cannotPrint, catalogue, nozzlesFor } from "../domain/bambuProfiles.ts";
import { changeShareLink, createShareLink, listShareLinks, myShareLinks, revokeShareLink } from "../domain/share.ts";
import { PermissionDenied, requirePermission } from "../auth/rbac.ts";
import { addProjectMember, people, printerAccess, printerShares, PRINTER_LEVELS, reachablePrinters, reaches, setPrinterShare } from "../domain/sharing.ts";
import { audit, userCan } from "../auth/rbac.ts";
import { edition } from "../edition.ts";
import { BRAND } from "../brand.ts";

/** A printer out or a person away, in one go. */
const LONGEST_OUT = 90 * 86400_000;

/** Site permissions on top of signing in (PARSEC-P-18). */
const runPrinters = requirePermission(sql, "printers.manage");
// Bambu's authorization firmware refuses anything but its own apps over the cloud (PARSEC-T-21.4).
const CLOUD_CONTROL = "Controls need the printer on LAN Only with Developer Mode. Through the cloud, Bambu only lets its own apps control the printer.";
const CLOUD_SEND = `${BRAND.name} can't start prints through Bambu's cloud: download the plate and print it from Bambu Studio or Handy. ${BRAND.name} spots the job by its file name.`;
const makeTokens = requirePermission(sql, "tokens.create");

/** Where imported models came from (PARSEC-T-12.2). */
export const importSource = z.object({
  url: z.string().url().max(500).refine((u) => /^https?:\/\//.test(u), "an http(s) link"),
  title: z.string().trim().max(200).optional(),
  designer: z.string().trim().max(120).optional(),
  license: z.string().trim().max(120).optional(),
});

export const SEED_DIR = resolve(process.env.SEED_DIR ?? "seed");
const BED_TYPE = process.env.BED_TYPE ?? "Textured PEI Plate";

type PrinterNames = Map<number, { code: string; name: string }>;
type StepNames = Map<number, { name: string; section: string }>;

/**
 * How a done plate went (PARSEC: print check-in): "pending" while nobody has said, when `ask` (the project's checkIn
 * setting); else what was said. Null for a plate that isn't done, or a pending one when the project doesn't ask.
 */
const checkInState = (p: PlateRow, ask: boolean) => (p.status !== "done" ? null : p.checked_at ? (p.outcome ?? "good") : ask ? "pending" : null);

const plateView = (p: PlateRow, filaments: Map<string, { name: string; hex: string }>, printers: PrinterNames, steps?: StepNames, ask = false) => ({
  id: p.id,
  printerId: p.printer_id,
  printer: printers.get(p.printer_id)?.code ?? String(p.printer_id),
  printerName: printers.get(p.printer_id)?.name ?? "",
  seq: p.seq,
  status: p.status,
  position: p.position,
  preset: p.preset,
  filament: { code: p.filament_code, ...(filaments.get(p.filament_code) ?? { name: p.filament_code, hex: "#888888" }) },
  /** A multi-colour plate's filaments in slot order, with the grams of each when known (PARSEC-T-22.5); null for one. */
  filaments: p.filaments?.length
    ? p.filaments.map((code, i) => ({ code, ...(filaments.get(code) ?? { name: code, hex: "#888888" }), grams: p.filament_grams?.[i] ?? null }))
    : null,
  legoColours: p.lego_colours,
  grams: p.grams,
  hours: p.seconds / 3600,
  minPage: p.min_page,
  /** Generic projects: the step the plate's first piece is for. */
  step: p.step_id ? (steps?.get(p.step_id) ?? null) : null,
  pieces: p.pieces,
  failCount: p.fail_count,
  /** Kept as is through re-plans (PARSEC-T-8.3); edited by hand in the plate editor. */
  pinned: p.pinned,
  /** When its 3MF was last taken, and until when it's put off (PARSEC-P-39). */
  downloadedAt: p.downloaded_at ?? null,
  holdUntil: p.hold_until ?? null,
  /** Which pieces failed (places in the layout) and why, when someone said. */
  failedAt: p.failed_at ?? null,
  failReason: p.fail_reason ?? null,
  editedAt: p.edited_at,
  startedAt: p.started_at,
  doneAt: p.done_at,
  checkIn: checkInState(p, ask),
  items: Object.entries(p.layout.reduce<Record<string, number>>((a, l) => ((a[l.elem] = (a[l.elem] ?? 0) + 1), a), {})).map(([elem, count]) => ({ elem, count })),
});

async function stepNames(projectId: number): Promise<StepNames> {
  const rows = await sql<{ id: number; name: string; section: string }[]>`
    select b.id, b.name, s.name as section from build_steps b join sections s on s.id = b.section_id where b.project_id = ${projectId} and b.booklet_step is null`;
  return new Map(rows.map((r) => [r.id, { name: r.name, section: r.section }]));
}

async function printerNames(): Promise<PrinterNames> {
  return new Map((await sql<{ id: number; code: string; name: string }[]>`select id, code, name from printers`).map((p) => [p.id, { code: p.code, name: p.name }]));
}

// The booklet and LEGO colours are the v1 build's, which only a self-hosted install has (PARSEC-T-24.2).
const falconOnly = async (c: Context<Env>, next: Next) => {
  if (c.get("project").kind !== "falcon" || edition() !== "self") return c.json({ error: "this project has no booklet or LEGO colors" }, 404);
  await next();
};

/** A due date, YYYY-MM-DD (PARSEC-T-16.3). */
const dueDateField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "dates look like 2026-12-20")
  // Date.parse rolls 2026-02-31 over to March; a real date reads back the same.
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, "not a real date");

/** A project's planner settings, any of them. */
const settingsPatch = z.object({
  scale: z.number().min(0.1).max(10).optional(),
  nozzle: z.number().positive().optional(),
  lookaheadPages: z.number().int().min(0).max(500).optional(),
  targetPlateHours: z.number().min(1).max(72).optional(),
  spacingMm: z.number().min(1).max(30).optional(),
  utilisation: z.number().min(0.05).max(1).optional(),
  nesting: z.enum(["box", "outline"]).optional(),
  colourRuns: z.boolean().optional(),
  spoolGrams: z.number().min(100).max(10_000).optional(),
  likeParts: z.boolean().optional(),
  soloMin: z.number().int().min(0).max(100_000).optional(),
  checkIn: z.boolean().optional(),
  showName: z.boolean().optional(),
});

/** A project's material: 'pla-basic', 'petg-hf', or any filament line in the catalogue by key or name (GET /api/materials). */
const materialField = z.string().transform((v, ctx) => parseMaterial(v) ?? (ctx.addIssue({ code: "custom", message: `${v} isn't a filament ${BRAND.name} knows: see /api/materials` }), z.NEVER));

/** Everything about one project. Mounted at /api/p/:slug and, for the default project, at /api. */
function projectRoutes() {
  const r = new Hono<Env>();

  // ---------- read: public projects to anyone, private ones to members ----------

  r.get("/project", pub, async (c) => {
    const p = c.get("project");
    const def = await defaultProject(sql);
    // Model libraries this project uses (PARSEC-REQ-030): names only, and only to its members.
    const libraries = c.get("role")
      ? await sql<{ slug: string; name: string }[]>`select l.slug, l.name from libraries l join project_libraries pl on pl.library_id = l.id where pl.project_id = ${p.id} order by l.name`
      : [];
    return c.json({
      id: p.id,
      slug: p.slug,
      name: p.name,
      kind: p.kind,
      public: p.public,
      material: p.material,
      materialName: materialName(p.material),
      role: c.get("role"),
      isDefault: def?.id === p.id,
      printers: c.get("role") ? await projectPrinters(sql, p.id) : (await projectPrinters(sql, p.id)).map(visitorPrinter),
      libraries,
      dueDate: p.dueDate,
      archivedAt: p.archivedAt,
      setup: p.setup,
      by: await shownName(sql, p.id),
    });
  });

  r.route("/", boardRoutes());

  r.get("/overview", pub, async (c) => c.json(await overviewWithFinish(sql, pid(c))));

  r.get("/road", pub, async (c) => {
    const road = await projectRoad(sql, pid(c), c.get("role") ? c.get("userId")! : null);
    return c.json(c.get("role") ? road : { ...road, runsOut: [] });
  });

  r.get("/parts", pub, async (c) => {
    const { s, printers, parts } = await projectModel(sql, pid(c), undefined, { outlines: false });
    const printed = await printedByElem(sql, pid(c));
    const planned = new Map((await sql<{ elem: string; n: number }[]>`select elem, sum(count - scrapped)::int as n from plate_items where project_id = ${pid(c)} group by elem`).map((x) => [x.elem, x.n]));
    const hex = new Map((await sql<{ lego: string; lego_hex: string }[]>`select lego, lego_hex from colour_map where project_id = ${pid(c)}`).map((x) => [x.lego, x.lego_hex]));
    const filaments = await filamentMap(sql);
    const code = new Map(printers.map((p) => [p.id, p.code]));
    // Generic parts are grouped by the board section they're first used in.
    const generic = c.get("project").kind !== "falcon";
    const sectionOf = new Map(
      generic
        ? (await sql<{ elem: string; name: string }[]>`
            select distinct on (sp.elem) sp.elem, s.name from step_parts sp join build_steps b on b.id = sp.step_id join sections s on s.id = b.section_id
            where sp.project_id = ${pid(c)} order by sp.elem, s.position, b.position`).map((r) => [r.elem, r.name])
        : [],
    );
    return c.json({
      scale: s.scale,
      printers: printers.map((p) => ({ id: p.id, code: p.code, name: p.name, paused: p.paused ?? false })),
      parts: parts.map((p) => ({
        elem: p.elem,
        n: p.n,
        name: p.name,
        colour: p.colour,
        filament: p.filament,
        hex: hex.get(p.colour) ?? (p.filament ? filaments.get(p.filament)?.hex : undefined) ?? "#888888",
        // A multi-colour part's filaments, slot 1 first (PARSEC-T-22.4).
        palette: p.palette?.map((code) => ({ code, ...(filaments.get(code) ?? { name: code, hex: "#888888" }) })) ?? null,
        // Each filament's share of its grams, from its slice (null until sliced).
        shares: p.shares,
        qty: p.qty,
        page: p.page,
        steps: generic ? (sectionOf.get(p.elem) ?? "Unassigned") : p.steps,
        confidence: p.confidence,
        size: p.size.map((v) => v * s.scale),
        preset: p.preset,
        presetAuto: p.presetAuto,
        presetRule: p.presetRule,
        presetOverridden: p.presetOverridden,
        fitScale: p.fitScale,
        fitZones: p.fitZones,
        fitNote: p.fitNote,
        noBrim: p.noBrim,
        supports: p.supports,
        holeMm: p.holeMm,
        printers: p.fit.printers.map((id) => code.get(id)!),
        needsSplit: p.fit.needsSplit,
        down: p.down,
        printer: p.onlyPrinter && p.fit.on[p.onlyPrinter] ? code.get(p.onlyPrinter)! : null,
        library: p.libraryFileId !== null,
        grams: p.est.grams,
        hours: p.est.seconds / 3600,
        estSource: p.est.source,
        printed: printed.get(p.elem) ?? 0,
        planned: planned.get(p.elem) ?? 0,
      })),
      unprintable: (await sql<{ elem: string }[]>`select elem from unprintable_parts where project_id = ${pid(c)} order by elem`).map((x) => x.elem),
    });
  });

  r.get("/queues", pub, async (c) => {
    const limit = Math.min(Number(c.req.query("limit") ?? 12), 1000);
    const done = Math.min(Number(c.req.query("done") ?? 3), 1000);
    const [filaments, names, steps] = [await filamentMap(sql), await printerNames(), await stepNames(pid(c))];
    // What each printer has loaded, for the "fits what's loaded" filter: only for someone signed in who can see the printer.
    const loaded = c.get("userId") ? await loadedSpools(sql, c.get("userId")!) : new Map();
    const member = !!c.get("role"), show = <T extends object>(p: T) => (member ? p : visitorPlate(p));
    const out = [];
    for (const pr of await projectPrinters(sql, pid(c))) {
      const printing = await sql<PlateRow[]>`select * from plates where project_id = ${pid(c)} and printer_id = ${pr.id} and status = 'printing'`;
      const queued = await sql<PlateRow[]>`select * from plates where project_id = ${pid(c)} and printer_id = ${pr.id} and status = 'queued' order by position limit ${limit}`;
      const recent = await sql<PlateRow[]>`select * from plates where project_id = ${pid(c)} and printer_id = ${pr.id} and status = 'done' order by done_at desc limit ${done}`;
      // Is the printer busy with another project's plate? Named only if the visitor could open that project (PARSEC-T-23.3).
      const [elsewhere] = await sql<{ project: string; seq: number | null }[]>`
        select case when visible then pj.name else 'another project' end as project, case when visible then p.seq end as seq
        from plates p join projects pj on pj.id = p.project_id,
          lateral (select (pj.public and not pj.setup) or exists (select 1 from project_access m where m.project_id = pj.id and m.user_id = ${c.get("userId") ?? null}) as visible) v
        where p.printer_id = ${pr.id} and p.status = 'printing' and p.project_id <> ${pid(c)}`;
      // What the printer itself last said, when it's watched (PARSEC-T-9.2). The question is only for this project's plate.
      const [st] = await sql<{ connected: boolean; state: string | null; job: string | null; percent: number | null; remaining_min: number | null; layer: number | null; layers: number | null; updated_at: Date; prompt: string | null; prompt_plate_id: number | null; seq: number | null; watched: boolean; plate_id: number | null }[]>`
        select s.connected, s.state, s.job, s.percent, s.remaining_min, s.layer, s.layers, s.updated_at, s.prompt, s.prompt_plate_id, pl.seq, s.plate_id,
          exists (select 1 from printers w where w.id = s.printer_id and w.connection <> 'none') as watched
        from printer_status s left join plates pl on pl.id = s.prompt_plate_id and pl.project_id = ${pid(c)} where s.printer_id = ${pr.id}`;
      out.push({
        id: pr.id,
        code: pr.code,
        name: pr.name,
        bed: pr.bed,
        exclude: pr.exclude,
        paused: pr.paused ?? false,
        // Why it can't print this project's filament, e.g. it needs a hardened nozzle (PARSEC-T-22.3); null when it can.
        unable: cannotPrint(SEED_DIR, pr, c.get("project").material),
        busyElsewhere: elsewhere ?? null,
        live:
          st?.watched
            ? {
                connected: st.connected,
                state: st.state,
                percent: st.percent,
                remainingMin: st.remaining_min,
                layer: st.layer,
                layers: st.layers,
                at: st.updated_at,
                // The plate the printer's current job is, so a printing plate can show its own progress.
                plateId: st.plate_id,
                ask: member && st.prompt && st.seq !== null ? { kind: st.prompt, plateId: st.prompt_plate_id, seq: st.seq } : null,
              }
            : null,
        loaded: loaded.get(pr.id) ?? null,
        printing: printing.map((p) => show(plateView(p, filaments, names, steps))),
        queued: queued.map((p) => show(plateView(p, filaments, names, steps))),
        recent: recent.map((p) => show(plateView(p, filaments, names, steps, c.get("project").settings.checkIn))),
      });
    }
    return c.json({ printers: out });
  });

  r.get("/plates/:id", pub, async (c) => {
    const [p] = await sql<PlateRow[]>`select * from plates where id = ${Number(param(c, "id"))} and project_id = ${pid(c)}`;
    if (!p) return c.json({ error: "no such plate" }, 404);
    const [pr] = await sql<{ model: string; bed_x: number; bed_y: number; bed_z: number; exclude: Rect[] }[]>`select model, bed_x, bed_y, bed_z, exclude from printers where id = ${p.printer_id}`;
    const s = c.get("project").settings;
    // Outlines for the editor: each piece's footprint at 1:1, keyed elem|down; draw it at `scale`, turned by `rot`.
    const fps = await footprints(sql, c.get("project"), p.layout).catch(() => new Map<string, unknown>());
    const view = plateView(p, await filamentMap(sql), await printerNames(), await stepNames(pid(c)), s.checkIn);
    const scrapped = new Map((await sql<{ elem: string; scrapped: number }[]>`select elem, scrapped from plate_items where plate_id = ${p.id}`).map((r) => [r.elem, r.scrapped]));
    // Someone who can print it is looking at it: make its 3MF now, so Download has it ready.
    if (hasThreads() && p.status !== "done" && atLeast(c.get("role"), "edit")) {
      const dirs = projectDirs(c.get("project"));
      void downloadNozzles(sql, p)
        .then((nozzleMap) => plate3mf(sql, p, { filesDir: dirs.files, dataDir: dirs.data, seedDir: SEED_DIR, bedType: BED_TYPE, nozzleMap }))
        .catch(() => {});
    }
    const parts = new Map((await sql<{ elem: string; name: string; supports: boolean }[]>`select elem, name, supports from parts where project_id = ${pid(c)} and elem in ${sql([...new Set(p.layout.map((l) => l.elem)), ""])}`).map((r) => [r.elem, r]));
    // While it prints on a watched printer: how far along it is, from the printer's last report.
    const [st] =
      p.status === "printing"
        ? await sql<{ connected: boolean; state: string | null; percent: number | null; remaining_min: number | null; layer: number | null; layers: number | null; updated_at: Date }[]>`
            select connected, state, percent, remaining_min, layer, layers, updated_at from printer_status where printer_id = ${p.printer_id} and plate_id = ${p.id}`
        : [];
    return c.json({
      ...(c.get("role") ? view : visitorPlate(view)),
      live: st ? { connected: st.connected, state: st.state, percent: st.percent, remainingMin: st.remaining_min, layer: st.layer, layers: st.layers, at: st.updated_at } : null,
      // Pieces being printed again (reprint): still on this plate, queued again elsewhere.
      items: view.items.map((i) => ({ ...i, name: parts.get(i.elem)?.name || i.elem, reprint: scrapped.get(i.elem) ?? 0, supports: parts.get(i.elem)?.supports ?? false })),
      layout: p.layout,
      bed: { x: pr.bed_x, y: pr.bed_y, z: pr.bed_z },
      // A multi-colour plate's prime tower corner is kept free like an excluded area (PARSEC-T-22.6).
      exclude: (p.filaments?.length ?? 0) > 1 ? [...pr.exclude, towerSpot({ model: pr.model, bed: { x: pr.bed_x, y: pr.bed_y } })] : pr.exclude,
      tower: (p.filaments?.length ?? 0) > 1 ? towerSpot({ model: pr.model, bed: { x: pr.bed_x, y: pr.bed_y } }) : null,
      // The stretches of the bed, left to right, one of which must hold every piece: less than all of it on two nozzles.
      reach: reachOf({ model: pr.model, bed: { x: pr.bed_x, y: pr.bed_y } }, p.filaments?.length || 1),
      scale: Number(p.scale),
      spacing: s.spacingMm,
      minGap: EDIT_MIN_GAP,
      footprints: Object.fromEntries(fps),
    });
  });

  r.get("/colours", pub, async (c) => {
    const report = await colourReport(sql, pid(c));
    // Every filament there is, the owner's own colors among them: only for people who can pick one.
    return c.json(c.get("role") ? report : { ...report, filaments: report.filaments.filter((f) => report.used.some((u) => u.code === f.code)) });
  });

  r.get("/progress/pages", pub, async (c) => {
    const { parts } = await projectModel(sql, pid(c), undefined, { outlines: false });
    const printed = await printedByElem(sql, pid(c));
    // Pieces needed by each booklet page, and how many of them are printed.
    const pages = new Map<number, { page: number; pieces: number; done: number }>();
    for (const p of parts) {
      const e = pages.get(p.page) ?? { page: p.page, pieces: 0, done: 0 };
      e.pieces += p.qty;
      e.done += Math.min(printed.get(p.elem) ?? 0, p.qty);
      pages.set(p.page, e);
    }
    const list = [...pages.values()].sort((a, b) => a.page - b.page);
    // The booklet page up to which every needed piece is printed: how far assembly can go.
    let buildableTo = list.length ? list[0].page - 1 : 0;
    for (const e of list) {
      if (e.done < e.pieces) break;
      buildableTo = e.page;
    }
    return c.json({ pages: list, buildableTo });
  });

  r.get("/settings", pub, async (c) => c.json({ settings: c.get("project").settings, defaults: DEFAULT_SETTINGS }));

  /** Public part render: our own STL render in the part's colour, studs up, no lettering. */
  r.get("/renders/:file", pub, async (c) => {
    const elem = param(c, "file").replace(/\.png$/, "");
    const [p] = await sql<{ stl: string; hex: string | null; down: Down; library_file_id: number | null }[]>`
      select p.stl, coalesce(m.lego_hex, f.hex) as hex, p.down, p.library_file_id from parts p
      left join colour_map m on m.project_id = p.project_id and m.lego = p.colour left join filaments f on f.code = p.filament_code
      where p.project_id = ${pid(c)} and p.elem = ${elem}`;
    if (!p) return c.json({ error: "no such part" }, 404);
    if (p.library_file_id) {
      // A library part: the indexer's thumbnail, as modelled (rendering it here would need the whole mesh).
      const [lf] = await sql<{ id: number; mtime: Date | null; slug: string }[]>`
        select f.id, f.mtime, l.slug from library_files f join libraries l on l.id = f.library_id where f.id = ${p.library_file_id}`;
      const thumb = lf && thumbPath({ slug: lf.slug }, lf);
      if (!thumb || !existsSync(thumb)) return c.json({ error: "thumbnail not made yet" }, 404);
      return sendFile(c, thumb, "image/png", undefined, `${c.get("project").public ? "public" : "private"}, max-age=3600`);
    }
    const dirs = projectDirs(c.get("project"));
    const generic = c.get("project").kind !== "falcon";
    // ?down= shows it on another side, to pick which way up it prints (PARSEC-T-41.3).
    const asked = c.req.query("down");
    const down = DOWNS.find((d) => d === asked);
    const path = await ensureRender(dirs.files, dirs.data, elem, p.stl, p.hex ?? "#888888", generic || down ? { down: down ?? p.down } : undefined);
    if (!path) return c.json({ error: "no STL" }, 404);
    // Generic renders change with orientation and filament, so they're cached briefly.
    return sendFile(c, path, "image/png", undefined, `${c.get("project").public ? "public" : "private"}, max-age=${generic ? 60 : 86400}`);
  });

  /** This project's need against its owner's filament shelf (PARSEC-T-14.1). */
  r.get("/stock", pub, async (c) => {
    const rows = await projectStock(sql, pid(c));
    return c.json(c.get("role") ? rows : rows.filter((s) => s.needAll > 0).map(visitorStock));
  });

  r.get("/posts", pub, async (c) => c.json(await sql`select id, at, title, body, photos from posts where project_id = ${pid(c)} order by at desc limit 100`));

  /** What happened, newest first, in words (PARSEC-T-41.5). Visitors get the posts; people who work on it, everything. */
  r.get("/activity", pub, async (c) => {
    const q = z.object({ kind: z.enum(ACTIVITY_KINDS).default("all"), before: z.iso.datetime().optional(), limit: z.coerce.number().int().min(1).max(200).default(60) }).safeParse(c.req.query());
    if (!q.success) return bad(c, q.error);
    return c.json(await projectActivity(sql, pid(c), { kind: q.data.kind, before: q.data.before ? new Date(q.data.before) : undefined, limit: q.data.limit, editor: atLeast(c.get("role"), "edit") }));
  });

  /** Day-by-day printing, for the timeline. `tz`: the days as they fall there. */
  r.get("/timeline", pub, async (c) => {
    const tz = c.req.query("tz") ?? "America/New_York";
    if (!Intl.supportedValuesOf("timeZone").includes(tz) && tz !== "UTC") return c.json({ error: "no such time zone" }, 400);
    const days = await sql<{ day: string; plates: number; pieces: number; grams: number }[]>`
      select to_char(done_at at time zone ${tz}, 'YYYY-MM-DD') as day, count(*)::int as plates, sum(pieces)::int as pieces, sum(grams)::float as grams
      from plates where project_id = ${pid(c)} and status = 'done' group by 1 order by 1 desc limit 120`;
    return c.json({ days });
  });

  r.get("/photos/:file", pub, (c) => {
    const file = param(c, "file");
    if (!/^[A-Za-z0-9_-]+(-t)?\.webp$/.test(file)) return c.json({ error: "not found" }, 404);
    const path = join(projectDirs(c.get("project")).data, "photos", file);
    if (!existsSync(path)) return c.json({ error: "not found" }, 404);
    return sendFile(c, path, "image/webp", undefined, c.get("project").public ? "public, max-age=31536000, immutable" : "private, max-age=31536000, immutable");
  });

  /**
   * The v1 build's booklet steps and their state; readable like the rest, because it carries no booklet imagery
   * (pages are under /files). Dry-fit and glued are marks on its Dry-fit and Glued stages (PARSEC-T-7.4).
   */
  r.get("/steps", pub, async (c) => {
    const steps = await sql<{ step: number; page: number; x: number | null; y: number | null; dryfit_at: Date | null; glued_at: Date | null }[]>`
      select b.booklet_step as step, b.page, b.x, b.y,
        (select m.at from step_marks m join stages s on s.id = m.stage_id where m.step_id = b.id and s.name = 'Dry-fit') as dryfit_at,
        (select m.at from step_marks m join stages s on s.id = m.stage_id where m.step_id = b.id and s.name = 'Glued') as glued_at
      from build_steps b where b.project_id = ${pid(c)} and b.booklet_step is not null order by b.booklet_step`;
    const b = await buildableTo(sql, pid(c));
    return c.json({
      total: steps.length,
      glued: steps.filter((x) => x.glued_at).length,
      dryfit: steps.filter((x) => x.dryfit_at && !x.glued_at).length,
      buildableTo: b.step,
      blockedAtPage: b.blockedAtPage,
      // x, y: where the step number sits on its page, in PDF points (the page is 1184.88 × 807.87).
      steps: steps.map((x) => ({ step: x.step, page: x.page, x: x.x, y: x.y, dryfitAt: x.dryfit_at, gluedAt: x.glued_at })),
    });
  });

  /** Server-side slicing progress for the project (PARSEC-REQ-023). */
  r.get("/slicing", pub, async (c) => c.json(await sliceStatus(sql, pid(c))));

  // ---------- edit: running the build ----------

  r.post("/slicing/retry", edit, async (c) => c.json({ requeued: await retryFailed(sql, pid(c)) }));

  r.post("/plates/:id/:action{start|done|failed}", editOrHost, async (c) => {
    const result = await plateAction(sql, pid(c), Number(param(c, "id")), param(c, "action") as PlateAction, uid(c));
    // Answered by hand: the watcher's "did it fail?" for this plate is settled.
    await sql`update printer_status set prompt = null, prompt_plate_id = null where prompt_plate_id = ${result.plate.id}`;
    return c.json({ plate: plateView(result.plate, await filamentMap(sql), await printerNames(), await stepNames(pid(c))), eventId: result.eventId, undoSeconds: UNDO_WINDOW_MS / 1000 });
  });

  /** Print some of a plate's pieces again (`count` of `elem`; 0 takes it back). Re-plans, so they're queued. */
  r.post("/plates/:id/reprint", edit, async (c) => {
    const b = z.object({ elem: z.string().min(1).max(200), count: z.number().int().min(0) }).safeParse(await c.req.json().catch(() => null));
    if (!b.success) return c.json({ error: "send elem and count (0 or more)" }, 400);
    return c.json(await reprintPieces(sql, pid(c), Number(param(c, "id")), b.data.elem, b.data.count, uid(c)));
  });

  /**
   * How a finished plate went (PARSEC: print check-in): "good", or "some" with the pieces that failed ({elem, count}
   * each), which are printed again in one re-plan. A count of 0 takes a part's reprint back, with either answer.
   */
  r.post("/plates/:id/check-in", edit, async (c) => {
    const b = z
      .object({
        outcome: z.enum(["good", "some"]),
        failed: z.array(z.object({ elem: z.string().min(1).max(200), count: z.number().int().min(0) })).max(500).default([]),
        // Which pieces exactly (their places in the plate's layout) and what went wrong; both optional (PARSEC-T-39.4).
        at: z.array(z.number().int().min(0)).max(2000).optional(),
        reason: z.enum(FAIL_REASONS).nullable().optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!b.success) return c.json({ error: "send outcome (good or some) and, for some, failed: [{elem, count}]" }, 400);
    return c.json(await checkInPlate(sql, pid(c), Number(param(c, "id")), b.data.outcome, b.data.failed, uid(c), { at: b.data.at, reason: b.data.reason }));
  });

  /** What another print of a finished plate's file was for: needed more of them, replaces a bad one, or just an extra. */
  r.post("/runs/:id/answer", edit, async (c) => {
    const b = z.object({ answer: z.enum(AGAIN_ANSWERS) }).safeParse(await c.req.json().catch(() => null));
    if (!b.success) return c.json({ error: "send answer: more, replace or extra" }, 400);
    return c.json(await answerRun(sql, pid(c), Number(param(c, "id")), b.data.answer, uid(c)));
  });

  /** Don't start this plate before `until` (within two days), so it joins the next visit; null takes it back (PARSEC-T-39.1). */
  r.post("/plates/:id/hold", editOrHost, async (c) => {
    const b = z.object({ until: z.string().datetime().nullable() }).safeParse(await c.req.json().catch(() => null));
    if (!b.success) return c.json({ error: "send until: a time, or null" }, 400);
    const until = b.data.until ? new Date(b.data.until) : null;
    if (until && (until.getTime() < Date.now() || until.getTime() > Date.now() + 48 * 3600_000)) return c.json({ error: "put it off by two days at most" }, 400);
    if (!(await holdPlate(sql, pid(c), Number(param(c, "id")), until))) return c.json({ error: "only a plate that hasn't started can wait" }, 409);
    return c.json({ ok: true });
  });

  /** "It printed fine": dismiss the watcher's question about this plate. */
  r.post("/plates/:id/dismiss", edit, async (c) => {
    await sql`update printer_status s set prompt = null, prompt_plate_id = null from plates p
      where s.prompt_plate_id = p.id and p.id = ${Number(param(c, "id"))} and p.project_id = ${pid(c)}`;
    return c.json({ ok: true });
  });

  r.post("/events/:id/undo", edit, async (c) => {
    await undo(sql, pid(c), Number(param(c, "id")), uid(c));
    return c.json({ ok: true });
  });

  r.get("/events", edit, async (c) => {
    // ?quiet=1 leaves out the planner's own bookkeeping (re-plans), for the project's Activity card (PARSEC-T-16.6).
    const quiet = c.req.query("quiet") === "1";
    const rows = await sql`
      select e.id, e.at, e.action, e.plate_id, e.after, e.undone_at, pr.code as printer, p.seq, u.email as "by"
      from events e left join plates p on p.id = e.plate_id left join printers pr on pr.id = p.printer_id left join users u on u.id = e.user_id
      where e.project_id = ${pid(c)} ${quiet ? sql`and e.action not in ('replan', 'plate_layout')` : sql``} order by e.id desc limit ${quiet ? 12 : 50}`;
    return c.json(rows);
  });

  r.get("/plates/:id/3mf", edit, async (c) => {
    const [p] = await sql<PlateRow[]>`select * from plates where id = ${Number(param(c, "id"))} and project_id = ${pid(c)}`;
    if (!p) return c.json({ error: "no such plate" }, 404);
    const dirs = projectDirs(c.get("project"));
    // On a two-nozzle printer, from the nozzle its AMS feeds.
    const f = await plate3mf(sql, p, { filesDir: dirs.files, dataDir: dirs.data, seedDir: SEED_DIR, bedType: BED_TYPE, nozzleMap: await downloadNozzles(sql, p) });
    // Taken to print from Bambu Studio: Today says so, and a re-plan leaves it alone for a few hours (PARSEC-T-39.3).
    if (p.status === "queued") await sql`update plates set downloaded_at = now() where id = ${p.id} and status = 'queued'`;
    return sendFile(c, f.path, "model/3mf", f.name, "private, no-store");
  });

  /** The plate in 3D (Home's printer cards): its pieces where they sit on the bed, in the library preview format. */
  r.get("/plates/:id/preview.bin", pub, async (c) => {
    const [p] = await sql<PlateRow[]>`select * from plates where id = ${Number(param(c, "id"))} and project_id = ${pid(c)}`;
    if (!p) return c.json({ error: "no such plate" }, 404);
    const dirs = projectDirs(c.get("project"));
    const path = await platePreview(sql, p, { filesDir: dirs.files, dataDir: dirs.data });
    if (!path) return c.json({ error: "no pieces to show" }, 404);
    return sendFile(c, path, "application/octet-stream", undefined, "private, max-age=3600");
  });

  /** A still picture of the plate: its pieces, or with ?bed=1 its pieces on the printer's bed. */
  r.get("/plates/:id/picture.png", pub, async (c) => {
    const [p] = await sql<PlateRow[]>`select * from plates where id = ${Number(param(c, "id"))} and project_id = ${pid(c)}`;
    if (!p) return c.json({ error: "no such plate" }, 404);
    const dirs = projectDirs(c.get("project"));
    const onBed = c.req.query("bed") === "1";
    const [bed] = onBed ? await sql<{ x: number; y: number }[]>`select bed_x::float as x, bed_y::float as y from printers where id = ${p.printer_id}` : [];
    const path = await platePicture(sql, p, { filesDir: dirs.files, dataDir: dirs.data, bed });
    if (!path) return c.json({ error: "no pieces to show" }, 404);
    return sendFile(c, path, "image/png", undefined, "private, max-age=600");
  });

  /** Where each piece sits in that picture on the bed, as fractions of it, in the layout's order (PARSEC-T-39.4). */
  r.get("/plates/:id/spots", pub, async (c) => {
    const [p] = await sql<PlateRow[]>`select * from plates where id = ${Number(param(c, "id"))} and project_id = ${pid(c)}`;
    if (!p) return c.json({ error: "no such plate" }, 404);
    const dirs = projectDirs(c.get("project"));
    const [bed] = await sql<{ x: number; y: number }[]>`select bed_x::float as x, bed_y::float as y from printers where id = ${p.printer_id}`;
    const spots = await plateSpots(sql, p, { filesDir: dirs.files, dataDir: dirs.data, bed });
    return spots ? c.json({ spots }) : c.json({ error: "no pieces to show" }, 404);
  });

  /**
   * Send a queued plate to its printer and start it (PARSEC-T-17.5): you must own the printer and say the bed is clear.
   * Slicing, uploading and starting run in the background; follow GET /api/printers/:id/sends/:sendId.
   */
  r.post("/plates/:id/send", editOrHost, async (c) => {
    const b = SendInput.safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const [p] = await sql<PlateRow[]>`select * from plates where id = ${Number(param(c, "id"))} and project_id = ${pid(c)}`;
    if (!p) return c.json({ error: "no such plate" }, 404);
    const printer = await printerForCommand(sql, uid(c)!, p.printer_id);
    if (!printer) return c.json({ error: "only the printer's owner, or someone it's shared with at Control, can send plates to it" }, 403);
    await requireLivePrinter(sql, printer.id);
    if (printer.connection === "cloud") return c.json({ error: CLOUD_SEND, connection: "cloud" }, 409);
    if (!printer.watched) return c.json({ error: "set up live status for this printer first (over the LAN, or through a relay)" }, 409);
    const nozzles = nozzleMapFor(printer.telemetry, b.data);
    const [pr] = await sql<{ model: string; x: number; y: number; exclude: Rect[] }[]>`select model, bed_x::float as x, bed_y::float as y, exclude from printers where id = ${p.printer_id}`;
    const why = sendRefusal(p, printer.telemetry, b.data) ?? reachRefusal(p.layout, { model: pr.model, bed: pr, exclude: pr.exclude }, nozzles);
    if (why) return c.json({ error: `Not sent: ${why}.` }, 409);
    const dirs = projectDirs(c.get("project"));
    try {
      const id = await startSend(
        { sql, secretKey: config.secretKey, backend: backendFromEnv(), command: watcher?.command ?? null, paths: { filesDir: dirs.files, dataDir: dirs.data, seedDir: SEED_DIR, bedType: BED_TYPE } },
        p,
        printer.prefix,
        uid(c)!,
        b.data,
        nozzles,
      );
      return c.json({ sendId: id, printerId: p.printer_id });
    } catch (e) {
      return c.json({ error: (e as Error).message }, 503);
    }
  });

  /** Re-plan what isn't printed, printing or pinned. `dryRun` shows the change first (PARSEC-T-8.3). */
  r.post("/plan", edit, async (c) => {
    // A dry run takes settings to try too, so you see their plates before you save them (PARSEC-T-41.5).
    const b = z.object({ dryRun: z.boolean().optional(), settings: settingsPatch.optional() }).safeParse((await body(c)) ?? {});
    if (!b.success) return bad(c, b.error);
    if (b.data.settings && !b.data.dryRun) return c.json({ error: "send settings only with dryRun; PATCH settings saves them" }, 400);
    return c.json(await replan(sql, pid(c), uid(c), "asked", { dryRun: b.data.dryRun === true, settings: b.data.settings }));
  });

  // ---------- edit: kits (P-10) ----------

  /** Print N of a library kit into this project (PARSEC-T-10.3). */
  r.post("/kits/print", edit, async (c) => {
    const b = z.object({ library: z.string().min(1).max(60), kitId: z.number().int(), count: z.number().int().min(1).max(50), start: z.boolean().optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await printKit(sql, c.get("project"), c.get("userId")!, b.data));
  });

  /** The project's kit groups (PARSEC-T-10.6): waiting, then started in the order they print. */
  r.get("/kits", pub, async (c) => c.json(await kitGroups(sql, pid(c))));
  r.post("/kits/:id/start", edit, async (c) => c.json(await setGroupStatus(sql, c.get("project"), c.get("userId")!, Number(param(c, "id")), "printing")));
  r.post("/kits/:id/pause", edit, async (c) => c.json(await setGroupStatus(sql, c.get("project"), c.get("userId")!, Number(param(c, "id")), "waiting")));
  r.delete("/kits/:id", edit, async (c) => c.json(await removeGroup(sql, c.get("project"), c.get("userId")!, Number(param(c, "id")))));

  /** The hardware this project's kits need (bolts, rods…), totalled, and the kits printed. */
  r.get("/hardware", pub, async (c) => c.json(await projectHardware(sql, pid(c))));

  // ---------- edit: the plate editor (P-8) ----------

  /** A rearranged plate: every piece once with its centre and angle. Checked like the editor checks it; pins the plate. */
  r.put("/plates/:id/layout", edit, async (c) => {
    const b = z.object({ items: z.array(z.object({ i: z.number().int(), x: z.number(), y: z.number(), rot: z.number() })).min(1).max(2000) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    try {
      await saveLayout(sql, c.get("project"), Number(param(c, "id")), b.data.items, uid(c));
    } catch (e) {
      if (e instanceof LayoutProblem) return c.json({ error: e.message, problems: e.problems }, 400);
      throw e;
    }
    return c.json({ ok: true });
  });

  /** Move pieces (layout indexes) to another plate, or to a new plate when `to` is null. */
  r.post("/plates/:id/move", edit, async (c) => {
    const b = z.object({ pieces: z.array(z.number().int()).min(1).max(2000), to: z.number().int().nullable() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await movePieces(sql, c.get("project"), Number(param(c, "id")), b.data.pieces, b.data.to, uid(c)));
  });

  /** Move a whole queued plate to another of the project's printers, next or last in its queue there (PARSEC-T-8.5). */
  r.post("/plates/:id/printer", edit, async (c) => {
    const b = z.object({ printerId: z.number().int(), at: z.enum(["next", "last"]).default("next") }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await movePlate(sql, c.get("project"), Number(param(c, "id")), b.data.printerId, b.data.at, uid(c)));
  });

  r.post("/plates/:id/pin", edit, async (c) => {
    const b = z.object({ pinned: z.boolean() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await setPinned(sql, c.get("project"), Number(param(c, "id")), b.data.pinned, uid(c));
    return c.json({ ok: true });
  });

  /** Pin a part: the queued plates holding it are kept through re-plans. */
  r.post("/parts/:elem/pin", edit, async (c) => {
    const b = z.object({ pinned: z.boolean() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const r1 = await sql`update parts set pinned = ${b.data.pinned} where project_id = ${pid(c)} and elem = ${param(c, "elem")}`;
    if (!r1.count) return c.json({ error: "no such part" }, 404);
    await sql`insert into events (user_id, project_id, action, after) values (${uid(c)}, ${pid(c)}, 'part_pin', ${sql.json({ elem: param(c, "elem"), pinned: b.data.pinned })})`;
    return c.json({ ok: true });
  });

  /** A piece of this project onto your common prints, at the size it prints here (PARSEC-T-44.4). */
  r.post("/parts/:elem/common", edit, async (c) => {
    const b = z.object({ title: z.string().trim().max(120).optional() }).safeParse((await body(c)) ?? {});
    if (!b.success) return bad(c, b.error);
    return c.json({ id: await pieceToItem(sql, c.get("project"), c.get("userId")!, param(c, "elem"), b.data.title) });
  });

  r.patch("/parts/:elem", edit, async (c) => {
    const b = z
      .object({
        preset: z.enum(["strength", "standard"]).nullable().optional(),
        // Clearance fit in the STL's own axes (x, y, z) on top of the project scale; null resets to 1, 1, 1.
        fitScale: z.tuple([z.number().min(0.5).max(1.5), z.number().min(0.5).max(1.5), z.number().min(0.5).max(1.5)]).nullable().optional(),
        fitNote: z.string().max(300).optional(),
        // Fit zones: cylinders in the STL's own axes (1:1 mm) that print smaller across, e.g. a connector's male pins
        // while its hole stays (6055630). Applied before fitScale; null or [] removes them.
        fitZones: z
          .array(
            z.object({
              axis: z.enum(["x", "y", "z"]),
              at: z.tuple([z.number(), z.number()]),
              from: z.number(),
              to: z.number(),
              r: z.number().positive().max(100),
              across: z.number().min(0.5).max(1.5),
            }).refine((v) => v.to > v.from),
          )
          .max(16)
          .nullable()
          .optional(),
        noBrim: z.boolean().optional(),
        // Millimetres added to the part's holes at print size; the outside stays as it is.
        holeMm: z.number().min(-1).max(1).optional(),
        // Bambu's tree supports on this part, placed by the slicer where it overhangs.
        supports: z.boolean().optional(),
        // How many to print in all, which side goes on the bed, and the one printer to use (null: any that takes it).
        qty: z.number().int().min(1).max(10_000).optional(),
        down: z.enum(DOWNS).optional(),
        printerId: z.number().int().nullable().optional(),
      })
      .refine((v) => Object.values(v).some((x) => x !== undefined))
      .safeParse(await body(c));
    if (!b.success) return c.json({ error: "send preset (strength, standard or null), fitScale (three multipliers 0.5–1.5, or null), fitZones (cylinders that print smaller across, or null), noBrim (true or false), holeMm (-1 to 1), supports (true or false), qty (how many in all), down (the side on the bed) or printerId (a printer, or null for any)" }, 400);
    const { preset, fitScale, fitZones, fitNote, noBrim, holeMm, supports, qty, down, printerId } = b.data;
    const elem = param(c, "elem");
    const falcon = c.get("project").kind === "falcon";
    const [part] = await sql<{ fit_scale: number[] | null; name: string }[]>`select fit_scale, name from parts where project_id = ${pid(c)} and elem = ${elem}`;
    if (!part) return c.json({ error: "no such part" }, 404);
    if (qty !== undefined || down !== undefined || printerId !== undefined) {
      const view = (await projectModel(sql, pid(c))).parts.find((p) => p.elem === elem);
      if (!view) return c.json({ error: "no such part" }, 404);
      if (printerId !== undefined && printerId !== null) {
        const pr = (await projectPrinters(sql, pid(c))).find((p) => p.id === printerId);
        if (!pr) return c.json({ error: "that printer isn't one of this project's" }, 400);
        const { s } = await projectModel(sql, pid(c));
        if (!orientationFor(view.size, down ?? view.down, s.scale, fitBed(pr, view.palette?.length), down !== undefined || view.fixedDown)) return c.json({ error: `it doesn't fit ${pr.name}` }, 409);
      }
      if (qty !== undefined) {
        const { from } = await setQuantity(sql, pid(c), elem, qty, falcon);
        if (from !== qty) await sql`insert into events (user_id, project_id, action, before, after) values (${uid(c)}, ${pid(c)}, 'part_qty', ${sql.json({ qty: from })}, ${sql.json({ elem, qty })})`;
      }
      if (down !== undefined) {
        await sql`update parts set down = ${down}, fixed_down = true where project_id = ${pid(c)} and elem = ${elem}`;
        if (!falcon) await forgetSlices(sql, pid(c), elem);
      }
      if (printerId !== undefined) await sql`update parts set printer_id = ${printerId} where project_id = ${pid(c)} and elem = ${elem}`;
    }
    if (supports !== undefined) {
      // Supports change what the plate's file prints, not where pieces sit: no re-plan, so queued plates (and the one
      // you're looking at) stay. The part's numbers are sliced again at the next re-plan, supports included.
      await sql`update parts set supports = ${supports} where project_id = ${pid(c)} and elem = ${elem}`;
      if (c.get("project").kind !== "falcon") await forgetSlices(sql, pid(c), elem);
      await sql`insert into events (user_id, project_id, action, after) values (${uid(c)}, ${pid(c)}, 'part_supports', ${sql.json({ elem, supports })})`;
      if (Object.entries(b.data).every(([k, v]) => k === "supports" || v === undefined)) return c.json({ ok: true, supports });
    }
    if (preset !== undefined) await sql`update parts set preset_override = ${preset} where project_id = ${pid(c)} and elem = ${elem}`;
    if (noBrim !== undefined || holeMm !== undefined) {
      if (noBrim !== undefined) await sql`update parts set no_brim = ${noBrim} where project_id = ${pid(c)} and elem = ${elem}`;
      if (holeMm !== undefined) await sql`update parts set hole_mm = ${holeMm} where project_id = ${pid(c)} and elem = ${elem}`;
      // A Falcon part's brim or holes change only its 3MFs, never the plan. A generic part re-slices (replan queues it).
      if (!falcon) await forgetSlices(sql, pid(c), elem);
      else if (Object.entries(b.data).every(([k, v]) => k === "noBrim" || k === "holeMm" || v === undefined)) return c.json({ ok: true, noBrim, holeMm });
    }
    if (fitScale !== undefined || fitNote !== undefined) {
      const note = fitScale === null ? "" : (fitNote ?? null);
      await sql`update parts set fit_scale = ${fitScale === undefined ? part.fit_scale : fitScale}, fit_note = coalesce(${note}, fit_note)
        where project_id = ${pid(c)} and elem = ${elem}`;
      // Generic projects slice each part: a new fit needs new numbers (replan queues them). The Falcon's come from the seed and stay.
      if (fitScale !== undefined && c.get("project").kind !== "falcon") await forgetSlices(sql, pid(c), elem);
    }
    if (fitZones !== undefined) {
      // Zones move the part's vertices: its footprints and 3MFs change (their cache keys carry the zones), the plan's
      // sizes don't (a zone only draws geometry inward). Generic parts slice again for their numbers.
      await sql`update parts set fit_zones = ${fitZones?.length ? sql.json(fitZones) : null} where project_id = ${pid(c)} and elem = ${elem}`;
      if (c.get("project").kind !== "falcon") await forgetSlices(sql, pid(c), elem);
    }
    const what = [
      qty !== undefined && `${qty} × ${elem}`,
      down !== undefined && `${elem} on its ${down} side`,
      printerId !== undefined && `printer ${elem} -> ${printerId ?? "any"}`,
      preset !== undefined && `preset ${elem} -> ${preset ?? "auto"}`,
      fitScale !== undefined && `fit ${elem} -> ${fitScale ? fitScale.join("/") : "1/1/1"}`,
      fitZones !== undefined && `fit zones ${elem} -> ${fitZones?.length ? fitZones.map((z) => `${Math.round(z.across * 1000) / 10}% across`).join(", ") : "none"}`,
      noBrim !== undefined && `brim ${elem} -> ${noBrim ? "none" : "auto"}`,
      holeMm !== undefined && `holes ${elem} -> ${holeMm >= 0 ? "+" : ""}${holeMm} mm`,
    ]
      .filter(Boolean)
      .join(", ");
    return c.json(await replan(sql, pid(c), uid(c), what || `fit note ${elem}`));
  });

  /**
   * Delete a part: its pieces come out of the steps and the queue, then the project re-plans. Pieces already printing
   * or printed stay as history. Not for the Falcon, whose parts are the booklet's.
   */
  r.delete("/parts/:elem", edit, async (c) => {
    if (c.get("project").kind === "falcon") return c.json({ error: "the Falcon's parts come from its booklet and can't be deleted" }, 403);
    const elem = param(c, "elem");
    const { removed, kept } = await deletePart(sql, pid(c), elem);
    await sql`insert into events (user_id, project_id, action, after) values (${uid(c)}, ${pid(c)}, 'part_delete', ${sql.json({ elem, removed, kept })})`;
    const r = await replan(sql, pid(c), uid(c), `deleted ${elem}`);
    await dropEmptyParts(sql, pid(c));
    return c.json({ ...r, removed, kept });
  });

  r.put("/colours/:lego", edit, falconOnly, async (c) => {
    const b = z.object({ code: z.string().min(1) }).safeParse(await body(c));
    if (!b.success) return c.json({ error: "code is required" }, 400);
    const f = await scopedColour(sql, b.data.code, { projectId: pid(c) });
    if (!f) return c.json({ error: "unknown filament" }, 400);
    const r1 = await sql`update colour_map set code = ${b.data.code}, confirmed = true where project_id = ${pid(c)} and lego = ${param(c, "lego")}`;
    if (r1.count === 0) return c.json({ error: "no such color" }, 404);
    return c.json(await replan(sql, pid(c), uid(c), `color ${param(c, "lego")} -> ${b.data.code}`));
  });

  r.post("/colours/confirm", edit, falconOnly, async (c) => {
    await sql`update colour_map set confirmed = true where project_id = ${pid(c)}`;
    await sql`insert into events (user_id, project_id, action) values (${uid(c)}, ${pid(c)}, 'colours_confirmed')`;
    return c.json({ ok: true });
  });

  // Stock moved to each user's filament shelf (PARSEC-T-14.1).
  r.post("/stock", edit, (c) => c.json({ error: "filament is kept on your shelf now: /filament in the app, /api/shelf in the API" }, 410));

  r.post("/posts", edit, bodyLimit({ maxSize: 6 * MAX_PHOTO_BYTES + 1_000_000, onError: (c) => c.json({ error: "upload too large" }, 413) }), async (c) => {
    const form = await c.req.parseBody({ all: true });
    const title = String(form["title"] ?? "").slice(0, 200);
    const text = String(form["body"] ?? "").slice(0, 5000);
    const files = ([] as unknown[]).concat(form["photos"] ?? []).filter((f): f is File => f instanceof File && f.size > 0);
    if (!title && !text && files.length === 0) return c.json({ error: "a post needs words or a photo" }, 400);
    if (files.length > 6) return c.json({ error: "six photos at most" }, 400);
    const photos: StoredPhoto[] = [];
    for (const f of files) {
      if (f.size > MAX_PHOTO_BYTES) return c.json({ error: `${f.name} is over 25 MB` }, 400);
      try {
        photos.push(await storePhoto(projectDirs(c.get("project")).data, Buffer.from(await f.arrayBuffer())));
      } catch {
        return c.json({ error: `${f.name} isn't an image ${BRAND.name} can read` }, 400);
      }
    }
    const [row] = await sql<{ id: number }[]>`insert into posts (project_id, title, body, photos) values (${pid(c)}, ${title}, ${text}, ${sql.json(photos as never)}) returning id`;
    await sql`insert into events (user_id, project_id, action, after) values (${uid(c)}, ${pid(c)}, 'post', ${sql.json({ id: row.id, photos: photos.length })})`;
    return c.json({ id: row.id, photos });
  });

  r.delete("/posts/:id", edit, async (c) => {
    const r1 = await sql`delete from posts where id = ${Number(param(c, "id"))} and project_id = ${pid(c)}`;
    return r1.count ? c.json({ ok: true }) : c.json({ error: "no such post" }, 404);
  });

  /** Dry-fit, then glue (PLAN.md D15), by booklet step number. Gluing a step that was never dry-fit needs `confirm`. */
  r.post("/steps/:n/:action{dryfit|glued|clear}", edit, falconOnly, async (c) => {
    const n = Number(param(c, "n"));
    const action = param(c, "action");
    const b = ((await body(c)) ?? {}) as { confirm?: boolean };
    const [st] = await sql<{ id: number }[]>`select id from build_steps where project_id = ${pid(c)} and booklet_step = ${n}`;
    if (!st) return c.json({ error: "no such step" }, 404);
    const [stage] = await sql<{ id: number }[]>`select id from stages where project_id = ${pid(c)} and name = ${action === "glued" ? "Glued" : "Dry-fit"}`;
    if (!stage) return c.json({ error: "this project has no Dry-fit / Glued stages" }, 400);
    try {
      await markStep(sql, pid(c), st.id, stage.id, action !== "clear", b.confirm ?? false, uid(c));
    } catch (e) {
      if (e instanceof NeedsConfirm) return c.json({ error: "this step was never dry-fit", needsConfirm: true }, 409);
      throw e;
    }
    return c.json({ ok: true });
  });

  // ---------- edit: bringing in files (P-6) ----------

  /** Start or resume an upload; or hear that the project already has these bytes (PARSEC-T-6.2). */
  r.post("/uploads", edit, async (c) => {
    const b = z.object({ name: z.string().min(1).max(300), size: z.number().int().positive().max(5 * 2 ** 30), sha256: z.string().regex(/^[0-9a-f]{64}$/i).optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json({ ...(await startUpload(sql, c.get("project"), c.get("userId")!, b.data)), chunk: CHUNK_MAX });
  });

  r.get("/uploads/:id", edit, async (c) => c.json(await uploadState(sql, c.get("project"), c.get("userId")!, param(c, "id"))));

  /** One chunk, raw bytes, at ?offset=N. A wrong offset is a 409 that says where to resume. */
  r.put("/uploads/:id", edit, bodyLimit({ maxSize: CHUNK_MAX + 1024, onError: (c) => c.json({ error: "chunk too big" }, 413) }), async (c) => {
    const offset = Number(c.req.query("offset"));
    if (!Number.isInteger(offset) || offset < 0) return c.json({ error: "offset is required" }, 400);
    try {
      const received = await appendChunk(sql, c.get("project"), c.get("userId")!, param(c, "id"), offset, new Uint8Array(await c.req.arrayBuffer()));
      return c.json({ received });
    } catch (e) {
      if (e instanceof UploadConflict) return c.json({ error: e.message, received: e.received }, 409);
      throw e;
    }
  });

  r.post("/uploads/:id/complete", edit, async (c) => c.json(await completeUpload(sql, c.get("project"), c.get("userId")!, param(c, "id"))));

  r.get("/source-files", edit, async (c) => c.json(await listFiles(sql, pid(c))));

  /** A whole file in one request, raw bytes, named by ?name= (PARSEC-T-12.2): for scripts and Claude. */
  r.post("/source-files", edit, async (c) => {
    const name = c.req.query("name");
    if (!name) return c.json({ error: "name is required (?name=model.3mf)" }, 400);
    if (!c.req.raw.body) return c.json({ error: "send the file as the request body" }, 400);
    const len = Number(c.req.header("content-length"));
    return c.json(await putFile(sql, c.get("project"), c.get("userId")!, name, c.req.raw.body, Number.isFinite(len) && len > 0 ? len : null));
  });

  /** Where this project's imported models came from (PARSEC-T-12.2). */
  r.get("/sources", pub, async (c) => c.json(await sources(sql, pid(c))));

  /** Read files into a draft import (PARSEC-T-6.3): measured, oriented, queued for slicing, waiting for review. */
  r.post("/imports", edit, async (c) => {
    const b = z.object({ paths: z.array(z.string().min(1).max(300)).min(1).max(5000), source: importSource.nullable().optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await createDraft(sql, c.get("project"), c.get("userId") ?? null, b.data.paths, b.data.source));
  });

  r.get("/imports", edit, async (c) =>
    c.json(
      await sql`select i.id, i.importer, i.created_at as "createdAt", count(p.elem)::int as parts from imports i left join parts p on p.import_id = i.id
        where i.project_id = ${pid(c)} and i.status = 'draft' group by i.id order by i.id desc`,
    ),
  );

  /** A draft with every part as the planner will see it: size, fit, preset, filament, and sliced grams and hours. */
  r.get("/imports/:id", edit, async (c) => {
    const d = await draft(sql, c.get("project"), Number(param(c, "id")));
    const { s, printers } = await projectModel(sql, pid(c));
    const rows = await sql`select * from parts where project_id = ${pid(c)} and import_id = ${d.id} order by n`;
    const slices = await sql<(Slice & { elem: string })[]>`select elem, scale, preset, grams, seconds, model, grams_each from part_slices where project_id = ${pid(c)} and elem in ${sql(rows.length ? rows.map((r) => r.elem as string) : [""])}`;
    const jobs = new Map(
      (await sql<{ elem: string; status: string }[]>`
        select elem, case when bool_or(status in ('queued', 'running')) then 'slicing' when bool_or(status = 'failed') then 'failed' else 'done' end as status
        from slice_jobs where project_id = ${pid(c)} and material = ${c.get("project").material} and elem in ${sql(rows.length ? rows.map((r) => r.elem as string) : [""])} group by elem`).map((j) => [j.elem, j.status]),
    );
    const code = new Map(printers.map((p) => [p.id, p.code]));
    const fil = await filamentMap(sql);
    const views = buildParts(rows as never, slices, s, printers);
    return c.json({
      ...d,
      scale: s.scale,
      printers: printers.map((p) => p.code),
      parts: views.map((p, i) => ({
        elem: p.elem,
        name: p.name,
        stl: rows[i].stl,
        section: p.steps,
        qty: p.qty,
        size: p.size.map((v) => v * s.scale),
        down: p.down,
        // Laid out in its file, or by hand: it only prints on that side.
        fixedDown: p.fixedDown,
        supports: p.supports,
        noBrim: p.noBrim,
        preset: p.preset,
        filament: p.filament,
        printers: p.fit.printers.map((id) => code.get(id)!),
        needsSplit: p.fit.needsSplit,
        grams: p.est.grams,
        hours: p.est.seconds / 3600,
        estSource: p.est.source,
        slicing: jobs.get(p.elem) ?? "none",
        // The colour the file gave it, for setting filaments per file colour (PARSEC-T-6.7).
        sourceColour: (rows[i].source_colour as string | null) ?? null,
        // A multi-colour piece (PARSEC-T-22.4): its filaments, and the colours the file gave them.
        palette: p.palette?.map((code) => ({ code, ...(fil.get(code) ?? { name: code, hex: "#888888" }) })) ?? null,
        sourcePalette: (rows[i].source_palette as string[] | null) ?? null,
      })),
    });
  });

  /**
   * What this draft would become if it went in now (PARSEC-T-6.7, PARSEC-T-42.1): its plates per printer with their
   * layouts, when the project would be done, and its filament against the shelf. Writes nothing.
   */
  r.get("/imports/:id/plan", edit, async (c) => {
    const d = await draft(sql, c.get("project"), Number(param(c, "id")));
    if (d.status !== "draft") return c.json({ error: `this import was already ${d.status}` }, 409);
    return c.json(await draftPlan(sql, c.get("project"), d.id, { outlines: c.req.query("outlines") === "1" }));
  });

  /** A picture of one of those plates on its printer's bed. The plate isn't saved anywhere, so the page sends it back. */
  r.post("/imports/:id/picture", edit, async (c) => {
    const d = await draft(sql, c.get("project"), Number(param(c, "id")));
    const b = z
      .object({
        printerId: z.number().int(),
        filaments: z.array(z.string().max(20)).min(1).max(16),
        layout: z.array(z.object({ elem: z.string().max(200), x: z.number(), y: z.number(), w: z.number(), d: z.number(), h: z.number(), rot: z.number(), down: z.enum(DOWNS) })).min(1).max(1000),
      })
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const pr = (await projectPrinters(sql, pid(c))).find((p) => p.id === b.data.printerId);
    if (!pr) return c.json({ error: "that printer isn't one of this project's" }, 400);
    const { s } = await projectModel(sql, pid(c));
    const dirs = projectDirs(c.get("project"));
    const plate = { id: 0, project_id: pid(c), scale: s.scale, layout: b.data.layout, filament_code: b.data.filaments[0], filaments: b.data.filaments.length > 1 ? b.data.filaments : null };
    const path = await platePicture(sql, plate, { filesDir: dirs.files, dataDir: draftDir(c.get("project"), d.id), bed: pr.bed });
    if (!path) return c.json({ error: "no pieces to show" }, 404);
    return sendFile(c, path, "image/png", undefined, "private, no-store");
  });

  /** Colours for many of a draft's pieces at once, by the colour the file gave them, and who to credit (PARSEC-T-42.1). */
  r.patch("/imports/:id", edit, async (c) => {
    const b = z
      .object({
        filaments: z.array(z.object({ code: z.string().min(1).max(20), colour: z.string().regex(/^#[0-9a-f]{6}/i).nullable().optional(), elems: z.array(z.string()).max(5000).optional(), slot: z.number().int().min(1).max(16).optional() })).max(500).optional(),
        source: importSource.nullable().optional(),
      })
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const d = await draft(sql, c.get("project"), Number(param(c, "id")));
    if (d.status !== "draft") return c.json({ error: `this import was already ${d.status}` }, 409);
    if (b.data.filaments?.length) await setDraftFilaments(sql, c.get("project"), d.id, b.data.filaments);
    if (b.data.source !== undefined) await setDraftSource(sql, c.get("project"), d.id, b.data.source);
    return c.json({ ok: true });
  });

  r.patch("/imports/:id/parts/:elem", edit, async (c) => {
    const b = z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        qty: z.number().int().min(1).max(100_000).optional(),
        preset: z.enum(["strength", "standard"]).optional(),
        filament: z.string().min(1).max(20).optional(),
        down: z.enum(["-y", "+y", "-z", "+z", "-x", "+x"]).optional(),
        section: z.string().trim().min(1).max(80).optional(),
        supports: z.boolean().optional(),
        noBrim: z.boolean().optional(),
      })
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await editDraftPart(sql, c.get("project"), Number(param(c, "id")), param(c, "elem"), b.data);
    return c.json({ ok: true });
  });

  r.post("/imports/:id/drop", edit, async (c) => {
    const b = z.object({ elems: z.array(z.string()).min(1).max(5000) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await dropDraftParts(sql, c.get("project"), Number(param(c, "id")), b.data.elems);
    return c.json({ ok: true });
  });

  r.post("/imports/:id/commit", edit, async (c) => c.json(await commitDraft(sql, c.get("project"), Number(param(c, "id")), uid(c))));

  r.post("/imports/:id/discard", edit, async (c) => {
    await discardDraft(sql, c.get("project"), Number(param(c, "id")));
    return c.json({ ok: true });
  });

  /** Filament for some parts, or a whole section (PARSEC-T-6.5). The v1 build maps LEGO colours instead. */
  r.put("/materials", edit, async (c) => {
    if (c.get("project").kind === "falcon") return c.json({ error: "the v1 build maps LEGO colors on the Colors page" }, 400);
    const b = z.object({ code: z.string().min(1).max(20), elems: z.array(z.string()).max(5000).optional(), section: z.string().max(80).optional() }).safeParse(await body(c));
    if (!b.success || (!b.data.elems && b.data.section === undefined)) return c.json({ error: "a filament code and either elems or a section" }, 400);
    const f = await scopedColour(sql, b.data.code, { projectId: pid(c) }, c.get("project").material);
    if (!f) return c.json({ error: `unknown filament: not a ${materialName(c.get("project").material)} color code` }, 400);
    // A multi-colour part's filament is its slot 1 (PARSEC-T-22.4).
    const r1 = b.data.elems
      ? await sql<{ elem: string }[]>`update parts set filament_code = ${b.data.code}, colour = ${f.name}, palette = case when palette is null then null else array_cat(array[${b.data.code}]::text[], palette[2:]) end
          where project_id = ${pid(c)} and elem in ${sql(b.data.elems.length ? b.data.elems : [""])} returning elem`
      : await sql<{ elem: string }[]>`update parts set filament_code = ${b.data.code}, colour = ${f.name}, palette = case when palette is null then null else array_cat(array[${b.data.code}]::text[], palette[2:]) end
          where project_id = ${pid(c)} and steps = ${b.data.section!} returning elem`;
    // Pinned plates (a plate moved to another printer is pinned) follow the new filament too.
    const follow = await followFilament(sql, pid(c), r1.map((r) => r.elem));
    return c.json({ changed: r1.length, ...follow, ...(await replan(sql, pid(c), uid(c), `filament ${b.data.code}`)) });
  });

  /** One colour of a multi-colour part (PARSEC-T-22.4): slot 1 is its main filament, as PUT /materials sets it. */
  r.put("/parts/:elem/palette", edit, async (c) => {
    const b = z.object({ slot: z.number().int().min(1).max(16), code: z.string().min(1).max(20) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const elem = param(c, "elem");
    const [part] = await sql<{ palette: string[] | null }[]>`select palette from parts where project_id = ${pid(c)} and elem = ${elem}`;
    if (!part) return c.json({ error: "no such part" }, 404);
    if (!part.palette || b.data.slot > part.palette.length) return c.json({ error: `that part prints in ${part.palette?.length ?? 1} color${(part.palette?.length ?? 1) === 1 ? "" : "s"}` }, 400);
    const f = await scopedColour(sql, b.data.code, { projectId: pid(c) }, c.get("project").material);
    if (!f) return c.json({ error: `unknown filament: not a ${materialName(c.get("project").material)} color code` }, 400);
    const palette = part.palette.map((x, i) => (i === b.data.slot - 1 ? b.data.code : x));
    if (b.data.slot === 1) await sql`update parts set palette = ${palette}, filament_code = ${b.data.code}, colour = ${f.name} where project_id = ${pid(c)} and elem = ${elem}`;
    else await sql`update parts set palette = ${palette} where project_id = ${pid(c)} and elem = ${elem}`;
    const follow = await followFilament(sql, pid(c), [elem]);
    return c.json({ palette, ...follow, ...(await replan(sql, pid(c), uid(c), `palette ${elem} slot ${b.data.slot} -> ${b.data.code}`)) });
  });

  // ---------- the guided New project flow (PARSEC-T-6.7) ----------

  /** Create it: commit the import (if there is one) and let the project show up everywhere. */
  r.post("/setup/finish", owner, async (c) => {
    const p = c.get("project");
    if (!p.setup) return c.json({ error: "this project is already created" }, 409);
    const b = z.object({ importId: z.number().int().optional() }).safeParse((await body(c)) ?? {});
    if (!b.success) return bad(c, b.error);
    const planned = b.data.importId ? await commitDraft(sql, p, b.data.importId, uid(c)) : null;
    const slug = await finishSetup(sql, p);
    await sql`insert into events (user_id, project_id, action, after) values (${uid(c)}, ${p.id}, 'project_setup_done', ${sql.json({ import: b.data.importId ?? null })})`;
    return c.json({ slug, plates: planned?.plates ?? 0 });
  });

  /** Cancel it: a project still being set up is deleted with its uploads. */
  r.delete("/setup", owner, async (c) => {
    await deleteSetupProject(sql, c.get("project"));
    return c.json({ ok: true });
  });

  // ---------- owner: settings, printers, people ----------

  r.patch("/settings", owner, async (c) => {
    const b = settingsPatch.safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await saveSettings(sql, pid(c), b.data);
    // Only settings the planner never reads (the check-in): nothing to re-plan.
    if (Object.keys(b.data).length && Object.keys(b.data).every((k) => UNPLANNED_SETTINGS.includes(k as keyof typeof b.data))) return c.json({ saved: Object.keys(b.data) });
    return c.json(await replan(sql, pid(c), uid(c), `settings ${Object.keys(b.data).join(", ")}`));
  });

  r.patch("/project", owner, async (c) => {
    const b = z
      .object({
        name: z.string().trim().min(1).max(80).optional(),
        public: z.boolean().optional(),
        material: materialField.optional(),
        // Portfolio fields (PARSEC-T-16.3).
        dueDate: dueDateField.nullable().optional(),
        archived: z.boolean().optional(),
      })
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const { material, ...rest } = b.data;
    if (Object.keys(rest).length) {
      await updateProject(sql, pid(c), rest);
      await sql`insert into events (user_id, project_id, action, after) values (${uid(c)}, ${pid(c)}, 'project_updated', ${sql.json(rest)})`;
    }
    // A new material re-maps every part's colour, drops its slices and re-plans (PARSEC-T-13.1).
    const replanned = material ? await setProjectMaterial(sql, pid(c), material, uid(c)) : null;
    return c.json({ ok: true, ...(replanned ?? {}) });
  });

  /** Which of your printers this project prints on, in order, which sit it out for now, and the colour each sticks to (focus.ts). Changing it re-plans. */
  r.put("/project/printers", owner, async (c) => {
    const b = z.object({ printerIds: z.array(z.number().int()).max(20), paused: z.array(z.number().int()).max(20).optional(), focus: z.array(z.object({ id: z.number().int(), code: z.string().max(80).nullable() })).max(20).optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await setProjectPrinters(sql, pid(c), c.get("userId")!, b.data.printerIds, b.data.paused, b.data.focus);
    return c.json(await replan(sql, pid(c), uid(c), "printers changed"));
  });

  /**
   * Which of your libraries this project uses. Its members can then browse and download them (PARSEC-REQ-030), so only
   * a library's owner can attach it, and only to a project they own.
   */
  r.put("/project/libraries", owner, async (c) => {
    const b = z.object({ slugs: z.array(z.string()).max(20) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const mine = await sql<{ id: number; slug: string }[]>`select id, slug from libraries where owner_id = ${c.get("userId")!} and slug in ${sql(b.data.slugs.length ? b.data.slugs : [""])}`;
    if (mine.length !== new Set(b.data.slugs).size) return c.json({ error: "you can only attach libraries you own" }, 403);
    await sql.begin(async (tx) => {
      await tx`delete from project_libraries where project_id = ${pid(c)}`;
      for (const l of mine) await tx`insert into project_libraries (project_id, library_id) values (${pid(c)}, ${l.id})`;
      await tx`insert into events (user_id, project_id, action, after) values (${uid(c)}, ${pid(c)}, 'libraries', ${tx.json(b.data.slugs)})`;
    });
    return c.json({ ok: true });
  });

  r.get("/members", owner, async (c) => c.json({ members: await members(sql, pid(c)), invites: await pendingInvites(sql, pid(c)), groups: await projectGroups(sql, pid(c)) }));

  /** Share this project with a group at view or edit (PARSEC-T-35.3); DELETE stops. */
  r.put("/groups/:groupId", owner, async (c) => {
    const b = z.object({ role: z.enum(["view", "edit"]) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await setProjectGroup(sql, { actorId: uid(c)!, ip: clientIp(c) }, c.get("project"), Number(param(c, "groupId")), b.data.role);
    return c.json({ groups: await projectGroups(sql, pid(c)) });
  });
  r.delete("/groups/:groupId", owner, async (c) => {
    await setProjectGroup(sql, { actorId: uid(c)!, ip: clientIp(c) }, c.get("project"), Number(param(c, "groupId")), null);
    return c.json({ groups: await projectGroups(sql, pid(c)) });
  });

  /** The whole project as a zip, to keep or bring in elsewhere (PARSEC-T-36.5). */
  r.get("/project/export", owner, async (c) => exportProject(c, sql, c.get("project")));

  /** Delete it for good, rows and files. The body says its name, so it isn't done by accident. */
  r.delete("/project", owner, async (c) => {
    const b = z.object({ confirm: z.string() }).safeParse(await body(c));
    const p = c.get("project");
    if (!b.success || b.data.confirm.trim() !== p.name.trim()) return c.json({ error: "type the project's name to confirm" }, 400);
    await deleteProject(sql, p);
    await audit(sql, { actorId: uid(c), action: "project.deleted", object: p.name, detail: { slug: p.slug } });
    return c.json({ ok: true });
  });

  r.patch("/members/:userId", owner, async (c) => {
    const b = z.object({ role: z.enum(["owner", "edit", "view"]).nullable() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await setMemberRole(sql, pid(c), param(c, "userId"), b.data.role);
    await sql`insert into events (user_id, project_id, action, after) values (${uid(c)}, ${pid(c)}, 'member_role', ${sql.json({ user: param(c, "userId"), role: b.data.role })})`;
    return c.json({ ok: true });
  });

  /** Add someone who already has an account, by their exact email (PARSEC-P-19). Or change their role. */
  r.post("/members", owner, async (c) => {
    const b = z.object({ email: z.string().trim().min(3).max(320), role: z.enum(["owner", "edit", "view"]) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const p = c.get("project");
    const m = await addProjectMember(sql, { actorId: uid(c)!, ip: clientIp(c), secretKey: config.secretKey, baseUrl: config.baseUrl }, p, b.data.email, b.data.role);
    await sql`insert into events (user_id, project_id, action, after) values (${uid(c)}, ${pid(c)}, 'member_role', ${sql.json({ user: m.id, role: m.role })})`;
    return c.json(m);
  });

  /** An invite link to this project. The token is shown once, here. */
  r.post("/invites", owner, async (c) => {
    const b = z.object({ role: z.enum(["edit", "view"]), note: z.string().max(200).optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const inv = await createInvite(sql, c.get("userId")!, { projectId: pid(c), role: b.data.role, note: b.data.note });
    return c.json({ url: new URL(`/invite/${inv.token}`, config.baseUrl).toString(), expiresAt: inv.expiresAt });
  });

  r.delete("/invites/:id", owner, async (c) => {
    await revokeInvite(sql, pid(c), param(c, "id"));
    return c.json({ ok: true });
  });

  /** Drop-off links (PARSEC-REQ-032): someone without an account sends files into the queue and follows them. */
  r.get("/share-links", owner, async (c) => c.json(await listShareLinks(sql, pid(c), config.secretKey)));

  r.post("/share-links", owner, async (c) => {
    const b = z.object({ name: z.string().trim().min(1).max(40), days: z.number().int().min(1).max(366).nullish() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await createShareLink(sql, pid(c), c.get("userId")!, b.data.name, config.secretKey, b.data.days ?? null));
  });

  /** When it ends, in days from now (null: it doesn't), or turned off by mistake and back on. */
  r.patch("/share-links/:id", owner, async (c) => {
    const b = z.object({ days: z.number().int().min(1).max(366).nullable().optional(), on: z.literal(true).optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await changeShareLink(sql, pid(c), Number(param(c, "id")), c.get("userId")!, b.data));
  });

  r.delete("/share-links/:id", owner, async (c) => {
    await revokeShareLink(sql, pid(c), Number(param(c, "id")), uid(c));
    return c.json({ ok: true });
  });

  return r;
}

/** Routes that aren't about one project: the switcher, your printers, invites, storage. */
function accountRoutes() {
  const r = new Hono<Env>();

  /** Slim stats for the dormice.ai resident card: the default project. */
  r.get("/public/stats", async (c) => {
    const p = await defaultProject(sql);
    if (!p) return c.json({ error: "no project" }, 404);
    const o = await overview(sql, p.id);
    return c.json({ printed: o.progress.pieces, total: o.progress.of, percent: Number(o.progress.percent.toFixed(2)), kgPrinted: Number((o.progress.gramsDone / 1000).toFixed(2)), kgTotal: Number((o.progress.gramsTotal / 1000).toFixed(1)), etaDate: o.eta.date });
  });

  r.get("/projects", async (c) => c.json(await listProjects(sql, c.get("userId"))));

  /** Reorder your projects (PARSEC-T-16.3): the Schedule mixes their plates onto shared printers in this order. */
  /** Projects you're still setting up in the guided flow (PARSEC-T-6.7), to resume or throw away. */
  r.get("/projects/setup", requireUser, async (c) => c.json(await setupProjects(sql, c.get("userId")!)));

  r.put("/projects/order", requireUser, async (c) => {
    const b = z.object({ ids: z.array(z.number().int()).max(500) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await orderProjects(sql, c.get("userId")!, b.data.ids);
    return c.json({ ok: true });
  });

  /** Every drop-off link of the projects you own (PARSEC-T-45.3). */
  r.get("/dropoffs", requireUser, async (c) => c.json({ links: await myShareLinks(sql, c.get("userId")!, config.secretKey) }));
  /** Finished plates waiting to be checked, in every project this person edits (print check-in). */
  r.get("/check-ins", requireUser, async (c) => c.json({ plates: await pendingCheckIns(sql, c.get("userId")!) }));
  /** Today (PARSEC-T-39.1): what needs you now, the visits to the printers over the next days, what to have ready. */
  r.get("/today", requireUser, async (c) => c.json(await today(sql, c.get("userId")!)));
  /** The workshop at a glance (PARSEC-T-16.3): your projects, your printers, and what needs you next. */
  r.get("/workspace", requireUser, async (c) => c.json(await workspace(sql, c.get("userId")!)));

  /** Your printers' shared queues across projects (PARSEC-T-16.5): a timeline per printer, swaps, waiting plates, jobs. */
  r.get("/schedule", requireUser, async (c) => {
    const days = Math.min(Math.max(Number(c.req.query("days") ?? 7) || 7, 1), 28);
    return c.json(await schedule(sql, c.get("userId")!, days, c.req.query("waiting") === "1"));
  });

  /**
   * Block time out on printers of yours for maintenance: the plan keeps it clear (PARSEC-T-40.3). `to` null is until
   * you say it's back; `plates: "move"` sends what waits on them to your other printers.
   */
  r.post("/printer-blocks", runPrinters, async (c) => {
    const b = z
      .object({ printerIds: z.array(z.number().int()).min(1).max(200), from: z.coerce.date(), to: z.union([z.null(), z.coerce.date()]), note: z.string().trim().max(200).default(""), plates: z.enum(["keep", "move"]).default("keep") })
      .refine((x) => !x.to || (x.to > x.from && x.to.getTime() - x.from.getTime() <= LONGEST_OUT), "up to 90 days, ending after it starts")
      .refine((x) => (!x.to || x.to.getTime() > Date.now()) && x.from.getTime() < Date.now() + 366 * 86400_000, "sometime in the next year")
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const made = await takeDown(sql, c.get("userId")!, b.data);
    if (!made) return c.json({ error: "no such printer" }, 404);
    await audit(sql, { actorId: c.get("userId"), action: "printer.blocked", ip: clientIp(c), detail: { printerIds: b.data.printerIds, from: b.data.from, to: b.data.to, plates: b.data.plates } });
    return c.json(made);
  });
  r.delete("/printers/:id/blocks/:blockId", runPrinters, async (c) => {
    const id = Number(param(c, "id"));
    const back = await bringBack(sql, c.get("userId")!, id, Number(param(c, "blockId")));
    if (!back) return c.json({ error: "no such time" }, 404);
    await audit(sql, { actorId: c.get("userId"), action: "printer.unblocked", ip: clientIp(c), detail: { printerId: id } });
    return c.json({ ok: true, ...back });
  });
  /** Note a clean: the hours printed count from now (PARSEC-T-40.3). */
  r.post("/printers/:id/cleans", runPrinters, async (c) => {
    const id = Number(param(c, "id"));
    const clean = await addClean(sql, c.get("userId")!, id);
    if (!clean) return c.json({ error: "no such printer" }, 404);
    await audit(sql, { actorId: c.get("userId"), action: "printer.cleaned", ip: clientIp(c), detail: { printerId: id } });
    return c.json({ id: clean });
  });
  r.delete("/printers/:id/cleans/:cleanId", runPrinters, async (c) => {
    const id = Number(param(c, "id"));
    if (!(await removeClean(sql, c.get("userId")!, id, Number(param(c, "cleanId"))))) return c.json({ error: "no such clean" }, 404);
    await audit(sql, { actorId: c.get("userId"), action: "printer.clean_undone", ip: clientIp(c), detail: { printerId: id } });
    return c.json({ ok: true });
  });

  r.post("/projects", requireUser, async (c) => {
    const b = z
      .object({
        name: z.string().trim().min(1).max(80),
        public: z.boolean().optional(),
        printerIds: z.array(z.number().int()).max(20).optional(),
        material: materialField.optional(),
        dueDate: dueDateField.nullable().optional(),
        // The guided New project flow (PARSEC-T-6.7): hidden until /setup/finish, deleted by DELETE /setup.
        setup: z.boolean().optional(),
      })
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const p = await createProject(sql, c.get("userId")!, b.data);
    return c.json({ id: p.id, slug: p.slug, name: p.name, material: p.material });
  });

  // ---------- the filament shelf (PARSEC-P-14): your spools, shared by every project you own ----------

  // Bambu's five-digit codes, or a colour someone added (PARSEC-T-22.2).
  const filamentCode = z.string().regex(/^(\d{5}|c[a-z0-9]{3,12})$/);
  // Bambu's, or one you added; never another account's (PARSEC-T-23.3).
  const knownFilament = async (code: string, userId: string) => (await scopedColour(sql, code, { userId })) !== null;

  // ---------- common prints and run-out prints (PARSEC-T-14.3) ----------

  /** Your common prints, every spool in your AMS units (low ones first), and common-print plates queued or printing. */
  r.get("/common", requireUser, async (c) => {
    const me = c.get("userId")!;
    const use = await itemUse(sql, me);
    const items = (await listItems(sql, me)).map((i) => ({ ...i, printed: use.get(i.id)?.printed ?? 0, lastAt: use.get(i.id)?.lastAt ?? null, lastFilament: use.get(i.id)?.lastFilament ?? null }));
    return c.json({ threshold: LOW_PERCENT, items, spools: await amsSpools(sql, me), plates: await runoutPlates(sql, me) });
  });

  /** A common print's biggest piece, drawn in a color (?hex=101820). */
  r.get("/common/items/:id/picture.png", requireUser, async (c) => {
    const hex = c.req.query("hex") ?? "9b9ea0";
    if (!/^[0-9a-f]{6}$/i.test(hex)) return c.json({ error: "hex: six digits, like 101820" }, 400);
    const path = await itemPicture(sql, c.get("userId")!, Number(param(c, "id")), `#${hex}`);
    if (!path) return c.json({ error: "no picture" }, 404);
    return sendFile(c, path, "image/png", undefined, "private, max-age=86400");
  });

  /** When it would print on each of your printers, put next in line now, and which plate would wait for it. */
  r.get("/common/items/:id/when", requireUser, async (c) => {
    const q = z.object({ count: z.coerce.number().int().min(1).max(10).default(1), material: materialField }).safeParse(c.req.query());
    if (!q.success) return bad(c, q.error);
    return c.json(await whenNext(sql, c.get("userId")!, Number(param(c, "id")), q.data.count, q.data.material));
  });

  /** Its files in a project, as an import to look over first: one you edit (`slug`), or a new one (`name`). */
  r.post("/common/items/:id/project", requireUser, async (c) => {
    const b = z.union([z.object({ slug: z.string().min(1).max(80) }), z.object({ name: z.string().trim().min(1).max(80), material: materialField.optional() })]).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const me = c.get("userId")!;
    if (!("slug" in b.data)) return c.json(await itemToProject(sql, me, Number(param(c, "id")), b.data));
    const project = await projectBySlug(sql, b.data.slug);
    const role = project && (await roleIn(sql, project.id, me));
    if (!project || !role) return c.json({ error: "no such project" }, 404);
    if (role === "view") return c.json({ error: `this needs edit access to ${project.name}` }, 403);
    return c.json(await itemToProject(sql, me, Number(param(c, "id")), { project }));
  });

  /** Every kit in the model sets you can see, with what it takes and how often it's been printed (PARSEC-T-44.1). */
  r.get("/library/kits", requireUser, async (c) => c.json(await allKits(sql, c.get("userId")!)));

  const modelFile = (name: string | undefined) => !!name && /\.(3mf|stl|zip)$/i.test(name);
  const big = bodyLimit({ maxSize: 200 * 1024 * 1024, onError: (c) => c.json({ error: "file too large" }, 413) });

  /** Add a common print: the raw file as the body, named by ?name= (.3mf, .stl or .zip), optional ?title=. */
  r.post("/common/items", runPrinters, big, async (c) => {
    const name = c.req.query("name");
    if (!modelFile(name)) return c.json({ error: "name a .3mf, .stl or .zip file (?name=bin.3mf)" }, 400);
    const id = await addItem(sql, c.get("userId")!, name!, new Uint8Array(await c.req.arrayBuffer()), c.req.query("title") ?? undefined);
    return c.json((await listItems(sql, c.get("userId")!)).find((i) => i.id === id));
  });

  /** Another file for a common print (a lid for the bin). */
  r.post("/common/items/:id/files", runPrinters, big, async (c) => {
    const name = c.req.query("name");
    if (!modelFile(name)) return c.json({ error: "name a .3mf, .stl or .zip file (?name=lid.3mf)" }, 400);
    const id = Number(param(c, "id"));
    await addFile(sql, c.get("userId")!, id, name!, new Uint8Array(await c.req.arrayBuffer()));
    return c.json((await listItems(sql, c.get("userId")!)).find((i) => i.id === id));
  });

  /** A common print's files: the one file as it was uploaded, or a zip of them all when there are several. */
  r.get("/common/items/:id/download", requireUser, async (c) => {
    const { title, files } = await itemFiles(sql, c.get("userId")!, Number(param(c, "id")));
    if (files.length === 1) {
      const [f] = files;
      return new Response(Readable.toWeb(createReadStream(f.path)) as ReadableStream, {
        headers: { "Content-Type": "application/octet-stream", "Content-Length": String(statSync(f.path).size), "Content-Disposition": disposition("attachment", f.name), "Cache-Control": "private, no-store" },
      });
    }
    const name = `${title.replace(/[^A-Za-z0-9._ -]+/g, "-").trim().slice(0, 80) || "common-print"}.zip`;
    return new Response(Readable.toWeb(zipStream(files)) as ReadableStream, { headers: { "Content-Type": "application/zip", "Content-Disposition": disposition("attachment", name), "Cache-Control": "private, no-store" } });
  });

  r.patch("/common/items/:id", runPrinters, async (c) => {
    const b = z.object({ title: z.string().min(1).max(120) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await renameItem(sql, c.get("userId")!, Number(param(c, "id")), b.data.title);
    return c.json({ ok: true });
  });

  r.delete("/common/items/:id", runPrinters, async (c) => {
    await removeItem(sql, c.get("userId")!, Number(param(c, "id")));
    return c.json({ ok: true });
  });

  /** Print a common print next on a printer, in a filament: to the front of that printer's queue. */
  r.post("/common/print", runPrinters, async (c) => {
    const b = z.object({ itemId: z.number().int(), printerId: z.number().int(), filamentCode: z.string().min(1).max(20), count: z.number().int().min(1).max(10).optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await printFirst(sql, c.get("userId")!, b.data));
  });

  /** Take a queued common-print plate back off. */
  r.delete("/common/plates/:id", runPrinters, async (c) => {
    await cancelPlate(sql, c.get("userId")!, Number(param(c, "id")));
    return c.json({ ok: true });
  });

  r.get("/shelf", requireUser, async (c) => {
    const me = c.get("userId")!;
    const started = await shelfStarted(sql, me);
    return c.json({
      started,
      filaments: await filamentShelf(sql, me),
      spools: await listSpools(sql, me),
      orders: await listOrders(sql, me),
      barcodes: await listBarcodes(sql, me),
      starting: started ? [] : await startingCounts(sql, me),
    });
  });

  /** Set the shelf up from confirmed starting counts (an empty list starts it empty). */
  r.post("/shelf/start", runPrinters, async (c) => {
    const b = z.object({ counts: z.array(z.object({ code: filamentCode, grams: z.number().min(0).max(1_000_000) })).max(200) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    for (const x of b.data.counts) if (!(await knownFilament(x.code, c.get("userId")!))) return c.json({ error: `unknown filament ${x.code}` }, 400);
    await startShelf(sql, c.get("userId")!, b.data.counts);
    return c.json({ ok: true });
  });

  r.post("/shelf/spools", runPrinters, async (c) => {
    const b = z
      .object({ code: filamentCode, grams: z.number().positive().max(10_000).default(1000), count: z.number().int().min(1).max(50).default(1), note: z.string().trim().max(200).optional() })
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    if (!(await knownFilament(b.data.code, c.get("userId")!))) return c.json({ error: `unknown filament ${b.data.code}` }, 400);
    return c.json({ ids: await addSpools(sql, c.get("userId")!, b.data) });
  });

  r.patch("/shelf/spools/:id", runPrinters, async (c) => {
    const b = z
      .object({ grams: z.number().min(0).max(10_000).optional(), status: z.enum(["sealed", "open", "empty"]).optional(), note: z.string().trim().max(200).optional() })
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await updateSpool(sql, c.get("userId")!, Number(param(c, "id")), b.data);
    return c.json({ ok: true });
  });

  r.delete("/shelf/spools/:id", runPrinters, async (c) => {
    await removeSpool(sql, c.get("userId")!, Number(param(c, "id")));
    return c.json({ ok: true });
  });

  /** Spools you've ordered (PARSEC-T-43.2): on the way, not on the shelf. Adding or scanning one ticks it off. */
  const count = z.number().int().min(0).max(200);
  r.post("/shelf/orders", runPrinters, async (c) => {
    const b = z.object({ items: z.array(z.object({ code: filamentCode, count: count.min(1), grams: z.number().positive().max(10_000).optional() })).min(1).max(200) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    for (const x of b.data.items) if (!(await knownFilament(x.code, c.get("userId")!))) return c.json({ error: `unknown filament ${x.code}` }, 400);
    await orderSpools(sql, c.get("userId")!, b.data.items);
    return c.json({ orders: await listOrders(sql, c.get("userId")!) });
  });
  r.put("/shelf/orders/:code", runPrinters, async (c) => {
    const b = z.object({ count }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const code = param(c, "code");
    if (!(await knownFilament(code, c.get("userId")!))) return c.json({ error: `unknown filament ${code}` }, 400);
    await setOrdered(sql, c.get("userId")!, code, b.data.count);
    return c.json({ orders: await listOrders(sql, c.get("userId")!) });
  });
  /** They're here: each becomes a sealed spool. `codes` for some of them. */
  r.post("/shelf/orders/arrived", runPrinters, async (c) => {
    const b = z.object({ codes: z.array(filamentCode).max(200).optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json({ added: await ordersArrived(sql, c.get("userId")!, b.data.codes) });
  });

  /** A scanned box (PARSEC-T-14.2): a barcode Parsec knows adds its spool; an unknown one comes back to be named. */
  r.post("/shelf/scan", runPrinters, async (c) => {
    const b = z.object({ text: z.string().max(500) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await scanBarcode(sql, c.get("userId")!, b.data.text));
  });

  r.post("/shelf/barcodes", runPrinters, async (c) => {
    const b = z
      .object({ text: z.string().min(1).max(500), format: z.string().max(40).optional(), code: filamentCode, grams: z.number().positive().max(10_000) })
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    if (!(await knownFilament(b.data.code, c.get("userId")!))) return c.json({ error: `unknown filament ${b.data.code}` }, 400);
    return c.json(await learnBarcode(sql, c.get("userId")!, b.data));
  });

  r.delete("/shelf/barcodes", runPrinters, async (c) => {
    const b = z.object({ text: z.string().min(1).max(500) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await forgetBarcode(sql, c.get("userId")!, b.data.text);
    return c.json({ ok: true });
  });

  r.get("/printer-library", (c) =>
    c.json(printerLibrary(SEED_DIR).map((p) => ({ key: p.key, name: p.name, bed: p.bed, exclude: p.exclude, extruders: p.extruders, presets: p.presets, nozzles: nozzlesFor(SEED_DIR, p.key) }))),
  );

  /** Every filament Parsec can print in (PARSEC-T-22.2): Bambu Studio's filament lines, from the slicer's catalogue. */
  r.get("/materials", (c) => {
    const cat = catalogue(SEED_DIR);
    return c.json({ source: cat.source, version: cat.version, materials: allMaterials() });
  });

  /** Your colours of every material, or `?material=` one: Bambu's and the ones you added (PARSEC-T-22.2). */
  r.get("/filament-colours", requireUser, async (c) => {
    const want = c.req.query("material");
    const material = want === undefined ? undefined : parseMaterial(want);
    if (want !== undefined && !material) return c.json({ error: `${want} isn't a filament ${BRAND.name} knows` }, 400);
    return c.json(await userColours(sql, c.get("userId")!, material ?? undefined));
  });

  const ColourInput = z.object({
    name: z.string().trim().min(1).max(60),
    hex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
    costPerKg: z.number().min(0).max(10_000).nullable().optional(),
    maker: z.string().trim().max(40).nullable().optional(),
  });
  r.post("/filament-colours", runPrinters, async (c) => {
    const b = ColourInput.extend({ material: materialField }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    try {
      return c.json(await addColour(sql, c.get("userId")!, b.data));
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400);
    }
  });
  r.patch("/filament-colours/:code", runPrinters, async (c) => {
    const b = ColourInput.partial().safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    try {
      await updateColour(sql, c.get("userId")!, param(c, "code"), b.data);
      return c.json({ ok: true });
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400);
    }
  });
  r.delete("/filament-colours/:code", runPrinters, async (c) => {
    try {
      await deleteColour(sql, c.get("userId")!, param(c, "code"));
      return c.json({ ok: true });
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400);
    }
  });

  r.get("/printers", requireUser, async (c) => c.json(await userPrinters(sql, c.get("userId")!)));

  /** Your printers right now (PARSEC-T-17.2): temperatures, fans, the AMS, errors, from each one's status report. */
  r.get("/printers/live", requireUser, async (c) => c.json(await printersLive(sql, c.get("userId")!)));

  /**
   * The same, as it changes: one `printer` event per printer at first, then one each time it reports (at most once a
   * second each) or connects or drops. Browsers reconnect on their own if the stream breaks.
   */
  r.get("/printers/live/stream", requireUser, (c) => {
    const userId = c.get("userId")!;
    return streamSSE(c, async (stream) => {
      const first = await printersLive(sql, userId);
      const mine = new Set(first.map((p) => p.id));
      for (const p of first) await stream.writeSSE({ event: "printer", data: JSON.stringify(p) });
      const pending = new Map<number, ReturnType<typeof setTimeout>>();
      const send = async (id: number) => {
        pending.delete(id);
        if (stream.aborted) return;
        const [p] = await printersLive(sql, userId, id);
        if (p) await stream.writeSSE({ event: "printer", data: JSON.stringify(p) }).catch(() => {});
      };
      const later = (id: number, ms: number) => {
        if (!mine.has(id) || pending.has(id)) return;
        pending.set(id, setTimeout(() => void send(id).catch(() => {}), ms));
      };
      const onReport = (id: number) => later(id, 1000);
      const onStatus = (id: number) => later(id, 100);
      printerEvents.on("report", onReport);
      printerEvents.on("status", onStatus);
      // Keep proxies from closing a quiet stream.
      const ping = setInterval(() => void stream.writeSSE({ event: "ping", data: "" }).catch(() => {}), 25_000);
      await new Promise<void>((done) => stream.onAbort(() => done()));
      clearInterval(ping);
      for (const t of pending.values()) clearTimeout(t);
      printerEvents.off("report", onReport);
      printerEvents.off("status", onStatus);
    });
  });

  const frames = new Map<number, { bytes: Uint8Array; at: number }>();
  const FRAME_KEEP_MS = 5 * 60_000;
  /**
   * The camera (PARSEC-T-17.3), owner only: an MJPEG stream for browsers that can't play the WebSocket live view.
   * From go2rtc, which reads the printer only while asked.
   */
  const camera = async (c: Context<Env>, path: (name: string) => string, type: string) => {
    const base = cameraBase();
    if (!base) return c.json({ error: "the camera service isn't running" }, 503);
    const id = await ownedPrinter(sql, c.get("userId")!, Number(param(c, "id")));
    if (!id) return c.json({ error: "no such printer, or its live status isn't set up" }, 404);
    await requireLivePrinter(sql, id);
    const res = await fetch(`${base}${path(streamName(id))}`, { signal: c.req.raw.signal }).catch(() => null);
    if (!res?.ok || !res.body) return c.json({ error: "the printer's camera didn't answer: check LAN Only Liveview is on at the printer" }, 502);
    return new Response(res.body, { headers: { "Content-Type": res.headers.get("content-type") ?? type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  };
  /**
   * A still, kept per printer for FRAME_KEEP_MS so opening or reloading Printers doesn't wake every camera: the printer
   * is asked again only when the kept frame is older, or `?fresh=1` says so (the refresh button). `X-Frame-At` says
   * when it was taken.
   */
  r.get("/printers/:id/camera/frame.jpg", requireUser, async (c) => {
    const base = cameraBase();
    if (!base) return c.json({ error: "the camera service isn't running" }, 503);
    const id = await ownedPrinter(sql, c.get("userId")!, Number(param(c, "id")));
    if (!id) return c.json({ error: "no such printer, or its live status isn't set up" }, 404);
    await requireLivePrinter(sql, id);
    let f = frames.get(id);
    if (!f || c.req.query("fresh") === "1" || Date.now() - f.at > FRAME_KEEP_MS) {
      const res = await fetch(`${base}/api/frame.jpeg?src=${streamName(id)}`, { signal: c.req.raw.signal }).catch(() => null);
      const bytes = res?.ok ? new Uint8Array(await res.arrayBuffer()) : null;
      if (bytes?.length) frames.set(id, (f = { bytes, at: Date.now() }));
      else if (!f) return c.json({ error: "the printer's camera didn't answer: check LAN Only Liveview is on at the printer" }, 502);
    }
    return new Response(f.bytes, {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-At": new Date(f.at).toISOString() },
    });
  });
  r.get("/printers/:id/camera/stream.mjpeg", requireUser, (c) => camera(c, (n) => `/api/stream.mjpeg?src=${n}-mjpeg`, "multipart/x-mixed-replace"));

  /**
   * Control a printer (PARSEC-T-17.4), owner only: pause, resume, stop (which must say `confirm: true`), speed, light,
   * temperatures, fans, homing and moving, the AMS, AI detection, clearing an error. Refused with the reason when the
   * printer's state doesn't allow it. Every command, sent or not, goes in the printer's command log.
   */
  // Owners and anyone it's shared with at Control (PARSEC-P-19); printerForCommand checks.
  r.post("/printers/:id/command", requireUser, async (c) => {
    const b = Command.safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const userId = c.get("userId")!;
    const p = await printerForCommand(sql, userId, Number(param(c, "id")));
    if (!p) return c.json({ error: "no such printer" }, 404);
    await requireLivePrinter(sql, p.id);
    if (p.connection === "cloud") return c.json({ error: CLOUD_CONTROL, connection: "cloud" }, 409);
    if (!p.watched) return c.json({ error: "set up live status for this printer first (over the LAN, or through a relay)" }, 409);
    const { label, payloads } = buildCommand(b.data, p.prefix, p.report);
    const log = (ok: boolean, error: string | null) =>
      sql`insert into printer_commands (printer_id, user_id, kind, label, payload, ok, error) values (${p.id}, ${userId}, ${b.data.kind}, ${label}, ${sql.json(payloads as never)}, ${ok}, ${error})`;
    const why = refusal(b.data, p.telemetry, p.prefix);
    if (why) {
      void diag(sql, "command.refused", { level: "info", printerId: p.id, message: why, detail: { kind: b.data.kind, label } });
      await log(false, why);
      return c.json({ error: `Not sent: ${why}.` }, 409);
    }
    if (!watcher?.command) {
      await log(false, "printer watching is off");
      return c.json({ error: "printer watching is off on this server" }, 503);
    }
    try {
      await watcher.command(p.id, payloads);
    } catch (e) {
      void diag(sql, "command.failed", { level: "warn", printerId: p.id, message: (e as Error).message, detail: { kind: b.data.kind, label, err: e } });
      await log(false, (e as Error).message);
      return c.json({ error: `Not sent: ${(e as Error).message}.` }, 502);
    }
    await log(true, null);
    return c.json({ ok: true, label });
  });

  /** How a send is going (PARSEC-T-17.5): slicing, uploading, starting, sent, or failed with why. Owner only. */
  r.get("/printers/:id/sends/:sendId", requireUser, async (c) => {
    const [s2] = await sql`
      select ps.id, ps.status, ps.error, ps.file, ps.plate_id as "plateId", ps.created_at as "createdAt", ps.updated_at as "updatedAt"
      from printer_sends ps join printers p on p.id = ps.printer_id
      where ps.id = ${Number(param(c, "sendId"))} and ps.printer_id = ${Number(param(c, "id"))} and p.id in ${reachablePrinters(sql, c.get("userId")!)}`;
    return s2 ? c.json(s2) : c.json({ error: "no such send" }, 404);
  });

  /** The printer's jobs, newest first, as the watcher saw them start and end (PARSEC-T-17.5). Owner only. */
  r.get("/printers/:id/jobs", requireUser, async (c) => {
    const userId = c.get("userId")!;
    const see = sql`(p.owner_id = ${userId} or pj.public or exists (select 1 from project_access m where m.project_id = pj.id and m.user_id = ${userId}))`;
    const rows = await sql`
      -- A file name says which project it's from, so one you can't see keeps that to itself too.
      select j.id, case when pj.id is null or ${see} then j.name else 'Someone else''s plate' end as name, j.started_at as "startedAt", j.ended_at as "endedAt", j.result, j.print_error as "printError",
        pl.id as "plateId", pl.seq,
        -- Someone else's project on a shared printer isn't named (PARSEC-P-19).
        case when ${see} then pj.slug else '' end as slug,
        case when pj.id is null or ${see} then pj.name else 'Someone else''s project' end as project,
        f.name as filament, f.hex
      from printer_jobs j join printers p on p.id = j.printer_id
        left join plates pl on pl.id = j.plate_id left join projects pj on pj.id = pl.project_id left join filaments f on f.code = pl.filament_code
      where j.printer_id = ${Number(param(c, "id"))} and p.id in ${reachablePrinters(sql, userId)}
      order by j.started_at desc limit 30`;
    return c.json(rows);
  });

  /** Timelapses on the printer's storage (PARSEC-T-17.5), and each one's video and thumbnail. Owner only. */
  /** The printer, if you may watch it (yours or shared with you) and its live status is set up. */
  const ownsWatched = async (c: Context<Env>) => {
    const id = Number(param(c, "id"));
    if (!reaches(await printerAccess(sql, c.get("userId"), id), "watch")) return null;
    // The printer's storage is only reachable over the LAN, and on hosted only on a plan with live printers.
    const [l] = await sql`select 1 from printer_lan where printer_id = ${id} and enabled`;
    if (l) await requireLivePrinter(sql, id);
    return l ? id : null;
  };
  r.get("/printers/:id/timelapses", requireUser, async (c) => {
    const id = await ownsWatched(c);
    if (!id) return c.json({ error: "no such printer, or its live status isn't set up" }, 404);
    try {
      return c.json(await listTimelapses(sql, config.secretKey, id));
    } catch (e) {
      return c.json({ error: (e as Error).message }, 502);
    }
  });
  const fromPrinter = async (c: Context<Env>, path: (name: string) => string, type: string, download: boolean) => {
    const id = await ownsWatched(c);
    const name = param(c, "name");
    if (!id || !safeName(name)) return c.json({ error: "no such file" }, 404);
    const pass = new PassThrough();
    const done = downloadFromPrinter(sql, config.secretKey, id, path(name), pass);
    done.then(() => pass.end(), (e) => pass.destroy(e as Error));
    return new Response(Readable.toWeb(pass) as ReadableStream, {
      headers: { "Content-Type": type, "Cache-Control": "private, max-age=3600", ...(download ? { "Content-Disposition": `attachment; filename="${name}"` } : {}) },
    });
  };
  r.get("/printers/:id/timelapses/:name", requireUser, (c) => fromPrinter(c, (n) => `/timelapse/${n}`, "video/mp4", true));
  r.get("/printers/:id/timelapses/:name/thumbnail", requireUser, (c) => fromPrinter(c, (n) => `/timelapse/thumbnail/${n.replace(/\.\w+$/, ".jpg")}`, "image/jpeg", false));

  /** The printer's command log, newest first (owner only). */
  r.get("/printers/:id/commands", requireUser, async (c) => {
    const rows = await sql`
      select pc.id, pc.at, pc.kind, pc.label, pc.ok, pc.error, coalesce(nullif(u.display_name, ''), u.email) as who
      from printer_commands pc join printers p on p.id = pc.printer_id left join users u on u.id = pc.user_id
      where pc.printer_id = ${Number(param(c, "id"))} and p.id in ${reachablePrinters(sql, c.get("userId")!)}
      order by pc.at desc limit 50`;
    return c.json(rows);
  });

  /** What a printer actually sent, merged (owner only): for checking a field Parsec doesn't show yet. */
  r.get("/printers/:id/report", requireUser, async (c) => {
    const r2 = await printerReport(sql, c.get("userId")!, Number(param(c, "id")));
    return r2 ? c.json(r2) : c.json({ error: "no such printer" }, 404);
  });

  r.post("/printers", runPrinters, async (c) => {
    const b = z.object({ model: z.string().min(1).max(40), name: z.string().trim().max(60).optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const added = await addPrinter(sql, SEED_DIR, c.get("userId")!, b.data);
    await audit(sql, { actorId: c.get("userId"), action: "printer.added", ip: clientIp(c), detail: { model: b.data.model, name: b.data.name } });
    return c.json(added);
  });

  r.patch("/printers/:id", runPrinters, async (c) => {
    const b = z
      .object({
        name: z.string().trim().min(1).max(60).optional(),
        // The nozzle (PARSEC-T-22.3): its size in mm and what it's made of (null: not known).
        nozzle: z.number().positive().max(2).optional(),
        nozzleType: z.enum(["stainless_steel", "hardened_steel", "tungsten_carbide"]).nullable().optional(),
      })
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const id = Number(param(c, "id"));
    if (b.data.name) await renamePrinter(sql, c.get("userId")!, id, b.data.name);
    if (b.data.nozzle !== undefined || b.data.nozzleType !== undefined) {
      const projects = await setNozzle(sql, SEED_DIR, c.get("userId")!, id, b.data);
      await audit(sql, { actorId: c.get("userId"), action: "printer.nozzle", ip: clientIp(c), detail: { printerId: id, nozzle: b.data.nozzle, nozzleType: b.data.nozzleType } });
      for (const pid of projects) await replan(sql, pid, c.get("userId")!, "printer nozzle");
    }
    return c.json({ ok: true });
  });

  r.delete("/printers/:id", runPrinters, async (c) => {
    await removePrinter(sql, c.get("userId")!, Number(param(c, "id")));
    await audit(sql, { actorId: c.get("userId"), action: "printer.removed", ip: clientIp(c), detail: { printerId: Number(param(c, "id")) } });
    return c.json({ ok: true });
  });

  /** Watching a printer over the LAN (PARSEC-T-9.2): its address, serial and status. The access code never comes back. */
  /** Who a printer of yours is shared with (PARSEC-P-19). */
  r.get("/printers/:id/shares", runPrinters, async (c) => c.json({ shares: await printerShares(sql, c.get("userId")!, Number(param(c, "id"))), groups: await printerGroups(sql, Number(param(c, "id"))) }));

  /** Share it with someone who has an account (`email`), change their level, or stop (`access: null`, by `userId`). */
  r.put("/printers/:id/shares", runPrinters, async (c) => {
    const b = z
      .object({ email: z.string().trim().min(3).max(320).optional(), userId: z.string().uuid().optional(), access: z.enum(PRINTER_LEVELS).nullable() })
      .refine((x) => x.email || x.userId, "an email or a userId")
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const id = Number(param(c, "id"));
    const r = await setPrinterShare(sql, { actorId: c.get("userId")!, ip: clientIp(c), secretKey: config.secretKey, baseUrl: config.baseUrl }, id, b.data, b.data.access);
    return c.json({ ...r, shares: await printerShares(sql, c.get("userId")!, id) });
  });

  /** Share a printer of yours with a group at watch, use or control (PARSEC-T-35.3); `access: null` stops. */
  r.put("/printers/:id/groups/:groupId", runPrinters, async (c) => {
    const b = z.object({ access: z.enum(PRINTER_LEVELS).nullable() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const id = Number(param(c, "id"));
    const [p] = await sql<{ id: number; name: string }[]>`select id, name from printers where id = ${id} and owner_id = ${c.get("userId")!}`;
    if (!p) return c.json({ error: "no such printer" }, 404);
    await setPrinterGroup(sql, { actorId: c.get("userId")!, ip: clientIp(c) }, p, Number(param(c, "groupId")), b.data.access);
    return c.json({ groups: await printerGroups(sql, id) });
  });

  /** People to share with: those you already share something with; an admin's `?q=` searches everyone. */
  r.get("/people", requireUser, async (c) => {
    const userId = c.get("userId")!;
    return c.json(await people(sql, userId, { q: c.req.query("q"), everyone: await userCan(sql, userId, "admin.users") }));
  });

  r.get("/printers/:id/lan", requireUser, async (c) => c.json(await printerLan(sql, c.get("userId")!, Number(param(c, "id")))));

  r.put("/printers/:id/lan", runPrinters, async (c) => {
    const b = z
      .object({
        host: z.string().trim().min(1).max(253),
        // Left out or blank: read from the printer's certificate.
        serial: z.union([z.literal(""), z.string().trim().regex(/^[A-Za-z0-9]{6,32}$/, "letters and digits, as on the printer's Device screen")]).optional(),
        accessCode: z.string().trim().regex(/^[A-Za-z0-9]{4,32}$/, "letters and digits, as on the printer's network screen").optional(),
        enabled: z.boolean(),
      })
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await savePrinterLan(sql, config.secretKey, c.get("userId")!, Number(param(c, "id")), b.data);
    await audit(sql, { actorId: c.get("userId"), action: "printer.lan_saved", ip: clientIp(c), detail: { printerId: Number(param(c, "id")), host: b.data.host, enabled: b.data.enabled, newCode: !!b.data.accessCode } });
    await watcher?.sync();
    void syncCamerasNow();
    return c.json(await printerLan(sql, c.get("userId")!, Number(param(c, "id"))));
  });

  r.delete("/printers/:id/lan", runPrinters, async (c) => {
    await deletePrinterLan(sql, c.get("userId")!, Number(param(c, "id")));
    await audit(sql, { actorId: c.get("userId"), action: "printer.lan_removed", ip: clientIp(c), detail: { printerId: Number(param(c, "id")) } });
    await watcher?.sync();
    void syncCamerasNow();
    return c.json({ ok: true });
  });

  /** Watch it over the LAN, through Bambu's cloud, or not at all (PARSEC-T-21.4). Both sets of settings are kept. */
  r.put("/printers/:id/connection", runPrinters, async (c) => {
    const b = z.object({ kind: z.enum(["none", "lan", "cloud", "relay"]) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const id = Number(param(c, "id"));
    const { from, to } = await setConnection(sql, c.get("userId")!, id, b.data.kind);
    if (from !== to) {
      await audit(sql, { actorId: c.get("userId"), action: "printer.connection", ip: clientIp(c), detail: { printerId: id, from, to } });
      void diag(sql, "conn.switched", { printerId: id, message: `switched from ${from} to ${to}`, detail: { from, to } });
    }
    await watcher?.sync();
    void syncCamerasNow();
    return c.json(await printerLan(sql, c.get("userId")!, id));
  });

  // ---------- relays (PARSEC-T-23.4) ----------

  /** Your relays: whether each is connected, and the printers it reaches. */
  r.get("/relays", runPrinters, async (c) => c.json(await listRelays(sql, c.get("userId")!)));

  /** A one-time code to type into a new relay, good for 15 minutes. */
  r.post("/relays/pairing", runPrinters, async (c) => {
    const p = await createPairing(sql, c.get("userId")!);
    await audit(sql, { actorId: c.get("userId"), action: "relay.pairing", ip: clientIp(c), detail: { expiresAt: p.expiresAt } });
    return c.json(p);
  });

  r.patch("/relays/:id", runPrinters, async (c) => {
    const b = z.object({ name: z.string().trim().min(1).max(60) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await renameRelay(sql, c.get("userId")!, Number(param(c, "id")), b.data.name);
    await watcher?.sync();
    return c.json({ ok: true });
  });

  /** Remove a relay: its secret stops working and its printers go back to showing the plan. */
  r.delete("/relays/:id", runPrinters, async (c) => {
    const id = Number(param(c, "id"));
    const printers = await revokeRelay(sql, c.get("userId")!, id);
    await audit(sql, { actorId: c.get("userId"), action: "relay.removed", ip: clientIp(c), detail: { relayId: id, printers } });
    await watcher?.sync();
    return c.json({ ok: true, printers });
  });

  /** Watch this printer through one of your relays, as the printer it reaches with this serial. */
  r.put("/printers/:id/relay", runPrinters, async (c) => {
    const b = z.object({ relayId: z.number().int(), serial: z.string().trim().min(6).max(32), enabled: z.boolean().default(true) }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const id = Number(param(c, "id"));
    const userId = c.get("userId")!;
    await attachRelayPrinter(sql, userId, id, b.data);
    const { from, to } = b.data.enabled ? await setConnection(sql, userId, id, "relay") : { from: null, to: null };
    await audit(sql, { actorId: userId, action: "printer.relay_saved", ip: clientIp(c), detail: { printerId: id, relayId: b.data.relayId, serial: b.data.serial, enabled: b.data.enabled } });
    if (from !== to) void diag(sql, "conn.switched", { printerId: id, message: `switched from ${from} to ${to}`, detail: { from, to } });
    await watcher?.sync();
    return c.json(await printerLan(sql, userId, id));
  });

  r.delete("/printers/:id/relay", runPrinters, async (c) => {
    const id = Number(param(c, "id"));
    await detachRelayPrinter(sql, c.get("userId")!, id);
    await audit(sql, { actorId: c.get("userId"), action: "printer.relay_removed", ip: clientIp(c), detail: { printerId: id } });
    await watcher?.sync();
    return c.json({ ok: true });
  });

  /** How a printer's connection has been (PARSEC-T-21.5): connects, drops and errors this week, and uptime. Owner only. */
  r.get("/printers/:id/connection/history", runPrinters, async (c) => {
    const id = Number(param(c, "id"));
    const [p] = await sql`select 1 from printers where id = ${id} and owner_id = ${c.get("userId")!}`;
    if (!p) return c.json({ error: "no such printer" }, 404);
    const events = await sql<{ at: Date; level: string; kind: string; message: string; detail: Record<string, unknown> }[]>`
      select at, level, kind, message, detail from diag_events
      where printer_id = ${id} and (kind like 'conn.%' or kind like 'cloud.%') and at > now() - interval '7 days'
      order by at desc limit 60`;
    const [health] = await connectionHealth(sql, [24, 168], new Date(), id);
    return c.json({ events: events.map((e) => ({ at: e.at, level: e.level, kind: e.kind, message: e.message, transport: (e.detail?.transport as string | undefined) ?? null })), windows: health?.windows ?? [] });
  });

  r.get("/me/storage", requireUser, async (c) => c.json(await storageUsage(sql, c.get("userId")!)));

  // ---------- alerts (PARSEC-T-17.6): browser only, since the Bark URL carries the device key ----------

  r.get("/me/alerts", requireUser, async (c) => {
    const userId = c.get("userId")!;
    const s2 = await alertSettings(sql, config.secretKey, userId);
    const b = s2.barkUrl ? parseBarkUrl(s2.barkUrl) : null;
    // `mark` lets a browser find its own row: a fingerprint of the address only it knows.
    const devices = await sql`select id, label, channels, left(encode(sha256(endpoint::bytea), 'hex'), 16) as mark, created_at as "createdAt", last_ok_at as "lastOkAt" from push_subscriptions where user_id = ${userId} order by id`;
    // The key never comes back: only which server it's on.
    return c.json({ bark: { set: !!s2.barkUrl, server: b?.origin ?? null, ...s2.bark }, quiet: s2.quiet, tz: (await handsOn(sql, userId)).tz, devices, vapidPublicKey: (await vapidKeys(sql, config.secretKey)).publicKey });
  });

  const Channels = z.object({ errors: z.boolean(), failed: z.boolean(), finished: z.boolean() });
  r.put("/me/alerts", requireUser, async (c) => {
    const b = z
      .object({
        barkUrl: z.union([z.null(), z.string().trim().max(500).refine((u) => parseBarkUrl(u) !== null, "paste the Bark push URL: https://your-bark-server/your-device-key")]).optional(),
        bark: Channels.optional(),
        // Quiet hours (PARSEC-T-46.1), in minutes after midnight in their own time zone; null turns them off.
        quiet: z
          .object({ from: z.number().int().min(0).max(1439), to: z.number().int().min(0).max(1439), through: z.array(z.enum(["errors", "failed", "finished"])).max(3) })
          .refine((q) => q.from !== q.to, "quiet hours start and end at different times")
          .nullable()
          .optional(),
      })
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await saveAlertSettings(sql, config.secretKey, c.get("userId")!, b.data);
    return c.json({ ok: true });
  });

  r.post("/me/alerts/devices", requireUser, async (c) => {
    const b = z.object({ endpoint: z.string().url().max(2000), keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }), label: z.string().trim().max(80).default("") }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    if (!/^https:\/\//.test(b.data.endpoint)) return c.json({ error: "not a push service address" }, 400);
    await sql`
      insert into push_subscriptions (user_id, endpoint, p256dh, auth, label) values (${c.get("userId")!}, ${b.data.endpoint}, ${b.data.keys.p256dh}, ${b.data.keys.auth}, ${b.data.label})
      on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label`;
    return c.json({ ok: true });
  });

  /** What one browser or phone hears about, or its name (PARSEC-T-46.1). */
  r.patch("/me/alerts/devices/:id", requireUser, async (c) => {
    const b = z.object({ channels: Channels.optional(), label: z.string().trim().min(1).max(80).optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const [d] = await sql`
      update push_subscriptions set channels = coalesce(${b.data.channels ? sql.json(b.data.channels) : null}, channels), label = coalesce(${b.data.label ?? null}, label)
      where id = ${Number(param(c, "id"))} and user_id = ${c.get("userId")!} returning id`;
    return d ? c.json({ ok: true }) : c.json({ error: "no such browser" }, 404);
  });

  r.delete("/me/alerts/devices/:id", requireUser, async (c) => {
    await sql`delete from push_subscriptions where id = ${Number(param(c, "id"))} and user_id = ${c.get("userId")!}`;
    return c.json({ ok: true });
  });

  /** A test alert on one channel, so you know it arrives. */
  r.post("/me/alerts/test", requireUser, async (c) => {
    const b = z.object({ channel: z.enum(["bark", "web"]), device: z.number().int().optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    const userId = c.get("userId")!;
    const test = { kind: "errors" as const, title: `${BRAND.name}: test alert`, body: "Printer errors, failed prints and finished plates will look like this.", key: `test:${Date.now()}` };
    try {
      if (b.data.channel === "bark") {
        const s2 = await alertSettings(sql, config.secretKey, userId);
        if (!s2.barkUrl) return c.json({ error: "save your Bark URL first" }, 409);
        await sendBark(s2.barkUrl, test, `${config.baseUrl}/printers`);
        return c.json({ ok: true });
      }
      const n = await sendWeb(sql, config.secretKey, config.baseUrl, userId, test, `${config.baseUrl}/printers`, { device: b.data.device });
      return n ? c.json({ ok: true, devices: n }) : c.json({ error: "no browser took it: turn on notifications on this device first" }, 409);
    } catch (e) {
      return c.json({ error: `Not sent: ${(e as Error).message}` }, 502);
    }
  });

  // ---------- API tokens (PARSEC-T-12.1): made and revoked in the browser only (routes/auth.ts keeps tokens out) ----------

  // ---------- hands-on hours (PARSEC-T-16.8): when you're around to start plates; finish dates follow ----------
  r.get("/me/hands-on", requireUser, async (c) => c.json(await handsOn(sql, c.get("userId")!)));
  r.put("/me/hands-on", requireUser, async (c) => {
    const b = HandsOnSchema.safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await saveHandsOn(sql, c.get("userId")!, b.data as HandsOn);
    return c.json(await handsOn(sql, c.get("userId")!));
  });

  // ---------- time away: nothing starts on your printers until you're back ----------
  r.get("/me/away", requireUser, async (c) => c.json({ away: (await awayFor(sql, [c.get("userId")!])).get(c.get("userId")!) ?? [] }));
  r.post("/me/away", requireUser, async (c) => {
    const b = z
      .object({ from: z.coerce.date(), to: z.coerce.date(), note: z.string().trim().max(200).default("") })
      .refine((x) => x.to > x.from && x.to.getTime() - x.from.getTime() <= LONGEST_OUT, "up to 90 days, ending after it starts")
      .refine((x) => x.to.getTime() > Date.now() && x.from.getTime() < Date.now() + 366 * 86400_000, "sometime in the next year")
      .safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    return c.json(await addAway(sql, c.get("userId")!, b.data));
  });
  r.delete("/me/away/:id", requireUser, async (c) => {
    const id = Number(param(c, "id"));
    if (!Number.isInteger(id) || !(await removeAway(sql, c.get("userId")!, id))) return c.json({ error: "no such time" }, 404);
    return c.json({ ok: true });
  });

  // ---------- electricity (PARSEC-P-20): $/kWh for the Stats page's print costs; null goes back to the US average ----------
  r.get("/me/power-rate", requireUser, async (c) => c.json(await powerRate(sql, c.get("userId")!)));
  r.put("/me/power-rate", requireUser, async (c) => {
    const b = z.object({ rate: z.number().min(0).max(9.99).nullable() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    await sql`update users set power_rate = ${b.data.rate} where id = ${c.get("userId")!}`;
    return c.json(await powerRate(sql, c.get("userId")!));
  });

  r.get("/me/tokens", requireUser, async (c) => c.json(await listTokens(sql, c.get("userId")!)));

  r.post("/me/tokens", makeTokens, async (c) => {
    const b = z.object({ name: z.string().trim().min(1).max(60), scope: z.enum(["read", "write"]), days: z.number().int().min(1).max(3650).nullable().optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    try {
      const t = await createToken(sql, c.get("userId")!, b.data);
      await audit(sql, { actorId: c.get("userId"), action: "token.created", detail: { name: t.name, scope: t.scope, tokenId: t.id, expiresAt: t.expiresAt } });
      return c.json(t);
    } catch (e) {
      if (e instanceof TokenError) return c.json({ error: e.message }, 400);
      throw e;
    }
  });

  r.delete("/me/tokens/:id", requireUser, async (c) => {
    const done = await revokeToken(sql, c.get("userId")!, Number(param(c, "id")));
    if (!done) return c.json({ error: "no such token" }, 404);
    await audit(sql, { actorId: c.get("userId"), action: "token.revoked", targetUserId: done.userId, detail: { name: done.name, tokenId: Number(param(c, "id")) } });
    return c.json({ ok: true });
  });

  // ---------- your sessions (PARSEC-T-34.3) ----------
  r.get("/me/sessions", requireUser, async (c) => {
    const rows = await listSessions(sql, c.get("userId")!);
    return c.json({ sessions: rows.map(({ email: _e, name: _n, ...s }) => ({ ...s, current: s.id === c.get("sessionId") })) });
  });

  r.delete("/me/sessions/:id", requireUser, async (c) => {
    if (!(await revokeSession(sql, param(c, "id"), c.get("userId")!))) return c.json({ error: "no such session" }, 404);
    await audit(sql, { actorId: c.get("userId"), action: "session.revoked", targetUserId: c.get("userId"), detail: { session: param(c, "id").slice(0, 8), current: param(c, "id") === c.get("sessionId") } });
    return c.json({ ok: true });
  });

  r.post("/me/sessions/end-others", requireUser, async (c) => {
    const n = await revokeAllBut(sql, c.get("sessionId") ?? "00000000-0000-0000-0000-000000000000", c.get("userId")!);
    await audit(sql, { actorId: c.get("userId"), action: "session.others_revoked", targetUserId: c.get("userId"), detail: { sessions: n } });
    return c.json({ sessions: n });
  });

  /** Your own name (PARSEC-T-34.6). */
  r.patch("/me", requireUser, async (c) => {
    const b = z.object({ displayName: z.string().trim().max(80).optional(), printFrom: z.enum(["studio", "app"]).optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    // How they like to print: the file for Bambu Studio, or started from here (PARSEC-T-39.3).
    if (b.data.printFrom) await sql`update users set print_from = ${b.data.printFrom} where id = ${c.get("userId")!}`;
    if (b.data.displayName === undefined) return c.json({ ok: true, printFrom: b.data.printFrom });
    const [cur] = await sql<{ display_name: string }[]>`select display_name from users where id = ${c.get("userId")!}`;
    await sql`update users set display_name = ${b.data.displayName} where id = ${c.get("userId")!}`;
    await audit(sql, { actorId: c.get("userId"), action: "user.renamed", targetUserId: c.get("userId"), detail: { from: cur?.display_name ?? "", to: b.data.displayName } });
    return c.json({ displayName: b.data.displayName });
  });

  /** Everything of yours, as a file (PARSEC-T-36.5). */
  r.get("/me/export", requireUser, async (c) => exportAccount(c, sql, c.get("userId")!));

  /** Bring in a project exported from here or another install (PARSEC-T-36.5). The body is the zip. */
  r.post("/projects/import", requireUser, async (c) => {
    if (!c.req.raw.body) return c.json({ error: "send the export's zip as the body" }, 400);
    const dir = mkdtempSync(joinPath(tmpdir(), "parsec-upload-"));
    try {
      const file = joinPath(dir, "project.zip");
      let bytes = 0;
      const limit = 20 * 1024 ** 3;
      const body = Readable.fromWeb(c.req.raw.body as never).on("data", (b: Buffer) => {
        bytes += b.length;
        if (bytes > limit) body.destroy(new Error("too big"));
      });
      await pipe(body, createWriteStream(file));
      const r2 = await importProject(sql, c.get("userId")!, file);
      void replan(sql, r2.id, c.get("userId")!, "imported").catch(() => {});
      return c.json(r2);
    } finally {
      rmTmp(dir, { recursive: true, force: true });
    }
  });

  /** Group names, to share a project or printer with one (PARSEC-T-35.3). */
  r.get("/groups", requireUser, async (c) => c.json({ groups: await groupNames(sql) }));

  /** Admin: an invite that lets someone create their own projects (PARSEC-REQ-020). */
  r.post("/invites", requirePermission(sql, "admin.users"), async (c) => {
    const b = z.object({ note: z.string().max(200).optional(), role: z.string().min(1).max(40).optional() }).safeParse(await body(c));
    if (!b.success) return bad(c, b.error);
    // Any role without admin permissions, that you hold all of (PARSEC-T-34.6); unset, Maker, as before.
    const role = b.data.role ?? "maker";
    const [ro] = await sql<{ name: string; permissions: string[] }[]>`select name, permissions from roles where id = ${role}`;
    if (!ro) return c.json({ error: `there's no role called ${role}` }, 400);
    if (ro.permissions.some((x) => x.startsWith("admin."))) return c.json({ error: "an invite can't hand out admin permissions; change their role once they're in" }, 403);
    await assertHolds(sql, c.get("userId")!, ro.permissions, `the ${ro.name} role`);
    const inv = await createInvite(sql, c.get("userId")!, { canCreateProjects: true, siteRole: role, note: b.data.note });
    return c.json({ url: new URL(`/invite/${inv.token}`, config.baseUrl).toString(), expiresAt: inv.expiresAt });
  });

  /** What an invite link offers, for the page that accepts it. */
  r.get("/invites/:token", async (c) => {
    const inv = await findInvite(sql, param(c, "token"));
    if (!inv) return c.json({ error: "this invite link has been used or has expired" }, 404);
    return c.json({ projectName: inv.projectName, role: inv.role, canCreateProjects: inv.canCreateProjects, roleName: inv.roleName, invitedBy: inv.invitedBy, expiresAt: inv.expiresAt });
  });

  r.post("/invites/:token/accept", requireUser, async (c) => {
    const inv = await redeemInvite(sql, param(c, "token"), c.get("userId")!);
    const [p] = inv.projectId ? await sql<{ slug: string }[]>`select slug from projects where id = ${inv.projectId}` : [];
    return c.json({ ok: true, slug: p?.slug ?? null });
  });

  return r;
}

/** The running printer watcher, if any, so saving LAN settings takes effect at once. */
let watcher: { sync: () => Promise<unknown>; command?: (printerId: number, payloads: Record<string, unknown>[]) => Promise<void> } | null = null;
export const setWatcher = (w: typeof watcher) => (watcher = w);
export const getWatcher = () => watcher;

export function apiRoutes() {
  const r = new Hono<Env>();
  r.onError((e, c) => {
    if (e instanceof ConflictError) return c.json({ error: e.message }, 409);
    if (e instanceof NotFound) return c.json({ error: e.message }, 404);
    if (e instanceof Forbidden || e instanceof PermissionDenied) return c.json({ error: e.message }, 403);
    // Hosted plans (PARSEC-T-23.2): what the printer owner's plan doesn't include, and which plan does.
    if (e instanceof PlanRequired) return c.json({ error: e.message, needs: e.needs }, 402);
    if (e instanceof ShelfError) return c.json({ error: e.message }, 400);
    // An archive past the upload limits, or one that isn't a zip (PARSEC-T-25.4).
    if (e instanceof ZipLimitError) return c.json({ error: e.message }, 413);
    // The worker is still at it after 90 s (PARSEC-T-25.3): the page polls the job instead of waiting on Cloudflare.
    if (e instanceof WorkPending) return c.json({ pending: true, job: e.jobId, poll: `/api/jobs/${e.jobId}` }, 202);
    if (e instanceof ZipError) return c.json({ error: e.message }, 400);
    return serverError(c, e, "api");
  });
  // A long job's answer, for whoever asked for it (PARSEC-T-25.3): 202 while it runs, then its result or its error.
  r.get("/jobs/:id", requireUser, async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: "not found" }, 404);
    const a = await jobAnswer(sql, id, c.get("userId")!);
    if (a.status === "missing") return c.json({ error: "not found" }, 404);
    if (a.status === "done") return c.json(a.result ?? {});
    if (a.status === "failed") await waitFor(sql, id, 0);
    return c.json({ pending: true, job: id, poll: `/api/jobs/${id}` }, 202);
  });
  r.route("/", accountRoutes());
  r.route("/", libraryRoutes());
  r.route("/", statsRoutes());
  const project = projectRoutes();
  r.route("/p/:slug", project);
  r.route("/", project);
  r.all("*", (c) => c.json({ error: "not found" }, 404));
  return r;
}

/** Source files: STLs, and for the v1 build the booklet and its derived thumbnails (PARSEC-REQ-005). Editors only. */
export function fileRoutes() {
  const files = new Hono<Env>();
  const safe = (name: string) => !name.includes("/") && !name.includes("\\") && !name.startsWith(".");
  // `?size=print` gives a piece at the size it prints here (the project's scale and the piece's own fit), to cut up in
  // Bambu Studio; without it, the file as it was added.
  files.get("/stl/:name", edit, async (c) => {
    const name = param(c, "name");
    const project = c.get("project");
    const [p] = await sql<{ elem: string; name: string; stl: string; library_file_id: number | null; path: string | null; fit_scale: FitScale; fit_zones: FitZones }[]>`
      select p.elem, p.name, p.stl, p.library_file_id, f.path, p.fit_scale, p.fit_zones from parts p left join library_files f on f.id = p.library_file_id
      where p.project_id = ${project.id} and p.elem = ${name.replace(/\.stl$/i, "")}`;
    const files = projectDirs(project).files;
    // A library part (PARSEC-T-10.3): its file straight from the library, under its own name. Any other name is a file in the project's folder.
    const src = p?.library_file_id ? await libraryFilePath(sql, p.library_file_id) : p ? stlPath(files, p.stl) : safe(name) && /\.stl$/i.test(name) ? join(files, name) : null;
    if (!src || !existsSync(src)) return c.json({ error: "not found" }, 404);
    const as = p?.library_file_id ? p.path!.split("/").pop()! : name;
    if (!p || c.req.query("size") !== "print") return sendFile(c, src, "model/stl", as);
    const { s } = await projectModel(sql, project.id);
    if (s.scale === 1 && !p.fit_scale && !p.fit_zones?.length) return sendFile(c, src, "model/stl", as, "private, no-cache");
    const stl = await offThread("printStl", null, { src, scale: s.scale, fit_scale: p.fit_scale, fit_zones: p.fit_zones });
    const pct = s.scale === 1 ? "print size" : `${Math.round(s.scale * 1000) / 10} percent`;
    return new Response(new Uint8Array(stl), {
      headers: { "Content-Type": "model/stl", "Content-Length": String(stl.length), "Cache-Control": "private, no-cache", "Content-Disposition": `attachment; filename="${as.replace(/\.stl$/i, "")} ${pct}.stl"` },
    });
  });
  files.get("/thumbs/:name", edit, falconOnly, (c) => {
    const name = param(c, "name");
    const path = join(config.filesDir, "print_order_thumbs", name);
    if (!safe(name) || !existsSync(path)) return c.json({ error: "not found" }, 404);
    return sendFile(c, path, "image/png");
  });
  files.get("/booklet", edit, falconOnly, (c) => {
    const path = join(config.filesDir, "Instruction Booklet.pdf");
    if (!existsSync(path)) return c.json({ error: "not found" }, 404);
    const res = sendFile(c, path, "application/pdf");
    res.headers.set("Content-Disposition", 'inline; filename="Instruction Booklet.pdf"');
    return res;
  });
  files.get("/booklet/page/:file", edit, falconOnly, (c) => {
    const m = /^(\d{1,3})\.webp$/.exec(param(c, "file"));
    if (!m) return c.json({ error: "not found" }, 404);
    const path = pagePath(config.dataDir, Number(m[1]));
    if (!existsSync(path)) return c.json({ error: "page not rendered yet" }, 404);
    return sendFile(c, path, "image/webp", undefined, "private, max-age=86400");
  });
  files.get("/print-order", edit, falconOnly, (c) => sendFile(c, join(config.filesDir, "Print Order.md"), "text/markdown; charset=utf-8"));

  const r = new Hono<Env>();
  r.route("/p/:slug", files);
  r.route("/", files);
  r.all("*", (c) => c.json({ error: "not found" }, 404));
  return r;
}
