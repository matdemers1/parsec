import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { upsertOwner } from "../src/auth/login.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { pingEnabled, pingPayload, sendPing, startInstallPing } from "../src/domain/installPing.ts";
import { rawArchive, storageReport } from "../src/domain/storage.ts";
import { setEdition } from "../src/edition.ts";
import { createApp } from "../src/server.ts";

/** PARSEC-T-24.5: what printer data costs to keep, and the opt-in install count. */

const app = createApp(() => null);
let cookie = "";
let userId = "";

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
  userId = await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, "storage@parsec.test", "storage-test-password");
  const r = await app.request("/api/auth/login", { method: "POST", headers: { Origin: "http://localhost:5183", "Content-Type": "application/json" }, body: JSON.stringify({ email: "storage@parsec.test", password: "storage-test-password" }) });
  cookie = (r.headers.get("set-cookie") ?? "").split(";")[0];
}, 60_000);
afterEach(() => setEdition("self"));
afterAll(async () => {
  await sql.end();
});

describe("storage report", () => {
  it("reads each printer's raw archive: finished days gzipped (first, partial day left out of the average), today's file", () => {
    const dir = mkdtempSync(join(tmpdir(), "history-"));
    mkdirSync(join(dir, "7", "raw"), { recursive: true });
    writeFileSync(join(dir, "7", "raw", "2026-12-10.ndjson.gz"), Buffer.alloc(100));
    writeFileSync(join(dir, "7", "raw", "2026-12-11.ndjson.gz"), Buffer.alloc(4000));
    writeFileSync(join(dir, "7", "raw", "2026-12-12.ndjson.gz"), Buffer.alloc(6000));
    writeFileSync(join(dir, "7", "raw", "2026-12-13.ndjson"), Buffer.alloc(900));
    mkdirSync(join(dir, "card"));
    expect(rawArchive(dir, "2026-12-13")).toEqual([{ printerId: 7, days: 3, gzBytes: 10100, perDay: 5000, todayBytes: 900 }]);
    expect(rawArchive(join(dir, "missing"))).toEqual([]);
  });

  it("sizes the printer tables per printer-day, for admins only", async () => {
    const [p] = await sql<{ id: number }[]>`insert into printers (owner_id, code, name, model, bed_x, bed_y, bed_z) values (${userId}, 'tst', 'Test', 'x1c', 256, 256, 250) returning id`;
    await sql`insert into printer_samples (printer_id, at) values (${p.id}, '2026-12-11T10:00Z'), (${p.id}, '2026-12-11T11:00Z'), (${p.id}, '2026-12-12T10:00Z')`;
    const r = await storageReport(sql, "/nonexistent");
    expect(r.printerDays).toBe(2);
    expect(r.tables.map((t) => t.name)).toContain("printer_samples");
    const samples = r.tables.find((t) => t.name === "printer_samples")!;
    expect(samples.bytes).toBeGreaterThan(0);
    expect(samples.perPrinterDay).toBe(Math.round(samples.bytes / 2));
    expect(r.database.bytes).toBeGreaterThan(samples.bytes);
    const res = await app.request("/api/admin/storage", { headers: { Cookie: cookie, Origin: "http://localhost:5183" } });
    expect(res.status).toBe(200);
    const room = (await res.json()) as { room: { id: string; bytes: number }[]; biggest: unknown[] };
    expect(room.room.map((r) => r.id).sort()).toEqual(["backups", "database", "history", "library", "pictures", "projects"]);
    expect(room.room.find((r) => r.id === "database")!.bytes).toBeGreaterThan(0);
    expect((await app.request("/api/admin/storage")).status).toBe(401);
  });
});

describe("install count", () => {
  it("is off unless turned on, and never on hosted", () => {
    expect(pingEnabled({})).toBe(false);
    expect(pingEnabled({ PARSEC_INSTALL_PING: "off" })).toBe(false);
    expect(pingEnabled({ PARSEC_INSTALL_PING: "on" })).toBe(true);
    setEdition("hosted");
    expect(pingEnabled({ PARSEC_INSTALL_PING: "on" })).toBe(false);
    let calls = 0;
    const stop = startInstallPing(sql, {}, (async () => (calls++, new Response())) as typeof fetch);
    stop();
    expect(calls).toBe(0);
  });

  it("sends only a random install id, the version, edition, printer count and platform", async () => {
    const a = await pingPayload(sql);
    expect(Object.keys(a).sort()).toEqual(["edition", "install", "platform", "printers", "version"]);
    expect(a.install).toMatch(/^[0-9a-f-]{36}$/);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from printers where owner_id is not null`;
    expect(a).toMatchObject({ edition: "self", printers: n });
    expect((await pingPayload(sql)).install).toBe(a.install);
    const sent: { url: string; body: string }[] = [];
    const ok = await sendPing(sql, "https://ping.test/api/ping", (async (url: string, init: RequestInit) => (sent.push({ url, body: String(init.body) }), new Response(null, { status: 204 }))) as unknown as typeof fetch);
    expect(ok).toBe(true);
    expect(sent[0].url).toBe("https://ping.test/api/ping");
    expect(sent[0].body).not.toContain("storage@parsec.test");
    // A failing receiver is ignored.
    expect(await sendPing(sql, "https://ping.test", (async () => { throw new Error("down"); }) as typeof fetch)).toBe(false);
  });
});
