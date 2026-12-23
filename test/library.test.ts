import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { upsertOwner } from "../src/auth/login.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { createLibrary, indexLibrary, libraryRoot, libraryThumb, parseVault, type Library } from "../src/domain/library.ts";
import { seedFilaments } from "../src/domain/service.ts";
import { addonPath, readShape } from "../src/domain/addons.ts";
import { createGeneratedLibrary } from "../src/domain/generate.ts";
import { binPath, cellsIn, FILL_LAYOUTS, fillLayout, GRIDFINITY_SOURCE, platePath, readName, standardCatalog, unitsUnder, type BinOptions, type FillLayout } from "../src/domain/gridfinity.ts";
import { decimate, encodePreview } from "../src/domain/preview.ts";
import { decodePaint, wholeTriangle } from "../src/domain/paint.ts";
import { mainState } from "../src/domain/platePreview.ts";
import { resolveVault, type VaultFile } from "../src/domain/vault.ts";
import { decodePreview } from "../src/shared/preview.ts";
import { bounds, writeStl } from "../src/domain/stl.ts";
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

describe("3D previews (PARSEC-T-10.4)", () => {
  /** A box with every face cut into n × n squares: lots of triangles, eight sharp corners. */
  const fineBox = (w: number, d: number, h: number, n: number) => {
    const out: number[] = [];
    const face = (o: number[], u: number[], v: number[]) => {
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) {
          const p = (a: number, b: number) => o.map((c, k) => c + (u[k] * a + v[k] * b) / n);
          out.push(...p(i, j), ...p(i + 1, j), ...p(i + 1, j + 1), ...p(i, j), ...p(i + 1, j + 1), ...p(i, j + 1));
        }
    };
    face([0, 0, 0], [0, d, 0], [w, 0, 0]);
    face([0, 0, h], [w, 0, 0], [0, d, 0]);
    face([0, 0, 0], [w, 0, 0], [0, 0, h]);
    face([0, d, 0], [0, 0, h], [w, 0, 0]);
    face([0, 0, 0], [0, 0, h], [0, d, 0]);
    face([w, 0, 0], [0, d, 0], [0, 0, h]);
    return Float32Array.from(out);
  };

  it("a small mesh is kept whole; a big one comes down to about the budget, corners still sharp", () => {
    const small = decimate(box(10, 20, 30));
    expect(small.triangles.length / 3).toBe(12);
    const big = fineBox(160, 100, 140, 120); // 172,800 triangles
    const m = decimate(big, 5000);
    expect(m.triangles.length / 3).toBeLessThanOrEqual(5750);
    expect(m.triangles.length / 3).toBeGreaterThan(1000);
    // Every corner of the box is still a vertex (to a tenth of a millimetre), not rounded off.
    for (const c of [[0, 0, 0], [160, 100, 140], [160, 0, 0], [0, 100, 140]]) {
      let best = Infinity;
      for (let i = 0; i < m.positions.length; i += 3) best = Math.min(best, Math.hypot(m.positions[i] - c[0], m.positions[i + 1] - c[1], m.positions[i + 2] - c[2]));
      expect(best).toBeLessThan(0.1);
    }
  });

  it("round-trips through the file the browser reads, to within its rounding", () => {
    const m = decimate(fineBox(50, 40, 30, 20), 1000);
    const buf = encodePreview(m);
    const d = decodePreview(new Uint8Array(buf).buffer);
    expect(Array.from(d.triangles)).toEqual(Array.from(m.triangles));
    for (let i = 0; i < m.positions.length; i++) expect(Math.abs(d.positions[i] - m.positions[i])).toBeLessThan(0.01);
    expect(d.palette).toBeUndefined();
  });

  it("carries a plate's filaments, a colour per triangle (PARSEC-T-22.7)", () => {
    const m = decimate(fineBox(50, 40, 30, 4), 1000);
    const n = m.triangles.length / 3;
    const tri = new Uint8Array(n).map((_, i) => i % 3);
    const d = decodePreview(new Uint8Array(encodePreview(m, { palette: ["#000000", "#FFEE00", "#c12e1f"], tri })).buffer);
    expect(Array.from(d.triangles)).toEqual(Array.from(m.triangles));
    expect(d.palette).toEqual(["#000000", "#ffee00", "#c12e1f"]);
    expect(Array.from(d.colours!)).toEqual(Array.from(tri));
  });

  it("colours a painted triangle by the filament covering most of it", () => {
    expect(mainState({ state: 3 })).toBe(3);
    // Split in two: half slot 2, half split again between 1 and 2.
    expect(mainState({ special: 0, children: [{ state: 2 }, { special: 0, children: [{ state: 1 }, { state: 2 }] }] })).toBe(2);
    expect(mainState(decodePaint(wholeTriangle(5)))).toBe(5);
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
    // The 3D view's light copy (T-10.4), as modelled: same size, standing where the STL stands.
    const prev = await req(`/api/libraries/vault/files/${by["S3 Module 1F"].id}/preview.bin`, "owner");
    expect(prev.headers.get("cache-control")).toContain("private");
    const m = decodePreview(await prev.arrayBuffer());
    expect(m.max.map((v, k) => Math.round(v - m.min[k]))).toEqual([165, 57, 146]);
    expect(m.triangles.length / 3).toBe(12);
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
      expect((await req("/api/libraries/vault/files/1/preview.bin", who)).status).toBe(404);
    }
    expect((await req("/api/libraries/vault/files/1/preview.bin")).status).toBe(401);
    // The owner makes a project, invites the friend, and attaches the library.
    await sql`update users set role = 'maker' where email = 'owner@vault.test'`;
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

  it("kits: members save their own; only a kit's maker or the library's owner changes one; colours are the owner's", async () => {
    const d = await j(req("/api/libraries/vault", "owner"));
    const [a, b] = d.files.filter((f: { type: string }) => f.type === "stl").map((f: { id: number }) => f.id);
    const mine = await j(req("/api/libraries/vault/kits", "owner", { method: "POST", json: { name: "S3 drawer, 1F", items: [{ fileId: a, qty: 1, role: "body" }, { fileId: b, qty: 2, role: "dark" }], hardware: [{ item: "M4 × 14 mm bolt", qty: 4 }], checks: ["count the latches"] } }));
    expect(mine.id).toBeGreaterThan(0);
    // The friend (a member of the project the library is attached to) sees it and saves their own.
    const list = await j(req("/api/libraries/vault/kits", "friend"));
    expect(list).toEqual([expect.objectContaining({ name: "S3 drawer, 1F", parts: 2, pieces: 3, checks: 1, mine: false })]);
    const theirs = await j(req("/api/libraries/vault/kits", "friend", { method: "POST", json: { name: "Mine", items: [{ fileId: a, qty: 4, role: "accent" }] } }));
    const edit = { name: "Renamed", items: [{ fileId: a, qty: 3, role: "body" }], hardware: [] };
    expect((await req(`/api/libraries/vault/kits/${mine.id}`, "friend", { method: "PUT", json: edit })).status).toBe(403);
    expect((await req(`/api/libraries/vault/kits/${theirs.id}`, "owner", { method: "PUT", json: edit })).status).toBe(200);
    expect(await j(req(`/api/libraries/vault/kits/${theirs.id}`, "friend"))).toMatchObject({ name: "Renamed", items: [expect.objectContaining({ fileId: a, qty: 3, role: "body" })], mine: true });
    // A file from outside the library, or the same file twice in one color, is refused. Two colors of it are two lines (T-44.4).
    expect((await req("/api/libraries/vault/kits", "owner", { method: "POST", json: { name: "x", items: [{ fileId: 999999, qty: 1, role: "body" }] } })).status).toBe(404);
    expect((await req("/api/libraries/vault/kits", "owner", { method: "POST", json: { name: "x", items: [{ fileId: a, qty: 1, role: "dark" }, { fileId: a, qty: 1, role: "dark" }] } })).status).toBe(403);
    expect((await req("/api/libraries/vault/kits", "stranger")).status).toBe(404);
    // Colours.
    expect((await j(req("/api/libraries/vault", "owner"))).colours).toEqual({ body: "10104", dark: "10105", accent: "10300" });
    expect((await req("/api/libraries/vault/colours", "friend", { method: "PUT", json: { body: "10101", dark: "10105", accent: "10300" } })).status).toBe(403);
    expect((await req("/api/libraries/vault/colours", "owner", { method: "PUT", json: { body: "nope", dark: "10105", accent: "10300" } })).status).toBe(400);
    expect((await req(`/api/libraries/vault/kits/${theirs.id}`, "friend", { method: "DELETE" })).status).toBe(200);
  });


  it("prints N of a kit into a project: parts kept as modelled, one section per container, hardware totalled (T-10.3)", async () => {
    await seedFilaments(sql, "seed");
    // Outlines and thumbnails, as `parsec library index` makes them.
    await sql`update library_files set mtime = null where library_id = ${lib.id}`;
    await indexLibrary(sql, lib, () => {});
    for (const f of await sql<{ id: number; path: string; mtime: Date | null }[]>`select id, path, mtime from library_files where library_id = ${lib.id} and type = 'stl'`) libraryThumb(lib, f);
    const d = await j(req("/api/libraries/vault", "owner"));
    const id = (t: string) => d.files.find((f: { title: string }) => f.title === t).id;
    const kit = await j(req("/api/libraries/vault/kits", "owner", { method: "POST", json: {
      name: "Test drawer", items: [{ fileId: id("S3 Module 1F"), qty: 1, role: "body" }, { fileId: id("S1F"), qty: 1, role: "body" }, { fileId: id("Springs"), qty: 1, role: "accent" }, { fileId: id("L3 Module 1F"), qty: 1, role: "body" }],
      hardware: [{ item: "M4 × 14 mm bolt", qty: 4 }] } }));
    const P = "/api/p/storage-wall";
    // Not into the Falcon, and not before the library is attached or at another scale.
    expect((await req("/api/kits/print", "owner", { method: "POST", json: { library: "vault", kitId: kit.id, count: 1 } })).status).toBe(403);
    const other = await j(req("/api/projects", "owner", { method: "POST", json: { name: "Elsewhere" } }));
    await sql`update projects set settings = settings || '{"scale": 0.5}' where slug = ${other.slug}`;
    expect((await req(`/api/p/${other.slug}/kits/print`, "owner", { method: "POST", json: { library: "vault", kitId: kit.id, count: 1 } })).status).toBe(403);
    // At 100%, the library's owner adding to a project they own attaches the library on the way.
    await sql`update projects set settings = settings || '{"scale": 1}' where slug = ${other.slug}`;
    expect((await req(`/api/p/${other.slug}/kits/print`, "owner", { method: "POST", json: { library: "vault", kitId: kit.id, count: 1, start: false } })).status).toBe(200);
    expect((await j(req("/api/projects", "owner"))).find((p: { slug: string }) => p.slug === other.slug).libraries).toEqual(["vault"]);
    const r = await j(req(`${P}/kits/print`, "friend", { method: "POST", json: { library: "vault", kitId: kit.id, count: 2 } }));
    expect(r).toMatchObject({ sections: 2, parts: 4 });
    await j(req(`${P}/kits/print`, "owner", { method: "POST", json: { library: "vault", kitId: kit.id, count: 1 } }));
    const parts = await sql<{ elem: string; name: string; qty: number; down: string; fixed_down: boolean; supports: boolean; filament_code: string }[]>`
      select elem, name, qty, down, fixed_down, supports, filament_code from parts where project_id = (select id from projects where slug = 'storage-wall') order by name`;
    expect(parts.map((p) => [p.name, p.qty, p.down, p.fixed_down, p.supports, p.filament_code])).toEqual([
      ["L3 Module 1F", 3, "-z", true, false, "10104"],
      ["S1F", 3, "-z", true, true, "10104"],
      ["S3 Module 1F", 3, "-z", true, false, "10104"],
      ["Springs", 3, "-z", true, false, "10300"],
    ]);
    const board = await j(req(`${P}/board`, "owner"));
    expect(board.sections.map((s: { name: string }) => s.name)).toEqual(["Test drawer #1", "Test drawer #2", "Test drawer #3"]);
    expect(board.sections[2].steps[0].parts.map((p: { qty: number }) => p.qty)).toEqual([1, 1, 1, 1]);
    expect(await j(req(`${P}/hardware`, "owner"))).toMatchObject({ totals: [{ item: "M4 × 14 mm bolt", qty: 12 }], prints: [{ count: 2 }, { count: 1 }] });
    // The L module is 330 mm wide: the H2S takes it, the X1C doesn't; and it isn't tipped over to fit.
    const lpart = (await j(req(`${P}/parts`, "owner"))).parts.find((p: { name: string }) => p.name === "L3 Module 1F");
    expect(lpart).toMatchObject({ printers: ["h2s"], needsSplit: false });
    // Pictures and downloads come from the library.
    const elem = parts.find((p) => p.name === "S1F")!.elem;
    expect((await req(`${P}/renders/${elem}.png`, "owner")).headers.get("content-type")).toBe("image/png");
    const stl = await req(`/files/p/storage-wall/stl/${elem}.stl`, "owner");
    expect(stl.headers.get("content-disposition")).toContain("S1F (Turn On Supports).stl");
    // The plate 3MF (streamed) turns supports on for the facade, and every plate has outlines for the editor.
    const plates = await sql<{ id: number; layout: { elem: string }[] }[]>`select id, layout from plates where project_id = (select id from projects where slug = 'storage-wall') and status = 'queued'`;
    const withFacade = plates.find((p) => p.layout.some((l) => l.elem === elem))!;
    const files = unzipSync(new Uint8Array(await (await req(`${P}/plates/${withFacade.id}/3mf`, "owner")).arrayBuffer()));
    const settings = strFromU8(files["Metadata/model_settings.config"]);
    expect(settings).toContain('<metadata key="enable_support" value="1"/>');
    expect(Object.keys(files).filter((f) => f.startsWith("3D/Objects/")).length).toBeGreaterThan(0);
    const plate = await j(req(`${P}/plates/${withFacade.id}`, "owner"));
    expect(Object.keys(plate.footprints).length).toBeGreaterThan(0);
  });

  it("every kit on one list, with what it takes; nobody else's (PARSEC-T-44.1)", async () => {
    const cards = await j(req("/api/library/kits", "owner"));
    const k = cards.find((x: { name: string }) => x.name === "Test drawer");
    expect(k).toMatchObject({ library: { slug: "vault" }, mine: true });
    expect(k.printed).toBeGreaterThan(0);
    expect(k.grams).toBeGreaterThan(0);
    expect(k.roles.reduce((a: number, r: { pieces: number }) => a + r.pieces, 0)).toBe(k.pieces);
    const one = await j(req(`/api/libraries/vault/kits/${k.id}`, "owner"));
    expect(one.items.reduce((a: number, i: { grams: number; qty: number }) => a + i.grams * i.qty, 0)).toBeCloseTo(k.grams, 3);
    expect((await j(req("/api/library/kits", "stranger"))).length).toBe(0);
    const lib = await j(req("/api/libraries/vault", "owner"));
    expect(lib.uses[one.items[0].fileId].some((u: { id: number }) => u.id === k.id)).toBe(true);
    // A piece from a model set never goes onto the common prints: its file stays in the library.
    const [part] = await sql<{ slug: string; elem: string }[]>`select pj.slug, p.elem from parts p join projects pj on pj.id = p.project_id where p.library_file_id is not null and p.qty > 0 limit 1`;
    expect((await req(`/api/p/${part.slug}/parts/${part.elem}/common`, "owner", { method: "POST", json: {} })).status).toBe(403);
  });

  it("kit groups: added to wait, started in turn on plates of their own, paused, removed (T-10.6)", async () => {
    const P = "/api/p/storage-wall";
    const [project] = await sql<{ id: number }[]>`select id from projects where slug = 'storage-wall'`;
    const [kit] = await sql<{ id: number }[]>`select id from kits where name = 'Test drawer'`;
    // Each started group's plates hold its own pieces only: the plates whose first piece is in a group add up to it.
    const piecesOnPlates = async () =>
      new Map((await sql<{ id: number; n: number }[]>`
        select k.id, coalesce(sum(p.pieces), 0)::int as n from kit_prints k join build_steps b on b.section_id = any(k.sections) join plates p on p.step_id = b.id
        where k.project_id = ${project.id} group by k.id`).map((r) => [r.id, r.n]));
    let groups = await j(req(`${P}/kits`, "owner"));
    expect(groups.map((g: { status: string; order: number; pieces: number }) => [g.status, g.order, g.pieces])).toEqual([["printing", 1, 8], ["printing", 2, 4]]);
    let on = await piecesOnPlates();
    expect(groups.map((g: { id: number }) => on.get(g.id))).toEqual([8, 4]);
    const queued = async () => (await sql<{ n: number }[]>`select count(*)::int as n from plates where project_id = ${project.id} and status = 'queued'`)[0].n;
    const before = await queued();

    // A third, waiting: nothing changes in the queue, though its parts are counted.
    const w = await j(req(`${P}/kits/print`, "owner", { method: "POST", json: { library: "vault", kitId: kit.id, count: 1, start: false } }));
    expect(w.plates).toBeNull();
    expect(await queued()).toBe(before);
    groups = await j(req(`${P}/kits`, "owner"));
    const third = groups.find((g: { status: string }) => g.status === "waiting");
    expect(third).toMatchObject({ name: "Test drawer", count: 1, order: null, removable: true, plates: { queued: 0 } });
    // A re-plan leaves it out too.
    await req(`${P}/plan`, "owner", { method: "POST" });
    expect(await queued()).toBe(before);

    // Started, it goes after the others, on plates of its own.
    await j(req(`${P}/kits/${third.id}/start`, "friend", { method: "POST" }));
    groups = await j(req(`${P}/kits`, "owner"));
    expect(groups.map((g: { order: number }) => g.order)).toEqual([1, 2, 3]);
    on = await piecesOnPlates();
    expect(on.get(third.id)).toBe(4);
    // Paused, its queued plates come out.
    await j(req(`${P}/kits/${third.id}/pause`, "owner", { method: "POST" }));
    expect(await queued()).toBe(before);

    // Removed: its section goes and the parts count drops back.
    const qty = async () => (await sql<{ qty: number }[]>`select qty from parts where project_id = ${project.id} and name = 'Springs'`)[0].qty;
    expect(await qty()).toBe(4);
    await j(req(`${P}/kits/${third.id}`, "owner", { method: "DELETE" }));
    expect(await qty()).toBe(3);
    expect((await j(req(`${P}/kits`, "owner"))).length).toBe(2);
    expect((await j(req(`${P}/board`, "owner"))).sections.length).toBe(3);
    // Not once some of it is printed.
    const first = groups[0];
    await sql`update plates set status = 'done' where id = (select p.id from plates p join build_steps b on b.id = p.step_id where b.section_id = any(
      (select sections from kit_prints where id = ${first.id})::int[]) limit 1)`;
    expect((await req(`${P}/kits/${first.id}`, "owner", { method: "DELETE" })).status).toBe(403);
    expect((await j(req(`${P}/kits`, "owner")))[0]).toMatchObject({ removable: false, plates: { done: 1 } });
  });

  it("a group whose steps were deleted first still takes its pieces out; leftover unassigned pieces can be removed", async () => {
    const P = "/api/p/storage-wall";
    const [project] = await sql<{ id: number }[]>`select id from projects where slug = 'storage-wall'`;
    const [kit] = await sql<{ id: number }[]>`select id from kits where name = 'Test drawer'`;
    const counts = async () => new Map((await sql<{ elem: string; qty: number }[]>`select elem, qty from parts where project_id = ${project.id}`).map((r) => [r.elem, r.qty]));
    const before = await counts();
    const board = async () => j(req(`${P}/board`, "owner"));
    const stepsOf = async (id: number) =>
      (await sql<{ id: number }[]>`select b.id from build_steps b join kit_prints k on b.section_id = any(k.sections) where k.id = ${id}`).map((r) => r.id);

    // Added, then its step deleted: the pieces go to Unassigned, and removing the group takes them back out.
    await j(req(`${P}/kits/print`, "owner", { method: "POST", json: { library: "vault", kitId: kit.id, count: 1 } }));
    let group = (await j(req(`${P}/kits`, "owner"))).at(-1);
    for (const id of await stepsOf(group.id)) expect((await req(`${P}/board/steps/${id}`, "owner", { method: "DELETE" })).status).toBe(200);
    expect((await board()).unassigned.length).toBeGreaterThan(0);
    await j(req(`${P}/kits/${group.id}`, "owner", { method: "DELETE" }));
    expect(await counts()).toEqual(before);
    expect((await board()).unassigned).toEqual([]);

    // A section deleted the same way, then its unassigned pieces removed one part at a time from the board.
    await j(req(`${P}/kits/print`, "owner", { method: "POST", json: { library: "vault", kitId: kit.id, count: 1 } }));
    group = (await j(req(`${P}/kits`, "owner"))).at(-1);
    for (const id of await stepsOf(group.id)) await req(`${P}/board/steps/${id}`, "owner", { method: "DELETE" });
    const left = (await board()).unassigned as { elem: string; qty: number }[];
    for (const u of left) {
      const r = await j(req(`${P}/board/unassigned/${encodeURIComponent(u.elem)}`, "friend", { method: "DELETE" }));
      expect(r.removed).toBe(u.qty);
    }
    expect(await counts()).toEqual(before);
    expect((await req(`${P}/board/unassigned/${encodeURIComponent(left[0].elem)}`, "owner", { method: "DELETE" })).status).toBe(403);
    // Nothing of it is left on a queued plate.
    const [{ n }] = await sql<{ n: number }[]>`
      select coalesce(sum(i.count), 0)::int as n from plate_items i join plates p on p.id = i.plate_id where p.project_id = ${project.id} and p.status = 'queued' and i.elem = ${left[0].elem}`;
    const [{ assigned }] = await sql<{ assigned: number }[]>`select coalesce(sum(qty), 0)::int as assigned from step_parts where project_id = ${project.id} and elem = ${left[0].elem}`;
    expect(n).toBeLessThanOrEqual(assigned);
  });

  it("a kit only in one group: its parts leave the project with the group's leftovers", async () => {
    const [project] = await sql<{ id: number }[]>`select id from projects where slug = 'storage-wall'`;
    const [kit] = await sql<{ id: number }[]>`select id from kits where name = 'Test drawer'`;
    // A project of its own, so the kit's parts are in no other group.
    const r = await j(req(`/api/libraries/vault/kits/${kit.id}/new-project`, "owner", { method: "POST", json: { name: "Wrong size bins", count: 2 } }));
    const Q = `/api/p/${r.project.slug}`;
    const [g] = await j(req(`${Q}/kits`, "owner"));
    const [pj] = await sql<{ id: number }[]>`select id from projects where slug = ${r.project.slug}`;
    for (const { id } of await sql<{ id: number }[]>`select b.id from build_steps b where b.project_id = ${pj.id}`) await req(`${Q}/board/steps/${id}`, "owner", { method: "DELETE" });
    await j(req(`${Q}/kits/${g.id}`, "owner", { method: "DELETE" }));
    expect((await sql`select 1 from parts where project_id = ${pj.id}`).length).toBe(0);
    expect((await sql`select 1 from plates where project_id = ${pj.id}`).length).toBe(0);
    expect(project.id).not.toBe(pj.id);
  });

  it("a kit straight into a new project: made, library attached, the kit waiting as its first group (T-10.6)", async () => {
    const [kit] = await sql<{ id: number }[]>`select id from kits where name = 'Test drawer'`;
    // Only the library's owner can attach it, so only they can make a project with it.
    expect((await req(`/api/libraries/vault/kits/${kit.id}/new-project`, "friend", { method: "POST", json: { name: "Friend's shelf", count: 1 } })).status).toBe(403);
    const r = await j(req(`/api/libraries/vault/kits/${kit.id}/new-project`, "owner", { method: "POST", json: { name: "Print office storage", count: 2, start: false } }));
    expect(r).toMatchObject({ project: { slug: "print-office-storage", name: "Print office storage" }, sections: 2, plates: null });
    const list = await j(req("/api/projects", "owner"));
    expect(list.find((p: { slug: string }) => p.slug === "print-office-storage").libraries).toEqual(["vault"]);
    expect(await j(req("/api/p/print-office-storage/kits", "owner"))).toMatchObject([{ name: "Test drawer", count: 2, status: "waiting" }]);
  });

  it("a generated Gridfinity library: files made to order, once, indexed like any other (T-11.2, T-11.3)", async () => {
    // A stand-in for the scad service: a box the size the request asks for, and a log of what was asked.
    const asked: { model: string; params: Record<string, number | boolean> }[] = [];
    const server = createServer((rq, rs) => {
      let raw = "";
      rq.on("data", (ch) => (raw += ch));
      rq.on("end", () => {
        const b = JSON.parse(raw);
        asked.push(b);
        const p = b.params;
        const stl = writeStl(box(p.gridx * 42 - 0.5, p.gridy * 42 - 0.5, b.model === "bin" ? p.gridz * 7 + (p.include_lip ? 4.4 : 0) : 5));
        rs.writeHead(200, { "Content-Type": "model/stl" }).end(stl);
      });
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const was = config.scadUrl;
    config.scadUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const [owner] = await sql<{ id: string }[]>`select id from users where email = 'owner@vault.test'`;
      await createGeneratedLibrary(sql, owner.id, { slug: "gridfinity", name: "Gridfinity", source: GRIDFINITY_SOURCE });
      const d = await j(req("/api/libraries/gridfinity", "owner"));
      expect(d).toMatchObject({ generated: true, profile: "gridfinity", files: [] });
      // A 3 × 2 bin, 6 units, two compartments: named the short side first, made once however often it's asked for.
      const one = await j(req("/api/libraries/gridfinity/generate", "owner", { method: "POST", json: { bin: { w: 3, d: 2, h: 6, divx: 2, divy: 1 } } }));
      expect(one.files[0]).toMatchObject({ title: "Bin 2x3x6 - 1x2 compartments", kind: "bin", family: "2x3", height: "6u", qty: 1 });
      expect(asked.at(-1)).toMatchObject({ model: "bin", params: { gridx: 2, gridy: 3, gridz: 6, divx: 1, divy: 2, include_lip: true, refined_holes: true } });
      await j(req("/api/libraries/gridfinity/generate", "owner", { method: "POST", json: { bin: { w: 2, d: 3, h: 6, divx: 1, divy: 2 } } }));
      expect(asked.length).toBe(1);
      expect((await req(`/api/libraries/gridfinity/files/${one.files[0].id}/preview.bin`, "owner")).status).toBe(200);
      // Out of range, or not generated here: refused before anything is made.
      expect((await req("/api/libraries/gridfinity/generate", "owner", { method: "POST", json: { bin: { w: 40, d: 2, h: 6 } } })).status).toBe(400);
      expect((await req("/api/libraries/vault/generate", "owner", { method: "POST", json: { bin: { w: 1, d: 1, h: 3 } } })).status).toBe(400);
      expect((await req("/api/libraries/gridfinity/generate", "stranger", { method: "POST", json: { bin: { w: 1, d: 1, h: 3 } } })).status).toBe(404);
      // A 10 × 4 baseplate is cut to fit the biggest bed (the H2S, 8 cells along its long side): two 5 × 4 pieces.
      const plate = await j(req("/api/libraries/gridfinity/generate", "owner", { method: "POST", json: { plate: { w: 10, d: 4 } } }));
      expect(plate.files.map((f: { title: string; qty: number }) => [f.title, f.qty])).toEqual([["Baseplate 4x5", 2]]);
      expect(plate.note).toContain("2 pieces");

      // Bins to fill a VAULT S3 1F drawer: its grid from VAULT's own baseplate, its height from the box.
      await sql`insert into library_files (library_id, path, type, title, kind, family, depth, height, part, bytes, size_x, size_y, size_z) values
        (${lib.id}, 'x/S3 Baseplate.stl', 'stl', 'S3 Baseplate', 'drawer', 'S', 3, null, 'Baseplate', 1, 125.8, 134, 4),
        (${lib.id}, 'y/S3 Baseplate.stl', 'stl', 'S3 Baseplate', 'drawer', 'S', 3, null, 'Baseplate', 1, 154.8, 140.9, 29.4),
        (${lib.id}, 'z/S3 Box 1F.stl', 'stl', 'S3 Box 1F', 'drawer', 'S', 3, '1F', 'Box', 1, 134.2, 143.8, 37.5)`;
      const fill = await j(req("/api/libraries/gridfinity/fill", "owner", { method: "POST", json: { vault: "vault", family: "S", depth: 3, height: "1F", layout: "pairs" } }));
      expect(fill).toMatchObject({ grid: [3, 3], units: 4 });
      expect(fill.items.map((i: { title: string; qty: number }) => [i.title, i.qty])).toEqual([["Bin 2x2x4", 1], ["Bin 1x3x4", 1], ["Bin 1x2x4", 1]]);
      expect(fill.checks[0]).toContain("4 units");
      // Saved as a kit in the Gridfinity library, it prints like any other.
      const kit = await j(req("/api/libraries/gridfinity/kits", "owner", { method: "POST", json: { name: fill.name, items: fill.items.map(({ fileId, qty, role }: { fileId: number; qty: number; role: string }) => ({ fileId, qty, role })) } }));
      const made = await j(req(`/api/libraries/gridfinity/kits/${kit.id}/new-project`, "owner", { method: "POST", json: { name: "Drawer bins", count: 3, start: false } }));
      expect(made).toMatchObject({ sections: 3 });

      // The grid planner (T-11.5): a 4 × 3 baseplate, bins placed by hand at 5 units; one cell left empty.
      const plan = { w: 4, d: 3, h: 5, bins: [{ x: 0, y: 0, w: 2, d: 2 }, { x: 2, y: 0, w: 2, d: 1, divx: 2, divy: 1 }, { x: 2, y: 1, w: 1, d: 1 }, { x: 0, y: 2, w: 1, d: 1 }, { x: 1, y: 2, w: 1, d: 1 }, { x: 2, y: 2, w: 2, d: 1 }] };
      const laid = await j(req("/api/libraries/gridfinity/plan", "owner", { method: "POST", json: plan }));
      expect(laid).toMatchObject({ grid: [4, 3], units: 5 });
      expect(laid.items.map((i: { title: string; qty: number }) => [i.title, i.qty])).toEqual([
        ["Bin 2x2x5", 1], ["Bin 1x2x5 - 1x2 compartments", 1], ["Bin 1x1x5", 3], ["Bin 1x2x5", 1], ["Baseplate 3x4", 1],
      ]);
      expect(laid.checks.join(" ")).toContain("1 of the 12 squares is left empty");
      // Overlapping or off the grid: refused before anything is made.
      const was1 = asked.length;
      expect((await req("/api/libraries/gridfinity/plan", "owner", { method: "POST", json: { ...plan, bins: [...plan.bins, { x: 3, y: 1, w: 1, d: 2 }] } })).status).toBe(400);
      expect((await req("/api/libraries/gridfinity/plan", "owner", { method: "POST", json: { ...plan, bins: [{ x: 3, y: 0, w: 2, d: 1 }] } })).status).toBe(400);
      expect(asked.length).toBe(was1);
      // Saved with the plan as its options, so it can be laid out again; a later list edit keeps the plan.
      const items = laid.items.map(({ fileId, qty, role }: { fileId: number; qty: number; role: string }) => ({ fileId, qty, role }));
      const pk = await j(req("/api/libraries/gridfinity/kits", "owner", { method: "POST", json: { name: laid.name, recipe: "gridfinity-plan", options: plan, items } }));
      expect((await j(req(`/api/libraries/gridfinity/kits/${pk.id}`, "owner"))).options).toMatchObject({ w: 4, d: 3, h: 5 });
      await j(req(`/api/libraries/gridfinity/kits/${pk.id}`, "owner", { method: "PUT", json: { name: "Desk tray", items } }));
      expect((await j(req(`/api/libraries/gridfinity/kits/${pk.id}`, "owner"))).options.bins).toHaveLength(6);
      await j(req(`/api/libraries/gridfinity/kits/${pk.id}`, "owner", { method: "PUT", json: { name: "Desk tray", options: { ...plan, bins: plan.bins.slice(0, 2) }, items } }));
      expect((await j(req(`/api/libraries/gridfinity/kits/${pk.id}`, "owner"))).options.bins).toHaveLength(2);
      // One bin in two colors (T-44.4): the same file twice, a line for each color, all the way into a project.
      const two = { w: 2, d: 1, h: 5, bins: [{ x: 0, y: 0, w: 1, d: 1 }, { x: 1, y: 0, w: 1, d: 1, role: "accent" }] };
      const lines = (await j(req("/api/libraries/gridfinity/plan", "owner", { method: "POST", json: two }))).items as { fileId: number; title: string; qty: number; role: string }[];
      const bins = lines.filter((i) => i.title === "Bin 1x1x5");
      expect(bins.map((i) => [i.role, i.qty]).sort()).toEqual([["accent", 1], ["body", 1]]);
      expect(new Set(bins.map((i) => i.fileId)).size).toBe(1);
      const twoKit = await j(req("/api/libraries/gridfinity/kits", "owner", { method: "POST", json: { name: "Two colors", recipe: "gridfinity-plan", options: two, items: lines.map(({ fileId, qty, role }) => ({ fileId, qty, role })) } }));
      expect((await j(req(`/api/libraries/gridfinity/kits/${twoKit.id}`, "owner"))).items).toHaveLength(3);
      const into = await j(req(`/api/libraries/gridfinity/kits/${twoKit.id}/new-project`, "owner", { method: "POST", json: { name: "Two colors", count: 1, start: false } }));
      const its = await j(req(`/api/p/${into.project.slug}/parts`, "owner"));
      expect(its.parts.reduce((n: number, p: { qty: number }) => n + p.qty, 0)).toBe(3);
    } finally {
      config.scadUrl = was;
      server.close();
    }
  });

  it("a library name someone else has is refused, on both ways in, and theirs is left alone (PARSEC-T-24.1)", async () => {
    const [stranger] = await sql<{ id: string }[]>`select id from users where email = 'stranger@vault.test'`;
    const [owner] = await sql<{ id: string }[]>`select id from users where email = 'owner@vault.test'`;
    await expect(createLibrary(sql, stranger.id, { slug: "vault", name: "Mine now", dir: DIR, profile: "" })).rejects.toThrow(/taken/);
    await expect(createGeneratedLibrary(sql, stranger.id, { slug: "gridfinity", name: "Mine now", source: "elsewhere" })).rejects.toThrow(/taken/);
    const rows = await sql<{ slug: string; name: string; owner_id: string; profile: string }[]>`select slug, name, owner_id, profile from libraries where slug in ('vault', 'gridfinity') order by slug`;
    expect(rows).toEqual([
      { slug: "gridfinity", name: "Gridfinity", owner_id: owner.id, profile: "gridfinity" },
      { slug: "vault", name: "VAULT", owner_id: owner.id, profile: "vault-ussa" },
    ]);
    // The owner can still rename their own.
    expect(await createLibrary(sql, owner.id, { slug: "vault", name: "VAULT", dir: DIR, profile: "vault-ussa" })).toMatchObject({ owner_id: owner.id });
  });

  it("takes uploaded add-ons, reads their footprint and places them in the planner (PARSEC-T-11.6)", async () => {
    // A 3 × 2 tray standing on one foot per cell (the corner one missing), as the 3MF's object: turned a quarter turn on the plate.
    const tray = trayMesh(3, 2, 21.75, [[2, 1]]);
    const xml = (t: Float32Array) => {
      const v: string[] = [], tr: string[] = [];
      for (let i = 0; i < t.length / 3; i++) v.push(`<vertex x="${t[i * 3]}" y="${t[i * 3 + 1]}" z="${t[i * 3 + 2]}"/>`);
      for (let i = 0; i < t.length / 9; i++) tr.push(`<triangle v1="${i * 3}" v2="${i * 3 + 1}" v3="${i * 3 + 2}"/>`);
      return `<?xml version="1.0"?><model unit="millimeter"><metadata name="Title">Tool kit tray</metadata><metadata name="Designer">Someone &amp; Co</metadata><metadata name="License">CC BY</metadata>
        <resources><object id="1" type="model"><mesh><vertices>${v.join("")}</vertices><triangles>${tr.join("")}</triangles></mesh></object></resources>
        <build><item objectid="1" transform="0 1 0 -1 0 0 0 0 1 100 100 10"/></build></model>`;
    };
    const threemf = zipSync({ "3D/3dmodel.model": strToU8(xml(tray)) });
    // Uploads from an earlier run are still on disk (the database starts empty each time).
    const [g] = await sql<Library[]>`select * from libraries where slug = 'gridfinity'`;
    rmSync(join(libraryRoot(g), "Custom"), { recursive: true, force: true });
    const up = (name: string, bytes: Uint8Array, who = "owner", source = "") => req(`/api/libraries/gridfinity/addons?name=${encodeURIComponent(name)}${source ? `&source=${encodeURIComponent(source)}` : ""}`, who, { method: "POST", body: bytes });

    expect((await up("tray.3mf", threemf, "stranger")).status).toBe(404);
    expect((await up("tray.obj", threemf)).status).toBe(403);
    const a = await j(up("Kit tray.3mf", threemf));
    expect(a.notes).toEqual([]);
    expect(a.files).toHaveLength(1);
    // Turned on the plate, it's 2 across and 3 front to back; 5 of the 6 cells have feet.
    expect(a.files[0]).toMatchObject({ path: "Custom/2x3/Tool kit tray.stl", title: "Tool kit tray", kind: "addon", family: "2x3", source: "Tool kit tray by Someone & Co · CC BY · uploaded as Kit tray.3mf" });
    expect(a.files[0].shape).toMatchObject({ w: 2, d: 3, feet: 5, flipped: false });
    expect(a.files[0].size.map((n: number) => Math.round(n * 10) / 10)).toEqual([83.5, 125.5, 21.8]);
    const id = a.files[0].id;
    expect((await req(`/api/libraries/gridfinity/files/${id}/thumb.png`, "owner")).status).toBe(200);
    // The same tray again, as an STL modelled upside down: turned over, and named apart.
    const flipped = tray.map((v, i) => (i % 3 ? -v : v));
    const b = await j(up("Kit tray.stl", new Uint8Array(writeStl(flipped)), "owner", "a friend's design"));
    expect(b.files[0]).toMatchObject({ path: "Custom/3x2/Kit tray.stl", source: "a friend's design" });
    expect(b.files[0].shape).toMatchObject({ w: 3, d: 2, flipped: true });
    // Something that isn't on the grid at all.
    const odd = await j(up("odd.stl", new Uint8Array(writeStl(box(50, 30, 10)))));
    expect(odd.files[0]).toMatchObject({ path: "Custom/Other/odd.stl", kind: "addon", family: null });
    expect(odd.files[0].shape.w).toBeNull();

    // In the planner: placed as modelled or turned, never at another size; no bins needed.
    const plan = { w: 4, d: 3, h: 3, baseplate: false, bins: [{ x: 0, y: 0, w: 2, d: 3, file: id }, { x: 2, y: 0, w: 2, d: 3, file: b.files[0].id }] };
    expect((await req("/api/libraries/gridfinity/plan", "owner", { method: "POST", json: { ...plan, bins: [{ ...plan.bins[0], w: 1 }] } })).status).toBe(400);
    expect((await req("/api/libraries/gridfinity/plan", "owner", { method: "POST", json: { ...plan, bins: [{ x: 0, y: 0, w: 1, d: 1, file: odd.files[0].id }] } })).status).toBe(400);
    const laid = await j(req("/api/libraries/gridfinity/plan", "owner", { method: "POST", json: plan }));
    expect(laid.items.map((i: { fileId: number; qty: number }) => [i.fileId, i.qty])).toEqual([[id, 1], [b.files[0].id, 1]]);
    expect(laid.name).toBe("4×3 grid, Tool kit tray, Kit tray");
    expect(laid.checks[0]).toBe("Tool kit tray is 21.8 mm tall (3.1 units) as its designer made it.");
    const kit = await j(req("/api/libraries/gridfinity/kits", "owner", { method: "POST", json: { name: "Tool drawer", recipe: "gridfinity-plan", options: plan, items: laid.items.map(({ fileId, qty, role }: { fileId: number; qty: number; role: string }) => ({ fileId, qty, role })) } }));
    expect((await j(req(`/api/libraries/gridfinity/kits/${kit.id}`, "owner"))).options.bins[0].file).toBe(id);

    // Renamed, and the odd one given a footprint by hand (turned is fine; too small isn't).
    const renamed = await j(req(`/api/libraries/gridfinity/addons/${b.files[0].id}`, "owner", { method: "PATCH", json: { title: "Kit tray (upside down)" } }));
    expect(renamed).toMatchObject({ path: "Custom/3x2/Kit tray (upside down).stl", title: "Kit tray (upside down)", family: "3x2" });
    expect((await req(`/api/libraries/gridfinity/files/${b.files[0].id}/raw`, "owner")).status).toBe(200);
    expect((await req(`/api/libraries/gridfinity/addons/${odd.files[0].id}`, "owner", { method: "PATCH", json: { w: 3, d: 3 } })).status).toBe(403);
    expect(await j(req(`/api/libraries/gridfinity/addons/${odd.files[0].id}`, "owner", { method: "PATCH", json: { w: 1, d: 2 } }))).toMatchObject({ path: "Custom/2x1/odd.stl", family: "2x1" });
    // A fresh index reads the footprints back from the folders.
    await indexLibrary(sql, g, () => {});
    expect((await sql`select family from library_files where id = ${odd.files[0].id}`)[0].family).toBe("2x1");

    // A kit's add-on stays; a loose one goes, file and all.
    expect((await req(`/api/libraries/gridfinity/addons/${id}`, "owner", { method: "DELETE" })).status).toBe(403);
    await j(req(`/api/libraries/gridfinity/addons/${odd.files[0].id}`, "owner", { method: "DELETE" }));
    expect((await j(req("/api/libraries/gridfinity", "owner"))).files.some((f: { id: number }) => f.id === odd.files[0].id)).toBe(false);
    expect((await req(`/api/libraries/gridfinity/addons/${odd.files[0].id}`, "owner", { method: "DELETE" })).status).toBe(404);
  });

});

describe("VAULT recipes (PARSEC-T-10.5)", () => {
  // Just the files these recipes touch, named as the archive names them.
  let id = 0;
  const f = (kind: string, title: string, family: string | null = null, size: [number, number, number] = [100, 100, 50]): VaultFile => ({ id: ++id, title, kind, family, depth: null, part: null, size });
  const files: VaultFile[] = [
    f("drawer", "S3 Module 2F", "S"), f("drawer", "S3 Box 2F", "S"), f("drawer", "S2F", "S"), f("drawer", "S3 Grid Roof", "S"), f("drawer", "S3 Baseplate", "S"),
    f("drawer", "x3 Runner Guide"), f("drawer", "x3 Runner Slide"), f("drawer", "Runner Stopper"), f("drawer", "Springs"), f("drawer", "Key"), f("drawer", "Key Cap"),
    f("drawer", "Facade Cap"), f("drawer", "Label"), f("drawer", "Latch"), f("drawer", "Top Handle"), f("drawer", "S Rails", "S"),
    f("drawer", "L5² Module 1F", "L²"), f("drawer", "S5 Box 1F", "S"), f("drawer", "S1F", "S"), f("drawer", "x5 Runner Guide"), f("drawer", "x5 Runner Slide"),
    f("drawer", "x5 Accessory 1st"), f("drawer", "x5 Accessory 2nd"), f("drawer", "L5 Table Roof", "L"),
    f("sustainer", "L7 4F Sealed Module", "L"), f("sustainer", "L7 Roof Whole", "L", [330, 314, 20]), f("sustainer", "L7 Roof Part 1", "L"), f("sustainer", "L7 Roof Part 2", "L"),
    f("sustainer", "Connector For Split Roof", "L"), f("sustainer", "L4F' Facade", "L"), f("sustainer", "L 2-4F Hinge", "L"), f("sustainer", "L-XL Hinge Top", "L-XL"),
    f("sustainer", "L-XL Rods", "L-XL"), f("sustainer", "LOCK HOLDER"), f("sustainer", "LOCK INNER PART"), f("sustainer", "LOCK OUTER PART 2-4F"),
    f("sustainer", "1 SET OF PINS FOR 1 LOCK"), f("sustainer", "Label for Sustainers"), f("sustainer", "L-4F Seal Divider", "L"),
    f("drawer", "S3 Module 4F", "S"), f("drawer", "S3 Box 1F", "S"), f("drawer", "S3 Box 4F", "S"), f("drawer", "S4F", "S"),
  ];
  const counts = (r: ReturnType<typeof resolveVault>) => Object.fromEntries(r.items.map((i) => [i.title, `${i.qty} ${i.role}`]));

  it("an S3 2F drawer with a grid roof: the module, its drawer, lock and runners, the roof and its handle", () => {
    const r = resolveVault(files, { type: "drawer", family: "S", depth: 3, height: "2F", roof: "grid", rails: true });
    expect(r.name).toBe("S3 drawer, 2F, grid roof");
    expect(counts(r)).toEqual({
      "S3 Module 2F": "1 body", "S3 Box 2F": "1 dark", S2F: "1 body", "x3 Runner Guide": "2 body", "x3 Runner Slide": "2 dark", "Runner Stopper": "2 accent",
      Springs: "1 accent", Key: "1 dark", "Key Cap": "1 body", "Facade Cap": "1 body", Label: "1 body", Latch: "1 accent", "S3 Grid Roof": "1 body", "Top Handle": "1 dark", "S Rails": "1 accent",
    });
    // 6 M4 × 14 for a 2F drawer, 2 M6 × 50 for the roof handle (manual: hardware list).
    expect(r.hardware).toEqual([{ item: "M4 × 14 mm bolt", qty: 6 }, { item: "M6 × 50 mm bolt", qty: 2 }]);
    expect(r.missing).toEqual([]);
  });

  it("a 4F module with smaller boxes: each box gets its own front, lock, runners and baseplate, and the rails", () => {
    const four = resolveVault(files, { type: "drawer", family: "S", depth: 3, height: "4F", drawers: ["1F", "1F", "1F", "1F"], roof: "none", baseplate: "plain" });
    expect(four.name).toBe("S3 drawer, 4F with 4 × 1F boxes, no roof");
    expect(counts(four)).toMatchObject({
      "S3 Module 4F": "1 body", "S3 Box 1F": "4 dark", S1F: "4 body", "x3 Runner Guide": "8 body", "x3 Runner Slide": "8 dark", "Runner Stopper": "8 accent",
      Springs: "4 accent", Key: "4 dark", Label: "4 body", Latch: "1 accent", "S Rails": "4 accent", "S3 Baseplate": "4 body",
    });
    // The designer says to fit the rails with more than one box (02 Drawer Assembly, step 5); 4 × M4 × 14 per 1F front.
    expect(four.checks.some((c) => c.includes("geared rails"))).toBe(true);
    expect(four.hardware).toEqual([{ item: "M4 × 14 mm bolt", qty: 16 }]);
    // A mix, in any order: one 2F box and two 1F.
    const mix = resolveVault(files, { type: "drawer", family: "S", depth: 3, height: "4F", drawers: ["1F", "2F", "1F"], roof: "none" });
    expect(mix.name).toBe("S3 drawer, 4F with 2F + 2 × 1F boxes, no roof");
    expect(counts(mix)).toMatchObject({ "S3 Box 2F": "1 dark", S2F: "1 body", "S3 Box 1F": "2 dark", S1F: "2 body", "x3 Runner Guide": "6 body" });
    expect(mix.hardware).toEqual([{ item: "M4 × 14 mm bolt", qty: 6 + 4 + 4 }]);
    // Boxes that don't fill the module fall back to one box, and say so.
    const bad = resolveVault(files, { type: "drawer", family: "S", depth: 3, height: "4F", drawers: ["1F", "2F"], roof: "none" });
    expect(counts(bad)).toMatchObject({ "S3 Box 4F": "1 dark", S4F: "1 body" });
    expect(bad.checks.some((c) => c.includes("doesn't fill"))).toBe(true);
  });

  it("a baseplate with handles that doesn't exist falls back to the plain one and says so", () => {
    const r = resolveVault(files, { type: "drawer", family: "S", depth: 3, height: "2F", roof: "none", baseplate: "2 handles" });
    expect(counts(r)["S3 Baseplate"]).toBe("1 body");
    expect(r.checks.join(" ")).toMatch(/plain one/);
    expect(r.name).toBe("S3 drawer, 2F, no roof");
  });

  it("an L² drawer takes two S drawers side by side, flagged for checking", () => {
    const r = resolveVault(files, { type: "drawer", family: "L²", depth: 5, height: "1F", roof: "table" });
    expect(counts(r)).toMatchObject({ "L5² Module 1F": "1 body", "S5 Box 1F": "2 dark", S1F: "2 body", "x5 Runner Guide": "4 body", "x5 Accessory 1st": "1 dark", "L5 Table Roof": "1 body" });
    expect(r.checks.some((c) => c.includes("L²"))).toBe(true);
    expect(r.hardware).toEqual([{ item: "M4 × 14 mm bolt", qty: 8 }]);
  });

  it("an L7 sealed sustainer: whole lid when a printer takes it, halves and a connector when not", () => {
    const o = { type: "sustainer" as const, family: "L" as const, depth: 7 as const, height: "4F" as const, interior: "sealed" as const };
    const whole = resolveVault(files, o, () => true);
    expect(counts(whole)).toMatchObject({ "L7 4F Sealed Module": "1 body", "L7 Roof Whole": "1 body", "L4F' Facade": "1 body", "L 2-4F Hinge": "1 dark", "LOCK HOLDER": "2 dark", "1 SET OF PINS FOR 1 LOCK": "2 accent", "L-4F Seal Divider": "1 dark" });
    expect(whole.hardware).toEqual([{ item: "M4 × 10 mm bolt", qty: 8 }, { item: "M4 × 14 mm bolt", qty: 16 }, { item: "M4 × 20 mm bolt", qty: 7 }]);
    const halves = resolveVault(files, o, (x) => x.title !== "L7 Roof Whole");
    expect(counts(halves)).toMatchObject({ "L7 Roof Part 1": "1 body", "L7 Roof Part 2": "1 body", "Connector For Split Roof": "1 dark" });
    expect(counts(halves)["L7 Roof Whole"]).toBeUndefined();
  });

  it("names what the library doesn't have instead of leaving it out quietly", () => {
    expect(resolveVault(files, { type: "drawer", family: "M", depth: 4, height: "1F", roof: "bowl" }).missing).toEqual(expect.arrayContaining(["M4 Module 1F", "M4 Box 1F", "M4 Bowl Roof"]));
  });
});

describe("Gridfinity names and layouts (PARSEC-P-11)", () => {
  it("a file's name gives back exactly what it was made from", () => {
    for (const o of [{ w: 2, d: 3, h: 6 }, { w: 4, d: 1, h: 4.5, divx: 3, divy: 1, scoop: false, tabs: false, lip: false, holes: "magnets" as const }, { w: 2, d: 2, h: 3, divx: 0, divy: 0, holes: "none" as const }]) {
      const r = readName(binPath(o));
      expect(r?.model).toBe("bin");
      expect(binPath(r!.o as BinOptions)).toBe(binPath(o));
    }
    expect(readName(platePath({ w: 5, d: 3, magnets: true, fit: [250, 140] }))).toMatchObject({ model: "baseplate", o: { w: 3, d: 5, magnets: true, fit: [140, 250] } });
    expect(readName("Bins/2x2/../../etc/passwd.stl")).toBeNull();
    const cat = standardCatalog();
    expect(new Set(cat).size).toBe(cat.length);
    expect(cat.every((p) => readName(p))).toBe(true);
  });

  it("every fill layout covers the drawer's grid exactly", () => {
    for (const [W, D] of [[3, 3], [3, 4], [5, 7], [6, 6], [1, 1]])
      for (const layout of Object.keys(FILL_LAYOUTS) as FillLayout[])
        expect(fillLayout(W, D, layout).reduce((a, b) => a + b.w * b.d * b.qty, 0)).toBe(W * D);
    expect(cellsIn(125.8)).toBe(3);
    expect(cellsIn(290.4)).toBe(6);
    expect([37.5, 85.5, 181.5].map((h) => unitsUnder(h))).toEqual([4, 11, 24]);
  });
});

/** A Gridfinity-style tray: a 35.6 mm foot under every cell but `skip`, a slab on top, its corner at the origin. */
function trayMesh(w: number, d: number, h: number, skip: [number, number][] = []): Float32Array {
  const out: number[] = [];
  const at = (t: Float32Array, x: number, y: number, z: number) => t.map((v, i) => v + [x, y, z][i % 3]);
  for (let i = 0; i < w; i++) for (let j = 0; j < d; j++) if (!skip.some(([a, b]) => a === i && b === j)) out.push(...at(box(35.6, 35.6, 5), i * 42 + 3.2, j * 42 + 3.2, 0));
  out.push(...at(box(w * 42 - 0.5, d * 42 - 0.5, h - 5), 0, 0, 5));
  return Float32Array.from(out);
}

describe("Gridfinity add-ons' footprints (PARSEC-T-11.6)", () => {
  it("counts the feet under a piece, turns it over if it was modelled upside down, and stands it on the bed", () => {
    const t = trayMesh(5, 4, 21.75);
    const r = readShape(t.map((v, i) => v + [100, -40, 7][i % 3]));
    expect(r.shape).toMatchObject({ w: 5, d: 4, feet: 20, flipped: false, units: 3.1 });
    expect(r.shape.height).toBeCloseTo(21.75, 3);
    const b = bounds(r.mesh);
    expect(b.min[2]).toBeCloseTo(0, 4);
    expect(b.min[0]).toBeCloseTo(-b.max[0], 3);
    const up = readShape(t.map((v, i) => (i % 3 ? -v : v)));
    expect(up.shape).toMatchObject({ w: 5, d: 4, feet: 20, flipped: true });
    // No feet, but a whole number of cells: taken from its size.
    expect(readShape(box(83.5, 41.5, 20)).shape).toMatchObject({ w: 2, d: 1, feet: 0 });
    expect(readShape(box(60, 41.5, 20)).shape).toMatchObject({ w: null, d: null });
  });

  it("files an add-on under its footprint", () => {
    expect(addonPath("Tray: v2/final.3mf", 5, 4)).toBe("Custom/5x4/Tray v2 final.stl");
    expect(addonPath("Odd thing.stl", null, null)).toBe("Custom/Other/Odd thing.stl");
    expect(addonPath("  ", 1, 1)).toBe("Custom/1x1/Add-on.stl");
  });
});
