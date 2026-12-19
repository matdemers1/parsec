import HMS_TEXT from "./hms-text.json" with { type: "json" };
import { edition } from "../edition.ts";
import type { AmsTray, AmsUnit, PrinterIssue, Telemetry, Temp } from "../shared/telemetry.ts";

/**
 * A Bambu printer's status report, parsed (PARSEC-T-17.2). Printers send one full report when asked ("pushall") and
 * partial updates after it, so the watcher keeps a merged report (mergeReport) and this reads whatever it holds.
 * Field layouts are from the community docs (OpenBambuAPI), Home Assistant's Bambu integration and Bambu Studio's
 * device code; the H2 series adds a `device` object with packed values, which wins where both are present.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Fold a partial report into the one kept. Objects merge key by key; lists of things with an `id` (AMS units, trays,
 * extruders, fan parts) merge item by item, since printers send just the item that changed; other lists replace.
 */
export function mergeReport(prev: Obj, next: Obj): Obj {
  const out: Obj = { ...prev };
  for (const [k, v] of Object.entries(next)) {
    if (v === undefined || v === null) continue;
    const old = out[k];
    if (isObj(v) && isObj(old)) out[k] = mergeReport(old, v);
    else if (Array.isArray(v) && Array.isArray(old) && v.every((x) => isObj(x) && "id" in x) && old.every((x) => isObj(x) && "id" in x)) {
      const merged = (old as Obj[]).map((o) => {
        const n = (v as Obj[]).find((x) => String(x.id) === String(o.id));
        return n ? mergeReport(o, n) : o;
      });
      for (const n of v as Obj[]) if (!merged.some((o) => String(o.id) === String(n.id))) merged.push(n);
      out[k] = merged;
    } else out[k] = v;
  }
  return out;
}

const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
};
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);
const get = (o: unknown, ...path: (string | number)[]): unknown => path.reduce<unknown>((a, k) => (isObj(a) || Array.isArray(a) ? (a as Obj)[k as string] : undefined), o);

/** H2 packs a heater's reading and its target into one number: current in the low 16 bits, target in the high. */
export const unpackTemp = (v: unknown): Temp | null => {
  const n = num(v);
  return n === null ? null : { current: n & 0xffff, target: (n >>> 16) & 0xffff };
};

/** Serial number prefix → printer family, for error texts. A printer's serial starts with it. */
const PREFIX_BY_MODEL: Record<string, string> = { x1: "00M", x1c: "00M", x1e: "03W", p1p: "01S", p1s: "01P", p2s: "22E", a1: "039", "a1-mini": "030", h2s: "093", h2d: "094", "h2d-pro": "094" };
export const familyPrefix = (model: string, serial?: string | null) => (serial && /^[0-9A-Z]{3}/.test(serial) ? serial.slice(0, 3) : (PREFIX_BY_MODEL[model] ?? "00M"));

const TEXT = HMS_TEXT as { common: { hms: Record<string, string>; error: Record<string, string> }; models: Record<string, { hms: Record<string, string>; error: Record<string, string> }> };
// Bambu's own error texts are shown by a self-hosted install only; hosted Parsec shows the code and a link to Bambu's
// wiki (PARSEC-T-24.2).
const lookup = (kind: "hms" | "error", prefix: string, key: string) => (edition() === "self" ? (TEXT.models[prefix]?.[kind][key] ?? TEXT.common[kind][key] ?? null) : null);
const wikiFamily = (prefix: string) => ({ "00M": "x1", "03W": "x1", "01S": "p1", "01P": "p1", "039": "a1", "030": "a1-mini" })[prefix];
const hex4 = (n: number) => (n >>> 0).toString(16).toUpperCase().padStart(4, "0").slice(-4);
const SEVERITY = { 1: "fatal", 2: "serious", 3: "common", 4: "info" } as const;

