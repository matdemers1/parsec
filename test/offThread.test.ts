import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { strFromU8, unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasThreads, offThread, setMeshWorker } from "../src/work/offThread.ts";
import type { Plate3mfJob } from "../src/domain/meshwork.ts";
import { readyTemplate } from "../src/domain/bambuProfiles.ts";
import { writeStl } from "../src/domain/stl.ts";
import { SEED_DIR } from "../src/routes/api.ts";
import { box } from "./helpers.ts";

/** The threads mesh work runs on in the built app, with a bundle made here: the same answers as without them. */
let dir = "";
let src = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "parsec-thread-"));
  src = join(dir, "box.stl");
  writeFileSync(src, writeStl(box(40, 30, 10)));
});
afterAll(() => {
  setMeshWorker(join(dir, "none.js"));
  rmSync(dir, { recursive: true, force: true });
});
const outline = (out: string) => ({ src, down: "-z" as const, fit_scale: null, fit_zones: null, out });
const plateFile = (out: string): Plate3mfJob => {
  const spec = { model: "h2s", nozzle: 0.4, preset: "strength" as const, material: "PLA Basic" as const, slots: 1 };
  return {
    base: { model: "h2s", preset: "strength", scale: 1, filament: { name: "Black", hex: "#000000" }, bedType: "Textured PEI Plate", pieces: [{ elem: "b", x: 50, y: 60, rot: 0, down: "-z" }], noBrim: new Set(["b"]), title: "t" },
    parts: [{ elem: "b", src, library: false, fit_scale: null, fit_zones: null, hole_mm: 0, cutter_stl: null }],
    paint: [],
    filesDir: dir,
    seedDir: SEED_DIR,
    template: { spec, settings: readyTemplate(spec) },
    out,
  };
};

/** What's in a 3MF, without the ids drawn at random each time it's written. */
const contents = (path: string) =>
  Object.fromEntries(Object.entries(unzipSync(new Uint8Array(readFileSync(path)))).map(([name, b]) => [name, strFromU8(b).replace(/UUID="[^"]+"/g, "")]));

describe("mesh work off the web thread", () => {
  it("does it in place without the built bundle, and the same on threads with it", async () => {
    expect(hasThreads()).toBe(false);
    const here = await offThread("outline", join(dir, "a.json"), outline(join(dir, "a.json")));
    await offThread("plateFile", join(dir, "a.3mf"), plateFile(join(dir, "a.3mf")));

    const bundle = join(dir, "meshWorker.mjs");
    buildSync({ entryPoints: ["src/work/meshWorker.ts"], bundle: true, platform: "node", format: "esm", outfile: bundle });
    setMeshWorker(bundle);
    expect(hasThreads()).toBe(true);
    const there = await offThread("outline", join(dir, "b.json"), outline(join(dir, "b.json")));
    await offThread("plateFile", join(dir, "b.3mf"), plateFile(join(dir, "b.3mf")));
    expect(there).toEqual(here);
    expect(readFileSync(join(dir, "b.json"), "utf8")).toBe(readFileSync(join(dir, "a.json"), "utf8"));
    expect(contents(join(dir, "b.3mf"))).toEqual(contents(join(dir, "a.3mf")));
    // Written whole: nothing half-made is left behind.
    expect(readdirSync(dir).filter((f) => /\.(tmp|part)/.test(f))).toEqual([]);
  });

  it("makes a file asked for twice at once only once", async () => {
    const out = join(dir, "c.json");
    const a = offThread("outline", out, outline(out));
    const b = offThread("outline", out, outline(out));
    expect(b).toBe(a);
    await a;
    expect(existsSync(out)).toBe(true);
  });

  it("a job that fails says why, and the thread carries on", async () => {
    const out = join(dir, "d.json");
    await expect(offThread("outline", out, { ...outline(out), src: join(dir, "gone.stl") })).rejects.toThrow(/gone\.stl/);
    await expect(offThread("outline", out, outline(out))).resolves.toHaveLength(1);
  });
});
