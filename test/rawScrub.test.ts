import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { RawArchive } from "../src/domain/history.ts";
import { scrubArchive, scrubLine, scrubMessage } from "../src/domain/rawScrub.ts";
import { REDACTED } from "../src/obs/redact.ts";

// Every value here is made up.
const code = { system: { command: "get_access_code", sequence_id: "1", access_code: "made-up-code", result: "success" } };
const camera = { liveview: { command: "prepare", sequence_id: "2", region: "us", authkey: "made-up-auth", passwd: "made-up-pass", ttcode: "made-up-tt", ttcode_enc: "made-up-enc", result: "success" } };
const bind = { bind: { command: "report", bind_status: "bound", session_id: 3, ticket: "made-up-ticket" } };
const link = "https://files.example.com/bucket/plate_1.3mf";
const start = { print: { command: "project_file", url: `${link}?Expires=1&Signature=made-up-sig`, param: "Metadata/plate_1.gcode", ams_mapping: [0, -1], subtask_name: "Bracket v2", err_code: 0 } };
const status = {
  print: {
    command: "push_status",
    gcode_state: "RUNNING",
    print_error: 83935248,
    mc_print_error_code: "32778",
    hms: [{ attr: 50331904, code: 65543 }],
    upgrade_state: { err_code: 0, cur_state_code: 1 },
    ipcam: { rtsp_url: "rtsps://192.0.2.10:322/streaming/live/1" },
    gcode_file: "pst_holder_v2.3mf",
    url: "file:///sdcard/what?.3mf",
    upload: { oss_url: "" },
    long: "x".repeat(5000),
    list: Array.from({ length: 150 }, (_, i) => i),
    a: { b: { c: { d: { e: { f: { g: 1 } } } } } },
  },
};
const SECRET = /made-up/;

describe("secrets in printer messages", () => {
  it("takes out the access code, and nothing else", () => {
    expect(scrubMessage(code)).toEqual({ system: { ...code.system, access_code: REDACTED } });
  });
  it("takes out the camera keys", () => {
    expect(scrubMessage(camera)).toEqual({ liveview: { ...camera.liveview, authkey: REDACTED, passwd: REDACTED, ttcode: REDACTED, ttcode_enc: REDACTED } });
  });
  it("takes out the sign-in ticket", () => {
    expect(scrubMessage(bind)).toEqual({ bind: { ...bind.bind, ticket: REDACTED } });
  });
  it("keeps a file link's path and drops its query", () => {
    expect(scrubMessage(start)).toEqual({ print: { ...start.print, url: link } });
  });
  it("takes a login out of a link", () => {
    expect(scrubMessage({ url: "rtsps://bblp:made-up@192.0.2.10:322/live" })).toEqual({ url: `rtsps://${REDACTED}@192.0.2.10:322/live` });
  });
  it("leaves a status report, error codes included, exactly as it was", () => {
    expect(scrubMessage(status)).toBe(status);
    const line = JSON.stringify({ t: "2026-12-01T00:00:00.000Z", m: status });
    expect(scrubLine(line)).toBe(line);
  });
  it("never changes the message it was given", () => {
    const copy = structuredClone([code, camera, bind, start]);
    [code, camera, bind, start].forEach(scrubMessage);
    expect([code, camera, bind, start]).toEqual(copy);
  });
  it("scrubs a line cut short", () => {
    const whole = JSON.stringify({ m: code });
    const cut = whole.slice(0, whole.indexOf("made-up") + 9);
    expect(scrubLine(cut)).toBe(`{"m":{"system":{"command":"get_access_code","sequence_id":"1","access_code":"${REDACTED}"`);
    const url = JSON.stringify({ m: start });
    expect(scrubLine(url.slice(0, url.indexOf("made-up") + 9))).toMatch(/plate_1\.3mf$/);
  });
  it("is stable: scrubbing twice changes nothing more", () => {
    for (const m of [code, camera, bind, start]) {
      const once = scrubLine(JSON.stringify({ m }));
      expect(once).not.toMatch(SECRET);
      expect(scrubLine(once)).toBe(once);
    }
  });
});

describe("the raw archive", () => {
  it("saves messages without their secrets", async () => {
    const a = new RawArchive(mkdtempSync(join(tmpdir(), "parsec-scrub-")));
    for (const m of [code, camera, bind, start, status]) a.write(3, m, new Date("2026-12-09T10:00:00Z"));
    a.close();
    await new Promise((r) => setTimeout(r, 50));
    const text = readFileSync(join(a.folder(3), "2026-12-09.ndjson"), "utf8");
    expect(text).not.toMatch(SECRET);
    expect(text.trim().split("\n")).toHaveLength(5);
    expect(JSON.parse(text.trim().split("\n")[4]).m).toEqual(status);
  });
});

