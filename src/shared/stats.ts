/**
 * The Stats page's data (PARSEC-P-20): printer history from the watcher and the printers' own cards, checked against
 * Parsec's own records. Times are ISO strings in UTC; the page shows them in local time.
 */

export type JobSource = "watcher" | "timelapse" | "card" | "manual" | "cloud";
export type JobResult = "finished" | "failed" | "stopped" | "unknown" | null;

export interface StatsJob {
  id: number;
  printerId: number;
  name: string;
  source: JobSource;
  startedAt: string;
  endedAt: string | null;
  /** The end wasn't seen: from the timelapse, or the slicer's estimate. */
  endedInferred: boolean;
  /** When plastic started going down (after heating, levelling, calibrating). */
  runningAt: string | null;
  result: JobResult;
  printError: string | null;
  layers: number | null;
  lastLayer: number | null;
  lastPercent: number | null;
  /** The printer's own remaining-time estimate when it started running, in minutes. */
  firstRemainingMin: number | null;
  /** From the print file: the slicer's estimate, weight, filaments and cost. */
  estSeconds: number | null;
  estGrams: number | null;
  filaments: { type: string | null; colour: string | null; grams: number; metres: number; profile?: string | null }[] | null;
  cost: number | null;
  /** Electricity: from its heater readings, or roughed out from its length and material when there are none. */
  energy: JobEnergy | null;
  /** The print file and timelapse kept from the card, when there are. */
  fileId: number | null;
  thumb: boolean;
  timelapseId: number | null;
  plate: {
    id: number;
    seq: number;
    slug: string;
    project: string;
    status: string;
    /** Parsec's plan for it. */
    planSeconds: number;
    planGrams: number;
    filament: string | null;
    hex: string | null;
    pieces: number;
    startedAt: string | null;
    doneAt: string | null;
    /** Grams charged to spools when it was done. */
    charged: number | null;
  } | null;
  summary: Partial<JobSummary>;
}

export interface StatsPrinter {
  id: number;
  name: string;
  model: string;
  code: string;
  /** Lifetime print hours as the printer reports them, and when that was read. */
  printHours: number | null;
  printHoursAt: string | null;
  firmware: string | null;
  nozzle: string | null;
  /** Maintenance counters, as the printer reports them (raw). */
  care: Record<string, string>;
  clockOffsetMin: number | null;
  connected: boolean;
  watchedSince: string | null;
  /** What's kept: card files, copies, raw message days. */
  archive: {
    files: number;
    filesGone: number;
    copied: number;
    copiedBytes: number;
    pending: number;
    pendingBytes: number;
    recordings: number;
    recordingBytes: number;
    rawDays: number;
    rawBytes: number;
    samples: number;
    logEntries: number;
    oldestTimelapse: string | null;
    lastSync: { at: string; error: string | null; copied: number; errors: string[] } | null;
  };
  storage: string | null;
  /** Its last clean, and the hours printed since; null when nobody has noted one. */
  cleaned: { at: string; hours: number } | null;
  /** How long its prints take against their plans, which finish times go by; null until there are enough of them. */
  pace: { factor: number; prints: number } | null;
}

export interface StatsCheck {
  kind: string;
  severity: "warn" | "info";
  title: string;
  detail: string;
  at: string | null;
  printerId: number | null;
  jobId: number | null;
  plateId: number | null;
  /** A link inside Parsec, when there's somewhere to go. */
  href: string | null;
}

export interface StatsResponse {
  printers: StatsPrinter[];
  jobs: StatsJob[];
  checks: StatsCheck[];
  /** Plates Parsec marked done, by day and printer (some without a printer job, from before watching). */
  plates: { id: number; seq: number; printerId: number; doneAt: string; startedAt: string | null; seconds: number; grams: number; pieces: number; project: string; slug: string; filament: string | null; hex: string | null; jobId: number | null }[];
  /** Grams charged to spools, per filament, with the spool counts. */
  shelf: { code: string; name: string; hex: string | null; material: string; charged: number; onHand: number; spoolsEmptied: number; spoolsOpen: number }[];
  /** HMS errors seen, most frequent first. */
  hms: { code: string; severity: string; text: string | null; count: number; printers: number[]; last: string }[];
  /** Lifetime-counter readings over time, per printer. */
  counters: { printerId: number; at: string; printHours: number }[];
  /** Spool loads and swaps, by printer. */
  spoolEvents: { printerId: number; at: string; kind: string; slot: string | null; type: string | null; colour: string | null }[];
  /** What electricity costs this person, $/kWh, and whether they set it (or it's the US average). */
  powerRate: number;
  powerRateSet: boolean;
  generatedAt: string;
}

/** A job's electricity, roughed out (domain/power.ts). Wh by part only when worked out from readings. */
export interface JobEnergy {
  wh: number;
  avgW: number;
  peakW: number;
  parts: { base: number; bed: number; nozzle: number; chamber: number } | null;
  /** True when there were no readings: the job's length × the material's usual draw. */
  rough: boolean;
}

/** A job's readings and log, for its timeline. */
export interface JobDetail {
  job: StatsJob;
  samples: { at: string; state: string | null; stage: number | null; percent: number | null; layer: number | null; nozzle: number | null; nozzleTarget: number | null; bed: number | null; bedTarget: number | null; chamber: number | null; fanPart: number | null; fanAux: number | null; fanChamber: number | null; speed: number | null; wifi: number | null; remainingMin: number | null; tray: number | null; ams: { id: number; level: number | null; humidity: number | null; temp: number | null; trays: (number | null)[] }[] }[];
  log: { at: string; kind: string; detail: Record<string, unknown> }[];
  file: { id: number; path: string; meta: unknown } | null;
}

/** A printer's readings over time, bucketed (for long ranges). */
export interface PrinterSeries {
  printerId: number;
  bucketMin: number;
  points: { at: string; nozzle: number | null; bed: number | null; chamber: number | null; wifi: number | null; wifiMin: number | null; printing: number; ams: { id: number; humidity: number | null; level: number | null; temp: number | null }[] }[];
}

/** What a job looked like, worked out from its readings and log when it ended. */
export interface JobSummary {
  samples: number;
  /** Seconds from the job starting to plastic going down (heating, levelling, calibrating). */
  prepareS: number | null;
  /** Seconds paused, and how many pauses. */
  pauseS: number;
  pauses: number;
  /** Seconds in stages that wait on a person (filament ran out, paused by you, door…). */
  attentionS: number;
  /** Seconds in each stage, by stage code. */
  stages: Record<string, number>;
  /** Seconds at each speed level. */
  speeds: Record<string, number>;
  filamentSwaps: number;
  hms: { code: string; severity: string; text: string | null }[];
  printErrors: string[];
  temps: { nozzleMax: number | null; bedMax: number | null; chamberMax: number | null; chamberAvg: number | null };
  wifi: { min: number | null; avg: number | null };
  /** AMS humidity level and % at the start and end, per unit. */
  ams: { id: number; levelStart: number | null; levelEnd: number | null; humidityStart: number | null; humidityEnd: number | null }[];
  /** Per tray "unit.slot": remain % at the start and end, so grams used ≈ drop × spool weight. */
  trays: Record<string, { start: number | null; end: number | null }>;
  doorOpenS: number;
  /** Electricity from the heater readings (worked out with the printer's model). */
  energy?: JobEnergy | null;
}
