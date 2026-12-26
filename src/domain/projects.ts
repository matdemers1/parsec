import { createHash, randomBytes } from "node:crypto";
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { config } from "../config.ts";
import type { Sql } from "../db/index.ts";
import { DEFAULT_MATERIAL, type Material } from "./materials.ts";
import { DEFAULT_SETTINGS, withDefaults, type Settings } from "./settings.ts";
import { createStages } from "./steps.ts";
import { reachablePrinters } from "./sharing.ts";
import { registerWorkError } from "../work/jobs.ts";
import { edition } from "../edition.ts";

/**
 * Projects, who can see and change them, and where their files live (PARSEC-REQ-019, PARSEC-REQ-020).
 * Roles: 'owner' manages members, printers and settings; 'edit' runs the build (plates, parts, steps, posts);
 * 'view' reads. A public project's progress is readable by anyone; a private one only by its members.
 */

export type Role = "owner" | "edit" | "view";
const RANK: Record<Role, number> = { view: 1, edit: 2, owner: 3 };
export const atLeast = (role: Role | null, need: Role) => role !== null && RANK[role] >= RANK[need];

export interface Project {
  id: number;
  slug: string;
  name: string;
  kind: "falcon" | "generic";
  public: boolean;
  /** What it prints in (PARSEC-T-13.1). */
  material: Material;
  settings: Settings;
  /** Portfolio fields (PARSEC-T-16.3): an optional due date (YYYY-MM-DD), list order (its priority: 1 goes first), archived when finished. */
  dueDate: string | null;
  rank: number;
  archivedAt: Date | null;
  /** Still in the guided New project flow: hidden from lists and visitors until it's created (PARSEC-T-6.7). */
  setup: boolean;
  /** The owner's hidden run-out prints for a material (PARSEC-T-14.3). */
  runout: boolean;
}

interface ProjectRow {
  id: number;
  slug: string;
  name: string;
  kind: "falcon" | "generic";
  public: boolean;
  material: Material;
  settings: Record<string, unknown>;
  due_date: string | null;
  rank: number;
  archived_at: Date | null;
  setup: boolean;
  runout: boolean;
}

const COLS = "id, slug, name, kind, public, material, settings, to_char(due_date, 'YYYY-MM-DD') as due_date, rank, archived_at, setup, runout";

const fromRow = (r: ProjectRow): Project => ({
  id: r.id,
  slug: r.slug,
  name: r.name,
  kind: r.kind,
  public: r.public,
  material: r.material,
  settings: withDefaults(r.settings),
  dueDate: r.due_date,
  rank: r.rank,
  archivedAt: r.archived_at,
  setup: r.setup,
  runout: r.runout,
});

export class NotFound extends Error {}
export class Forbidden extends Error {}
// Errors from work done on the worker come back as themselves (PARSEC-T-25.3).
registerWorkError("NotFound", NotFound, (m) => new NotFound(m));
registerWorkError("Forbidden", Forbidden, (m) => new Forbidden(m));

export async function projectBySlug(sql: Sql, slug: string): Promise<Project | null> {
  const [r] = await sql<ProjectRow[]>`select ${sql.unsafe(COLS)} from projects where slug = ${slug}`;
  return r ? fromRow(r) : null;
}

export async function projectById(sql: Sql, id: number): Promise<Project | null> {
  const [r] = await sql<ProjectRow[]>`select ${sql.unsafe(COLS)} from projects where id = ${id}`;
  return r ? fromRow(r) : null;
}

/**
 * The project the site's root shows: the v1 build, unless DEFAULT_PROJECT names another. Hosted Parsec has none: the
 * root belongs to no customer (PARSEC-T-23.3).
 */
export async function defaultProject(sql: Sql): Promise<Project | null> {
  if (edition() === "hosted") return null;
  return (await projectBySlug(sql, config.defaultProject)) ?? projectById(sql, 1);
}

export async function roleIn(sql: Sql, projectId: number, userId: string | undefined): Promise<Role | null> {
  if (!userId) return null;
  // Themselves or through a group; read-only without projects.edit, whatever their project role (PARSEC-P-18, P-35).
  const [m] = await sql<{ role: Role }[]>`
    select m.role from project_access m join users u on u.id = m.user_id
    where m.project_id = ${projectId} and m.user_id = ${userId} and u.status = 'active'`;
  return m?.role ?? null;
}

