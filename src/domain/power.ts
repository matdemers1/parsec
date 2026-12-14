import type { JobEnergy } from "../shared/stats.ts";
import type { SampleRow } from "./history.ts";

/**
 * Electricity per print, roughed out (PARSEC-P-20). Bambu printers don't report their power draw, so Parsec works it
 * out from what they do report: their heaters' temperatures and targets every 10 s while printing.
 *
 * Each reading's draw is the printer's own base (mainboard, motors, fans; less when idle) plus each heater: at full
 * power while it climbs to its target, then a holding draw that grows with how far its target is above the room.
 * Figures are for a 110–120 V supply (US), from Bambu's specs (max power, heater wattage) and published wall-meter
 * readings: an X1C printing PLA averages ~110 W, ABS ~200 W. Rough: good to a ballpark, not a meter.
 */

export interface PowerProfile {
  /** Mainboard, screen, fans and motors: idle, and while printing. */
  idleW: number;
  printW: number;
  /** Bed heater flat out, and W per °C of target above the room once it's there. */
  bedHeatW: number;
  bedHoldW: number;
  nozzleHeatW: number;
  nozzleHoldW: number;
  /** Active chamber heater (H2 series, X1E); 0 = none, the chamber only warms from the bed. */
  chamberHeatW: number;
  chamberHoldW: number;
}

const X1: PowerProfile = { idleW: 12, printW: 30, bedHeatW: 350, bedHoldW: 2.0, nozzleHeatW: 48, nozzleHoldW: 0.1, chamberHeatW: 0, chamberHoldW: 0 };
const P1: PowerProfile = { ...X1, idleW: 8, printW: 28 };
const A1: PowerProfile = { idleW: 6, printW: 28, bedHeatW: 350, bedHoldW: 2.6, nozzleHeatW: 60, nozzleHoldW: 0.12, chamberHeatW: 0, chamberHoldW: 0 };
const H2: PowerProfile = { idleW: 15, printW: 45, bedHeatW: 500, bedHoldW: 3.2, nozzleHeatW: 60, nozzleHoldW: 0.1, chamberHeatW: 350, chamberHoldW: 4.0 };

/** By printer-library key (seed/printer-library.json); anything else is costed like an X1C. */
export const POWER_PROFILES: Record<string, PowerProfile> = {
  x1c: X1,
  x1: X1,
  x1e: { ...X1, chamberHeatW: 300, chamberHoldW: 3.0 },
  x2d: { ...X1, idleW: 15, printW: 35, chamberHeatW: 300, chamberHoldW: 3.0 },
  p1s: P1,
  p1p: { ...P1, bedHoldW: 2.4 },
  p2s: { ...P1, idleW: 10, printW: 30, nozzleHeatW: 60 },
  a1: A1,
  "a1-mini": { idleW: 5, printW: 20, bedHeatW: 120, bedHoldW: 1.2, nozzleHeatW: 48, nozzleHoldW: 0.12, chamberHeatW: 0, chamberHoldW: 0 },
  a2l: { ...A1, bedHeatW: 500, bedHoldW: 3.6 },
  h2d: H2,
  "h2d-pro": H2,
  h2s: H2,
  h2c: H2,
  h3c: H2,
};
export const profileFor = (model: string | null | undefined) => POWER_PROFILES[model ?? ""] ?? X1;

/** The room, °C: holding draw is for the gap between this and the target. */
const ROOM = 25;
const ACTIVE = new Set(["PREPARE", "SLICING", "RUNNING", "PAUSE"]);

type Reading = Pick<SampleRow, "state" | "nozzle" | "nozzle_target" | "bed" | "bed_target" | "chamber" | "chamber_target">;

/** One heater's draw: flat out while it's more than `band` °C short of its target, then holding. */
function heater(now: number | null, target: number | null, min: number, band: number, heatW: number, holdW: number) {
  if (!heatW || target === null || target < min) return 0;
  if (now !== null && now < target - band) return heatW;
  return Math.min(heatW, Math.max(0, holdW * (target - ROOM)));
}