/** An HMS entry as "AAAA_BBBB_CCCC_DDDD" with its severity, Bambu's text and a wiki link. */
export function hmsIssue(attr: number, code: number, prefix: string): PrinterIssue {
  const parts = [hex4(attr >>> 16), hex4(attr & 0xffff), hex4(code >>> 16), hex4(code & 0xffff)];
  const fam = wikiFamily(prefix);
  return {
    code: parts.join("_"),
    severity: SEVERITY[(code >>> 16) as 1 | 2 | 3 | 4] ?? "common",
    text: lookup("hms", prefix, parts.join("")),
    url: fam ? `https://wiki.bambulab.com/en/${fam}/troubleshooting/hmscode/${parts.join("_")}` : "https://wiki.bambulab.com/en/hms/home",
  };
}

/** A print_error number as "AAAA_BBBB" (117473286 → 0700_8006); 0 is no error. */
export function printErrorIssue(n: number, prefix: string): PrinterIssue | null {
  if (!n) return null;
  const h = (n >>> 0).toString(16).toUpperCase().padStart(8, "0");
  return { code: `${h.slice(0, 4)}_${h.slice(4)}`, severity: "serious", text: lookup("error", prefix, h), url: edition() === "self" ? null : "https://wiki.bambulab.com/en/hms/home" };
}

/** What `stg_cur` means. `attention` marks the stages that wait on a person. */
const STAGES: Record<number, [string, boolean?]> = {
  0: ["Printing"], 1: ["Levelling the bed"], 2: ["Heating the bed"], 3: ["Calibrating vibration"], 4: ["Changing filament"],
  5: ["Paused (M400)", true], 6: ["Paused: filament ran out", true], 7: ["Heating the nozzle"], 8: ["Calibrating extrusion"],
  9: ["Scanning the bed"], 10: ["Inspecting the first layer"], 11: ["Identifying the build plate"], 12: ["Calibrating the lidar"],
  13: ["Homing"], 14: ["Cleaning the nozzle"], 15: ["Checking the nozzle temperature"], 16: ["Paused by you", true],
  17: ["Paused: the front cover fell off", true], 18: ["Calibrating the lidar"], 19: ["Calibrating flow"],
  20: ["Paused: nozzle temperature fault", true], 21: ["Paused: bed temperature fault", true], 22: ["Unloading filament"],
  23: ["Paused: skipped steps", true], 24: ["Loading filament"], 25: ["Calibrating motor noise"], 26: ["Paused: AMS lost", true],
  27: ["Paused: hotend fan too slow", true], 28: ["Paused: chamber temperature fault", true], 29: ["Cooling the chamber"],
  30: ["Paused by the G-code", true], 31: ["Motor noise check"], 32: ["Paused: filament around the nozzle", true],
  33: ["Paused: cutter fault", true], 34: ["Paused: first layer problem", true], 35: ["Paused: nozzle clogged", true],
  39: ["Calibrating the nozzle offset"], 49: ["Heating the chamber"], 54: ["Waiting for the bed to heat"], 64: ["Preparing the hotend"], 77: ["Preparing the AMS"],
};
const H2_FAMILIES = new Set(["093", "094"]);
const SPEEDS: Record<number, string> = { 1: "Silent", 2: "Standard", 3: "Sport", 4: "Ludicrous" };

/** Legacy fan speeds are "0".."15"; Bambu's apps show them in steps of 10%. */
const fan15 = (v: unknown) => {
  const n = num(v);
  return n === null ? null : Math.min(100, Math.ceil(((n / 15) * 100) / 10) * 10);
};

const colour = (v: unknown) => {
  const s = str(v);
  return s && /^[0-9A-Fa-f]{6,8}$/.test(s) ? `#${s.slice(0, 6).toUpperCase()}` : null;
};

function tray(t: Obj, slot: number, active: boolean, present?: boolean): AmsTray {
  const type = str(t.tray_type);
  const c = colour(t.tray_color);
  const remain = num(t.remain);
  const weight = num(t.tray_weight);
  return {
    slot,
    // The AMS says which slots hold a spool (tray_exist_bits); without that, an empty slot reports only blanks. A spool
    // without a tag, never set up in the slicer, is present with no type or colour.
    empty: present !== undefined ? !present : !type && (!c || c === "#000000"),
    type,
    brand: str(t.tray_sub_brands),
    colour: c,
    remain: remain !== null && remain >= 0 ? remain : null,
    weight: weight !== null && weight > 0 ? weight : null,
    active,
  };
}

