import type { Sql } from "../db/index.ts";
import { audit } from "../auth/rbac.ts";
import { alertSettings, sendBark, sendWeb } from "./alerts.ts";
import { Forbidden, NotFound, type Role } from "./projects.ts";
import { replan } from "./service.ts";
import { BRAND } from "../brand.ts";

/**
 * Sharing with people who have an account (PARSEC-P-19): add them to a project by email, or share a printer.
 * A person is found by their exact email, never by browsing, so nobody can list who's on Parsec; the quick picks are
 * only people you already share something with (admins can search everyone).
 */

// ---------- printer access ----------

export type PrinterAccess = "owner" | "control" | "use" | "watch";
export const PRINTER_LEVELS = ["watch", "use", "control"] as const;
export type ShareLevel = (typeof PRINTER_LEVELS)[number];
const RANK: Record<PrinterAccess, number> = { watch: 1, use: 2, control: 3, owner: 4 };
export const reaches = (a: PrinterAccess | null | undefined, need: PrinterAccess) => !!a && RANK[a] >= RANK[need];

/** The levels at or above `need`, for SQL. */
const levelsFrom = (need: Exclude<PrinterAccess, "owner">) => PRINTER_LEVELS.filter((l) => RANK[l] >= RANK[need]);

/**
 * Printer ids this user reaches at `need` or above: their own, and those shared with them. A site Viewer only ever
 * watches (PARSEC-P-18). A fragment to put after `in`.
 */
export function reachablePrinters(sql: Sql, userId: string, need: Exclude<PrinterAccess, "owner"> = "watch") {
  const ok = need === "watch" ? levelsFrom("watch") : levelsFrom(need);
  return sql`(
    select p.id from printers p join users u on u.id = p.owner_id where p.owner_id = ${userId} and u.status = 'active'
    union
    select s.printer_id from printer_shares s join users u on u.id = s.user_id
    where s.user_id = ${userId} and u.status = 'active' and (case when u.role = 'viewer' then 'watch' else s.access end) = any(${ok}::text[])
  )`;
}

export async function printerAccess(sql: Sql, userId: string | undefined, printerId: number): Promise<PrinterAccess | null> {
  if (!userId) return null;
  const [r] = await sql<{ access: PrinterAccess | null }[]>`
    select case when p.owner_id = ${userId} then 'owner' when u.role = 'viewer' and s.access is not null then 'watch' else s.access end as access
    from printers p join users u on u.id = ${userId} and u.status = 'active'
    left join printer_shares s on s.printer_id = p.id and s.user_id = ${userId}
    where p.id = ${printerId}`;
  return r?.access ?? null;
}

// ---------- people ----------

export interface Person {
  id: string;
  email: string;
  displayName: string;
}

/** An active account with exactly this email. */
export async function personByEmail(sql: Sql, email: string): Promise<Person | null> {
  const [u] = await sql<Person[]>`
    select id, email, display_name as "displayName" from users where email = ${email.trim().toLowerCase()} and status = 'active'`;
  return u ?? null;
}

/**
 * Quick picks: people you already share a project or a printer with, either way round. With `q`, an admin searches
 * every active account by name or email instead.
 */
export async function people(sql: Sql, userId: string, opts: { q?: string; everyone?: boolean } = {}): Promise<Person[]> {
  if (opts.everyone && opts.q?.trim()) {
    const like = `%${opts.q.trim().toLowerCase().replace(/[%_\\]/g, "\\$&")}%`;
    return sql<Person[]>`
      select id, email, display_name as "displayName" from users
      where status = 'active' and id <> ${userId} and (lower(email) like ${like} or lower(display_name) like ${like})
      order by display_name, email limit 12`;
  }
  return sql<Person[]>`
    select distinct u.id, u.email, u.display_name as "displayName" from users u
    where u.status = 'active' and u.id <> ${userId} and (
      u.id in (select m2.user_id from project_members m1 join project_members m2 on m2.project_id = m1.project_id where m1.user_id = ${userId})
      or u.id in (select s.user_id from printer_shares s join printers p on p.id = s.printer_id where p.owner_id = ${userId})
      or u.id in (select p.owner_id from printer_shares s join printers p on p.id = s.printer_id where s.user_id = ${userId})
    )
    order by u.display_name, u.email limit 50`;
}

