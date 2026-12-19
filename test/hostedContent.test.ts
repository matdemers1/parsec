import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { bootstrap, removeSeededBuild } from "../src/boot.ts";
import { migrate, sql } from "../src/db/index.ts";
import { createLibrary } from "../src/domain/library.ts";
import { hmsIssue, printErrorIssue } from "../src/domain/telemetry.ts";
import { plateForJob } from "../src/domain/watcher.ts";
import { setEdition } from "../src/edition.ts";
import { upsertOwner } from "../src/auth/login.ts";
import { config } from "../src/config.ts";

/**
 * PARSEC-T-24.2: hosted Parsec ships none of the owner's own build. A fresh hosted database has no projects or
 * printers, the v1 build's booklet, importer and job names stay self-hosted, Bambu's error texts become links, and
 * the VAULT reader is self-hosted only. With the edition unset, everything is as before.
 */

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
}, 60_000);
afterEach(() => setEdition("self"));
afterAll(async () => {
  await sql.end();
});

describe("a fresh hosted database", () => {
  it("migration 003 seeds the v1 build and two printers; a hosted boot takes them out", async () => {
    expect((await sql`select slug, kind from projects`).map((r) => r.kind)).toEqual(["falcon"]);
    expect((await sql`select count(*)::int as n from printers where owner_id is null`)[0].n).toBe(2);
    setEdition("hosted");
    await bootstrap("seed");
    expect(await sql`select id from projects`).toEqual([]);
    expect(await sql`select id from printers`).toEqual([]);
    // Bambu's own filament colours are still seeded: they're not the owner's.
    expect((await sql`select count(*)::int as n from filaments`)[0].n).toBeGreaterThan(10);
    // Running it again changes nothing.
    expect(await removeSeededBuild()).toEqual({ projects: 0, printers: 0 });
  });

  it("leaves a v1 project someone has joined alone", async () => {
    const userId = await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, "keeper@parsec.test", "hosted-content-password");
    const [p] = await sql<{ id: number }[]>`insert into projects (slug, name, kind) values ('kept', 'Kept', 'falcon') returning id`;
    await sql`insert into project_members (project_id, user_id, role) values (${p.id}, ${userId}, 'owner')`;
    expect((await removeSeededBuild()).projects).toBe(0);
    expect((await sql`select slug from projects`).map((r) => r.slug)).toEqual(["kept"]);
    await sql`delete from projects where id = ${p.id}`;
  });
});

describe("the v1 build's pieces stay self-hosted", () => {
  it("a job named the v1 way (no project slug) matches no plate on hosted", async () => {
    const userId = (await sql<{ id: string }[]>`select id from users limit 1`)[0].id;
    const [pr] = await sql<{ id: number }[]>`insert into printers (owner_id, code, name, model, bed_x, bed_y, bed_z) values (${userId}, 'x1c', 'X1C', 'x1c', 256, 256, 250) returning id`;
    const [pj] = await sql<{ id: number }[]>`insert into projects (slug, name, kind) values ('v1', 'V1', 'falcon') returning id`;
    await sql`insert into plates (project_id, printer_id, seq, filament_code, lego_colours, preset, position, scale, grams, seconds, min_page, pieces, layout)
      values (${pj.id}, ${pr.id}, 42, '10101', '{}', 'strength', 0, 1, 10, 600, 0, 1, '[]')`;
    expect(await plateForJob(sql, pr.id, "parsec-X1C-0042-black")).toMatchObject({ seq: 42 });
    setEdition("hosted");
    expect(await plateForJob(sql, pr.id, "parsec-X1C-0042-black")).toBeNull();
  });

  it("error codes: Bambu's text self-hosted, a code and a wiki link on hosted", () => {
    const self = hmsIssue(0x03000100, 0x00010007, "00M");
    setEdition("hosted");
    const hosted = hmsIssue(0x03000100, 0x00010007, "00M");
    expect(hosted.text).toBeNull();
    expect(hosted.code).toBe(self.code);
    expect(hosted.url).toMatch(/^https:\/\/wiki\.bambulab\.com\//);
    expect(printErrorIssue(117473286, "00M")).toMatchObject({ code: "0700_8006", text: null, url: expect.stringMatching(/^https:\/\/wiki\.bambulab\.com\//) });
  });

  it("the VAULT reader is refused on hosted", async () => {
    const userId = (await sql<{ id: string }[]>`select id from users limit 1`)[0].id;
    setEdition("hosted");
    await expect(createLibrary(sql, userId, { slug: "vault", name: "VAULT", dir: "anything", profile: "vault-ussa" })).rejects.toThrow(/self-hosted/);
  });
});