/** Projects a user belongs to, plus every public one, for the switcher. */
export async function listProjects(sql: Sql, userId: string | undefined, opts: { runout?: boolean; ids?: number[] } = {}) {
  return sql<
    { id: number; slug: string; name: string; kind: string; public: boolean; material: Material; role: Role | null; parts: number; pieces: number; libraries: string[]; dueDate: string | null; rank: number; archivedAt: Date | null; runout: boolean }[]
  >`
    select p.id, p.slug, p.name, p.kind, p.public, p.material, p.runout,
      m.role,
      to_char(p.due_date, 'YYYY-MM-DD') as "dueDate", p.rank, p.archived_at as "archivedAt",
      (select count(*)::int from parts where project_id = p.id and import_id is null) as parts,
      (select coalesce(sum(qty), 0)::int from parts where project_id = p.id and import_id is null) as pieces,
      -- Model libraries it uses, for its members only (PARSEC-REQ-030).
      case when m.role is null then '{}'::text[] else array(select l.slug from project_libraries pl join libraries l on l.id = pl.library_id where pl.project_id = p.id) end as libraries
    from projects p left join project_access m on m.project_id = p.id and m.user_id = ${userId ?? null}
    -- Hosted Parsec lists only your own projects: one customer's public projects aren't a directory for the rest (PARSEC-T-23.3).
    where ${opts.ids ? sql`p.id = any(${opts.ids}::int[])` : edition() === "hosted" ? sql`m.role is not null` : sql`(m.role is not null or p.public)`} and not p.setup and (${opts.runout ?? false} or not p.runout)
    order by (m.role is null), (p.archived_at is not null), p.rank, p.id`;
}

export interface ProjectFace {
  /** Up to three plates that show what it is: the last one printed, then the next ones. */
  pictures: { id: number; hex: string | null; printed: boolean }[];
  /** How many people can open it, and who it belongs to (null when that's you). */
  people: number;
  owner: string | null;
  /** The last plate came off the bed. */
  lastDoneAt: Date | null;
  /** Grams printed, and pieces printed of all. */
  grams: number;
}

/** What the projects list shows of each beside its plan (PARSEC-T-41.6). */
export async function projectFaces(sql: Sql, userId: string, ids: number[]): Promise<Map<number, ProjectFace>> {
  if (!ids.length) return new Map();
  const rows = await sql<({ id: number } & ProjectFace)[]>`
    select p.id,
      coalesce((select json_agg(json_build_object('id', x.id, 'hex', f.hex, 'printed', x.status = 'done') order by x.n, x.position) from (
        select pl.id, pl.filament_code, pl.status, pl.position,
          -- The newest printed one leads; the plates to come fill the rest, then older printed ones.
          case when pl.status = 'done' then case when row_number() over (partition by pl.status order by pl.done_at desc) = 1 then 0 else 2 end else 1 end as n
        from plates pl where pl.project_id = p.id and pl.status in ('done', 'printing', 'queued') order by n, case when pl.status = 'done' then -extract(epoch from pl.done_at) else pl.position end, pl.id limit 3) x
        left join filaments f on f.code = x.filament_code), '[]') as pictures,
      (select count(distinct a.user_id)::int from project_access a where a.project_id = p.id) as people,
      (select coalesce(nullif(u.display_name, ''), split_part(u.email, '@', 1)) from project_members m join users u on u.id = m.user_id
        where m.project_id = p.id and m.role = 'owner' and not exists (select 1 from project_members me where me.project_id = p.id and me.role = 'owner' and me.user_id = ${userId}) order by m.created_at limit 1) as owner,
      (select max(pl.done_at) from plates pl where pl.project_id = p.id and pl.status = 'done') as "lastDoneAt",
      (select coalesce(sum(pl.grams), 0)::float from plates pl where pl.project_id = p.id and pl.status = 'done') as grams
    from projects p where p.id = any(${ids}::int[])`;
  return new Map(rows.map(({ id, ...f }) => [id, f]));
}

export const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "project";