describe("rewriting day files", () => {
  const today = "2026-12-11";
  const file = (...msgs: unknown[]) => msgs.map((m) => `${JSON.stringify({ t: "2026-12-09T10:00:00.000Z", m })}\n`).join("");
  // U+2028 is a line break to some readers, and JSON leaves it alone inside a string.
  const odd = { print: { subtask_name: "one\u2028two é" } };
  const setup = () => {
    const dir = mkdtempSync(join(tmpdir(), "parsec-scrub-"));
    const raw = (id: number) => join(dir, String(id), "raw");
    for (const id of [1, 2]) mkdirSync(raw(id), { recursive: true });
    const put = (id: number, name: string, body: string | Buffer) => {
      writeFileSync(join(raw(id), name), body, { mode: 0o640 });
      utimesSync(join(raw(id), name), new Date("2026-12-10T01:00:00Z"), new Date("2026-12-10T01:00:00Z"));
    };
    put(1, "2026-12-08.ndjson.gz", gzipSync(file(status, code, odd, camera)));
    put(1, "2026-12-09.ndjson", file(start, status) + '{"t":"x","m":{"system":{"access_code":"made-up-c');
    put(1, "2026-12-10.ndjson.gz", gzipSync(file(status)));
    put(1, "2026-12-11.ndjson", file(code));
    put(2, "2026-12-09.ndjson.gz", gzipSync(file(bind)));
    const all = () => [1, 2].flatMap((id) => readdirSync(raw(id)).sort().map((n) => [`${id}/${n}`, readFileSync(join(raw(id), n)).toString("base64")]));
    return { dir, raw, put, all };
  };

  it("a dry run counts and changes nothing", async () => {
    const { dir, all } = setup();
    const before = all();
    const r = await scrubArchive(dir, { today });
    expect(r.files.map((f) => [f.printerId, f.file, f.changed, f.lines])).toEqual([
      [1, "2026-12-08.ndjson.gz", 2, 4],
      [1, "2026-12-09.ndjson", 2, 3],
      [1, "2026-12-10.ndjson.gz", 0, 1],
      [2, "2026-12-09.ndjson.gz", 1, 1],
    ]);
    expect(r.skipped).toEqual([{ printerId: 1, file: "2026-12-11.ndjson" }]);
    expect(all()).toEqual(before);
  });

  it("--fix rewrites plain and zipped files, and leaves clean ones and today's alone", async () => {
    const { dir, raw, all } = setup();
    const before = new Map(all() as [string, string][]);
    await scrubArchive(dir, { today, fix: true });
    const gz = gunzipSync(readFileSync(join(raw(1), "2026-12-08.ndjson.gz"))).toString();
    expect(gz).toBe(file(status, scrubMessage(code), odd, scrubMessage(camera)));
    const plain = readFileSync(join(raw(1), "2026-12-09.ndjson"), "utf8");
    expect(plain).toBe(`${file(scrubMessage(start), status)}{"t":"x","m":{"system":{"access_code":"${REDACTED}"`);
    const st = statSync(join(raw(1), "2026-12-09.ndjson"));
    expect([st.mode & 0o777, st.mtime.toISOString()]).toEqual([0o640, "2026-12-10T01:00:00.000Z"]);
    const after = new Map(all() as [string, string][]);
    expect([...after.keys()]).toEqual([...before.keys()]);
    for (const n of ["1/2026-12-10.ndjson.gz", "1/2026-12-11.ndjson"]) expect(after.get(n)).toBe(before.get(n));
    expect((await scrubArchive(dir, { today })).files.every((f) => f.changed === 0)).toBe(true);
  });

  it("does one printer when asked", async () => {
    const { dir } = setup();
    expect((await scrubArchive(dir, { today, printerId: 2 })).files.map((f) => f.printerId)).toEqual([2]);
  });

  it("leaves a damaged zip as it was and carries on", async () => {
    const { dir, raw, put } = setup();
    const broken = gzipSync(file(code, status)).subarray(0, 40);
    put(1, "2026-12-07.ndjson.gz", broken);
    const r = await scrubArchive(dir, { today, fix: true });
    expect(r.failed.map((f) => f.file)).toEqual(["2026-12-07.ndjson.gz"]);
    expect(readFileSync(join(raw(1), "2026-12-07.ndjson.gz")).equals(broken)).toBe(true);
    expect(r.files).toHaveLength(4);
    expect(readdirSync(raw(1)).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });
});
