import type { Sql } from "../db/index.ts";
import { assertHolds, audit, BeyondYou, permissionsFor } from "../auth/rbac.ts";
import { ALL_PERMISSIONS, isAdminPermission, isPermission, PERMISSIONS, type Permission } from "../shared/access.ts";
import { Forbidden, NotFound } from "./projects.ts";

/**
 * Roles and groups (PARSEC-T-35.2, T-35.3) and "who can do what" (PARSEC-T-35.4). The four built-in roles can be
 * copied, not changed. Nobody hands out a permission they don't hold themselves: not in a role they write, not by
 * giving someone a role, not by putting someone in a group that carries one.
 */

export interface RoleRow {
  id: string;
  name: string;
  blurb: string;
  permissions: Permission[];
  builtin: boolean;
  people: number;
  groups: number;
}

type Who = { actorId: string; ip?: string };

export async function listRoles(sql: Sql): Promise<RoleRow[]> {
  const rows = await sql<RoleRow[]>`
    select r.id, r.name, r.blurb, r.permissions, r.builtin,
      (select count(*)::int from users u where u.role = r.id and u.status <> 'pending') as people,
      (select count(*)::int from groups g where g.role_id = r.id) as groups
    from roles r order by r.builtin desc, array_position(array['admin', 'maker', 'member', 'viewer'], r.id), lower(r.name)`;
  return rows.map((r) => ({ ...r, permissions: r.permissions.filter(isPermission) }));
}

export async function getRole(sql: Sql, id: string): Promise<RoleRow> {
  const r = (await listRoles(sql)).find((x) => x.id === id);
  if (!r) throw new NotFound("no such role");
  return r;
}

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 30) || "role";

/** A request that doesn't make sense (400), as against one you aren't allowed (403). */
export class Invalid extends Error {}

function cleanPermissions(ps: string[]): Permission[] {
  const bad = ps.filter((p) => !isPermission(p));
  if (bad.length) throw new Invalid(`${bad.join(", ")} isn't a permission`);
  return ALL_PERMISSIONS.filter((p) => ps.includes(p));
}

export async function createRole(sql: Sql, who: Who, input: { name: string; blurb?: string; permissions: string[] }): Promise<RoleRow> {
  const permissions = cleanPermissions(input.permissions);
  await assertHolds(sql, who.actorId, permissions, "that role");
  let id = slug(input.name);
  for (let n = 2; (await sql`select 1 from roles where id = ${id}`).length; n++) id = `${slug(input.name)}-${n}`;
  try {
    await sql`insert into roles (id, name, blurb, permissions) values (${id}, ${input.name.trim()}, ${input.blurb?.trim() ?? ""}, ${permissions})`;
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new Forbidden(`there's already a role called ${input.name.trim()}`);
    throw e;
  }
  await audit(sql, { ...who, action: "role.created", object: input.name.trim(), detail: { role: id, permissions } });
  return getRole(sql, id);
}

export async function updateRole(sql: Sql, who: Who, id: string, input: { name?: string; blurb?: string; permissions?: string[] }): Promise<RoleRow> {
  const cur = await getRole(sql, id);
  if (cur.builtin) throw new Forbidden("the built-in roles can't be changed; copy one and change the copy");
  const permissions = input.permissions ? cleanPermissions(input.permissions) : cur.permissions;
  // Both what it had and what it gets: you can't take away what you couldn't give.
  await assertHolds(sql, who.actorId, new Set([...permissions, ...cur.permissions]), "that role");
  if ((await sql`select 1 from site_settings where default_role = ${id}`).length && permissions.some(isAdminPermission))
    throw new Forbidden("new accounts get this role, so it can't carry admin permissions; pick another default under Sign-up first");
  try {
    await sql`update roles set name = ${input.name?.trim() ?? cur.name}, blurb = ${input.blurb?.trim() ?? cur.blurb}, permissions = ${permissions}, updated_at = now() where id = ${id}`;
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new Forbidden(`there's already a role called ${input.name?.trim()}`);
    throw e;
  }
  const added = permissions.filter((p) => !cur.permissions.includes(p));
  const removed = cur.permissions.filter((p) => !permissions.includes(p));
  await audit(sql, { ...who, action: "role.changed", object: input.name?.trim() ?? cur.name, detail: { role: id, from: { name: cur.name }, to: { name: input.name?.trim() ?? cur.name }, added, removed } });
  return getRole(sql, id);
}

