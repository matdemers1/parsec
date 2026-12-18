/**
 * What a watched printer is doing right now, parsed from its own status report (PARSEC-T-17.2). The same shape for
 * an X1C and an H2S: the H2 series packs some values differently, and the server unpacks them before sending this.
 * Anything the printer didn't report is null.
 */

export interface Temp {
  current: number;
  /** null when the printer has no heater for it (the X1C chamber) or didn't say. */
  target: number | null;
}

export interface AmsTray {
  /** 0-3 within its unit. */
  slot: number;
  empty: boolean;
  /** e.g. "PLA", "PETG-HF". */
  type: string | null;
  /** e.g. "PLA Basic"; null for a spool without a Bambu tag. */
  brand: string | null;
  /** "#RRGGBB" */
  colour: string | null;
  /** Percent left, from the spool's tag; null when the printer can't tell (a spool without a tag). */
  remain: number | null;
  /** The spool's filament when full, in grams, from its tag (1000 on a Bambu 1 kg spool); null when it doesn't say. */
  weight: number | null;
  active: boolean;
}

export interface AmsUnit {
  id: number;
  /** "AMS", "AMS 2 Pro", "AMS HT", from the firmware list when known. */
  name: string;
  /** The AMS's own 1-5 humidity level. */
  humidityLevel: number | null;
  /** Relative humidity in percent (AMS 2 Pro and HT report it). */
  humidity: number | null;
  temp: number | null;
  /**
   * On a two-nozzle printer (H2D), the nozzle this AMS feeds; null on a one-nozzle printer or when it doesn't say
   * (PARSEC-T-22.6). From the unit's `info` bits 8-11: 0 the right (main) nozzle, 1 the left.
   */
  nozzle?: "left" | "right" | null;
  trays: AmsTray[];
}

export interface PrinterIssue {
  /** "0700_2300_0003_0001" for HMS, "0700_8006" for a print error. */
  code: string;
  severity: "fatal" | "serious" | "common" | "info";
  /** Bambu's own wording, when the code is in its list. */
  text: string | null;
  url: string | null;
}

export interface Telemetry {
  /** gcode_state: IDLE, PREPARE, RUNNING, PAUSE, FINISH, FAILED, SLICING, INIT. */
  state: string | null;
  /** What it's doing within the job, in words ("Heating the bed", "Paused: filament ran out"). */
  stage: { code: number; label: string; attention: boolean } | null;
  job: {
    name: string | null;
    percent: number | null;
    remainingMin: number | null;
    layer: number | null;
    layers: number | null;
    startedAt: string | null;
  };
  temps: { nozzle: Temp | null; bed: Temp | null; chamber: Temp | null };
  /** Percent. */
  fans: { part: number | null; aux: number | null; chamber: number | null; heatbreak: number | null };
  speed: { level: number; name: string; percent: number | null } | null;
  lights: { chamber: boolean | null; work: "on" | "off" | "flashing" | null };
  doorOpen: boolean | null;
  wifiDbm: number | null;
  /** Its size and what it's made of (PARSEC-T-22.3), as the printer reports them. */
  nozzle: { diameter: number | null; label: string | null; material?: "stainless_steel" | "hardened_steel" | "tungsten_carbide" | null };
  ams: { units: AmsUnit[]; external: AmsTray | null; active: { unit: number; slot: number } | "external" | null };
  /** Printer errors right now (HMS). */
  hms: PrinterIssue[];
  /** The print's own error, when it stopped for one. */
  printError: PrinterIssue | null;
  /** `recording`: the printer saves its camera feed to the SD card all the time (fills it; X1 and others). */
  camera: { liveview: boolean | null; timelapse: boolean | null; recording: boolean | null };
  detection: { spaghetti: boolean | null; firstLayer: boolean | null; buildPlate: boolean | null; pausesPrint: boolean | null; sensitivity: string | null };
  firmware: string | null;
  /** The printer wants signed commands, so Parsec can't control it (Developer Mode is off). null: it didn't say. */
  commandsSigned: boolean | null;
  /**
   * The printer's storage card, which a print sent over the network is written to before it starts: ok, none (no card
   * in it), abnormal (the printer can't use it) or readonly. null: it didn't say.
   */
  storage: "ok" | "none" | "abnormal" | "readonly" | null;
}

export interface PrinterLive {
  id: number;
  code: string;
  name: string;
  model: string;
  /** Watched over the LAN or through Bambu's cloud (PARSEC-T-21.4). */
  watched: boolean;
  /** How: controls, sends, the camera and the card need "lan". */
  connection: "none" | "lan" | "cloud" | "relay";
  connected: boolean;
  /** Why it isn't connected, in words. */
  error: string | null;
  /** When the printer last reported. */
  updatedAt: string | null;
  telemetry: Telemetry | null;
  /** Yours ('owner'), or shared with you at this level (PARSEC-P-19). */
  access: "owner" | "control" | "use" | "watch";
  /** Whose printer it is. */
  owner: string;
}
