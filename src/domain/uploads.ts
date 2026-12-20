import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, openSync, closeSync, writeSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import type { Sql } from "../db/index.ts";
import { Forbidden, NotFound, projectDirs, storageUsage, type Project } from "./projects.ts";
import { BRAND } from "../brand.ts";
import { edition } from "../edition.ts";
import { zipLimits } from "./zipread.ts";

/**
 * Browser uploads into a project's source folder (PARSEC-REQ-022, PARSEC-T-6.2): resumable chunks, so a reload or a
 * dropped connection picks up where it stopped, and the same bytes uploaded twice are noticed by their SHA-256.
 */

export const CHUNK_MAX = 8 * 1024 * 1024;
export const ACCEPTED = /\.(stl|3mf|zip|csv)$/i;

export class UploadConflict extends Error {
  constructor(readonly received: number) {
    super(`expected the chunk at byte ${received}`);
  }
}

/** A relative path inside the source folder: no leading slash, no '..', no hidden parts, forward slashes. */
export function safePath(name: string): string {
  const p = normalize(name.replace(/\\/g, "/")).replace(/^\/+/, "");
  const parts = p.split("/").filter(Boolean);
  if (!parts.length || parts.some((s) => s === ".." || s.startsWith(".")) || p.length > 300) throw new Forbidden(`bad file name: ${name}`);
  return parts.join("/");
}

const incoming = (p: Pick<Project, "id" | "kind">, id: string) => join(projectDirs(p).files, "..", "incoming", `${id}.part`);

export interface UploadStart {
  id?: string;
  received?: number;
  /** Already in the project: the file with the same bytes. */
  duplicate?: { path: string };
}

/** Start an upload, resume one this user left unfinished, or report that the project already has these bytes. */
/**
 * An upload through a drop-off link (PARSEC-REQ-032) is charged to the link's maker and tagged with the link, so the
 * link can only resume, finish and import its own uploads. `room` is what the link may still send.
 */
export interface Via {
  linkId: number;
  room: number;
}

export async function startUpload(sql: Sql, project: Project, userId: string, input: { name: string; size: number; sha256?: string }, via?: Via): Promise<UploadStart> {
  if (project.kind === "falcon") throw new Forbidden("the v1 build's files come from its own folder");
  const name = safePath(input.name);
  if (!ACCEPTED.test(name)) throw new Forbidden(`${name}: ${BRAND.name} takes .stl, .3mf, .zip and .csv files`);
  archiveTooBig(name, input.size);
  if (input.sha256) {
    const [dup] = await sql<{ path: string }[]>`select path from project_files where project_id = ${project.id} and sha256 = ${input.sha256.toLowerCase()}`;
    if (dup) {
      // Through a link, remember it as sent, so the link may import it.
      if (via) await sql`insert into uploads (project_id, user_id, name, size, sha256, received, status, share_link_id, path)
        values (${project.id}, ${userId}, ${name}, ${input.size}, ${input.sha256.toLowerCase()}, ${input.size}, 'complete', ${via.linkId}, ${dup.path})`;
      return { duplicate: dup };
    }
  }
  const [open] = await sql<{ id: string; received: number }[]>`
    select id, received from uploads where project_id = ${project.id} and user_id = ${userId} and name = ${name} and size = ${input.size}
      and status = 'uploading' and coalesce(sha256, '') = ${input.sha256?.toLowerCase() ?? ""} and share_link_id is not distinct from ${via?.linkId ?? null}
    order by updated_at desc limit 1`;
  if (open && existsSync(incoming(project, open.id)) && statSync(incoming(project, open.id)).size === Number(open.received)) return { id: open.id, received: Number(open.received) };
  const usage = await storageUsage(sql, userId);
  if (usage.used + input.size > usage.quota) throw new Forbidden(via ? "there's no room left for files on this project; ask whoever sent the link" : `that's over your storage quota (${Math.round(usage.quota / 2 ** 30)} GB)`);
  if (via && input.size > via.room) throw new Forbidden("that's more than this link can still take; ask whoever sent it");
  const [row] = await sql<{ id: string }[]>`
    insert into uploads (project_id, user_id, name, size, sha256, share_link_id)
    values (${project.id}, ${userId}, ${name}, ${input.size}, ${input.sha256?.toLowerCase() ?? null}, ${via?.linkId ?? null}) returning id`;
  mkdirSync(dirname(incoming(project, row.id)), { recursive: true });
  closeSync(openSync(incoming(project, row.id), "w"));
  return { id: row.id, received: 0 };
}