export async function deleteRole(sql: Sql, who: Who, id: string) {
  const cur = await getRole(sql, id);
  if (cur.builtin) throw new Forbidden("the built-in roles can't be deleted");
  if (cur.people || cur.groups) throw new Forbidden(`${cur.people} ${cur.people === 1 ? "person has" : "people have"} this role and ${cur.groups} group${cur.groups === 1 ? "" : "s"} carry it; move them to another role first`);
  if ((await sql`select 1 from site_settings where default_role = ${id}`).length) throw new Forbidden("new accounts get this role; pick another default under Sign-up first");
  await assertHolds(sql, who.actorId, cur.permissions, "that role");
  await sql`delete from roles where id = ${id}`;
  await audit(sql, { ...who, action: "role.deleted", object: cur.name, detail: { role: id, permissions: cur.permissions } });
}

// ---------- groups ----------

export interface GroupRow {
  id: number;
  name: string;
  note: string;
  roleId: string | null;
  roleName: string | null;
  members: { id: string; name: string; email: string }[];
  projects: { id: number; slug: string; name: string; role: "view" | "edit" }[];
  printers: { id: number; name: string; access: "watch" | "use" | "control" }[];
}

export async function listGroups(sql: Sql, id?: number): Promise<GroupRow[]> {
  return sql<GroupRow[]>`
    select g.id, g.name, g.note, g.role_id as "roleId", r.name as "roleName",
      coalesce((select json_agg(json_build_object('id', u.id, 'name', coalesce(nullif(u.display_name, ''), u.email), 'email', u.email) order by lower(coalesce(nullif(u.display_name, ''), u.email)))
        from group_members m join users u on u.id = m.user_id where m.group_id = g.id), '[]') as members,
      coalesce((select json_agg(json_build_object('id', p.id, 'slug', p.slug, 'name', p.name, 'role', pg.role) order by p.name)
        from project_groups pg join projects p on p.id = pg.project_id where pg.group_id = g.id), '[]') as projects,
      coalesce((select json_agg(json_build_object('id', p.id, 'name', p.name, 'access', pg.access) order by p.name)
        from printer_groups pg join printers p on p.id = pg.printer_id where pg.group_id = g.id), '[]') as printers
    from groups g left join roles r on r.id = g.role_id
    where ${id ?? null}::int is null or g.id = ${id ?? null}
    order by lower(g.name)`;
}

export async function getGroup(sql: Sql, id: number): Promise<GroupRow> {
  const [g] = await listGroups(sql, id);
  if (!g) throw new NotFound("no such group");
  return g;
}

/** Group names everyone signed in can see, to share a project or printer with one. */
export async function groupNames(sql: Sql) {
  return sql<{ id: number; name: string; members: number }[]>`
    select g.id, g.name, (select count(*)::int from group_members m where m.group_id = g.id) as members from groups g order by lower(g.name)`;
}

async function roleOk(sql: Sql, who: Who, roleId: string | null) {
  if (!roleId) return;
  const r = await getRole(sql, roleId);
  await assertHolds(sql, who.actorId, r.permissions, `the ${r.name} role`);
}

export async function createGroup(sql: Sql, who: Who, input: { name: string; note?: string; roleId?: string | null }): Promise<GroupRow> {
  await roleOk(sql, who, input.roleId ?? null);
  let id: number;
  try {
    [{ id }] = await sql<{ id: number }[]>`
      insert into groups (name, note, role_id, created_by) values (${input.name.trim()}, ${input.note?.trim() ?? ""}, ${input.roleId ?? null}, ${who.actorId}) returning id`;
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new Forbidden(`there's already a group called ${input.name.trim()}`);
    throw e;
  }
  await audit(sql, { ...who, action: "group.created", object: input.name.trim(), detail: { groupId: id, role: input.roleId ?? null } });
  return getGroup(sql, id);
}

