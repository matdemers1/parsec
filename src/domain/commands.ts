import { z } from "zod";
import type { Telemetry } from "../shared/telemetry.ts";

/**
 * Printer controls (PARSEC-T-17.4): what Parsec may send a printer with Developer Mode on, and when. Payloads follow
 * the community docs (OpenBambuAPI) and Home Assistant's Bambu integration: G-code lines for temperatures and fans on
 * every model, the printer's own print, light, AMS and camera-AI commands for the rest. Each command is checked
 * against what the printer last reported, so a jog can't reach a printer mid-print and a resume only goes to one
 * that's paused.
 */

export const Command = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("pause") }),
  z.object({ kind: z.literal("resume") }),
  // Stopping can't be undone on the printer: the request has to say it means it.
  z.object({ kind: z.literal("stop"), confirm: z.literal(true) }),
  z.object({ kind: z.literal("speed"), level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]) }),
  z.object({ kind: z.literal("light"), on: z.boolean() }),
  z.object({ kind: z.literal("temp"), heater: z.enum(["nozzle", "bed", "chamber"]), target: z.number().int().min(0).max(350) }),
  z.object({ kind: z.literal("fan"), fan: z.enum(["part", "aux", "chamber"]), percent: z.number().int().min(0).max(100) }),
  z.object({ kind: z.literal("home") }),
  z.object({ kind: z.literal("move"), axis: z.enum(["x", "y", "z"]), mm: z.number().min(-100).max(100).refine((v) => v !== 0) }),
  z.object({ kind: z.literal("load"), unit: z.number().int().min(0).max(255), slot: z.number().int().min(0).max(3) }),
  z.object({ kind: z.literal("unload") }),
  z.object({ kind: z.literal("detection"), module: z.enum(["spaghetti", "firstLayer", "buildPlate"]), on: z.boolean(), sensitivity: z.enum(["low", "medium", "high"]).optional() }),
  z.object({ kind: z.literal("clearError") }),
  // Camera recording: the printer keeps its camera feed on the SD card, which fills it and slows every send.
  z.object({ kind: z.literal("recording"), on: z.boolean() }),
]);
export type Command = z.infer<typeof Command>;

const H2 = new Set(["093", "094"]);
const ACTIVE = new Set(["RUNNING", "PAUSE", "PREPARE", "SLICING"]);
const LIMITS = (prefix: string) => ({ nozzle: H2.has(prefix) ? 350 : 300, bed: H2.has(prefix) ? 120 : 110, chamber: H2.has(prefix) ? 65 : 0 });
const SPEED = { 1: "Silent", 2: "Standard", 3: "Sport", 4: "Ludicrous" } as const;
const HEATER = { nozzle: "nozzle", bed: "bed", chamber: "chamber" } as const;
const FAN = { part: ["P1", "part cooling"], aux: ["P2", "aux"], chamber: ["P3", "chamber"] } as const;
const XCAM = { spaghetti: ["spaghetti_detector", "Spaghetti detection"], firstLayer: ["first_layer_inspector", "First layer inspection"], buildPlate: ["buildplate_marker_detector", "Build plate check"] } as const;

/** Why this command can't go to this printer right now, in words; null when it can. */
export function refusal(cmd: Command, t: Telemetry | null, prefix: string): string | null {
  if (!t) return "the printer hasn't reported yet";
  if (t.commandsSigned) return "the printer only takes signed commands: turn on Developer Mode on the printer (Settings → LAN Only → Developer Mode)";
  const state = t.state ?? "IDLE";
  const busy = ACTIVE.has(state);
  switch (cmd.kind) {
    case "pause":
      return state === "RUNNING" || state === "PREPARE" ? null : "it isn't printing";
    case "resume":
      return state === "PAUSE" ? null : "it isn't paused";
    case "stop":
      return busy ? null : "it isn't printing";
    case "speed":
      return busy ? null : "speed only applies while printing";
    case "temp": {
      const max = LIMITS(prefix)[cmd.heater];
      if (cmd.heater === "chamber" && max === 0) return "this printer has no chamber heater";
      return cmd.target > max ? `the ${HEATER[cmd.heater]} goes up to ${max}°` : null;
    }
    case "home":
    case "move":
      return busy ? "not while a print is on: the head is in use" : null;
    case "load":
    case "unload":
      // Swapping filament is what a run-out pause is for; mid-print otherwise, no.
      return state === "RUNNING" || state === "PREPARE" ? "not while it's printing: pause first" : null;
    case "clearError":
      return t.printError || t.hms.length ? null : "there's no error to clear";
    case "recording":
      return t.camera.recording === null ? "this printer doesn't say whether it records its camera" : null;
    default:
      return null;
  }
}

const gcode = (lines: string[]) => ({ print: { command: "gcode_line", param: lines.join("\n") + "\n" } });

/**
 * The MQTT payloads for a command (sequence_id is added when sending) and how it reads in the command log.
 * `report` is the printer's merged status report, for values a command repeats back (the job, a tray's temperature).
 */