async function own(sql: Sql, project: Project, userId: string, id: string, via?: Via) {
  const [u] = await sql<{ id: string; name: string; size: number; sha256: string | null; received: number; status: string }[]>`
    select id, name, size, sha256, received, status from uploads
    where id = ${id} and project_id = ${project.id} and user_id = ${userId} and share_link_id is not distinct from ${via?.linkId ?? null}`;
  if (!u) throw new NotFound("no such upload");
  return { ...u, size: Number(u.size), received: Number(u.received) };
}

/** Append a chunk at `offset`, which must be where the upload stands. */
export async function appendChunk(sql: Sql, project: Project, userId: string, id: string, offset: number, chunk: Uint8Array, via?: Via): Promise<number> {
  const u = await own(sql, project, userId, id, via);
  if (u.status !== "uploading") throw new UploadConflict(u.received);
  if (offset !== u.received) throw new UploadConflict(u.received);
  if (chunk.length > CHUNK_MAX || u.received + chunk.length > u.size) throw new Forbidden("chunk too big");
  const fd = openSync(incoming(project, id), "r+");
  try {
    writeSync(fd, chunk, 0, chunk.length, offset);
  } finally {
    closeSync(fd);
  }
  const received = offset + chunk.length;
  await sql`update uploads set received = ${received}, updated_at = now() where id = ${id}`;
  return received;
}

export async function uploadState(sql: Sql, project: Project, userId: string, id: string, via?: Via) {
  const u = await own(sql, project, userId, id, via);
  return { id: u.id, name: u.name, size: u.size, received: u.received, status: u.status };
}

function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(path)
      .on("data", (d) => h.update(d))
      .on("end", () => resolve(h.digest("hex")))
      .on("error", reject);
  });
}

/** The most one request can send (PARSEC-T-12.2); bigger files go through the resumable upload. */
export const PUT_MAX = 2 * 2 ** 30;
/**
 * One request carries at most this (PARSEC-T-25.4): on hosted, Cloudflare refuses bodies over 100 MB, so bigger files
 * go through the resumable upload (8 MB chunks) and the refusal says so instead of failing at the edge.
 */
export const HOSTED_PUT_MAX = 95 * 2 ** 20;
const putMax = () => (edition() === "hosted" ? HOSTED_PUT_MAX : PUT_MAX);
const putTooBig = () => (edition() === "hosted" ? "over 95 MB in one request: use the resumable upload (POST /uploads, then 8 MB chunks)" : "over 2 GB: use the resumable upload");

/** A packed archive (.zip, .3mf) bigger than the server will unpack is refused before it's sent (PARSEC-T-25.4). */
function archiveTooBig(name: string, size: number) {
  const { archive } = zipLimits();
  if (/\.(zip|3mf)$/i.test(name) && size > archive) throw new Forbidden(`${name} is ${Math.round(size / 2 ** 20)} MB; archives can be ${Math.round(archive / 2 ** 20)} MB at most`);
}

/**
 * A whole file in one request (PARSEC-T-12.2), for scripts and Claude: streamed to disk while it's hashed, never held
 * in memory, then placed like a finished upload. Within the quota, and only the types the importers read.
 */
export async function putFile(sql: Sql, project: Project, userId: string, name: string, body: ReadableStream<Uint8Array>, declared: number | null): Promise<{ path: string; duplicate: boolean; size: number }> {
  if (project.kind === "falcon") throw new Forbidden("the v1 build's files come from its own folder");
  const clean = safePath(name);
  if (!ACCEPTED.test(clean)) throw new Forbidden(`${clean}: ${BRAND.name} takes .stl, .3mf, .zip and .csv files`);
  const usage = await storageUsage(sql, userId);
  const max = putMax();
  const room = Math.min(max, usage.quota - usage.used);
  if (declared !== null) archiveTooBig(clean, declared);
  if (declared !== null && declared > room) throw new Forbidden(declared > max ? putTooBig() : `that's over your storage quota (${Math.round(usage.quota / 2 ** 30)} GB)`);
  const [row] = await sql<{ id: string }[]>`
    insert into uploads (project_id, user_id, name, size, status) values (${project.id}, ${userId}, ${clean}, ${declared ?? 0}, 'uploading') returning id`;
  const part = incoming(project, row.id);
  mkdirSync(dirname(part), { recursive: true });
  const h = createHash("sha256");
  const fd = openSync(part, "w");
  let size = 0;
  try {
    const reader = body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > room) {
        await reader.cancel();
        throw new Forbidden(size > max ? putTooBig() : "that's over your storage quota");
      }
      h.update(value);
      writeSync(fd, value);
    }
  } catch (e) {
    closeSync(fd);
    rmSync(part, { force: true });
    await sql`update uploads set status = 'abandoned' where id = ${row.id}`;
    throw e;
  }
  closeSync(fd);
  if (size === 0) {
    rmSync(part, { force: true });
    await sql`update uploads set status = 'abandoned' where id = ${row.id}`;
    throw new Forbidden("the file was empty");
  }
  await sql`update uploads set size = ${size}, received = ${size} where id = ${row.id}`;
  return { ...(await place(sql, project, userId, row.id, clean, part, h.digest("hex"), size)), size };
}