export async function updateGroup(sql: Sql, who: Who, id: number, input: { name?: string; note?: string; roleId?: string | null }): Promise<GroupRow> {
  const cur = await getGroup(sql, id);
  if (input.roleId !== undefined && input.roleId !== cur.roleId) {
    await roleOk(sql, who, input.roleId);
    await roleOk(sql, who, cur.roleId);
  }
  try {
    await sql`update groups set name = ${input.name?.trim() ?? cur.name}, note = ${input.note?.trim() ?? cur.note}, role_id = ${input.roleId === undefined ? cur.roleId : input.roleId} where id = ${id}`;
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new Forbidden(`there's already a group called ${input.name?.trim()}`);
    throw e;
  }
  await audit(sql, { ...who, action: "group.changed", object: input.name?.trim() ?? cur.name, detail: { groupId: id, from: { name: cur.name, role: cur.roleId }, to: { name: input.name?.trim() ?? cur.name, role: input.roleId === undefined ? cur.roleId : input.roleId } } });
  return getGroup(sql, id);
}

export async function deleteGroup(sql: Sql, who: Who, id: number) {
  const cur = await getGroup(sql, id);
  await roleOk(sql, who, cur.roleId);
  await sql`delete from groups where id = ${id}`;
  await audit(sql, { ...who, action: "group.deleted", object: cur.name, detail: { groupId: id, members: cur.members.length } });
}

export async function addGroupMember(sql: Sql, who: Who, groupId: number, userId: string) {
  const g = await getGroup(sql, groupId);
  await roleOk(sql, who, g.roleId);
  const [u] = await sql<{ email: string }[]>`select email from users where id = ${userId} and status <> 'pending'`;
  if (!u) throw new NotFound("no such account");
  const r = await sql`insert into group_members (group_id, user_id, added_by) values (${groupId}, ${userId}, ${who.actorId}) on conflict do nothing`;
  if (r.count) await audit(sql, { ...who, action: "group.member_added", targetUserId: userId, object: g.name, detail: { groupId, email: u.email } });
}

export async function removeGroupMember(sql: Sql, who: Who, groupId: number, userId: string) {
  const g = await getGroup(sql, groupId);
  await roleOk(sql, who, g.roleId);
  const r = await sql`delete from group_members where group_id = ${groupId} and user_id = ${userId}`;
  if (r.count) await audit(sql, { ...who, action: "group.member_removed", targetUserId: userId, object: g.name, detail: { groupId } });
}

/** Share a project with a group at view or edit, or stop (null). For the project's owners. */
export async function setProjectGroup(sql: Sql, who: Who, project: { id: number; name: string }, groupId: number, role: "view" | "edit" | null) {
  const g = await getGroup(sql, groupId);
  const [prev] = await sql<{ role: string }[]>`select role from project_groups where project_id = ${project.id} and group_id = ${groupId}`;
  if (role) await sql`insert into project_groups (project_id, group_id, role, created_by) values (${project.id}, ${groupId}, ${role}, ${who.actorId}) on conflict (project_id, group_id) do update set role = excluded.role`;
  else await sql`delete from project_groups where project_id = ${project.id} and group_id = ${groupId}`;
  if ((prev?.role ?? null) === role) return;
  await audit(sql, { ...who, action: role ? "project.group_shared" : "project.group_unshared", projectId: project.id, object: g.name, detail: { groupId, role, from: prev?.role ?? null } });
}

export async function projectGroups(sql: Sql, projectId: number) {
  return sql<{ id: number; name: string; role: "view" | "edit"; members: number }[]>`
    select g.id, g.name, pg.role, (select count(*)::int from group_members m where m.group_id = g.id) as members
    from project_groups pg join groups g on g.id = pg.group_id where pg.project_id = ${projectId} order by lower(g.name)`;
}

