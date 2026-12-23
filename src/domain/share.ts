import { randomBytes } from "node:crypto";
import { decryptSecret, encryptSecret } from "../auth/totp.ts";
import { config } from "../config.ts";
import type { Sql } from "../db/index.ts";
import { commitDraft, createDraft, discardDraft } from "./imports.ts";
import { defaultFilament, materialFilaments, materialName, scopedColour } from "./materials.ts";
import { Forbidden, hashToken, NotFound, projectById, type Project } from "./projects.ts";
import { printedByElem } from "./service.ts";
import { projectPrinters } from "./settings.ts";
import { firstName } from "./publicPage.ts";
import type { Down } from "./stl.ts";
import type { Via } from "./uploads.ts";
import { BRAND } from "../brand.ts";

/**
 * Drop-off links (PARSEC-REQ-032). The owner makes a standing link for someone without an account (the first one: the
 * owner's dad, whose printer is smaller). Whoever holds it can send .stl/.3mf/.zip files into that one project and
 * follow how they print; nothing else. Each send is imported and committed straight into the queue, in one filament
 * and a number of copies the sender picks, under a step named after the link. The owner can still edit or remove the
 * parts like any others, and revoking the link stops it at once.
 */

/** What a link may send: model files only (no manifest CSVs, which edit what's already there). */
export const SHARE_ACCEPTED = /\.(stl|3mf|zip)$/i;
export const MAX_COPIES = 50;

export interface ShareLink {
  id: number;
  projectId: number;
  createdBy: string;
  name: string;
  maxBytes: number;
  endsAt: Date | null;
}

const DAY = 86400_000;
/** When a link made or extended now ends; null: not until it's turned off. */
const endsIn = (days: number | null | undefined) => (days ? new Date(Date.now() + days * DAY) : null);

const linkUrl = (token: string) => new URL(`/s/${token}`, config.baseUrl).toString();

export async function createShareLink(sql: Sql, projectId: number, userId: string, name: string, secretKey: string, days: number | null = null) {
  const [p] = await sql<{ kind: string }[]>`select kind from projects where id = ${projectId}`;
  if (p?.kind === "falcon") throw new Forbidden("the v1 build's files come from its own folder");
  const token = randomBytes(24).toString("base64url");
  const [row] = await sql<{ id: number }[]>`
    insert into share_links (project_id, created_by, name, token_hash, token_sealed, ends_at)
    values (${projectId}, ${userId}, ${name.trim()}, ${hashToken(token)}, ${encryptSecret(token, secretKey)}, ${endsIn(days)}) returning id`;
  await sql`insert into events (user_id, project_id, action, after) values (${userId}, ${projectId}, 'share_link_created', ${sql.json({ link: row.id, name: name.trim() })})`;
  return { id: row.id, url: linkUrl(token) };
}

/** A project's live links, each with its URL (so it can be copied again) and what came through it. */
export async function listShareLinks(sql: Sql, projectId: number, secretKey: string) {
  const rows = await sql<{ id: number; name: string; sealed: string; createdAt: Date; lastUsedAt: Date | null; sends: number; bytes: number; maxBytes: number; endsAt: Date | null }[]>`
    select l.id, l.name, l.token_sealed as sealed, l.created_at as "createdAt", l.ends_at as "endsAt", l.last_used_at as "lastUsedAt", l.max_bytes::float as "maxBytes",
      (select count(*)::int from imports i where i.share_link_id = l.id and i.status = 'committed') as sends,
      (select coalesce(sum(size), 0)::float from uploads u where u.share_link_id = l.id and u.status = 'complete') as bytes
    from share_links l where l.project_id = ${projectId} and l.revoked_at is null order by l.id`;
  return rows.map(({ sealed, ...r }) => ({ ...r, url: linkUrl(decryptSecret(sealed, secretKey)) }));
}

/**
 * Every drop-off link of the projects someone owns, the ones turned off too, with what came through it and how much of
 * that has printed (PARSEC-T-45.3).
 */
