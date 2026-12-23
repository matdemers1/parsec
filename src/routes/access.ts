import { createReadStream, statSync } from "node:fs";
import { Readable } from "node:stream";
import type { Context, Next } from "hono";
import type { z } from "zod";
import { sql } from "../db/index.ts";
import { atLeast, defaultProject, projectBySlug, roleIn, type Role } from "../domain/projects.ts";
import type { Env } from "./auth.ts";
import type { Sql } from "../db/index.ts";

/** Whether the user owns a printer this project prints on. */
export async function hostOf(sql: Sql, projectId: number, userId: string) {
  const [r] = await sql<{ ok: boolean }[]>`
    select exists (
      select 1 from project_printers pp join printers pr on pr.id = pp.printer_id join users u on u.id = pr.owner_id
      where pp.project_id = ${projectId} and pr.owner_id = ${userId} and u.status = 'active'
    ) as ok`;
  return r?.ok ?? false;
}

/**
 * Resolve the project (from `:slug`, or the default project under plain /api) and check access (PARSEC-REQ-020).
 * 'public': anyone, if the project is public; members otherwise. A role: signed in with at least that role.
 * A private project a visitor can't see is a 404, so its name doesn't leak.
 */
export const access = (need: "public" | Role) => async (c: Context<Env>, next: Next) => {
  const slug = c.req.param("slug");
  const project = slug ? await projectBySlug(sql, slug) : await defaultProject(sql);
  if (!project) return c.json({ error: "no such project" }, 404);
  const userId = c.get("userId");
  let role = await roleIn(sql, project.id, userId);
  // Someone whose printer a project prints on (it was shared with the project's owner) sees that project, so they can
  // start its plates on their printer (PARSEC-P-19).
  const host = role === null && userId !== undefined && (await hostOf(sql, project.id, userId));
  if (host) role = "view";
  // A project still in the guided New project flow is members only, public or not (PARSEC-T-6.7).
  const visible = (project.public && !project.setup) || role !== null;
  if (need !== "public" && !userId) return c.json({ error: "sign in first" }, 401);
  if (!visible) return c.json({ error: "no such project" }, 404);
  if (need !== "public" && !atLeast(role, need)) return c.json({ error: `this needs ${need} access to ${project.name}` }, 403);
  c.set("project", project);
  c.set("role", role);
  c.set("host", host);
  await next();
};
export const pub = access("public");
export const edit = access("edit");
export const owner = access("owner");
/** Editors, and the owner of a printer the project prints on: starting, sending and marking its plates (PARSEC-P-19). */
export const editOrHost = async (c: Context<Env>, next: Next) =>
  access("view")(c, async () => {
    const editor = atLeast(c.get("role"), "edit");
    // A host only touches plates on their own printers.
    const onTheirs =
      !editor &&
      c.get("host") &&
      (
        await sql`select 1 from plates p join printers pr on pr.id = p.printer_id
          where p.id = ${Number(c.req.param("id"))} and p.project_id = ${c.get("project").id} and pr.owner_id = ${c.get("userId")!}`
      ).length > 0;
    if (!editor && !onTheirs) {
      c.res = c.json({ error: `this needs edit access to ${c.get("project").name}` }, 403);
      return;
    }
    await next();
  });

export const pid = (c: Context<Env>) => c.get("project").id;
/** A path parameter; the route only matches when it's there. */
export const param = (c: Context, name: string) => c.req.param(name) ?? "";
export const uid = (c: Context<Env>) => c.get("userId") ?? null;
export const bad = (c: Context, error: z.ZodError) => c.json({ error: error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") }, 400);
export const body = async (c: Context) => c.req.json().catch(() => null);

/** Send a file of ours, as `type`; private to the reader's browser unless `cache` says otherwise. */
export function sendFile(c: Context, path: string, type: string, filename?: string, cache = "private, max-age=3600") {
  const size = statSync(path).size;
  const headers: Record<string, string> = { "Content-Type": type, "Content-Length": String(size), "Cache-Control": cache };
  if (filename) headers["Content-Disposition"] = `attachment; filename="${filename}"`;
  return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, { headers });
}