export function buildCommand(cmd: Command, prefix: string, report: Record<string, unknown>): { label: string; payloads: Record<string, unknown>[] } {
  switch (cmd.kind) {
    case "pause":
    case "resume":
    case "stop":
      return { label: { pause: "Paused the print", resume: "Resumed the print", stop: "Stopped the print" }[cmd.kind], payloads: [{ print: { command: cmd.kind, param: "" } }] };
    case "speed":
      return { label: `Speed: ${SPEED[cmd.level]}`, payloads: [{ print: { command: "print_speed", param: String(cmd.level) } }] };
    case "light": {
      // H2 printers have a second chamber light; Bambu Studio switches both.
      const nodes = H2.has(prefix) ? ["chamber_light", "chamber_light2"] : ["chamber_light"];
      return {
        label: `Chamber light ${cmd.on ? "on" : "off"}`,
        payloads: nodes.map((node) => ({ system: { command: "ledctrl", led_node: node, led_mode: cmd.on ? "on" : "off", led_on_time: 500, led_off_time: 500, loop_times: 0, interval_time: 0 } })),
      };
    }
    case "temp": {
      const label = `Set the ${HEATER[cmd.heater]} to ${cmd.target}°`;
      if (cmd.heater === "nozzle") return { label, payloads: [gcode([`M104 S${cmd.target}`])] };
      if (cmd.heater === "bed") return { label, payloads: [gcode([`M140 S${cmd.target}`])] };
      // H2 chamber: above 40° the airduct switches to heating (M145 P1) before the heater is set; below, back to cooling.
      return { label, payloads: [gcode(cmd.target > 40 ? ["M145 P1", `M141 S${cmd.target}`] : [`M141 S${cmd.target}`, "M145 P0"])] };
    }
    case "fan": {
      const pct = Math.round(cmd.percent / 10) * 10;
      const [p, name] = FAN[cmd.fan];
      return { label: `Set the ${name} fan to ${pct}%`, payloads: [gcode([`M106 ${p} S${Math.ceil((255 * pct) / 100)}`])] };
    }
    case "home":
      return { label: "Homed the axes", payloads: [gcode(["G28"])] };
    case "move": {
      const feed = cmd.axis === "z" ? 900 : 3000;
      return {
        label: `Moved ${cmd.axis.toUpperCase()} ${cmd.mm > 0 ? "+" : ""}${cmd.mm} mm`,
        payloads: [gcode(["M211 S", "M211 X1 Y1 Z1", "M1002 push_ref_mode", "G91", `G1 ${cmd.axis.toUpperCase()}${cmd.mm.toFixed(1)} F${feed}`, "M1002 pop_ref_mode", "M211 R"])],
      };
    }
    case "load": {
      const tray = trayIn(report, cmd.unit, cmd.slot);
      const tar = Number(tray?.nozzle_temp_max) || 220;
      return {
        label: `Loading AMS ${cmd.unit + 1} slot ${cmd.slot + 1}${tray?.tray_type ? ` (${tray.tray_type})` : ""}`,
        payloads: [{ print: { command: "ams_change_filament", ams_id: cmd.unit, slot_id: cmd.slot, target: cmd.unit >= 128 ? cmd.unit : cmd.unit * 4 + cmd.slot, curr_temp: nozzleNow(report), tar_temp: tar } }],
      };
    }
    case "unload":
      return { label: "Unloading the filament", payloads: [{ print: { command: "ams_change_filament", ams_id: 255, slot_id: 255, target: 255, curr_temp: nozzleNow(report), tar_temp: nozzleNow(report) } }] };
    case "detection": {
      const [module, name] = XCAM[cmd.module];
      return {
        label: `${name} ${cmd.on ? "on" : "off"}${cmd.sensitivity ? `, ${cmd.sensitivity} sensitivity` : ""}`,
        payloads: [{ xcam: { command: "xcam_control_set", module_name: module, control: cmd.on, enable: cmd.on, print_halt: true, ...(cmd.sensitivity ? { halt_print_sensitivity: cmd.sensitivity } : {}) } }],
      };
    }
    case "recording":
      return { label: `Camera recording ${cmd.on ? "on" : "off"}`, payloads: [{ camera: { command: "ipcam_record_set", control: cmd.on ? "enable" : "disable" } }] };
    case "clearError":
      return { label: "Cleared the printer's error", payloads: [{ print: { command: "clean_print_error", subtask_id: String(report.subtask_id ?? ""), print_error: Number(report.print_error ?? 0) } }] };
  }
}

const trayIn = (report: Record<string, unknown>, unit: number, slot: number) => {
  const units = ((report.ams as { ams?: { id?: string; tray?: Record<string, unknown>[] }[] } | undefined)?.ams ?? []).find((u) => Number(u.id) === unit);
  return units?.tray?.find((t) => Number(t.id) === slot);
};
const nozzleNow = (report: Record<string, unknown>) => Math.round(Number(report.nozzle_temper) || 0);