/** An address for a project of this name that nothing else has. */
async function freeSlug(sql: Sql, name: string): Promise<string> {
  const base = slugify(name);
  let slug = base;
  // On hosted Parsec many customers share one server: every slug gets a short random ending, so two "Shelf brackets"
  // never collide and a name taken by someone else is neither revealed by a -2 nor guessable (PARSEC-T-23.3).
  if (edition() === "hosted") do slug = `${base.slice(0, 33)}-${randomBytes(4).toString("hex").slice(0, 6)}`; while ((await sql`select 1 from projects where slug = ${slug}`).length > 0);
  else for (let i = 2; (await sql`select 1 from projects where slug = ${slug}`).length > 0; i++) slug = `${base}-${i}`;
  return slug;
}

/** A new, empty project owned by `userId`, printing on the given printers (theirs). */
/** A new project's planner may pull pieces from this many steps ahead (the booklet's 40 pages is far too loose for a few sections). */
export const GENERIC_LOOKAHEAD = 3;

export async function createProject(
  sql: Sql,
  userId: string,
  input: { name: string; public?: boolean; printerIds?: number[]; material?: Material; dueDate?: string | null; setup?: boolean },
): Promise<Project> {
  return sql.begin(async (tx) => {
    const [u] = await tx<{ ok: boolean }[]>`select user_can(${userId}, 'projects.create') as ok`;
    if (!u?.ok) throw new Forbidden("your account can't create projects; ask an admin to make you a Maker");
    const slug = await freeSlug(tx as unknown as Sql, input.name);
    // A new project goes to the bottom of the list (PARSEC-T-16.3).
    const [p] = await tx<ProjectRow[]>`
      insert into projects (slug, name, public, material, settings, due_date, setup, rank)
      values (${slug}, ${input.name.trim()}, ${input.public ?? false}, ${input.material ?? DEFAULT_MATERIAL}, ${tx.json({ ...DEFAULT_SETTINGS, scale: 1, lookaheadPages: GENERIC_LOOKAHEAD, colourRuns: true } as never)},
        ${input.dueDate ?? null}, ${input.setup ?? false}, (select coalesce(max(rank), 0) + 1 from projects))
      returning ${tx.unsafe(COLS)}`;
    await tx`insert into project_members (project_id, user_id, role) values (${p.id}, ${userId}, 'owner')`;
    await createStages(tx as unknown as Sql, p.id);
    const ids = input.printerIds ?? (await tx<{ id: number }[]>`select id from printers where owner_id = ${userId} order by id`).map((r) => r.id);
    let pos = 0;
    for (const id of ids) {
      const [mine] = await tx`select 1 from printers where id = ${id} and id in ${reachablePrinters(tx as unknown as Sql, userId, "use")}`;
      if (!mine) throw new Forbidden(`printer ${id} isn't yours`);
      await tx`insert into project_printers (project_id, printer_id, position) values (${p.id}, ${id}, ${pos++})`;
    }
    await tx`insert into events (user_id, project_id, action, after) values (${userId}, ${p.id}, 'project_created', ${tx.json({ slug, name: p.name, material: p.material })})`;
    return fromRow(p);
  });
}

export async function updateProject(sql: Sql, projectId: number, patch: { name?: string; public?: boolean; dueDate?: string | null; archived?: boolean }) {
  if (patch.name !== undefined) await sql`update projects set name = ${patch.name.trim()} where id = ${projectId}`;
  if (patch.public !== undefined) await sql`update projects set public = ${patch.public} where id = ${projectId}`;
  if (patch.dueDate !== undefined) await sql`update projects set due_date = ${patch.dueDate} where id = ${projectId}`;
  if (patch.archived !== undefined) await sql`update projects set archived_at = ${patch.archived ? sql`now()` : null} where id = ${projectId}`;
}

/** Projects the user is still setting up in the guided flow (PARSEC-T-6.7), newest first, to resume or throw away. */
export async function setupProjects(sql: Sql, userId: string) {
  return sql<{ id: number; slug: string; name: string; createdAt: Date; imports: number; pieces: number; picture: string | null }[]>`
    select p.id, p.slug, p.name, p.created_at as "createdAt",
      (select count(*)::int from imports i where i.project_id = p.id and i.status = 'draft') as imports,
      (select coalesce(sum(a.qty), 0)::int from parts a where a.project_id = p.id) as pieces,
      (select a.elem from parts a where a.project_id = p.id order by a.vol_mm3 desc, a.elem limit 1) as picture
    from projects p join project_members m on m.project_id = p.id and m.user_id = ${userId} and m.role = 'owner'
    where p.setup order by p.id desc`;
}

