import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { upsertOwner } from "../src/auth/login.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { createLibrary, indexLibrary, parseVault, type Library } from "../src/domain/library.ts";
import { writeStl } from "../src/domain/stl.ts";
import { createApp } from "../src/server.ts";
import { box } from "./helpers.ts";

describe("reading VAULT's names (PARSEC-T-10.1)", () => {
  const p = (path: string) => parseVault(path);
  it("drawers: family, depth, height and part from folders and names", () => {
    expect(p("01. DRAWERS/01. S Families/S3/Modules/S3 Module 4f.stl")).toMatchObject({ title: "S3 Module 4F", kind: "drawer", family: "S", depth: 3, height: "4F", part: "Module" });
    expect(p("01. DRAWERS/04. L² Families/L5²/L5² Module 2F.stl")).toMatchObject({ family: "L²", depth: 5, height: "2F", part: "Module" });
    expect(p("01. DRAWERS/05. XL Families/XL3/Roofs/XL3 Heawyweight Roof.stl")).toMatchObject({ title: "XL3 Heavyweight Roof", family: "XL", depth: 3, part: "Roof", variant: "Heavyweight" });
    expect(p("01. DRAWERS/01. S Families/S6/Gridfinity Baseplate/S6 Baseplate_With 2 Handles.stl")).toMatchObject({ part: "Baseplate", variant: "2 handles" });
  });
  it("flags parts that need supports, and keeps decimal folder names whole", () => {
    expect(p("01. DRAWERS/01. S Families/Facades/S1F (Turn On Supports).stl")).toMatchObject({ title: "S1F", family: "S", height: "1F", part: "Facade", supports: true, depth: null });
    expect(p("01. DRAWERS/07. Universal/Grid Dividers/34.5MM TALL (full height of 1F drawers)/18-M, x5.stl")).toMatchObject({ part: "Grid divider", variant: "34.5mm tall", depth: null });
    expect(p("01. DRAWERS/07. Universal/Runners/x4 Runner Guide.stl")).toMatchObject({ part: "Runner", depth: 4 });
  });
  it("sustainers and modifications, shared families and split parts", () => {
    expect(p("02. SUSTAINERS/03. L Families/L3/Modules/L3 2F Sealed Module.stl")).toMatchObject({ kind: "sustainer", family: "L", depth: 3, height: "2F", part: "Module", variant: "Sealed" });
    expect(p("02. SUSTAINERS/05. Universal/Dividers/L Depth Dividers/L4-1F Depth Divider.stl")).toMatchObject({ family: "L", depth: 4, height: "1F", part: "Divider", variant: "Depth" });
    expect(p("02. SUSTAINERS/05. Universal/Hinges/S-M 2-4F Hinge.stl")).toMatchObject({ family: "S-M", height: "2-4F", part: "Hinge" });
    expect(p("03. MODIFICATIONS/Base/XL/XL7 Base Part 2.stl")).toMatchObject({ kind: "modification", family: "XL", depth: 7, part: "Base", variant: "Part 2" });
    expect(p("03. MODIFICATIONS/Wheels/Tyre (TPU).stl")).toMatchObject({ part: "Wheel", tpu: true });
    expect(p("03. MODIFICATIONS/Backbone/L1F Backbone.stl")).toMatchObject({ family: "L", depth: null, height: "1F", part: "Backbone" });
  });
});

