import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readPieces, type PlacedPiece } from "../src/domain/importers/bambu3mf.ts";
import { nearestFilament } from "../src/domain/importers/threemf.ts";
import { cluster, meshBounds, thin, tightestTurn, type Mesh } from "../src/domain/meshtools.ts";
import { indexMesh } from "../src/domain/stl.ts";
import { memoryZip, openZip } from "../src/domain/zipread.ts";
import { bambuProject, box } from "./helpers.ts";

async function all(raw: Uint8Array, onDisk: boolean) {
  const path = join(mkdtempSync(join(tmpdir(), "parsec-3mf-")), "p.3mf");
  writeFileSync(path, raw);
  const zip = onDisk ? openZip(path) : memoryZip(raw);
  const out: PlacedPiece[] = [];
  const it = readPieces(zip);
  for (let r = await it.next(); ; r = await it.next()) {
    if (r.done) {
      zip.close();
      return { pieces: out, ...r.value };
    }
    out.push(r.value);
  }
}

describe("Bambu project 3MFs (PARSEC-T-6.4)", () => {
  it("reads each placed object as laid on its plate, with its colour, supports, brim, plate and negative part", async () => {
    for (const onDisk of [true, false]) {
      const { pieces, warnings } = await all(bambuProject(), onDisk);
      expect(warnings).toEqual([]);
      const body = pieces.find((p) => p.id === "3")!;
      const nose = pieces.find((p) => p.id === "5")!;
      // Stood on end by the build item: 30 wide, 10 deep, 40 tall, sitting at the origin.
      const b = meshBounds(body.mesh.v);
      expect(b.min.map((v) => Math.abs(v))).toEqual([0, 0, 0]);
      expect(b.max.map((v) => Math.round(v))).toEqual([30, 10, 40]);
      expect(body).toMatchObject({ qty: 1, laidOut: true, colour: "#9D432C", supports: true, noBrim: true, plate: { plate: 1, name: "Belly & Back" } });
      // The connector hole stays a separate cutter, in the same frame (4 mm cube, stood up with the body).
      expect(body.mesh.t.length / 3).toBe(12);
      const c = meshBounds(body.cutter!.v);
      expect(c.max.map((v, k) => Math.round(v - c.min[k]))).toEqual([4, 4, 4]);
      expect(nose).toMatchObject({ qty: 2, name: "Nose & Tip", colour: "#FF0000", supports: false, noBrim: false, cutter: null, plate: { plate: 2, name: "" } });
    }
  });

  it("matches colours to the nearest filament of the project's material", () => {
    const fil = [
      { code: "10800", name: "Brown", hex: "#9D432C", material: "pla-basic" as const },
      { code: "10201", name: "Beige", hex: "#F7E6DE", material: "pla-basic" as const },
      { code: "33102", name: "Black", hex: "#000000", material: "petg-hf" as const },
    ];
    expect(nearestFilament("#9D432C", fil, "pla-basic")).toMatchObject({ code: "10800", distance: 0 });
    expect(nearestFilament("#CDB6A7", fil, "pla-basic")!.distance).toBeGreaterThan(10);
    expect(nearestFilament("#010101", fil, "petg-hf")).toMatchObject({ code: "33102" });
  });

  it("turns a piece to its tightest footprint", () => {
    // A 40 × 10 bar turned 30°: its footprint is tightest turned back.
    const m = indexMesh(box(40, 10, 5), [20, 5, 0]);
    const a = Math.PI / 6, c = Math.cos(a), s = Math.sin(a);
    for (let i = 0; i < m.vertices.length; i += 3) {
      const x = m.vertices[i], y = m.vertices[i + 1];
      m.vertices[i] = x * c - y * s;
      m.vertices[i + 1] = x * s + y * c;
    }
    const turn = tightestTurn(m.vertices);
    const r = [...m.vertices].map((v, i, all) => (i % 3 === 0 ? v * Math.cos(turn) - all[i + 1] * Math.sin(turn) : i % 3 === 1 ? all[i - 1] * Math.sin(turn) + v * Math.cos(turn) : v));
    const b = meshBounds(Float32Array.from(r));
    const dims = [b.max[0] - b.min[0], b.max[1] - b.min[1]].map((v) => Math.round(v)).sort((p, q) => p - q);
    expect(dims).toEqual([10, 40]);
  });

  it("thins a dense mesh to its budget while keeping its shape", () => {
    // A sphere of radius 20 tessellated to ~200k triangles.
    const rings = 300, segs = 340;
    const v: number[] = [];
    const t: number[] = [];
    for (let i = 0; i <= rings; i++)
      for (let j = 0; j < segs; j++) {
        const th = (Math.PI * i) / rings, ph = (2 * Math.PI * j) / segs;
        v.push(20 * Math.sin(th) * Math.cos(ph), 20 * Math.sin(th) * Math.sin(ph), 20 * Math.cos(th));
      }
    for (let i = 0; i < rings; i++)
      for (let j = 0; j < segs; j++) {
        const a = i * segs + j, b = i * segs + ((j + 1) % segs), c2 = (i + 1) * segs + j, d = (i + 1) * segs + ((j + 1) % segs);
        t.push(a, c2, b, b, c2, d);
      }
    const mesh: Mesh = { v: Float32Array.from(v), t: Uint32Array.from(t) };
    const out = thin(mesh, 100_000);
    expect(out.mesh.t.length / 3).toBeLessThanOrEqual(100_000);
    expect(out.cell).toBeGreaterThan(0);
    expect(out.error!.rms).toBeLessThan(0.02);
    // Every kept corner still on the sphere.
    let far = 0;
    for (let i = 0; i < out.mesh.v.length; i += 3) far = Math.max(far, Math.abs(Math.hypot(out.mesh.v[i], out.mesh.v[i + 1], out.mesh.v[i + 2]) - 20));
    expect(far).toBeLessThan(0.1);
    // Within budget already: untouched.
    expect(thin(mesh, 10_000_000).cell).toBeNull();
    expect(cluster(mesh, 0.001).mesh.t.length).toBeLessThanOrEqual(mesh.t.length);
  });
});