/** The guided flow is done: the project shows up everywhere, at the bottom of the list (PARSEC-T-6.7). */
export async function finishSetup(sql: Sql, project: Project): Promise<string> {
  // Its address came from the file it was made from: the name it ended up with is a better one, and nobody has a link yet.
  const [{ name }] = await sql<{ name: string }[]>`select name from projects where id = ${project.id}`;
  const slug = new RegExp(`^${slugify(name)}(-[0-9a-f]{1,6})?$`).test(project.slug) ? project.slug : await freeSlug(sql, name);
  await sql`update projects set setup = false, slug = ${slug}, rank = (select coalesce(max(rank), 0) + 1 from projects) where id = ${project.id} and setup`;
  return slug;
}

/** Cancel the guided flow: a project still being set up goes, with its uploads. Created projects are never deleted here. */
export async function deleteSetupProject(sql: Sql, project: Project) {
  if (!project.setup) throw new Forbidden("only a project still being set up can be thrown away");
  await sql`delete from projects where id = ${project.id} and setup`;
  rmSync(join(config.projectsDir, String(project.id)), { recursive: true, force: true });
}

/**
 * The order the user lists their projects in (PARSEC-T-16.3), which is their priority: the Schedule mixes plates onto
 * shared printers in this order. Only projects they own move; the rest keep their places after them.
 */
export async function orderProjects(sql: Sql, userId: string, ids: number[]) {
  return sql.begin(async (tx) => {
    const owned = new Set((await tx<{ project_id: number }[]>`select project_id from project_members where user_id = ${userId} and role = 'owner'`).map((r) => r.project_id));
    const bad = ids.filter((id) => !owned.has(id));
    if (bad.length) throw new Forbidden(`you don't own project ${bad.join(", ")}`);
    let rank = 1;
    for (const id of ids) await tx`update projects set rank = ${rank++} where id = ${id}`;
    const rest = await tx<{ id: number }[]>`select id from projects where id = any(${[...owned]}::int[]) and not (id = any(${ids}::int[])) and not runout order by rank, id`;
    for (const r of rest) await tx`update projects set rank = ${rank++} where id = ${r.id}`;
  });
}

/**
 * Set which of the owner's printers this project prints on, in order, and which of them are paused (PARSEC-T-13.2).
 * Printers with plates on them can't be dropped; they can be paused. `focus` gives printers the colour they stick to here
 * (focus.ts), null for none; one it doesn't name keeps its own.
 */
export async function setProjectPrinters(sql: Sql, projectId: number, userId: string, printerIds: number[], paused: number[] = [], focus: { id: number; code: string | null }[] = []) {
  return sql.begin(async (tx) => {
    for (const id of printerIds) {
      const [ok] = await tx`
        select 1 from printers where id = ${id} and (id in ${reachablePrinters(tx as unknown as Sql, userId, "use")}
          or exists (select 1 from project_printers where project_id = ${projectId} and printer_id = ${id}))`;
      if (!ok) throw new Forbidden(`printer ${id} isn't yours, or isn't shared with you to print on`);
    }
    const dropped = await tx<{ code: string }[]>`
      select distinct pr.code from plates p join printers pr on pr.id = p.printer_id
      where p.project_id = ${projectId} and p.status in ('printing', 'done') and not (p.printer_id = any(${printerIds}::int[]))`;
    if (dropped.length) throw new Forbidden(`${dropped.map((d) => d.code.toUpperCase()).join(", ")} has printed or is printing plates for this project; pause it instead`);
    const colours = new Map((await tx<{ id: number; code: string | null }[]>`select printer_id as id, focus_filament as code from project_printers where project_id = ${projectId}`).map((r) => [r.id, r.code]));
    for (const f of focus) {
      if (!printerIds.includes(f.id)) throw new NotFound("that printer isn't on this project");
      if (f.code !== null && f.code !== colours.get(f.id)) {
        // One of the project's own colours: what its pieces print in, or what its LEGO colours map to.
        const [ok] = await tx`
          select 1 from parts where project_id = ${projectId} and (filament_code = ${f.code} or ${f.code} = any(palette))
          union all select 1 from colour_map where project_id = ${projectId} and code = ${f.code} limit 1`;
        if (!ok) throw new NotFound("nothing in this project prints in that color");
      }
      colours.set(f.id, f.code);
    }
    await tx`delete from project_printers where project_id = ${projectId}`;
    let pos = 0;
    for (const id of printerIds) await tx`insert into project_printers (project_id, printer_id, position, paused, focus_filament) values (${projectId}, ${id}, ${pos++}, ${paused.includes(id)}, ${colours.get(id) ?? null})`;
  });
}