const nameOf = (p: { displayName: string; email: string }) => p.displayName || p.email;

/** A push to one person on the channels they set up for printer alerts. Never throws. */
export async function notifyUser(sql: Sql, ctx: { secretKey: string; baseUrl: string }, userId: string, a: { title: string; body: string; key: string }, path: string) {
  try {
    const link = new URL(path, ctx.baseUrl).toString();
    const s = await alertSettings(sql, ctx.secretKey, userId);
    if (s.barkUrl) await sendBark(s.barkUrl, { ...a, kind: "finished" }, link).catch(() => {});
    await sendWeb(sql, ctx.secretKey, ctx.baseUrl, userId, a, link).catch(() => {});
  } catch (e) {
    console.warn("[share] notify:", (e as Error).message);
  }
}

type Ctx = { actorId: string; ip?: string; secretKey: string; baseUrl: string };

// ---------- projects ----------

/** Add someone with an account to a project (or change their role there), by email. */
export async function addProjectMember(sql: Sql, ctx: Ctx, project: { id: number; slug: string; name: string }, email: string, role: Exclude<Role, "owner"> | "owner") {
  const person = await personByEmail(sql, email);
  if (!person) throw new NotFound(`nobody has a ${BRAND.name} account with that email; make an invite link for them instead`);
  if (person.id === ctx.actorId) throw new Forbidden("that's you");
  const [prev] = await sql<{ role: Role }[]>`select role from project_members where project_id = ${project.id} and user_id = ${person.id}`;
  if (prev?.role === "owner" && role !== "owner") {
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from project_members where project_id = ${project.id} and role = 'owner'`;
    if (n <= 1) throw new Forbidden("a project needs at least one owner");
  }
  await sql`
    insert into project_members (project_id, user_id, role) values (${project.id}, ${person.id}, ${role})
    on conflict (project_id, user_id) do update set role = excluded.role`;
  await audit(sql, { actorId: ctx.actorId, ip: ctx.ip, action: prev ? "project.member_role" : "project.member_added", targetUserId: person.id, detail: { project: project.name, role, ...(prev ? { from: prev.role } : {}) } });
  if (!prev) {
    const [me] = await sql<Person[]>`select id, email, display_name as "displayName" from users where id = ${ctx.actorId}`;
    void notifyUser(sql, ctx, person.id, { title: `${nameOf(me)} shared a project with you`, body: `${project.name} (${role === "edit" ? "can edit" : role === "owner" ? "co-owner" : "can view"})`, key: `share:p${project.id}` }, `/p/${project.slug}`);
  }
  return { ...person, role, added: !prev };
}

// ---------- printers ----------

export interface PrinterShare extends Person {
  access: ShareLevel;
  since: Date;
  /** Their projects this printer is on. */
  projects: string[];
}

async function ownPrinter(sql: Sql, ownerId: string, printerId: number) {
  const [p] = await sql<{ id: number; name: string; code: string }[]>`select id, name, code from printers where id = ${printerId} and owner_id = ${ownerId}`;
  if (!p) throw new NotFound("no such printer of yours");
  return p;
}

export async function printerShares(sql: Sql, ownerId: string, printerId: number): Promise<PrinterShare[]> {
  await ownPrinter(sql, ownerId, printerId);
  return sql<PrinterShare[]>`
    select u.id, u.email, u.display_name as "displayName", s.access, s.created_at as since,
      coalesce(array(
        select pj.name from project_printers pp join projects pj on pj.id = pp.project_id
        join project_members m on m.project_id = pj.id and m.user_id = u.id and m.role = 'owner'
        where pp.printer_id = s.printer_id and not pj.runout and not exists (select 1 from project_members o where o.project_id = pj.id and o.user_id = ${ownerId})
        order by pj.name), '{}') as projects
    from printer_shares s join users u on u.id = s.user_id where s.printer_id = ${printerId}
    order by u.display_name, u.email`;
}

/**
 * Share a printer, change the level, or stop (`access` null). Going below Use takes the printer off their projects:
 * dropped where it has printed nothing for them, paused where it has (the record stays), and those projects re-plan.
 */
export async function setPrinterShare(sql: Sql, ctx: Ctx, printerId: number, who: { email?: string; userId?: string }, access: ShareLevel | null) {
  const printer = await ownPrinter(sql, ctx.actorId, printerId);
  const person = who.userId
    ? // By id only someone you already know: shared this printer, or in a project with you (PARSEC-T-23.3), so an id can't
      // be turned into an email.
      ((await sql<Person[]>`
        select u.id, u.email, u.display_name as "displayName" from users u where u.id = ${who.userId}
          and (exists (select 1 from printer_shares s where s.printer_id = ${printerId} and s.user_id = u.id)
            or exists (select 1 from project_members a join project_members b on b.project_id = a.project_id where a.user_id = ${ctx.actorId} and b.user_id = u.id))`)[0] ?? null)
    : await personByEmail(sql, who.email ?? "");
  if (!person) throw new NotFound(who.userId ? "no such person" : `nobody has a ${BRAND.name} account with that email; they need one first`);
  if (person.id === ctx.actorId) throw new Forbidden("it's already yours");
  const [prev] = await sql<{ access: ShareLevel }[]>`select access from printer_shares where printer_id = ${printerId} and user_id = ${person.id}`;
  if (!prev && access === null) return { replanned: [] as string[] };
  const replanned: { id: number; name: string }[] = [];
  await sql.begin(async (tx) => {
    if (access === null) await tx`delete from printer_shares where printer_id = ${printerId} and user_id = ${person.id}`;
    else
      await tx`
        insert into printer_shares (printer_id, user_id, access, created_by) values (${printerId}, ${person.id}, ${access}, ${ctx.actorId})
        on conflict (printer_id, user_id) do update set access = excluded.access`;
    if (access === null || access === "watch") {
      // Their projects on it that the printer's owner isn't in.
      const theirs = await tx<{ id: number; name: string; printed: boolean }[]>`
        select pj.id, pj.name, exists (select 1 from plates pl where pl.project_id = pj.id and pl.printer_id = ${printerId} and pl.status in ('printing', 'done')) as printed
        from project_printers pp join projects pj on pj.id = pp.project_id
        join project_members m on m.project_id = pj.id and m.user_id = ${person.id} and m.role = 'owner'
        where pp.printer_id = ${printerId} and not exists (select 1 from project_members o where o.project_id = pj.id and o.user_id = ${ctx.actorId})`;
      for (const p of theirs) {
        if (p.printed) await tx`update project_printers set paused = true where project_id = ${p.id} and printer_id = ${printerId}`;
        else await tx`delete from project_printers where project_id = ${p.id} and printer_id = ${printerId}`;
        replanned.push(p);
      }
    }
  });
  for (const p of replanned) await replan(sql, p.id, ctx.actorId, "printer unshared");
  await audit(sql, {
    actorId: ctx.actorId,
    ip: ctx.ip,
    action: access === null ? "printer.unshared" : prev ? "printer.share_changed" : "printer.shared",
    targetUserId: person.id,
    detail: { printer: printer.name, access, ...(prev ? { from: prev.access } : {}), ...(replanned.length ? { projects: replanned.map((p) => p.name) } : {}) },
  });
  if (!prev && access) {
    const [me] = await sql<Person[]>`select id, email, display_name as "displayName" from users where id = ${ctx.actorId}`;
    const what = { watch: "watch it", use: "print on it from your projects", control: "print on it and control it" }[access];
    void notifyUser(sql, ctx, person.id, { title: `${nameOf(me)} shared a printer with you`, body: `${printer.name}: you can ${what}`, key: `share:pr${printerId}` }, "/printers");
  }
  return { replanned: replanned.map((p) => p.name) };
}
