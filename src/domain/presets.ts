import type { Features } from "./stl.ts";
import type { Preset } from "./settings.ts";

/**
 * Strength or Standard for a part (PARSEC-REQ-013), from its 1:1 geometry in the STLs' +Y-up axes.
 * The catalogue has element IDs and colours, not names, so the rules read shape: studs, slopes, flat tops,
 * Technic proportions. Rules run in order; the first that matches wins. When nothing is sure, Strength.
 */
export interface PresetRule {
  preset: Preset;
  rule: string;
}

const near = (v: number, target: number, tol = 0.2) => Math.abs(v - target) <= tol;

export function classifyPreset(size: number[], f: Partial<Features>): PresetRule {
  const [x, y, z] = size;
  const dims = [...size].sort((a, b) => a - b);
  const studs = f.studs ?? 0;
  const slope = f.slopeShare ?? 0;
  const top = f.topShare ?? 0;
  const fill = f.fill ?? 0;
  const vol = x * y * z * fill;

  // Technic beams and liftarms: 7.2–8 mm across, at least three holes long.
  if (dims[0] >= 7 && dims[1] <= 8.1 && dims[2] >= 22 && fill > 0.35) return { preset: "strength", rule: "Technic beam proportions (7–8 mm across, long)" };
  // Pins and axles: thin and round, load-bearing joints.
  if (dims[1] <= 6.5 && dims[2] >= 2 * dims[1]) return { preset: "strength", rule: "pin or axle proportions (thin, long)" };
  if (dims[1] <= 6.5 && near(dims[0], dims[1], 0.3) && dims[2] > dims[1]) return { preset: "strength", rule: "short pin: round, thin" };
  if (studs > 0 && slope >= 0.5) return { preset: "standard", rule: `slope with ${studs} stud${studs === 1 ? "" : "s"} (slope share ${slope.toFixed(2)})` };
  if (studs > 0) return { preset: "strength", rule: `stud-topped (${studs} stud${studs === 1 ? "" : "s"})` };
  if (near(y, 3.2) && top >= 0.5) return { preset: "standard", rule: "tile: smooth top, plate height" };
  if (slope >= 0.5) return { preset: "standard", rule: `slope or curve, no studs (slope share ${slope.toFixed(2)})` };
  if (dims[2] <= 10 && vol < 250) return { preset: "standard", rule: "small greeble (under 10 mm, no studs)" };
  // Plate height plus a stud, but no stud ring found: a jumper plate's hollow centre stud.
  if (near(y, 4.85, 0.1) && (f.studBaseShare ?? 0) >= 0.5) return { preset: "strength", rule: "jumper plate: plate with a hollow center stud" };
  if (near(y, 3.2) || near(y, 4.8)) return { preset: "standard", rule: "thin smooth part, no studs" };
  return { preset: "strength", rule: "unsure: defaulted to Strength" };
}