// ---------- members and invites ----------

export async function members(sql: Sql, projectId: number) {
  return sql<{ userId: string; email: string; displayName: string; role: Role; since: Date }[]>`
    select u.id as "userId", u.email, u.display_name as "displayName", m.role, m.created_at as since
    from project_members m join users u on u.id = m.user_id where m.project_id = ${projectId}
    order by case m.role when 'owner' then 0 when 'edit' then 1 else 2 end, u.email`;
}

export async function setMemberRole(sql: Sql, projectId: number, userId: string, role: Role | null) {
  return sql.begin(async (tx) => {
    const [cur] = await tx<{ role: Role }[]>`select role from project_members where project_id = ${projectId} and user_id = ${userId} for update`;
    if (!cur) throw new NotFound("not a member");
    if (cur.role === "owner" && role !== "owner") {
      const [{ n }] = await tx<{ n: number }[]>`select count(*)::int as n from project_members where project_id = ${projectId} and role = 'owner'`;
      if (n <= 1) throw new Forbidden("a project needs at least one owner");
    }
    if (role === null) await tx`delete from project_members where project_id = ${projectId} and user_id = ${userId}`;
    else await tx`update project_members set role = ${role} where project_id = ${projectId} and user_id = ${userId}`;
  });
}

export const INVITE_DAYS = 14;
export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

export interface InviteSpec {
  projectId?: number;
  role?: "edit" | "view";
  canCreateProjects?: boolean;
  /** The site role it gives (PARSEC-T-34.6); unset, Maker when it may create projects. */
  siteRole?: string;
  note?: string;
}

/** A single-use invite link. The token goes in the URL once; only its hash is kept. */
export async function createInvite(sql: Sql, createdBy: string, spec: InviteSpec): Promise<{ token: string; expiresAt: Date }> {
  if (!spec.projectId && !spec.canCreateProjects) throw new Forbidden("an invite needs a project or the right to create projects");
  const token = randomBytes(24).toString("base64url");
  const [row] = await sql<{ expires_at: Date }[]>`
    insert into invites (token_hash, created_by, project_id, role, can_create_projects, site_role, note, expires_at)
    values (${hashToken(token)}, ${createdBy}, ${spec.projectId ?? null}, ${spec.projectId ? (spec.role ?? "view") : null}, ${spec.canCreateProjects ?? false}, ${spec.siteRole ?? null},
      ${spec.note ?? ""}, now() + make_interval(days => ${INVITE_DAYS}))
    returning expires_at`;
  return { token, expiresAt: row.expires_at };
}

export interface InviteView {
  id: string;
  projectId: number | null;
  projectName: string | null;
  role: "edit" | "view" | null;
  canCreateProjects: boolean;
  /** The role a site invite gives, by name. */
  roleName: string | null;
  invitedBy: string;
  expiresAt: Date;
}

/** An unused, unexpired invite by its token, or null. */
export async function findInvite(sql: Sql, token: string): Promise<InviteView | null> {
  const [r] = await sql<InviteView[]>`
    select i.id, i.project_id as "projectId", p.name as "projectName", i.role, i.can_create_projects as "canCreateProjects",
      (select ro.name from roles ro where ro.id = coalesce(i.site_role, case when i.can_create_projects then 'maker' end)) as "roleName",
      coalesce(nullif(u.display_name, ''), u.email) as "invitedBy", i.expires_at as "expiresAt"
    from invites i join users u on u.id = i.created_by left join projects p on p.id = i.project_id
    where i.token_hash = ${hashToken(token)} and i.used_at is null and i.expires_at > now()`;
  return r ?? null;
}