const nozzleLabel = (diameter: number | null, type: string | null) => {
  if (!type && diameter === null) return null;
  let kind = type?.replace(/_/g, " ") ?? null;
  // Type codes (H2, and X1 on current firmware): the second letter is the flow (H or E high flow, U TPU high flow,
  // anything else standard), the last two digits the material.
  const m = type && /^[A-Z]([A-Z])(\d\d)$/.exec(type);
  if (m) {
    const mat = { "00": "stainless steel", "01": "hardened steel", "05": "tungsten carbide" }[m[2]] ?? "nozzle";
    kind = `${m[1] === "U" ? "TPU high-flow " : m[1] === "H" || m[1] === "E" ? "high-flow " : ""}${mat}`;
  }
  return [diameter !== null ? `${diameter} mm` : null, kind].filter(Boolean).join(" ");
};

/** What the nozzle is made of, as Parsec stores it (PARSEC-T-22.3); null when the printer doesn't say. */
export function nozzleMaterial(type: string | null): "stainless_steel" | "hardened_steel" | "tungsten_carbide" | null {
  if (type === "stainless_steel" || type === "hardened_steel" || type === "tungsten_carbide") return type;
  const m = type && /^[A-Z][A-Z](\d\d)$/.exec(type);
  return m ? (({ "00": "stainless_steel", "01": "hardened_steel", "05": "tungsten_carbide" }) as const)[m[1] as "00"] ?? null : null;
}

/** The job's name. H2 firmware sends some as "name_name"; show it once. */
export function jobName(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  const half = (s.length - 1) / 2;
  return Number.isInteger(half) && s[half] === "_" && s.slice(0, half) === s.slice(half + 1) ? s.slice(0, half) : s;
}