describe("the model library (PARSEC-REQ-030, PARSEC-T-10.1, PARSEC-T-10.2)", () => {
  const app = createApp(() => null);
  const DIR = "test-vault";
  const root = join(config.libraryDir, DIR);
  let lib: Library;
  const cookies: Record<string, string> = {};
  const req = (path: string, who?: string, init: RequestInit & { json?: unknown } = {}) =>
    app.request(path, {
      ...init,
      headers: { Origin: "http://localhost:5183", ...(who ? { Cookie: cookies[who] } : {}), ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
    });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const j = async (r: Response | Promise<Response>): Promise<any> => (await r).json();
  const put = (rel: string, bytes: Uint8Array | string) => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), bytes);
  };

  beforeAll(async () => {
    await sql.unsafe("drop schema if exists public cascade; create schema public;");
    await migrate();
    rmSync(root, { recursive: true, force: true });
    put("01. DRAWERS/01. S Families/S3/Modules/S3 Module 1F.stl", new Uint8Array(writeStl(box(165, 57, 146))));
    put("01. DRAWERS/03. L Families/L3/Modules/L3 Module 1F.stl", new Uint8Array(writeStl(box(330, 57, 146))));
    put("01. DRAWERS/01. S Families/Facades/S1F (Turn On Supports).stl", new Uint8Array(writeStl(box(165, 47, 10))));
    // Two springs in one file.
    put("01. DRAWERS/07. Universal/Springs.stl", new Uint8Array(writeStl(Float32Array.from([...box(47, 37, 5), ...box(47, 37, 5).map((v, i) => (i % 3 === 1 ? v + 40 : v))]))));
    put("01_Instructions Manual.pdf", "%PDF-1.4 test");
    put(".DS_Store", "junk");
    for (const [who, email] of [["owner", "owner@vault.test"], ["friend", "friend@vault.test"], ["stranger", "stranger@vault.test"]]) {
      await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, email, "library-test-password");
      const res = await app.request("/api/auth/login", { method: "POST", headers: { Origin: "http://localhost:5183", "Content-Type": "application/json" }, body: JSON.stringify({ email, password: "library-test-password" }) });
      cookies[who] = (res.headers.get("set-cookie") ?? "").split(";")[0];
    }
    const [owner] = await sql<{ id: string }[]>`select id from users where email = 'owner@vault.test'`;
    lib = await createLibrary(sql, owner.id, { slug: "vault", name: "VAULT", dir: DIR, profile: "vault-ussa" });
  }, 60_000);

  afterAll(async () => {
    rmSync(root, { recursive: true, force: true });
    await sql.end();
  });

  it("indexes every model and document, measures them, and skips what hasn't changed", async () => {
    expect(await indexLibrary(sql, lib, () => {})).toMatchObject({ files: 5, updated: 5, measured: 4, removed: 0 });
    const [springs] = await sql`select bodies, size_x, size_y from library_files where path like '%Springs.stl'`;
    expect(springs).toMatchObject({ bodies: 2 });
    expect(await indexLibrary(sql, lib, () => {})).toMatchObject({ files: 5, updated: 0 });
  });

  it("the owner browses it: parts, sizes, flags and which printers take each", async () => {
    // The first account (the admin) starts with the X1C and H2S.
    const d = await j(req("/api/libraries/vault", "owner"));
    expect(d.printers.map((p: { code: string }) => p.code)).toEqual(["x1c", "h2s"]);
    const by = Object.fromEntries(d.files.map((f: { title: string }) => [f.title, f]));
    expect(by["S3 Module 1F"]).toMatchObject({ kind: "drawer", family: "S", depth: 3, height: "1F", part: "Module", size: [165, 57, 146] });
    expect(by["S1F"]).toMatchObject({ supports: true, part: "Facade" });
    expect(by["01_Instructions Manual"]).toMatchObject({ type: "doc" });
    const thumb = await req(`/api/libraries/vault/files/${by["S3 Module 1F"].id}/thumb.png`, "owner");
    expect(thumb.headers.get("content-type")).toBe("image/png");
    expect(thumb.headers.get("cache-control")).toContain("private");
  });

  it("downloads one file as it came, and a set as a zip that keeps the folders", async () => {
    const d = await j(req("/api/libraries/vault", "owner"));
    const s3 = d.files.find((f: { title: string }) => f.title === "S3 Module 1F");
    const one = await req(`/api/libraries/vault/files/${s3.id}/raw`, "owner");
    expect(one.headers.get("content-disposition")).toContain('filename="S3 Module 1F.stl"');
    expect(new Uint8Array(await one.arrayBuffer()).length).toBe(s3.bytes);
    const ids = d.files.filter((f: { type: string }) => f.type === "stl").map((f: { id: number }) => f.id);
    const zip = await req(`/api/libraries/vault/zip?ids=${ids.join(",")}&name=drawers`, "owner");
    expect(zip.headers.get("content-disposition")).toContain("vault-drawers.zip");
    const entries = unzipSync(new Uint8Array(await zip.arrayBuffer()));
    expect(Object.keys(entries).sort()).toEqual(d.files.filter((f: { type: string }) => f.type === "stl").map((f: { path: string }) => f.path).sort());
    expect(entries["01. DRAWERS/01. S Families/S3/Modules/S3 Module 1F.stl"].length).toBe(s3.bytes);
    // A manual opens in the browser.
    const pdf = d.files.find((f: { type: string }) => f.type === "doc");
    expect(strFromU8(new Uint8Array(await (await req(`/api/libraries/vault/files/${pdf.id}/raw`, "owner")).arrayBuffer()))).toContain("%PDF");
  });

  it("nobody else can reach it, until the owner attaches it to a project they're in", async () => {
    expect((await req("/api/libraries/vault")).status).toBe(401);
    expect((await req("/api/libraries/vault/zip?ids=1")).status).toBe(401);
    for (const who of ["friend", "stranger"]) {
      expect(await j(req("/api/libraries", who))).toEqual([]);
      expect((await req("/api/libraries/vault", who)).status).toBe(404);
      expect((await req("/api/libraries/vault/files/1/raw", who)).status).toBe(404);
    }
    // The owner makes a project, invites the friend, and attaches the library.
    await sql`update users set can_create_projects = true where email = 'owner@vault.test'`;
    const p = await j(req("/api/projects", "owner", { method: "POST", json: { name: "Storage wall" } }));
    const [friend] = await sql<{ id: string }[]>`select id from users where email = 'friend@vault.test'`;
    await sql`insert into project_members (project_id, user_id, role) values (${p.id}, ${friend.id}, 'edit')`;
    // Only a library's owner can attach it.
    expect((await req(`/api/p/${p.slug}/project/libraries`, "friend", { method: "PUT", json: { slugs: ["vault"] } })).status).toBe(403);
    expect((await req(`/api/p/${p.slug}/project/libraries`, "owner", { method: "PUT", json: { slugs: ["vault"] } })).status).toBe(200);
    expect((await j(req("/api/libraries", "friend"))).map((l: { slug: string; mine: boolean }) => [l.slug, l.mine])).toEqual([["vault", false]]);
    expect((await req("/api/libraries/vault", "friend")).status).toBe(200);
    expect((await req("/api/libraries/vault", "stranger")).status).toBe(404);
    // A path that climbs out of the library is never served.
    await sql`update library_files set path = '../../../etc/hosts' where path like '%Springs.stl'`;
    const [bad] = await sql<{ id: number }[]>`select id from library_files where path = '../../../etc/hosts'`;
    expect((await req(`/api/libraries/vault/files/${bad.id}/raw`, "owner")).status).toBe(404);
  });
});