export async function myShareLinks(sql: Sql, userId: string, secretKey: string) {
  const rows = await sql<{ id: number; name: string; sealed: string; createdAt: Date; lastUsedAt: Date | null; sends: number; waiting: number; bytes: number; maxBytes: number; slug: string; project: string; projectId: number; endsAt: Date | null; revokedAt: Date | null }[]>`
    select l.id, l.name, l.token_sealed as sealed, l.created_at as "createdAt", l.last_used_at as "lastUsedAt", l.max_bytes::float as "maxBytes",
      l.ends_at as "endsAt", l.revoked_at as "revokedAt", pj.slug, pj.name as project, pj.id as "projectId",
      (select count(*)::int from imports i where i.share_link_id = l.id and i.status = 'committed') as sends,
      (select count(*)::int from imports i where i.share_link_id = l.id and i.status = 'draft') as waiting,
      (select coalesce(sum(size), 0)::float from uploads u where u.share_link_id = l.id and u.status = 'complete') as bytes
    from share_links l join projects pj on pj.id = l.project_id
      join project_members m on m.project_id = pj.id and m.user_id = ${userId} and m.role = 'owner'
    where pj.archived_at is null order by l.revoked_at is not null, l.last_used_at desc nulls last, l.id desc`;
  const parts = rows.length
    ? await sql<{ link: number; projectId: number; elem: string; qty: number }[]>`
        select i.share_link_id as link, p.project_id as "projectId", p.elem, p.qty from parts p join imports i on i.id = p.from_import
        where i.status = 'committed' and i.share_link_id in ${sql(rows.map((r) => r.id))}`
    : [];
  const printed = new Map(await Promise.all([...new Set(parts.map((p) => p.projectId))].map(async (id) => [id, await printedByElem(sql, id)] as const)));
  return rows.map(({ sealed, ...r }) => {
    const mine = parts.filter((p) => p.link === r.id);
    return {
      ...r,
      pieces: mine.reduce((a, p) => a + p.qty, 0),
      printed: mine.reduce((a, p) => a + Math.min(p.qty, printed.get(p.projectId)?.get(p.elem) ?? 0), 0),
      url: linkUrl(decryptSecret(sealed, secretKey)),
    };
  });
}

export async function revokeShareLink(sql: Sql, projectId: number, id: number, userId: string | null) {
  const r = await sql`update share_links set revoked_at = now() where id = ${id} and project_id = ${projectId} and revoked_at is null`;
  if (r.count === 0) throw new NotFound("no such link");
  await sql`insert into events (user_id, project_id, action, after) values (${userId}, ${projectId}, 'share_link_revoked', ${sql.json({ link: id })})`;
}

/** Give a link another end (null: none), or turn it back on: the same address works again. */
export async function changeShareLink(sql: Sql, projectId: number, id: number, userId: string, to: { days?: number | null; on?: true }) {
  const [was] = await sql<{ name: string; ends_at: Date | null; revoked_at: Date | null }[]>`select name, ends_at, revoked_at from share_links where id = ${id} and project_id = ${projectId}`;
  if (!was) throw new NotFound("no such link");
  if (was.revoked_at && !to.on) throw new Forbidden("turn the link back on first");
  let ends = to.days === undefined ? was.ends_at : endsIn(to.days);
  // Back on with an end that has passed would be off again at once.
  if (ends && ends.getTime() <= Date.now()) ends = endsIn(30);
  await sql`update share_links set ends_at = ${ends}, revoked_at = null where id = ${id}`;
  await sql`insert into events (user_id, project_id, action, after) values (${userId}, ${projectId}, 'share_link_changed', ${sql.json({ link: id, name: was.name, ends: ends?.toISOString() ?? null, ...(was.revoked_at ? { on: true } : {}) })})`;
  return { endsAt: ends };
}

/** A link by its token, its project, and whether it still takes files; null when it's unknown. */
export async function findShareLink(sql: Sql, token: string): Promise<{ link: ShareLink; project: Project; state: "on" | "ended" | "off" } | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const [r] = await sql<{ id: number; project_id: number; created_by: string; name: string; max_bytes: number; ends_at: Date | null; revoked_at: Date | null }[]>`
    select id, project_id, created_by, name, max_bytes::float as max_bytes, ends_at, revoked_at from share_links where token_hash = ${hashToken(token)}`;
  if (!r) return null;
  const project = await projectById(sql, r.project_id);
  if (!project) return null;
  return { link: { id: r.id, projectId: r.project_id, createdBy: r.created_by, name: r.name, maxBytes: Number(r.max_bytes), endsAt: r.ends_at }, project, state: r.revoked_at ? "off" : r.ends_at && r.ends_at.getTime() <= Date.now() ? "ended" : "on" };
}

