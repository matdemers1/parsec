import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Sql } from "../db/index.ts";
import { stlPath } from "./assets.ts";
import { libraryPath } from "./library.ts";
import { projectDirs } from "./projects.ts";

/**
 * After a restore (PARSEC-T-25.6), the database can be up to 5 minutes old and the files up to an hour old, so some
 * rows may name files that aren't there. This finds them: project files, parts' meshes, library files, post photos.
 * `fix` drops project-file rows whose file is gone, so a project's file list is honest; the rest are reported for a
 * person to deal with (a part's mesh has to be uploaded again).
 */
export interface ReconcileReport {
  checked: { projectFiles: number; parts: number; libraryFiles: number; photos: number };
  missing: {
    projectFiles: { projectId: number; path: string }[];
    parts: { projectId: number; elem: string; stl: string }[];
    libraryFiles: { libraryId: number; path: string }[];
    photos: { postId: number; file: string }[];
  };
  fixed: number;
}

export async function reconcileFiles(sql: Sql, dataDir: string, opts: { fix?: boolean } = {}): Promise<ReconcileReport> {
  const report: ReconcileReport = { checked: { projectFiles: 0, parts: 0, libraryFiles: 0, photos: 0 }, missing: { projectFiles: [], parts: [], libraryFiles: [], photos: [] }, fixed: 0 };
  const projects = new Map(
    (await sql<{ id: number; kind: string }[]>`select id, kind from projects`).map((p) => [p.id, projectDirs({ id: p.id, kind: p.kind as never }).files]),
  );
  for (const f of await sql<{ project_id: number; path: string }[]>`select project_id, path from project_files`) {
    report.checked.projectFiles++;
    const dir = projects.get(f.project_id);
    if (dir && !existsSync(join(dir, f.path))) report.missing.projectFiles.push({ projectId: f.project_id, path: f.path });
  }
  for (const p of await sql<{ project_id: number; elem: string; stl: string; library_file_id: number | null }[]>`select project_id, elem, stl, library_file_id from parts`) {
    // Library parts are read from the library (checked below).
    if (p.library_file_id) continue;
    report.checked.parts++;
    const dir = projects.get(p.project_id);
    const file = dir ? stlPath(dir, p.stl) : null;
    if (dir && (!file || !existsSync(file))) report.missing.parts.push({ projectId: p.project_id, elem: p.elem, stl: p.stl });
  }
  for (const f of await sql<{ library_id: number; dir: string; path: string }[]>`select f.library_id, l.dir, f.path from library_files f join libraries l on l.id = f.library_id`) {
    report.checked.libraryFiles++;
    let there: boolean;
    try {
      there = existsSync(libraryPath({ dir: f.dir }, f.path));
    } catch {
      // A path that climbs out of its library: as good as missing.
      there = false;
    }
    if (!there) report.missing.libraryFiles.push({ libraryId: f.library_id, path: f.path });
  }
  for (const post of await sql<{ id: number; photos: { file?: string; thumb?: string }[] }[]>`select id, photos from posts`)
    for (const ph of post.photos ?? [])
      for (const file of [ph.file, ph.thumb].filter((x): x is string => !!x)) {
        report.checked.photos++;
        if (!existsSync(join(dataDir, "photos", file))) report.missing.photos.push({ postId: post.id, file });
      }
  if (opts.fix)
    for (const m of report.missing.projectFiles) report.fixed += (await sql`delete from project_files where project_id = ${m.projectId} and path = ${m.path}`).count;
  return report;
}
