/** Reads the 3D preview format written by src/domain/preview.ts (PARSEC-T-10.4). Shared with the web app. */

/** Back to positions (mm, as modelled) and triangles, as the viewer reads it. */
export function decodePreview(buf: ArrayBuffer): { positions: Float32Array; triangles: Uint32Array; min: number[]; max: number[] } {
  const dv = new DataView(buf);
  if (String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3)) !== "PRV1") throw new Error("not a preview");
  const v = dv.getUint32(4, true), n = dv.getUint32(8, true);
  const min = [0, 1, 2].map((k) => dv.getFloat32(12 + k * 4, true));
  const max = [0, 1, 2].map((k) => dv.getFloat32(24 + k * 4, true));
  const positions = new Float32Array(v * 3);
  for (let i = 0; i < v * 3; i++) {
    const k = i % 3;
    positions[i] = min[k] + (dv.getUint16(36 + i * 2, true) / 65535) * (max[k] - min[k]);
  }
  const start = 36 + v * 6 + ((v * 6) % 4);
  const triangles = new Uint32Array(n * 3);
  for (let i = 0; i < n * 3; i++) triangles[i] = dv.getUint32(start + i * 4, true);
  return { positions, triangles, min, max };
}