/** Bytes the link may still send. */
async function linkRoom(sql: Sql, link: ShareLink): Promise<number> {
  const [{ used }] = await sql<{ used: number }[]>`
    select coalesce(sum(size), 0)::float as used from uploads where share_link_id = ${link.id} and status <> 'abandoned'`;
  return Math.max(0, link.maxBytes - Number(used));
}

/** The upload context for a link: charged to its maker, within what the link may still send. */
export async function via(sql: Sql, link: ShareLink): Promise<Via> {
  await sql`update share_links set last_used_at = now() where id = ${link.id}`;
  return { linkId: link.id, room: await linkRoom(sql, link) };
}

/** The STL and color of a piece sent through this link; null for any other piece of the project. */
export async function sentPiece(sql: Sql, link: ShareLink, elem: string) {
  const [p] = await sql<{ stl: string; hex: string | null; down: Down }[]>`
    select p.stl, f.hex, p.down from parts p join imports i on i.id = p.from_import left join filaments f on f.code = p.filament_code
    where p.project_id = ${link.projectId} and p.elem = ${elem} and i.share_link_id = ${link.id} and i.status = 'committed'`;
  return p ?? null;
}

export interface Send {
  paths: string[];
  /** A filament code in the project's material; the material's black when not given. */
  filament?: string;
  /** Copies of everything, for a file without its own count. */
  copies?: number;
  /** How many of each file's parts, by path: Dad needs 3 of one part and 1 of the rest. */
  perFile?: Record<string, number>;
  note?: string;
}

/** Import files the link uploaded and put them in the queue (PARSEC-REQ-032). */
export async function sendFiles(sql: Sql, link: ShareLink, project: Project, send: Send) {
  const mine = new Set(
    (await sql<{ path: string }[]>`select path from uploads where share_link_id = ${link.id} and status = 'complete' and path is not null`).map((r) => r.path),
  );
  const paths = [...new Set(send.paths)];
  const strangers = paths.filter((p) => !mine.has(p));
  if (strangers.length) throw new NotFound(`not sent through this link: ${strangers.slice(0, 3).join(", ")}`);
  if (paths.some((p) => !SHARE_ACCEPTED.test(p))) throw new Forbidden("send .stl, .3mf or .zip files");
  if (send.filament) {
    const f = await scopedColour(sql, send.filament, { projectId: project.id }, project.material);
    if (!f) throw new Forbidden(`unknown filament: not a ${materialName(project.material)} color code`);
  }
  const clamp = (n: number | undefined) => Math.max(1, Math.min(MAX_COPIES, Math.trunc(n ?? 1)));
  const copiesOf = (path: string) => clamp(send.perFile?.[path] ?? send.copies);
  const note = (send.note ?? "").trim().slice(0, 500);
  // Each file is imported on its own, so its parts take its own count and the sender sees each one's progress. All are
  // read before any is queued: a file with nothing new stops the send without leaving the others half in.
  const drafts: { path: string; d: Awaited<ReturnType<typeof createDraft>> }[] = [];
  try {
    for (const path of paths) {
      const d = await createDraft(sql, project, null, [path], null, { shareLinkId: link.id, note });
      drafts.push({ path, d });
      if (d.elems.length === 0) throw new Forbidden([`${BRAND.name} already has everything in ${path.split("/").pop()}`, ...d.warnings].join("; "));
    }
  } catch (e) {
    for (const { d } of drafts) await discardDraft(sql, project, d.id).catch(() => {});
    throw e;
  }
  let parts = 0;
  const warnings: string[] = [];
  for (const { path, d } of drafts) {
    const copies = copiesOf(path);
    // One step per file, named for the link and the file, so the owner's board shows whose pieces they are.
    const stem = (path.split("/").pop() ?? path).replace(/\.[^.]+$/, "");
    const section = `${link.name} · ${stem}`.slice(0, 80);
    await sql`
      update parts set steps = ${section}, page = (select min(page) from parts where project_id = ${project.id} and import_id = ${d.id}), qty = qty * ${copies}, filament_code = coalesce(${send.filament ?? null}, filament_code)
      where project_id = ${project.id} and import_id = ${d.id}`;
    if (send.filament) await sql`update parts p set colour = f.name from filaments f where p.project_id = ${project.id} and p.import_id = ${d.id} and f.code = p.filament_code`;
    await commitDraft(sql, project, d.id, null);
    parts += d.elems.length;
    warnings.push(...d.warnings);
  }
  await sql`insert into events (user_id, project_id, action, after) values (null, ${project.id}, 'drop_off', ${sql.json({ link: link.id, name: link.name, imports: drafts.map((x) => x.d.id), files: paths, copies: Object.fromEntries(paths.map((x) => [x, copiesOf(x)])) })})`;
  return { id: drafts[0].d.id, ids: drafts.map((x) => x.d.id), parts, warnings };
}

