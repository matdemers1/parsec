import { describe, expect, it } from "vitest";
import { bounds, fitKey, fitMesh, volume, type FitZone } from "../src/domain/stl.ts";

/** A closed box (12 triangles) from min to max. */
function box(min: [number, number, number], max: [number, number, number]): number[] {
  const [a, b, c] = min;
  const [d, e, f] = max;
  const v = [
    [a, b, c], [d, b, c], [d, e, c], [a, e, c],
    [a, b, f], [d, b, f], [d, e, f], [a, e, f],
  ];
  const faces = [
    [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
    [3, 7, 6], [3, 6, 2], [0, 4, 7], [0, 7, 3], [1, 2, 6], [1, 6, 5],
  ];
  return faces.flatMap((t) => t.flatMap((i) => v[i]));
}

describe("fit zones", () => {
  // A 'connector': a plate (y -4..0) with a square 'pin' standing on it at x = 8 (y 0..8).
  const plate = box([-12, -4, -4], [12, 0, 4]);
  const pin = box([6, 0, -2], [10, 8, 2]);
  const mesh = Float32Array.from([...plate, ...pin]);
  const zone: FitZone = { axis: "y", at: [8, 0], from: 0, to: 8, r: 3, across: 0.9 };

  it("draws the zone's vertices toward its axis and leaves the rest", () => {
    const out = fitMesh(mesh, null, [zone]);
    const pinOut = bounds(out.subarray(plate.length));
    expect(pinOut.min[0]).toBeCloseTo(8 - 2 * 0.9, 5);
    expect(pinOut.max[0]).toBeCloseTo(8 + 2 * 0.9, 5);
    expect(pinOut.min[1]).toBeCloseTo(0, 5); // length kept
    expect(pinOut.max[1]).toBeCloseTo(8, 5);
    expect(Array.from(out.subarray(0, plate.length))).toEqual(Array.from(mesh.subarray(0, plate.length)));
    expect(volume(out.subarray(plate.length))).toBeCloseTo(volume(mesh.subarray(plate.length)) * 0.81, 3);
  });

  it("applies the zones before the whole-part fit, and keeps old cache keys without zones", () => {
    const out = fitMesh(mesh, [0.5, 1, 1], [zone]);
    expect(bounds(out.subarray(plate.length)).max[0]).toBeCloseTo((8 + 1.8) * 0.5, 5);
    expect(fitMesh(mesh, null, null)).toBe(mesh);
    expect(fitKey([0.95, 0.95, 1], null)).toBe(JSON.stringify([0.95, 0.95, 1]));
    expect(fitKey(null, [])).toBe("null");
    expect(fitKey(null, [zone])).not.toBe("null");
  });
});