/** Move a finished file into the source folder, or drop it if the project already has the same bytes. */
async function place(sql: Sql, project: Project, userId: string, id: string, name: string, part: string, sha: string, size: number): Promise<{ path: string; duplicate: boolean }> {
  const [dup] = await sql<{ path: string }[]>`select path from project_files where project_id = ${project.id} and sha256 = ${sha}`;
  if (dup) {
    rmSync(part, { force: true });
    await sql`update uploads set status = 'complete', sha256 = ${sha}, path = ${dup.path} where id = ${id}`;
    return { path: dup.path, duplicate: true };
  }
  // Same name, different bytes: keep both.
  let path = name;
  for (let i = 2; (await sql`select 1 from project_files where project_id = ${project.id} and path = ${path}`).length > 0; i++) path = name.replace(/(\.[^.]+)$/, `-${i}$1`);
  const dest = join(projectDirs(project).files, path);
  mkdirSync(dirname(dest), { recursive: true });
  renameSync(part, dest);
  await sql.begin(async (tx) => {
    await tx`insert into project_files (project_id, path, sha256, size, uploaded_by) values (${project.id}, ${path}, ${sha}, ${size}, ${userId})`;
    await tx`update uploads set status = 'complete', sha256 = ${sha}, path = ${path} where id = ${id}`;
  });
  return { path, duplicate: false };
}

/** Finish: check the bytes, then move the file into the source folder (or drop it, if the project already has it). */
export async function completeUpload(sql: Sql, project: Project, userId: string, id: string, via?: Via): Promise<{ path: string; duplicate: boolean }> {
  const u = await own(sql, project, userId, id, via);
  if (u.received !== u.size) throw new UploadConflict(u.received);
  const part = incoming(project, id);
  const sha = await sha256File(part);
  if (u.sha256 && u.sha256 !== sha) {
    await sql`update uploads set status = 'abandoned' where id = ${id}`;
    rmSync(part, { force: true });
    throw new Forbidden("the file arrived damaged (its SHA-256 doesn't match); upload it again");
  }
  return place(sql, project, userId, id, u.name, part, sha, u.size);
}

/** Add a file Parsec made itself (an STL pulled out of a zip or a 3MF) to the source folder. */
export async function addGeneratedFile(sql: Sql, project: Project, userId: string | null, path: string, bytes: Uint8Array): Promise<string> {
  const sha = createHash("sha256").update(bytes).digest("hex");
  const [dup] = await sql<{ path: string }[]>`select path from project_files where project_id = ${project.id} and sha256 = ${sha}`;
  if (dup) return dup.path;
  let p = safePath(path);
  for (let i = 2; (await sql`select 1 from project_files where project_id = ${project.id} and path = ${p}`).length > 0; i++) p = safePath(path).replace(/(\.[^.]+)$/, `-${i}$1`);
  const dest = join(projectDirs(project).files, p);
  mkdirSync(dirname(dest), { recursive: true });
  const fd = openSync(dest, "w");
  try {
    writeSync(fd, bytes);
  } finally {
    closeSync(fd);
  }
  await sql`insert into project_files (project_id, path, sha256, size, uploaded_by) values (${project.id}, ${p}, ${sha}, ${bytes.length}, ${userId})`;
  return p;
}

export async function listFiles(sql: Sql, projectId: number) {
  return sql<{ id: number; path: string; size: number; sha256: string; createdAt: Date }[]>`
    select id, path, size, sha256, created_at as "createdAt" from project_files where project_id = ${projectId} order by path`;
}