type PieceState = "printed" | "printing" | "queued" | "waiting";

/** What the link's sender sees: the project in brief, and each send with how far its pieces have got. */
export async function shareStatus(sql: Sql, link: ShareLink, project: Project) {
  const [owner] = await sql<{ name: string }[]>`select display_name as name from users where id = ${link.createdBy}`;
  const printers = (await projectPrinters(sql, project.id)).filter((p) => !p.paused);
  // Bambu's colours and the ones the project's members added; nobody else's (PARSEC-T-23.3).
  const filaments = await materialFilaments(sql, project.material, { projectId: project.id });
  const imports = await sql<{ id: number; createdAt: Date; note: string; paths: string[]; warnings: string[] }[]>`
    select id, committed_at as "createdAt", note, paths, warnings from imports
    where share_link_id = ${link.id} and status = 'committed' order by committed_at desc, id desc`;
  const parts = imports.length
    ? await sql<{ elem: string; name: string; qty: number; from_import: number; filament: string | null; hex: string | null }[]>`
        select p.elem, p.name, p.qty, p.from_import, f.name as filament, f.hex from parts p left join filaments f on f.code = p.filament_code
        where p.project_id = ${project.id} and p.from_import in ${sql(imports.map((i) => i.id))} order by p.n`
    : [];
  const printed = await printedByElem(sql, project.id);
  const onPlates = new Map<string, { printing: number; queued: number }>();
  for (const r of await sql<{ elem: string; status: string; n: number }[]>`
    select i.elem, p.status, sum(i.count)::int as n from plate_items i join plates p on p.id = i.plate_id
    where p.project_id = ${project.id} and p.status in ('printing', 'queued') and i.elem in ${sql(parts.length ? parts.map((p) => p.elem) : [""])}
    group by i.elem, p.status`) {
    const e = onPlates.get(r.elem) ?? { printing: 0, queued: 0 };
    e[r.status as "printing" | "queued"] += r.n;
    onPlates.set(r.elem, e);
  }
  const sends = imports.map((i) => {
    const mine = parts.filter((p) => p.from_import === i.id).map((p) => {
      const done = Math.min(printed.get(p.elem) ?? 0, p.qty);
      const plates = onPlates.get(p.elem) ?? { printing: 0, queued: 0 };
      const printing = Math.min(plates.printing, p.qty - done);
      const queued = Math.min(plates.queued, p.qty - done - printing);
      const waiting = p.qty - done - printing - queued;
      const state: PieceState = done === p.qty ? "printed" : printing > 0 ? "printing" : queued > 0 ? "queued" : done > 0 ? "printing" : "waiting";
      return { id: p.elem, name: p.name, qty: p.qty, printed: done, printing, queued, waiting, state, filament: p.filament ? { name: p.filament, hex: p.hex } : null };
    });
    const total = mine.reduce((a, p) => a + p.qty, 0);
    const done = mine.reduce((a, p) => a + p.printed, 0);
    return {
      id: i.id,
      sentAt: i.createdAt,
      note: i.note,
      files: i.paths.map((p) => p.split("/").pop() ?? p),
      warnings: i.warnings.filter((w) => !/already in the project/.test(w)),
      pieces: total,
      printed: done,
      /** Every piece was taken out of the project by the owner. */
      removed: mine.length === 0,
      parts: mine,
    };
  });
  const room = await linkRoom(sql, link);
  return {
    project: project.name,
    sender: link.name,
    /** The link maker's display name, if they set one (never their email). */
    owner: firstName(owner?.name),
    endsAt: link.endsAt,
    material: materialName(project.material),
    printers: printers.map((p) => ({ name: p.name, bed: p.bed })),
    filaments,
    defaultFilament: (await defaultFilament(sql, project.material, { projectId: project.id })) ?? filaments[0]?.code ?? null,
    room,
    maxCopies: MAX_COPIES,
    sends,
  };
}