/** Use an invite for `userId`: membership and/or project creation. Single use; a better role already held is kept. */
export async function redeemInvite(sql: Sql, token: string, userId: string): Promise<InviteView> {
  return sql.begin(async (tx) => {
    const [inv] = await tx<{ id: string; project_id: number | null; role: "edit" | "view" | null; can_create_projects: boolean; site_role: string | null }[]>`
      select id, project_id, role, can_create_projects, site_role from invites
      where token_hash = ${hashToken(token)} and used_at is null and expires_at > now() for update`;
    if (!inv) throw new NotFound("this invite link has been used or has expired");
    if (inv.project_id && inv.role) {
      await tx`
        insert into project_members (project_id, user_id, role) values (${inv.project_id}, ${userId}, ${inv.role})
        on conflict (project_id, user_id) do update set role = case
          when project_members.role = 'owner' or (project_members.role = 'edit' and excluded.role = 'view') then project_members.role
          else excluded.role end`;
    }
    // A site invite gives its role (Maker, before roles could be picked), but never takes anything away: someone who
    // already has a role that can do more keeps it.
    const give = inv.site_role ?? (inv.can_create_projects ? "maker" : null);
    if (give)
      await tx`update users u set role = ${give} where u.id = ${userId}
        and (select r.permissions from roles r where r.id = u.role) <@ (select r.permissions from roles r where r.id = ${give})`;
    await tx`update invites set used_at = now(), used_by = ${userId} where id = ${inv.id}`;
    await tx`insert into events (user_id, project_id, action, after) values (${userId}, ${inv.project_id}, 'invite_used', ${tx.json({ invite: inv.id, role: inv.role })})`;
    return (await tx<InviteView[]>`
      select i.id, i.project_id as "projectId", p.name as "projectName", i.role, i.can_create_projects as "canCreateProjects",
        coalesce(nullif(u.display_name, ''), u.email) as "invitedBy", i.expires_at as "expiresAt"
      from invites i join users u on u.id = i.created_by left join projects p on p.id = i.project_id where i.id = ${inv.id}`)[0];
  });
}

export async function pendingInvites(sql: Sql, projectId: number) {
  return sql<{ id: string; role: string; note: string; createdAt: Date; expiresAt: Date }[]>`
    select id, role, note, created_at as "createdAt", expires_at as "expiresAt" from invites
    where project_id = ${projectId} and used_at is null and expires_at > now() order by created_at desc`;
}

export async function revokeInvite(sql: Sql, projectId: number, id: string) {
  const r = await sql`update invites set expires_at = now() where id = ${id} and project_id = ${projectId} and used_at is null`;
  if (r.count === 0) throw new NotFound("no such invite");
}

// ---------- storage (PARSEC-T-5.5) ----------

/**
 * Where a project's files live. The v1 build keeps its read-only source folder and its data folder; every other
 * project gets PROJECTS_DIR/<id>/source (uploads) and PROJECTS_DIR/<id>/data (renders, 3MF cache, photos).
 */
export function projectDirs(p: Pick<Project, "id" | "kind">): { files: string; data: string } {
  if (p.kind === "falcon") return { files: config.filesDir, data: config.dataDir };
  const root = join(config.projectsDir, String(p.id));
  return { files: join(root, "source"), data: join(root, "data") };
}

function dirBytes(dir: string): number {
  if (!existsSync(dir)) return 0;
  let n = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) n += dirBytes(path);
    else if (e.isFile()) n += statSync(path).size;
  }
  return n;
}

/** Bytes a user's owned projects take under PROJECTS_DIR, against their quota. The v1 build's files don't count. */
export async function storageUsage(sql: Sql, userId: string) {
  const [u] = await sql<{ quota: number }[]>`select quota_bytes as quota from users where id = ${userId}`;
  const owned = await sql<{ id: number; kind: "falcon" | "generic"; name: string }[]>`
    select p.id, p.kind, p.name from projects p join project_members m on m.project_id = p.id where m.user_id = ${userId} and m.role = 'owner'`;
  const projects = owned.filter((p) => p.kind !== "falcon").map((p) => ({ id: p.id, name: p.name, bytes: dirBytes(join(config.projectsDir, String(p.id))) }));
  const used = projects.reduce((a, p) => a + p.bytes, 0);
  return { quota: Number(u?.quota ?? 0), used, projects };
}