/** What the printer draws at one reading, in watts, by part. */
export function drawAt(p: PowerProfile, s: Reading) {
  const base = s.state && ACTIVE.has(s.state) ? p.printW : p.idleW;
  const bed = heater(s.bed, s.bed_target, 30, 3, p.bedHeatW, p.bedHoldW);
  const nozzle = heater(s.nozzle, s.nozzle_target, 100, 5, p.nozzleHeatW, p.nozzleHoldW);
  const chamber = heater(s.chamber, s.chamber_target, 30, 2, p.chamberHeatW, p.chamberHoldW);
  return { base, bed, nozzle, chamber, total: base + bed + nozzle + chamber };
}

const r1 = (v: number) => Math.round(v * 10) / 10;

/**
 * A job's energy from its readings, start to end. Each reading holds until the next; the first also covers any time
 * before it (the job began before the watcher's first reading). Null without readings.
 */
export function measureEnergy(samples: (Reading & { at: Date })[], start: Date, end: Date, model: string | null | undefined): JobEnergy | null {
  const t0 = start.getTime();
  const t1 = end.getTime();
  const inJob = samples.filter((s) => s.at.getTime() <= t1);
  if (!inJob.length || t1 <= t0) return null;
  const p = profileFor(model);
  const wh = { base: 0, bed: 0, nozzle: 0, chamber: 0 };
  let peakW = 0;
  for (let i = 0; i < inJob.length; i++) {
    const from = i === 0 ? t0 : Math.max(t0, inJob[i].at.getTime());
    const to = i + 1 < inJob.length ? Math.max(t0, inJob[i + 1].at.getTime()) : t1;
    if (to <= from) continue;
    const d = drawAt(p, inJob[i]);
    const h = (to - from) / 3_600_000;
    wh.base += d.base * h;
    wh.bed += d.bed * h;
    wh.nozzle += d.nozzle * h;
    wh.chamber += d.chamber * h;
    peakW = Math.max(peakW, d.total);
  }
  const total = wh.base + wh.bed + wh.nozzle + wh.chamber;
  const hours = (t1 - t0) / 3_600_000;
  return { wh: r1(total), avgW: Math.round(total / hours), peakW: Math.round(peakW), parts: { base: r1(wh.base), bed: r1(wh.bed), nozzle: r1(wh.nozzle), chamber: r1(wh.chamber) }, rough: false };
}

/** Typical bed, nozzle and chamber targets by material, for jobs with no readings. */
const MATERIAL_TEMPS: [RegExp, { bed: number; nozzle: number; chamber: number }][] = [
  [/^(PC|PA|PAHT|PET-CF|PPS)/i, { bed: 110, nozzle: 280, chamber: 60 }],
  [/^(ABS|ASA)/i, { bed: 100, nozzle: 260, chamber: 50 }],
  [/^PETG/i, { bed: 70, nozzle: 250, chamber: 0 }],
  [/^TPU/i, { bed: 35, nozzle: 230, chamber: 0 }],
];
const PLA = { bed: 55, nozzle: 220, chamber: 0 };

/**
 * A job's energy without readings (rebuilt from a printer's card or timelapses): ten minutes heating up, then holding
 * the material's usual temperatures for the rest of the job.
 */
export function roughEnergy(seconds: number | null, model: string | null | undefined, material: string | null | undefined): JobEnergy | null {
  if (!seconds || seconds <= 0) return null;
  const p = profileFor(model);
  const t = MATERIAL_TEMPS.find(([re]) => re.test(material ?? ""))?.[1] ?? PLA;
  const steady = drawAt(p, { state: "RUNNING", bed: t.bed, bed_target: t.bed, nozzle: t.nozzle, nozzle_target: t.nozzle, chamber: t.chamber, chamber_target: t.chamber || null });
  const heatS = Math.min(seconds, 600);
  // The bed takes most of the warm-up; the nozzle and chamber are on for part of it.
  const heatWh = (heatS / 3600) * (p.printW + p.bedHeatW + p.nozzleHeatW / 2 + (t.chamber ? p.chamberHeatW : 0));
  const restWh = ((seconds - heatS) / 3600) * steady.total;
  const wh = heatWh + restWh;
  return { wh: r1(wh), avgW: Math.round(wh / (seconds / 3600)), peakW: Math.round(p.printW + p.bedHeatW + p.nozzleHeatW + (t.chamber ? p.chamberHeatW : 0)), parts: null, rough: true };
}

/** What US homes paid on average in 2025, $/kWh, until someone sets their own. */
export const DEFAULT_POWER_RATE = 0.17;
