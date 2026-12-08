import type { Context, Next } from "hono";
import type { z } from "zod";
import { sql } from "../db/index.ts";
import { atLeast, defaultProject, projectBySlug, roleIn, type Role } from "../domain/projects.ts";
import type { Env } from "./auth.ts";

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
  const role = await roleIn(sql, project.id, userId);
  // A project still in the guided New project flow is members only, public or not (PARSEC-T-6.7).
  const visible = (project.public && !project.setup) || role !== null;
  if (need !== "public" && !userId) return c.json({ error: "sign in first" }, 401);
  if (!visible) return c.json({ error: "no such project" }, 404);
  if (need !== "public" && !atLeast(role, need)) return c.json({ error: `this needs ${need} access to ${project.name}` }, 403);
  c.set("project", project);
  c.set("role", role);
  await next();
};
export const pub = access("public");
export const edit = access("edit");
export const owner = access("owner");

export const pid = (c: Context<Env>) => c.get("project").id;
/** A path parameter; the route only matches when it's there. */
export const param = (c: Context, name: string) => c.req.param(name) ?? "";
export const uid = (c: Context<Env>) => c.get("userId") ?? null;
export const bad = (c: Context, error: z.ZodError) => c.json({ error: error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") }, 400);
export const body = async (c: Context) => c.req.json().catch(() => null);
