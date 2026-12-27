import type { Sql } from "../db/index.ts";
import type { Telemetry } from "../shared/telemetry.ts";
import type { LayoutItem } from "./planner.ts";
import type { PlateRow } from "./service.ts";
import { nozzleReach, twoNozzles, type Rect } from "./settings.ts";
import { familyPrefix, parseTelemetry } from "./telemetry.ts";
import { latestReports } from "./watcher.ts";

/**
 * Which nozzle a downloaded plate prints from, on a printer with two (H2D). Each AMS feeds one nozzle, and Bambu
 * Studio's own choice ("Auto For Flush") doesn't know which: it takes the left one, though the only AMS may be on the
 * right. Sending knows the trays picked (nozzleMapFor); a download goes by what the printer last reported.
 */

/**
 * The nozzle for each filament (its color, in slot order): 1 = left, 2 = right. The one every AMS feeds, or with an AMS
 * on each side, the one whose AMS has that color. Undefined (the slicer chooses) when that doesn't settle all of them.
 */
export function feedMap(t: Telemetry | null, colours: string[]): (1 | 2)[] | undefined {
  const units = t?.ams.units.filter((u) => u.nozzle) ?? [];
  if (!t || !units.length || !colours.length) return undefined;
  const same = (a: string | null | undefined, b: string) => a?.toLowerCase() === b.toLowerCase();
  const map = colours.map((colour) => {
    const having = units.filter((u) => u.trays.some((x) => !x.empty && same(x.colour, colour)));
    // On the external spool holder and in no AMS: it may feed either nozzle.
    if (!having.length && t.ams.external && !t.ams.external.empty && same(t.ams.external.colour, colour)) return null;
    const sides = new Set((having.length ? having : units).map((u) => u.nozzle));
    return sides.size === 1 ? (sides.has("left") ? (1 as const) : (2 as const)) : null;
  });
  return map.some((x) => x === null) ? undefined : (map as (1 | 2)[]);
}

/**
 * A one-filament plate's pieces where its nozzle reaches them: as they are when it already does, else all moved together
 * sideways, to the middle of its reach or only as far as they must. Null when neither works.
 */
export function aimLayout<L extends Pick<LayoutItem, "x" | "y" | "w" | "d">>(layout: L[], p: { model: string; bed: { x: number; y: number }; exclude?: Rect[] }, nozzles: (1 | 2)[] | undefined): L[] | null {
  if (nozzles?.length !== 1 || !layout.length) return layout;
  const [from, to] = nozzleReach(p, nozzles[0]);
  const x0 = Math.min(...layout.map((l) => l.x - l.w / 2));
  const x1 = Math.max(...layout.map((l) => l.x + l.w / 2));
  if (x0 >= from - 0.01 && x1 <= to + 0.01) return layout;
  if (x1 - x0 > to - from + 0.01) return null;
  const clear = (dx: number) =>
    !(p.exclude ?? []).some((e) => layout.some((l) => l.x + dx - l.w / 2 < e.x + e.w && l.x + dx + l.w / 2 > e.x && l.y - l.d / 2 < e.y + e.h && l.y + l.d / 2 > e.y));
  const dx = [(from + to) / 2 - (x0 + x1) / 2, x0 < from ? from - x0 : to - x1].find(clear);
  return dx === undefined ? null : layout.map((l) => ({ ...l, x: l.x + dx }));
}

/** The nozzle map to download a plate with, from its printer's last report. */
export async function downloadNozzles(sql: Sql, plate: Pick<PlateRow, "printer_id" | "filaments" | "filament_code" | "layout">): Promise<(1 | 2)[] | undefined> {
  const [p] = await sql<{ model: string; x: number; y: number; exclude: Rect[]; serial: string | null; report: Record<string, unknown> | null }[]>`
    select p.model, p.bed_x::float as x, p.bed_y::float as y, p.exclude, coalesce(l.serial, pc.serial, pr.serial) as serial, s.report
    from printers p left join printer_lan l on l.printer_id = p.id left join printer_cloud pc on pc.printer_id = p.id
      left join printer_relay pr on pr.printer_id = p.id left join printer_status s on s.printer_id = p.id
    where p.id = ${plate.printer_id}`;
  if (!p || !twoNozzles(p.model)) return undefined;
  const report = latestReports.get(plate.printer_id)?.report ?? p.report;
  if (!report) return undefined;
  const codes = plate.filaments?.length ? plate.filaments : [plate.filament_code];
  const hex = new Map((await sql<{ code: string; hex: string }[]>`select code, hex from filaments where code = any(${codes}::text[])`).map((f) => [f.code, f.hex]));
  const map = feedMap(parseTelemetry(report, familyPrefix(p.model, p.serial)), codes.map((c) => hex.get(c) ?? ""));
  // Better the other nozzle than a plate this one can't print.
  return aimLayout(plate.layout, { model: p.model, bed: p, exclude: p.exclude }, map) ? map : undefined;
}
