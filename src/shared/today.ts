/**
 * Today (PARSEC-T-39.1), as the server plans it (src/domain/today.ts) and the page draws it: what needs someone now,
 * then the visits to the printers day by day.
 */

export interface PlanPlate {
  id: number;
  seq: number;
  projectId: number;
  slug: string;
  project: string;
  filamentCode: string;
  filament: string;
  hex: string;
  slots: { code: string; name: string; hex: string }[] | null;
  pieces: number;
  grams: number;
  hours: number;
  start: string;
  end: string;
  swap: boolean;
  materialChange: boolean;
  material: string;
  downloadedAt: string | null;
  /** The last one before a time away: the longest its project has. */
  away?: true;
}

/** One printer's part of a visit: clear the bed (when something's on it), load a spool (when it changes), start a plate. */
export interface PlanJob {
  printerId: number;
  printer: string;
  at: string;
  /** Something is on the bed to lift off first. */
  clear: boolean;
  plate: PlanPlate;
}

export interface PlanVisit {
  at: string;
  jobs: PlanJob[];
  /** Hands-on work, in minutes. */
  minutes: number;
  /** How long you stay for a short plate in the middle of it. */
  stay: number;
}

/** What happens without anyone: a printer finishing with nothing to start yet, a project done. */
export type PlanEvent =
  | { kind: "printer"; at: string; printerId: number; printer: string; project: string; seq: number; nextAt: string | null }
  | { kind: "project"; at: string; slug: string; project: string; daysEarly: number | null };

export interface PlanDay {
  /** YYYY-MM-DD where the person is. */
  date: string;
  /** Days from today: 0 is the rest of today. */
  away: number;
  visits: PlanVisit[];
  events: PlanEvent[];
  minutes: number;
  /** The longest stretch with nothing to do inside the hands-on hours, when it's 3 hours or more. */
  free: { from: string; to: string } | null;
}

export interface Trip {
  plateId: number;
  slug: string;
  project: string;
  seq: number;
  printer: string;
  from: string;
  to: string;
  /** The other printers' visit it joins. */
  with: string[];
  /** Days away: 0 today, 1 tomorrow. */
  away: number;
}

export interface TodayTask {
  /** What to snooze or move to the front by; the same until the job is done. */
  id: string;
  /**
   * ask: it stopped early, did the plate fail? · start: the printer is free and a plate is next · mark: a printer that
   * isn't watched should be done by now · check: a plate came off and nobody has said how it went · again: a finished
   * plate's file was printed once more and nobody has said what for.
   */
  kind: "ask" | "start" | "mark" | "check" | "again";
  printer: { id: number; ref: string; name: string; model: string; watched: boolean; connected: boolean };
  /** The plate that comes off the bed, or is asked about. */
  off: { id: number; seq: number; slug: string; project: string; pieces: number; filament: string | null; hex: string | null } | null;
  /** A finished print that isn't a plate, still on the bed: its name. */
  outside: string | null;
  /** For `again`: the run asked about, and how many of the plate's pieces are waiting to print again. */
  run: { jobId: number; reprint: number } | null;
  /** Finished plates from this printer nobody has checked, newest first. */
  checks: number[];
  /** What to start. */
  next: PlanPlate | null;
  /** Its file was taken: print it from Bambu Studio and this goes away. */
  taken: boolean;
}

/** GET /api/today. */
export interface Today {
  now: string;
  /** Where the hands-on hours are kept; days are cut there. */
  tz: string;
  /** Today's hands-on hours, minutes after midnight. */
  hands: [number, number][];
  /** The time away you're in, or the one that begins in the next days. */
  away: { from: string; to: string } | null;
  printers: number;
  printing: number;
  projects: number;
  todo: TodayTask[];
  /** The next visit after what's waiting now. */
  next: { at: string; jobs: PlanJob[] } | null;
  days: PlanDay[];
  /** Short on the shelf, soonest needed first. */
  buy: { code: string; name: string; hex: string; grams: number; by: string | null; projects: string[]; /** Enough of it is ordered. */ coming: boolean }[];
  trip: Trip | null;
  /** Plates put off to save a trip, to take back. */
  held: { id: number; seq: number; slug: string; project: string; printer: string; until: string }[];
}