/** Share a printer with a group at watch, use or control, or stop (null). For the printer's owner. */
export async function setPrinterGroup(sql: Sql, who: Who, printer: { id: number; name: string }, groupId: number, access: "watch" | "use" | "control" | null) {
  const g = await getGroup(sql, groupId);
  const [prev] = await sql<{ access: string }[]>`select access from printer_groups where printer_id = ${printer.id} and group_id = ${groupId}`;
  if (access) await sql`insert into printer_groups (printer_id, group_id, access, created_by) values (${printer.id}, ${groupId}, ${access}, ${who.actorId}) on conflict (printer_id, group_id) do update set access = excluded.access`;
  else await sql`delete from printer_groups where printer_id = ${printer.id} and group_id = ${groupId}`;
  if ((prev?.access ?? null) === access) return;
  await audit(sql, { ...who, action: access ? "printer.group_shared" : "printer.group_unshared", printerId: printer.id, object: g.name, detail: { groupId, access, from: prev?.access ?? null } });
}

export async function printerGroups(sql: Sql, printerId: number) {
  return sql<{ id: number; name: string; access: "watch" | "use" | "control"; members: number }[]>`
    select g.id, g.name, pg.access, (select count(*)::int from group_members m where m.group_id = g.id) as members
    from printer_groups pg join groups g on g.id = pg.group_id where pg.printer_id = ${printerId} order by lower(g.name)`;
}

// ---------- who can do what (PARSEC-T-35.4) ----------

type Source = { kind: "role" | "group" | "owner" | "member" | "share"; name: string; level?: string };

/** One person: what they may do and why, and every project and printer they reach and how. */
export async function explainPerson(sql: Sql, userId: string) {
  const [u] = await sql<{ id: string; email: string; name: string; status: string; role: string; roleName: string; rolePermissions: string[] }[]>`
    select u.id, u.email, coalesce(nullif(u.display_name, ''), u.email) as name, u.status, u.role, r.name as "roleName", r.permissions as "rolePermissions"
    from users u join roles r on r.id = u.role where u.id = ${userId}`;
  if (!u) throw new NotFound("no such account");
  const groups = await sql<{ id: number; name: string; roleName: string | null; permissions: string[] | null }[]>`
    select g.id, g.name, r.name as "roleName", r.permissions from group_members m join groups g on g.id = m.group_id left join roles r on r.id = g.role_id
    where m.user_id = ${userId} order by lower(g.name)`;
  const held = await permissionsFor(sql, userId);
  const permissions = ALL_PERMISSIONS.map((p) => {
    const from: Source[] = [];
    if (u.rolePermissions.includes(p)) from.push({ kind: "role", name: u.roleName });
    for (const g of groups) if (g.permissions?.includes(p)) from.push({ kind: "group", name: `${g.name} (${g.roleName})` });
    return { id: p, label: PERMISSIONS[p], held: held.has(p), from };
  });
  const projects = await sql<{ id: number; slug: string; name: string; role: string; direct: string | null; via: { name: string; role: string }[] }[]>`
    select p.id, p.slug, p.name, a.role, m.role as direct,
      coalesce((select json_agg(json_build_object('name', g.name, 'role', pg.role)) from project_groups pg join group_members gm on gm.group_id = pg.group_id and gm.user_id = ${userId}
        join groups g on g.id = pg.group_id where pg.project_id = p.id), '[]') as via
    from project_access a join projects p on p.id = a.project_id left join project_members m on m.project_id = p.id and m.user_id = ${userId}
    where a.user_id = ${userId} and not p.setup order by p.name`;
  const printers = await sql<{ id: number; name: string; access: string; owner: boolean; direct: string | null; via: { name: string; access: string }[] }[]>`
    select p.id, p.name, case when p.owner_id = ${userId} then 'owner' else a.access end as access, p.owner_id = ${userId} as owner, s.access as direct,
      coalesce((select json_agg(json_build_object('name', g.name, 'access', pg.access)) from printer_groups pg join group_members gm on gm.group_id = pg.group_id and gm.user_id = ${userId}
        join groups g on g.id = pg.group_id where pg.printer_id = p.id), '[]') as via
    from printers p left join printer_access a on a.printer_id = p.id and a.user_id = ${userId} left join printer_shares s on s.printer_id = p.id and s.user_id = ${userId}
    where p.owner_id = ${userId} or a.user_id is not null order by p.name`;
  return {
    person: { id: u.id, email: u.email, name: u.name, status: u.status, role: u.role, roleName: u.roleName },
    groups: groups.map((g) => ({ id: g.id, name: g.name, roleName: g.roleName })),
    permissions,
    projects: projects.map((p) => ({ id: p.id, slug: p.slug, name: p.name, level: p.role, why: [...(p.direct ? [{ kind: p.direct === "owner" ? "owner" : "member", name: "added to the project", level: p.direct } as Source] : []), ...p.via.map((v) => ({ kind: "group", name: v.name, level: v.role }) as Source)], capped: p.role === "view" && (p.direct === "edit" || p.direct === "owner" || p.via.some((v) => v.role === "edit")) })),
    printers: printers.map((p) => ({ id: p.id, name: p.name, level: p.access, why: [...(p.owner ? [{ kind: "owner", name: "owns it" } as Source] : []), ...(p.direct ? [{ kind: "share", name: "shared with them", level: p.direct } as Source] : []), ...p.via.map((v) => ({ kind: "group", name: v.name, level: v.access }) as Source)] })),
  };
}

