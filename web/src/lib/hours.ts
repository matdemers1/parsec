/* When someone's around (PARSEC-T-16.8, T-46.1): the week as windows in minutes after midnight, and how to say it. */

export type Window = [number, number];
export interface HandsOn {
  tz: string;
  /** Sunday first. */
  week: Window[][];
}

/** Monday first on a page; the server's week starts on Sunday. */
export const DAYS = [1, 2, 3, 4, 5, 6, 0] as const;
export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const deviceTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
export const tzName = (tz: string) => {
  try {
    return new Intl.DateTimeFormat(undefined, { timeZone: tz, timeZoneName: "longGeneric" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? tz;
  } catch {
    return tz;
  }
};
export const allZones = (mine: string) => [...new Set([mine, deviceTz(), ...(Intl.supportedValuesOf?.("timeZone") ?? [])])].sort();

/** 480 → "8 AM", 450 → "7:30 AM", 720 → "noon", 0 and 1440 → "midnight". */
export function timeOf(m: number) {
  if (m % 1440 === 0) return "midnight";
  if (m === 720) return "noon";
  return new Date(2000, 0, 1, 0, m).toLocaleTimeString(undefined, { hour: "numeric", minute: m % 60 ? "2-digit" : undefined });
}
export const windowOf = ([f, t]: Window) => (f === 0 && t === 1440 ? "All day" : `${timeOf(f)} to ${timeOf(t)}`);
export const dayText = (w: Window[]) => (w.length ? w.map(windowOf).join(", ") : "Away all day");

/** For a time field: minutes to "08:00" and back. "00:00" as an end is midnight at the end of the day. */
export const toField = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export const fromField = (s: string, end = false) => {
  const [h, m] = s.split(":").map(Number);
  const v = h * 60 + m;
  return end && v === 0 ? 1440 : v;
};

/** Sorted, with the ones that touch or overlap joined. */
export function tidy(w: Window[]): Window[] {
  const out: Window[] = [];
  for (const [f, t] of [...w].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && f <= last[1]) last[1] = Math.max(last[1], t);
    else out.push([f, t]);
  }
  return out;
}

export const hoursAWeek = (h: HandsOn) => h.week.flat().reduce((a, [f, t]) => a + t - f, 0) / 60;

/** The week in a line: what most days are, then the days that differ. */
export function weekText(h: HandsOn) {
  const by = new Map<string, number[]>();
  for (const d of DAYS) {
    const k = dayText(h.week[d]);
    by.set(k, [...(by.get(k) ?? []), d]);
  }
  const [most, ...rest] = [...by].sort((a, b) => b[1].length - a[1].length);
  if (!rest.length) return most[0] === "Away all day" ? "Any time" : `Every day, ${most[0].toLowerCase().replace(/\b(am|pm)\b/g, (x) => x.toUpperCase())}`;
  const short = (ds: number[]) => ds.map((d) => DAY_NAMES[d].slice(0, 3)).join(", ");
  return rest.length > 2 ? `Mostly ${most[0]}` : `Mostly ${most[0]}; ${rest.map(([k, ds]) => `${short(ds)} ${k === "Away all day" ? "away" : k}`).join("; ")}`;
}
