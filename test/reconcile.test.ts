import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { upsertOwner } from "../src/auth/login.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { createProject, projectDirs } from "../src/domain/projects.ts";
import { reconcileFiles } from "../src/domain/reconcile.ts";
import { putFile } from "../src/domain/uploads.ts";

/** PARSEC-T-25.6: after a restore, rows whose files didn't come back. */

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
}, 60_000);
afterAll(async () => {
  await sql.end();
});

const put = (bytes: Uint8Array) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(bytes);
      c.close();
    },
  });

describe("files reconcile", () => {
  it("finds project files that are gone, and drops the file rows on --fix", async () => {
    const userId = await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, "restore@parsec.test", "restore-test-password");
    const project = await createProject(sql, userId, { name: "Restored" });
    const kept = await putFile(sql, project, userId, "kept.stl", put(new Uint8Array(200).fill(1)), 200);
    const lost = await putFile(sql, project, userId, "lost/part.stl", put(new Uint8Array(200).fill(2)), 200);
    rmSync(join(projectDirs(project).files, lost.path));

    const r = await reconcileFiles(sql, config.dataDir);
    expect(r.checked.projectFiles).toBe(2);
    expect(r.missing.projectFiles).toEqual([{ projectId: project.id, path: "lost/part.stl" }]);
    expect(r.fixed).toBe(0);

    const fixed = await reconcileFiles(sql, config.dataDir, { fix: true });
    expect(fixed.fixed).toBe(1);
    const left = await sql<{ path: string }[]>`select path from project_files where project_id = ${project.id}`;
    expect(left.map((f) => f.path)).toEqual([kept.path]);
    expect((await reconcileFiles(sql, config.dataDir)).missing.projectFiles).toEqual([]);
  });
});