/** Read a merged report. `prefix` picks the printer family's error texts (familyPrefix). */
export function parseTelemetry(report: Obj, prefix: string): Telemetry {
  const p = report;
  const dev = isObj(p.device) ? p.device : null;
  const state = str(p.gcode_state);

  // Stage: stale once a job has ended, and 0 means idle on a freshly booted printer.
  const stg = num(p.stg_cur);
  const ended = !state || ["IDLE", "FINISH", "FAILED"].includes(state);
  const stageCode = stg === null || stg < 0 || stg === 255 || ended || (stg === 0 && p.print_type === "idle") ? null : stg;
  const stageDef = stageCode !== null ? STAGES[stageCode] : undefined;

  // Temperatures: the H2 `device` object first, the flat fields otherwise.
  const extruders = (get(dev, "extruder", "info") as Obj[] | undefined) ?? [];
  const activeExtruder = ((num(get(dev, "extruder", "state")) ?? 0) >> 4) & 0xf;
  const ext = extruders.find((e) => num(e.id) === activeExtruder) ?? extruders[0];
  const flatTemp = (cur: unknown, tgt: unknown): Temp | null => (num(cur) === null ? null : { current: Math.round(num(cur)!), target: num(tgt) === null ? null : Math.round(num(tgt)!) });
  const nozzle = (ext && unpackTemp(ext.temp)) ?? flatTemp(p.nozzle_temper, p.nozzle_target_temper);
  const bed = unpackTemp(get(dev, "bed", "info", "temp")) ?? flatTemp(p.bed_temper, p.bed_target_temper);
  const ctc = unpackTemp(get(dev, "ctc", "info", "temp")) ?? flatTemp(p.chamber_temper, null);
  // Only the H2 series heats its chamber; elsewhere a target of 0 means there's no heater, not that it's off.
  const chamber = ctc && !H2_FAMILIES.has(prefix) && !ctc.target ? { current: ctc.current, target: null } : ctc;

  // Fans: H2 lists them as airduct parts (fan id in bits 4-11, percent in the low byte of state).
  const parts = (get(dev, "airduct", "parts") as Obj[] | undefined) ?? [];
  const ductFan = (id: number) => {
    const part = parts.find((x) => ((num(x.id) ?? 0) & 0xf) === 0 && (((num(x.id) ?? 0) >> 4) & 0xff) === id);
    return part ? (num(part.state) ?? 0) & 0xff : null;
  };
  const fans = {
    part: ductFan(1) ?? fan15(p.cooling_fan_speed),
    aux: ductFan(2) ?? fan15(p.big_fan1_speed),
    chamber: ductFan(3) ?? fan15(p.big_fan2_speed),
    heatbreak: fan15(p.heatbreak_fan_speed),
  };

  const lvl = num(p.spd_lvl);
  const lights = (Array.isArray(p.lights_report) ? p.lights_report : []) as Obj[];
  const light = (node: string) => str(lights.find((l) => l.node === node)?.mode);
  const chamberLight = light("chamber_light");
  const workLight = light("work_light");

  // Door: X1-series in home_flag; H2 in the `stat` hex string. Other printers don't say.
  // (X1 firmware now sends `stat` too, but its door bit there doesn't match the door; home_flag does.)
  let doorOpen: boolean | null = null;
  const statHex = str(p.stat);
  if ((prefix === "00M" || prefix === "03W") && num(p.home_flag) !== null) doorOpen = ((num(p.home_flag)! | 0) & 0x00800000) !== 0;
  else if (statHex && /^[0-9A-Fa-f]+$/.test(statHex)) doorOpen = (Number.parseInt(statHex.slice(-8), 16) & 0x00800000) !== 0;

  const wifi = str(p.wifi_signal);
  const nozzleInfo = (get(dev, "nozzle", "info") as Obj[] | undefined)?.[0];
  const diameter = num(nozzleInfo?.diameter) ?? num(p.nozzle_diameter);
  const ntype = str(nozzleInfo?.type) ?? str(p.nozzle_type);

  // AMS: the active tray is ams*4 + tray; 254 is the external spool, 255 none.
  const amsRoot = isObj(p.ams) ? p.ams : {};
  const trayNow = num(amsRoot.tray_now);
  const existHex = str(amsRoot.tray_exist_bits);
  const exist = existHex && /^[0-9A-Fa-f]+$/.test(existHex) ? BigInt(`0x${existHex}`) : null;
  const modules = (Array.isArray(p._modules) ? p._modules : []) as Obj[];
  const units: AmsUnit[] = ((Array.isArray(amsRoot.ams) ? amsRoot.ams : []) as Obj[]).map((u) => {
    const id = num(u.id) ?? 0;
    const mod = modules.find((m) => typeof m.name === "string" && /^(ams|n3f|n3s|ams_f1)\//.test(m.name) && m.name.endsWith(`/${id}`));
    const product = str(mod?.product_name)?.replace(/\s*\(\d+\)$/, "") ?? null;
    // Bambu Studio's DevFilaSystemParser::ParseAmsInfo: extruder id in bits 8-11 of the hex `info`; 0xE is "either".
    const info = str(u.info);
    const side = extruders.length > 1 && info && /^[0-9A-Fa-f]+$/.test(info) ? (Number.parseInt(info, 16) >> 8) & 0xf : null;
    return {
      id,
      name: product ?? (id >= 128 ? "AMS HT" : "AMS"),
      nozzle: side === 0 ? "right" : side === 1 ? "left" : null,
      humidityLevel: num(u.humidity),
      humidity: num(u.humidity_raw),
      temp: num(u.temp),
      trays: ((Array.isArray(u.tray) ? u.tray : []) as Obj[]).map((t) => {
        const slot = num(t.id) ?? 0;
        const present = exist !== null && id < 128 ? ((exist >> BigInt(id * 4 + slot)) & 1n) === 1n : undefined;
        const tr = tray(t, slot, trayNow !== null && trayNow < 254 && (id >= 128 ? trayNow === id : Math.floor(trayNow / 4) === id && trayNow % 4 === slot), present);
        return tr.empty ? { ...tr, colour: null, remain: null, weight: null } : tr;
      }),
    };
  });
  const extRaw = isObj(p.vt_tray) ? p.vt_tray : Array.isArray(p.vir_slot) && isObj(p.vir_slot[0]) ? (p.vir_slot[0] as Obj) : null;
  const external = extRaw ? tray(extRaw, 0, trayNow === 254) : null;
  const active = trayNow === null || trayNow === 255 ? null : trayNow === 254 ? "external" : trayNow >= 128 ? { unit: trayNow, slot: 0 } : { unit: Math.floor(trayNow / 4), slot: trayNow % 4 };

  const hms = ((Array.isArray(p.hms) ? p.hms : []) as Obj[])
    .map((h) => hmsIssue(num(h.attr) ?? 0, num(h.code) ?? 0, prefix))
    // "Inspecting the first layer" is reported as an HMS entry; it isn't a problem.
    .filter((h) => h.code !== "0C00_0300_0003_000B");

  const rtsp = str(get(p, "ipcam", "rtsp_url"));
  const tl = str(get(p, "ipcam", "timelapse"));
  const rec = str(get(p, "ipcam", "ipcam_record"));
  const x = isObj(p.xcam) ? p.xcam : {};
  const bool = (v: unknown) => (typeof v === "boolean" ? v : null);
  const ota = modules.find((m) => m.name === "ota");
  const start = num(p.gcode_start_time);

  return {
    state,
    stage: stageCode === null ? null : { code: stageCode, label: stageDef?.[0] ?? `Stage ${stageCode}`, attention: stageDef?.[1] ?? false },
    job: {
      name: jobName(p.subtask_name),
      percent: num(p.mc_percent),
      remainingMin: num(p.mc_remaining_time),
      layer: num(p.layer_num),
      layers: num(p.total_layer_num),
      startedAt: start && start > 1_000_000_000 ? new Date(start * 1000).toISOString() : null,
    },
    temps: { nozzle, bed, chamber },
    fans,
    speed: lvl === null ? null : { level: lvl, name: SPEEDS[lvl] ?? `Level ${lvl}`, percent: num(p.spd_mag) },
    lights: { chamber: chamberLight === null ? null : chamberLight !== "off", work: workLight === "on" || workLight === "off" || workLight === "flashing" ? workLight : null },
    doorOpen,
    wifiDbm: wifi ? num(wifi.replace(/dBm$/i, "")) : null,
    nozzle: { diameter, label: nozzleLabel(diameter, ntype), material: nozzleMaterial(ntype) },
    ams: { units, external, active },
    hms,
    printError: printErrorIssue(num(p.print_error) ?? 0, prefix),
    camera: { liveview: rtsp === null ? null : rtsp !== "disable", timelapse: tl === null ? null : tl === "enable", recording: rec === null ? null : rec === "enable" },
    detection: { spaghetti: bool(x.spaghetti_detector), firstLayer: bool(x.first_layer_inspector), buildPlate: bool(x.buildplate_marker_detector), pausesPrint: bool(x.print_halt), sensitivity: str(x.halt_print_sensitivity) },
    firmware: str(ota?.sw_ver),
    // `fun` is a hex bit field of what the firmware does; 0x20000000 means MQTT commands must be signed, which is how
    // a printer behaves without Developer Mode (Bambu Studio's DeviceManager reads it the same way).
    commandsSigned: str(p.fun) && /^[0-9A-Fa-f]+$/.test(str(p.fun)!) ? (BigInt(`0x${str(p.fun)}`) & 0x20000000n) !== 0n : null,
    storage: storageState(p),
  };
}

/**
 * The storage card, as Bambu Studio's DeviceManager reads it: bits 8-9 of home_flag (0 none, 1 fine, 2 abnormal,
 * 3 read-only), else the plain `sdcard` flag. An H2S with no card says 0 and `sdcard: false`, and its FTP root is empty.
 */
export function storageState(p: Record<string, unknown>): Telemetry["storage"] {
  const flag = typeof p.home_flag === "number" ? p.home_flag : null;
  if (flag !== null) return (["none", "ok", "abnormal", "readonly"] as const)[((flag >>> 0) >>> 8) & 3];
  return typeof p.sdcard === "boolean" ? (p.sdcard ? "ok" : "none") : null;
}