/** Everyone who reaches one printer, and how. */
export async function explainPrinter(sql: Sql, printerId: number) {
  const [p] = await sql<{ id: number; name: string; ownerId: string; owner: string }[]>`
    select p.id, p.name, p.owner_id as "ownerId", coalesce(nullif(u.display_name, ''), u.email) as owner from printers p join users u on u.id = p.owner_id where p.id = ${printerId}`;
  if (!p) throw new NotFound("no such printer");
  const people = await sql<{ id: string; name: string; email: string; access: string; direct: string | null; via: { name: string; access: string }[] }[]>`
    select u.id, coalesce(nullif(u.display_name, ''), u.email) as name, u.email, a.access, s.access as direct,
      coalesce((select json_agg(json_build_object('name', g.name, 'access', pg.access)) from printer_groups pg join group_members gm on gm.group_id = pg.group_id and gm.user_id = u.id
        join groups g on g.id = pg.group_id where pg.printer_id = ${printerId}), '[]') as via
    from printer_access a join users u on u.id = a.user_id left join printer_shares s on s.printer_id = ${printerId} and s.user_id = u.id
    where a.printer_id = ${printerId} and u.status = 'active' order by lower(coalesce(nullif(u.display_name, ''), u.email))`;
  return { printer: p, people: [{ id: p.ownerId, name: p.owner, level: "owner", why: [{ kind: "owner", name: "owns it" }] }, ...people.map((x) => ({ id: x.id, name: x.name, level: x.access, why: [...(x.direct ? [{ kind: "share", name: "shared with them", level: x.direct }] : []), ...x.via.map((v) => ({ kind: "group", name: v.name, level: v.access }))] }))] };
}

/** Everyone in one project, and how. */
export async function explainProject(sql: Sql, projectId: number) {
  const [p] = await sql<{ id: number; slug: string; name: string; public: boolean }[]>`select id, slug, name, public from projects where id = ${projectId}`;
  if (!p) throw new NotFound("no such project");
  const people = await sql<{ id: string; name: string; role: string; direct: string | null; via: { name: string; role: string }[] }[]>`
    select u.id, coalesce(nullif(u.display_name, ''), u.email) as name, a.role, m.role as direct,
      coalesce((select json_agg(json_build_object('name', g.name, 'role', pg.role)) from project_groups pg join group_members gm on gm.group_id = pg.group_id and gm.user_id = u.id
        join groups g on g.id = pg.group_id where pg.project_id = ${projectId}), '[]') as via
    from project_access a join users u on u.id = a.user_id left join project_members m on m.project_id = ${projectId} and m.user_id = u.id
    where a.project_id = ${projectId} and u.status = 'active' order by (a.role = 'owner') desc, lower(coalesce(nullif(u.display_name, ''), u.email))`;
  return { project: p, people: people.map((x) => ({ id: x.id, name: x.name, level: x.role, why: [...(x.direct ? [{ kind: x.direct === "owner" ? "owner" : "member", name: "added to the project", level: x.direct }] : []), ...x.via.map((v) => ({ kind: "group", name: v.name, level: v.role }))] })) };
}

export { BeyondYou };
