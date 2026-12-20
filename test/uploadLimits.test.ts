import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { serve, type ServerType } from "@hono/node-server";
import { zipSync } from "fflate";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { upsertOwner } from "../src/auth/login.ts";
import { createToken } from "../src/auth/tokens.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { createProject, projectDirs, type Project } from "../src/domain/projects.ts";
import { HOSTED_PUT_MAX, putFile, startUpload } from "../src/domain/uploads.ts";
import { HOSTED_ZIP_LIMITS, memoryZip, openZip, unzipLimited, ZipLimitError, type ZipLimits } from "../src/domain/zipread.ts";
import { setEdition } from "../src/edition.ts";
import { uploadCommand } from "../src/routes/mcp.ts";
import { createApp } from "../src/server.ts";

/** PARSEC-T-25.4: what an upload may make the server unpack, and uploads over one request's limit. */

const MB = 2 ** 20;
const dir = mkdtempSync(join(tmpdir(), "zip-limits-"));
let userId = "";
let project: Project;
let server: ServerType;
let base = "";

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
  userId = await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, "limits@parsec.test", "limits-test-password");
  project = await createProject(sql, userId, { name: "Upload limits" });
  const app = createApp(() => null);
  server = serve({ fetch: app.fetch, port: 0 });
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60_000);
afterEach(() => setEdition("self"));
afterAll(async () => {
  server?.close();
  await sql.end();
});

/** 64 MB of zeros packs to about 64 KB: a thousand to one. */
const bomb = () => zipSync({ "model.stl": new Uint8Array(64 * MB) }, { level: 9 });

/** The same archive, lying in its directory that the entry unpacks to 1 KB. */
function lying(zip: Uint8Array): Uint8Array {
  const b = Buffer.from(zip);
  const cd = b.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  b.writeUInt32LE(1024, cd + 24);
  return b;
}

describe("unpacking limits", () => {
  it("stops a zip bomb by its ratio, from memory and from disk", () => {
    const z = bomb();
    expect(() => unzipLimited(z, () => true, HOSTED_ZIP_LIMITS)).toThrow(/zip bomb/);
    const path = join(dir, "bomb.zip");
    writeFileSync(path, z);
    expect(() => unzipLimited(path, () => true, HOSTED_ZIP_LIMITS)).toThrow(ZipLimitError);
  });

  it("stops an entry that lies about its size at the ceiling, without unpacking it all", () => {
    const limits: ZipLimits = { archive: 100 * MB, entry: 4 * MB, total: 8 * MB, ratio: 1e6 };
    // Inflating stops at 4 MB + 1 byte (maxOutputLength): the 64 MB never lands in memory.
    expect(() => unzipLimited(lying(bomb()), () => true, limits)).toThrow(/more than 4 MB/);
  });

  it("stops a streamed entry at the ceiling too", async () => {
    const path = join(dir, "lying.zip");
    writeFileSync(path, lying(bomb()));
    const z = openZip(path, { archive: 100 * MB, entry: 4 * MB, total: 8 * MB, ratio: 1e6 });
    await expect(z.text("model.stl")).rejects.toThrow(/more than 4 MB/);
    z.close();
  });

  it("counts every entry against the archive's total", () => {
    const z = zipSync({ "a.stl": randomBytes(3 * MB), "b.stl": randomBytes(3 * MB) }, { level: 0 });
    const limits: ZipLimits = { archive: 100 * MB, entry: 4 * MB, total: 5 * MB, ratio: 100 };
    expect(() => unzipLimited(z, () => true, limits)).toThrow(/more than 5 MB/);
    expect(Object.keys(unzipLimited(z, (f) => f.name === "a.stl", limits))).toEqual(["a.stl"]);
  });

  it("refuses an archive over the packed limit before reading it", () => {
    const z = zipSync({ "a.stl": randomBytes(2 * MB) }, { level: 0 });
    expect(() => memoryZip(z, { archive: MB, entry: 4 * MB, total: 8 * MB, ratio: 100 })).toThrow(/2 MB; 1 MB at most/);
  });

  it("still reads an ordinary archive", async () => {
    const z = zipSync({ "3D/3dmodel.model": new TextEncoder().encode("<model/>"), "Metadata/a.png": randomBytes(1000) });
    const m = memoryZip(z, HOSTED_ZIP_LIMITS);
    expect(await m.text("3D/3dmodel.model")).toBe("<model/>");
    expect((await m.bytes!("Metadata/a.png"))!.length).toBe(1000);
    expect(await m.text("missing")).toBeNull();
  });
});

describe("upload limits on hosted", () => {
  it("sends a file over 95 MB in one request to the resumable upload", async () => {
    setEdition("hosted");
    const body = new ReadableStream<Uint8Array>({ start: (c) => c.close() });
    await expect(putFile(sql, project, userId, "big.stl", body, HOSTED_PUT_MAX + 1)).rejects.toThrow(/resumable upload/);
    setEdition("self");
    // Self-hosted still takes it in one request (as far as its quota goes).
    await expect(putFile(sql, project, userId, "big.stl", new ReadableStream({ start: (c) => c.close() }), HOSTED_PUT_MAX + 1)).rejects.toThrow(/empty/);
  });

  it("refuses an archive over 500 MB before it's sent", async () => {
    setEdition("hosted");
    await expect(startUpload(sql, project, userId, { name: "huge.3mf", size: 501 * MB })).rejects.toThrow(/500 MB at most/);
    await expect(startUpload(sql, project, userId, { name: "huge.stl", size: 501 * MB })).resolves.toMatchObject({ received: 0 });
  });
});

describe("the MCP upload command", () => {
  it("uploads a file in 8 MB pieces and prints its path", async () => {
    const { token } = await createToken(sql, userId, { name: "upload test", scope: "write" });
    const bytes = randomBytes(20 * MB);
    const file = join(dir, "Mike's part.stl");
    writeFileSync(file, bytes);
    const cmd = uploadCommand(file, "Mike's part.stl", `${base}/api/p/${project.slug}`);
    const { stdout } = await promisify(execFile)("sh", ["-c", cmd], { env: { ...process.env, PARSEC_TOKEN: token } });
    const out = JSON.parse(stdout) as { path: string };
    expect(out.path).toBe("Mike's part.stl");
    const stored = readFileSync(join(projectDirs(project).files, out.path));
    expect(createHash("sha256").update(stored).digest("hex")).toBe(createHash("sha256").update(bytes).digest("hex"));
    // The same bytes again are noticed, not sent twice.
    const again = await promisify(execFile)("sh", ["-c", cmd], { env: { ...process.env, PARSEC_TOKEN: token } });
    expect(again.stdout).toContain("duplicate");
  }, 60_000);
});
