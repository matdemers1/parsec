import { noteFailedRequest } from "./diag.ts";
import { BRAND } from "./brand.ts";

/**
 * A call Parsec answered with an error. When the failure was Parsec's (5xx) or the server couldn't be reached, the
 * message ends with the request's Problem ID, which matches the server's logs and Admin → Reports (PARSEC-T-21.2).
 */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public requestId?: string,
  ) {
    super(status >= 500 || status === 0 ? `${message}${requestId ? ` (Problem ID ${requestId})` : ""}` : message);
  }
}

export async function api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      credentials: "same-origin",
      headers: { ...(init?.json !== undefined ? { "Content-Type": "application/json" } : {}), ...init?.headers },
      body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
    });
  } catch (e) {
    // Offline, or the server is restarting: no request id, but still worth keeping for a report.
    if ((e as Error).name === "AbortError") throw e;
    noteFailedRequest({ method, path, status: 0, error: (e as Error).message });
    throw new ApiError(0, `couldn't reach ${BRAND.name}; check your connection and try again`);
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  // Long work on hosted (PARSEC-T-25.3): the server answers 202 with a job after 90 s; its answer comes from polling.
  if (res.status === 202 && (body as { pending?: boolean; poll?: string }).pending && (body as { poll?: string }).poll) {
    await new Promise((r) => setTimeout(r, 2000));
    return api<T>((body as { poll: string }).poll, { signal: init?.signal });
  }
  if (!res.ok) {
    const requestId = (body as { requestId?: string }).requestId ?? res.headers.get("x-request-id") ?? undefined;
    // HTTP/2 has no status text, and a page from Cloudflare isn't JSON: never let the message be blank.
    const error = (body as { error?: string }).error || res.statusText || `${BRAND.name}'s server answered ${res.status}${requestId ? ` (request ${requestId})` : ""}; try again in a minute`;
    noteFailedRequest({ method, path, status: res.status, requestId, error });
    throw new ApiError(res.status, error, requestId);
  }
  return body as T;
}

export type Preset = "strength" | "standard";
export type Role = "owner" | "edit" | "view";

export interface Bed {
  x: number;
  y: number;
  z: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PrinterProfile {
  id: number;
  code: string;
  name: string;
  model: string;
  bed: Bed;
  exclude: Rect[];
  nozzle: number;
  /** What the nozzle is made of (PARSEC-T-22.3); null if nobody said. */
  nozzleType?: NozzleType | null;
  /** Paused for this project (PARSEC-T-13.2). */
  paused?: boolean;
  /** The filament it sticks to for this project until it's finished; null for none. */
  focus?: string | null;
}

export type NozzleType = "stainless_steel" | "hardened_steel" | "tungsten_carbide";
export const NOZZLE_TYPES: { id: NozzleType; name: string }[] = [
  { id: "stainless_steel", name: "Stainless steel" },
  { id: "hardened_steel", name: "Hardened steel" },
  { id: "tungsten_carbide", name: "Tungsten carbide" },
];

/** What a project prints in (PARSEC-T-13.1): 'pla-basic', 'petg-hf' or any line of the catalogue (PARSEC-T-22.2). */
export type Material = string;
export const MATERIALS: { id: Material; name: string; note: string }[] = [
  { id: "pla-basic", name: "PLA Basic", note: "Bambu PLA Basic" },
  { id: "petg-hf", name: "PETG HF", note: "Bambu PETG HF: heat-tolerant, Textured PEI plate" },
];

export interface ProjectInfo {
  id: number;
  slug: string;
  name: string;
  kind: "falcon" | "generic";
  public: boolean;
  material: Material;
  /** 'PLA Basic' or 'PETG HF'. */
  materialName: string;
  role: Role | null;
  isDefault: boolean;
  printers: PrinterProfile[];
  /** Model libraries the project uses; its members can browse them (P-10). */
  libraries: { slug: string; name: string }[];
  /** Portfolio fields (PARSEC-T-16.3). */
  dueDate: string | null;
  archivedAt: string | null;
  /** Still in the guided New project flow (PARSEC-T-6.7). */
  setup: boolean;
  /** Who's making it, when they chose to show it on the public page. */
  by: string | null;
}

export interface ProjectListItem {
  id: number;
  slug: string;
  name: string;
  kind: string;
  public: boolean;
  material: Material;
  role: Role | null;
  parts: number;
  pieces: number;
  /** Model libraries it uses (members only). */
  libraries: string[];
  dueDate: string | null;
  rank: number;
  archivedAt: string | null;
}

export interface Filament {
  code: string;
  name: string;
  hex: string;
}

export interface Plate {
  id: number;
  printerId: number;
  /** The printer's code, e.g. 'x1c'. */
  printer: string;
  printerName: string;
  seq: number;
  status: "queued" | "printing" | "done";
  preset: Preset;
  filament: Filament;
  /** A multi-colour plate's filaments in slot order, with grams when known (PARSEC-T-22.5); null for one colour. */
  filaments?: (Filament & { grams: number | null })[] | null;
  legoColours: string[];
  grams: number;
  hours: number;
  minPage: number;
  /** Generic projects: the step its first piece is for. */
  step?: { name: string; section: string } | null;
  pieces: number;
  failCount: number;
  startedAt: string | null;
  doneAt: string | null;
  /**
   * How a done plate went (print check-in): "pending" while nobody has said (and the project asks), else the answer.
   * Null on a plate that isn't done. Plate page and Queues' recently done only.
   */
  checkIn?: "pending" | "good" | "some" | null;
  /** `name`: what the part is called; `reprint`: pieces being printed again; `supports`: printed with Bambu's tree supports (plate page only). */
  items: { elem: string; name?: string; count: number; reprint?: number; supports?: boolean }[];
  layout?: { elem: string; x: number; y: number; w: number; d: number; h: number; rot: number; down: string }[];
  bed?: Bed;
  exclude?: Rect[];
  /** A multi-colour plate's prime tower corner, kept free of pieces (PARSEC-T-22.6); it's in `exclude` too. */
  tower?: Rect | null;
  /** The stretches of the bed, x from-to in mm, one of which must hold every piece: on two nozzles, less than all of it. */
  reach?: [number, number][];
  /** Kept as is through re-plans (P-8). */
  pinned: boolean;
  editedAt: string | null;
  /** When its 3MF was last taken, and until when it's put off (PARSEC-P-39). */
  downloadedAt?: string | null;
  holdUntil?: string | null;
  /** The pieces that failed, as places in `layout`, and what went wrong. */
  failedAt?: number[] | null;
  failReason?: FailReason | null;
  /** Plate page only: each piece's outline at 1:1, keyed `elem|down`, and how to judge a layout. */
  footprints?: Record<string, [number, number][][]>;
  scale?: number;
  spacing?: number;
  minGap?: number;
}

/** A finished plate nobody has checked yet (print check-in), from any project you edit. */
/** A drop-off link of any project you own (PARSEC-T-45.3). */
export interface DropOffLink {
  id: number;
  name: string;
  url: string;
  slug: string;
  project: string;
  projectId: number;
  createdAt: string;
  lastUsedAt: string | null;
  sends: number;
  /** Sent files nobody has looked at yet. */
  waiting: number;
  bytes: number;
  maxBytes: number;
  /** When it stops taking files by itself; null: not until it's turned off. */
  endsAt: string | null;
  revokedAt: string | null;
  /** What came through it, and how much of that has printed. */
  pieces: number;
  printed: number;
}
/** Whether a link still takes files. */
export const takes = (l: Pick<DropOffLink, "endsAt" | "revokedAt">) => !l.revokedAt && (!l.endsAt || Date.parse(l.endsAt) > Date.now());

export type FailReason = "lifted" | "stringy" | "snapped" | "supports" | "other";

export interface PendingCheckIn {
  id: number;
  seq: number;
  slug: string;
  project: string;
  projectId: number;
  printerId: number;
  printer: string;
  printerName: string;
  pieces: number;
  doneAt: string;
  items: { elem: string; name: string; count: number; reprint: number }[];
}

export interface ReplanResult {
  plates: number;
  removed: number;
  kept: number;
  needsSplit: string[];
  waiting?: string[];
  before: { plates: number; grams: number; hours: number };
  after: { plates: number; grams: number; hours: number };
  dryRun?: boolean;
}

export interface Queue {
  id: number;
  code: string;
  name: string;
  bed: Bed;
  exclude: Rect[];
  /** Sitting this project out: keeps its plates, takes no new ones (PARSEC-T-13.2). */
  paused: boolean;
  /** Why it can't print the project's filament (PARSEC-T-22.3); null when it can. */
  unable?: string | null;
  busyElsewhere: { project: string; seq: number | null } | null;
  /** The spools it has loaded right now, as filaments (grams null when unknown); null when it doesn't report an AMS. */
  loaded?: { filamentCode: string; filament: string; hex: string; grams: number | null; where: string }[] | null;
  printing: Plate[];
  queued: Plate[];
  recent: Plate[];
  /** What the printer itself last said, when its owner has it watched over the LAN (P-9). */
  live: {
    connected: boolean;
    state: string | null;
    percent: number | null;
    remainingMin: number | null;
    layer: number | null;
    layers: number | null;
    at: string;
    /** The plate the printer's current job is, when it's one of ours. */
    plateId: number | null;
    ask: { kind: "failed"; plateId: number; seq: number } | null;
  } | null;
}

export interface Settings {
  scale: number;
  nozzle: number;
  lookaheadPages: number;
  targetPlateHours: number;
  spacingMm: number;
  utilisation: number;
  /** Pack plates by bounding boxes, or nest parts by their outlines (P-8). */
  nesting: "box" | "outline";
  /** Plan each printer's plates in runs of one filament, about a spool at a time (PARSEC-T-7.5). */
  colourRuns: boolean;
  /** Print like parts together: all of a part at once, when the build first needs it. */
  likeParts: boolean;
  /** With likeParts: parts with at least this many pieces get plates to themselves (1: every part; 0: off). */
  soloMin: number;
  /** Grams on a spool: how long a colour run lasts. */
  spoolGrams: number;
  /** Ask how each plate went when it comes off the bed (print check-in). */
  checkIn: boolean;
  /** Your first name at the top of the public page. */
  showName: boolean;
}

import type { FilamentProgress } from "../../../src/domain/filamentProgress.ts";
export type { FilamentProgress };

export interface Overview {
  settings: Settings;
  material: { id: Material; name: string };
  totals: {
    parts: number;
    pieces: number;
    printablePieces: number;
    grams: Record<Preset | "mix", number>;
    seconds: Record<Preset | "mix", number>;
    split: { parts: number; pieces: number };
    limited: { parts: number; pieces: number };
  };
  progress: { pieces: number; of: number; printable: number; percent: number; gramsDone: number; gramsTotal: number };
  eta: { days: number; date: string; utilisation: number; learned: boolean; remainingPrinterHours: number; handsOn: boolean; /** The date counts plates whose filament isn't here yet (PARSEC-T-38.4). */ needsFilament: boolean };
  printers: { id: number; code: string; name: string; model: string; bed: Bed; exclude: Rect[]; paused: boolean; queued: Agg; printing: Agg; done: Agg }[];
  /** Filament swaps per printer id. */
  swaps: Record<string, number>;
  byColour: { colour: string; hex: string; pieces: number; done: number; grams: number; gramsDone: number; filament: Filament | null }[];
  byFilament: FilamentProgress[];
  needsSplit: { elem: string; colour: string; qty: number; size: number[] }[];
}
interface Agg {
  n: number;
  seconds: number;
  grams: number;
}

export interface Part {
  elem: string;
  n: number;
  name: string;
  colour: string;
  filament: string | null;
  /** A multi-colour part's filaments, slot 1 first (PARSEC-T-22.4); null for one colour. */
  palette?: Filament[] | null;
  /** Each palette filament's share of the part's grams, once sliced. */
  shares?: number[] | null;
  hex: string;
  qty: number;
  page: number;
  steps: string;
  confidence: string;
  size: number[];
  preset: Preset;
  presetAuto: Preset;
  presetRule: string;
  presetOverridden: boolean;
  /** Clearance fit: multipliers on the project scale in the STL's own axes (x, y, z), or null. */
  fitScale: [number, number, number] | null;
  /** Cylinders of the part (its pins) printed smaller across, on top of fitScale; set through the API. */
  fitZones: { axis: "x" | "y" | "z"; at: [number, number]; from: number; to: number; r: number; across: number }[] | null;
  fitNote: string;
  /** Printed with no brim, rather than Bambu's auto brim. */
  noBrim: boolean;
  /** Printed with Bambu's tree supports. */
  supports: boolean;
  /** Millimetres added to its holes at print size (Bambu's hole compensation); 0 is none. */
  holeMm: number;
  /** Codes of the project's printers that take it. */
  printers: string[];
  needsSplit: boolean;
  /** Which side of the model goes on the bed, the one printer picked for it (its code), and whether it's a library file. */
  down: string;
  printer: string | null;
  library: boolean;
  grams: number;
  hours: number;
  estSource: string;
  printed: number;
  planned: number;
}

export interface Session {
  authenticated: boolean;
  user?: { id: string; email: string; displayName: string };
  hasPassword?: boolean;
  passwordChangedAt?: string | null;
  /** How they print (PARSEC-T-39.3): the plate's file from Bambu Studio, or started from here. */
  printFrom?: "studio" | "app";
  totpEnrolled?: boolean;
  d3AuthLinked?: boolean;
  isAdmin?: boolean;
  canCreateProjects?: boolean;
  oidcAvailable: boolean;
  /** Site role and what it allows (PARSEC-P-18), with groups' roles added (PARSEC-T-35.3). */
  role?: SiteRole;
  roleName?: string;
  permissions?: Permission[];
  /** Unseen admin alerts, for people who read the audit log (PARSEC-T-34.5). */
  adminAlerts?: number;
  /** When two-step sign-in became (or becomes) required of them; null when it isn't (PARSEC-T-34.4). */
  twoFactorDue?: string | null;
  /** The shortest password the rules allow. */
  passwordMin?: number;
  /** Maintenance mode (PARSEC-T-36.4): changes wait while it's on. */
  maintenance?: { message: string; since: string | null } | null;
  /** Sign-up requests waiting, for admins. */
  pendingRequests?: number;
  /** Signed out: whether anyone may ask for an account, and the Turnstile key to draw the check with. */
  signupMode?: "approval" | "closed";
  turnstileSiteKey?: string | null;
  /** Signed out: the install's public default project, linked from the sign-in page. */
  showcase?: { slug: string; name: string } | null;
  /** Whether this server has a default project at the root paths (hosted never does; a new install may not). */
  defaultProject?: boolean;
  /** Which edition this server is and what it can do with printers (PARSEC-T-23.1). */
  edition?: Edition;
  capabilities?: Capabilities;
  /** Their plan on hosted Parsec (PARSEC-T-23.2); null when self-hosted. */
  plan?: AccountPlan | null;
}

export type Plan = "basic" | "farm";
export interface AccountPlan {
  plan: Plan;
  name: string;
  /** Printers that may be live at once. */
  printers: number;
  /** Printers live now. */
  live: number;
}
export const PLAN_NAMES: Record<Plan, string> = { basic: "Basic", farm: "Farm" };
export const PLAN_BLURBS: Record<Plan, string> = {
  basic: "Plan, slice and track prints. Printers are set up by hand, and plates are printed from Bambu Studio or Handy.",
  farm: `Everything in Basic, plus live printers through a ${BRAND.name} relay: status, sending plates, controls and history.`,
};

/** `self` has everything; `hosted` (parsecprint.com) never reaches printers directly or signs in to Bambu. */
export type Edition = "self" | "hosted";
export interface Capabilities {
  lan: boolean;
  bambuCloud: boolean;
  relay: boolean;
  camera: boolean;
}

/** A role's id: the four built-in ones, or one an admin made (PARSEC-T-35.2). */
export type SiteRole = string;
export type { Permission } from "../../../src/shared/access.ts";
import type { Permission } from "../../../src/shared/access.ts";

export interface AdminUser {
  id: string;
  email: string;
  displayName: string;
  role: SiteRole;
  roleName: string;
  groups: { id: number; name: string }[];
  lockedUntil: string | null;
  sessions: number;
  status: "pending" | "active" | "disabled";
  signupNote: string;
  createdAt: string;
  lastSeenAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  disabledAt: string | null;
  projects: number;
  printers: number;
  tokens: number;
  totp: boolean;
  hasPassword: boolean;
  d3Auth: boolean;
  bambu: { status: "linked" | "needs_signin" | "error"; email: string; region: string; linkedAt: string; expiresAt: string | null; lastError: string | null } | null;
  printerList: { id: number; name: string; model: string; connection: "none" | "lan" | "cloud" | "relay"; connected: boolean; reportAt: string | null }[];
  openReports: number;
  plan: Plan;
  planPrinters: number | null;
}

export interface AuditEntry {
  id: number;
  at: string;
  action: string;
  detail: Record<string, unknown>;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  actor: string | null;
  actorId: string | null;
  actorEmail: string | null;
  target: string | null;
  targetId: string | null;
  object: string | null;
  projectId: number | null;
  project: string | null;
  projectSlug: string | null;
  printerId: number | null;
  printer: string | null;
  tokenId: number | null;
  token: string | null;
}

export interface LibraryPrinter {
  key: string;
  name: string;
  bed: Bed;
  exclude: Rect[];
  extruders: number;
  presets: { machine: string; strength: string; standard: string; filament: string };
}

export interface MyPrinter extends PrinterProfile {
  projects: string[];
  access: PrinterAccess;
  ownerId: string;
  owner: string;
  /** How many people it's shared with. */
  shares: number;
  /** How Parsec watches it (PARSEC-T-21.4). */
  connection: "none" | "lan" | "cloud" | "relay";
}

export interface Person {
  id: string;
  email: string;
  displayName: string;
}

export interface PrinterShare extends Person {
  access: Exclude<PrinterAccess, "owner">;
  since: string;
  /** Their projects on it. */
  projects: string[];
}

export interface Member {
  userId: string;
  email: string;
  displayName: string;
  role: Role;
  since: string;
}

/** A password reset link, for the page that uses it (PARSEC-T-18.6). */
export interface ResetInfo {
  email: string;
  displayName: string;
  madeBy: string;
  expiresAt: string;
}

export interface InviteInfo {
  projectName: string | null;
  role: "edit" | "view" | null;
  canCreateProjects: boolean;
  roleName: string | null;
  invitedBy: string;
  expiresAt: string;
}

export interface ColourReport {
  mapping: { lego: string; legoHex: string; autoCode: string; code: string; confirmed: boolean; kg: number; pieces: number }[];
  filaments: Filament[];
  used: { code: string; kg: number; colours: string[]; spools: number }[];
  confirmed: boolean;
}

/** A project's need of a filament, against its owner's shelf (PARSEC-T-14.1). */
export interface StockRow {
  code: string;
  name: string;
  hex: string;
  /** The shelf has (or had) spools of it. */
  tracked: boolean;
  onHand: number;
  needNext: number;
  nextPlates: number;
  needAll: number;
  /** All the owner's projects, this one included. */
  needAllProjects: number;
  /** Its next plates are held back until there's more of it. */
  short: boolean;
  /** The shelf can't cover its next plates, even if no spools of it were ever logged (so nothing is held back). */
  low: boolean;
}

import type { ShelfFilament, SpoolOrder, SpoolStatus } from "../../../src/shared/shelf.ts";
export type { ShelfFilament, SpoolOrder, SpoolStatus };

export interface Spool {
  id: number;
  code: string;
  name: string;
  hex: string;
  material: string;
  grams: number;
  weighedAt: string;
  left: number;
  status: SpoolStatus;
  note: string;
  addedAt: string;
  emptiedAt: string | null;
  plates: number;
}

/** A barcode Parsec has learned (PARSEC-T-14.2): scanning it adds a spool of this. */
export interface KnownBarcode {
  text: string;
  format: string;
  code: string;
  name: string;
  hex: string;
  material: string;
  grams: number;
  spools: number;
  /** From the list of Bambu's boxes the app comes with, not named by you. */
  builtIn?: true;
}

/** Your filament shelf (PARSEC-P-14): spools shared by every project you own. */
export interface Shelf {
  started: boolean;
  filaments: ShelfFilament[];
  spools: Spool[];
  /** Ordered, not here yet. */
  orders: SpoolOrder[];
  barcodes: KnownBarcode[];
  /** Before it's set up: each filament's count from the old per-project stock, the largest where projects differ. */
  starting: { code: string; name: string; hex: string; grams: number; from: string[] }[];
}

export interface Post {
  id: number;
  at: string;
  title: string;
  body: string;
  photos: { file: string; thumb: string; w: number; h: number }[];
}

export interface StepsReport {
  total: number;
  glued: number;
  dryfit: number;
  buildableTo: number;
  blockedAtPage: number | null;
  steps: { step: number; page: number; x: number | null; y: number | null; dryfitAt: string | null; gluedAt: string | null }[];
}

/** P-7: the steps board and stage pipeline. */
export interface StageSummary {
  id: number;
  name: string;
  kind: "print" | "manual";
  /** Pieces that have reached the stage, and whole steps that have. */
  pieces: number;
  steps: number;
}

export interface BoardPart {
  elem: string;
  qty: number;
  /** Pieces that have reached each stage, by stage index. */
  reached: number[];
}

export interface BoardStep {
  id: number;
  name: string;
  bookletStep: number | null;
  page: number | null;
  parts: BoardPart[];
  complete: boolean[];
  marks: Record<number, string>;
  /** What to remember when building it, for people on the project. */
  note: string;
}

export interface BoardSection {
  id: number;
  name: string;
  steps: BoardStep[];
}

export interface Board {
  editable: boolean;
  stages: StageSummary[];
  pieces: number;
  steps: number;
  sections: BoardSection[];
  parts: { elem: string; name: string; colour: string; hex: string; qty: number }[];
  unassigned: { elem: string; qty: number }[];
}

export type StagedOverview = Overview & { stages: StageSummary[]; steps: number };

// ---------- the workshop (PARSEC-T-16.3) ----------

export type ProjectStatus = "waiting" | "done" | "paused" | "blocked" | "at_risk" | "on_track";

export interface WorkspaceProject extends ProjectFace {
  id: number;
  slug: string;
  name: string;
  kind: string;
  public: boolean;
  material: Material;
  role: Role | null;
  /** Its place in the owner's list, which is its priority: lower prints first. */
  rank: number;
  dueDate: string | null;
  status: ProjectStatus;
  late: boolean;
  progress: { pieces: number; of: number; percent: number };
  eta: string | null;
  /** The finish date counts plates whose filament isn't on the shelf yet. */
  needsFilament: boolean;
  printerHoursLeft: number;
  printers: { id: number; name: string; paused: boolean; queued: number; printing: number; hours: number }[];
  pausedOn: { id: number; name: string }[];
  /** Filaments its next plates wait for. `ahead`: what projects above it on the list take of the shelf first. */
  short: { code: string; name: string; hex: string; need: number; ahead: number; onHand: number }[];
  tooBig: number;
}

/** What the projects list shows of a project beside its plan (PARSEC-T-41.6). */
export interface ProjectFace {
  /** Up to three plates that show what it is. */
  pictures: { id: number; hex: string | null; printed: boolean }[];
  people: number;
  /** Whose it is; null when it's yours. */
  owner: string | null;
  lastDoneAt: string | null;
  grams: number;
}

export interface PlateBrief {
  id: number;
  seq: number;
  projectId: number;
  slug: string;
  project: string;
  filamentCode: string;
  filament: string;
  hex: string;
  /** A multi-colour plate's filaments in slot order (PARSEC-T-22.5). */
  slots?: Filament[] | null;
  pieces: number;
  grams: number;
  hours: number;
}

export type PrinterAccess = "owner" | "control" | "use" | "watch";

export interface WorkspacePrinter {
  id: number;
  code: string;
  /** Its place in /printers/<ref> (PARSEC-P-19). */
  ref: string;
  access: PrinterAccess;
  /** Whose it is, when it's shared with you. */
  owner: string | null;
  name: string;
  model: string;
  bed: Bed;
  watched: boolean;
  connected: boolean;
  printing: (PlateBrief & { startedAt: string | null; finishAt: string | null; progress: number | null; overdue: boolean }) | null;
  /** On the bed with no plate to stand for it: a print started elsewhere (`name`), or a finished plate's file once more (`plate`). */
  outside: { name: string | null; plate: PlateBrief | null; finishAt: string; percent: number | null } | null;
  /** Down for maintenance now; `to` null until someone says it's back. */
  down: { id: number; to: string | null; note: string } | null;
  next: ScheduleSlot[];
  /** The colours it sticks to until they're finished, one a project that asked for it; `plates` and `grams` are what's left. */
  focus: { slug: string; project: string; name: string; hex: string; plates: number; grams: number }[];
  pausedFor: { id: number; slug: string; name: string }[];
}

export interface Attention {
  id: string;
  kind: "ask" | "checkin" | "idle" | "finishing" | "short" | "paused" | "late" | "too_big" | "empty";
  severity: "bad" | "warn" | "info";
  title: string;
  detail: string;
  at?: string;
  projectId: number | null;
  printerId: number | null;
  action: { label: string; to: string } | null;
}

export interface Workspace {
  projects: WorkspaceProject[];
  archived: ({ id: number; slug: string; name: string; role: Role | null; material: Material; dueDate: string | null; pieces: number; archivedAt: string } & ProjectFace)[];
  printers: WorkspacePrinter[];
  attention: Attention[];
}

export interface ScheduleSlot extends PlateBrief {
  start: string;
  end: string;
  /** A different filament from the plate before it. */
  swap: boolean;
  /** A different material: clean the plate, load the other spools. */
  materialChange: boolean;
  material: Material;
  /** Why it goes here (PARSEC-T-16.5 rules). */
  why: "due date" | "order" | "loaded" | "common print" | "focus" | "away";
  downloadedAt: string | null;
  /** Planned as if its filament had arrived; until then it waits (PARSEC-T-40.2). */
  waits?: boolean;
}

export interface ScheduleJob {
  at: string;
  printerId: number;
  printer: string;
  kind: "start" | "clear" | "swap" | "material";
  title: string;
  detail: string;
  overdue: boolean;
  plate: { id: number; slug: string } | null;
}

export interface ScheduleView {
  from: string;
  days: number;
  /** Your times away. */
  away: { id: number; from: string; to: string; note: string }[];
  projects: { id: number; slug: string; name: string; rank: number; material: Material; late: boolean; runout?: boolean }[];
  printers: {
    id: number;
    code: string;
    ref: string;
    access: PrinterAccess;
    name: string;
    watched: boolean;
    printing: WorkspacePrinter["printing"];
    outside: WorkspacePrinter["outside"];
    freeAt: string;
    queued: number;
    slots: ScheduleSlot[];
    waiting: { id: number; seq: number; projectId: number; slug: string; project: string; filament: string; hex: string; hours: number }[];
    /** What printed here last, for a printer nobody can see into. */
    loaded: { name: string; hex: string } | null;
    /** Times blocked out for maintenance (PARSEC-T-40.3). */
    blocks: { id: number; from: string; /** Null: until someone says it's back. */ to: string | null; note: string; /** Its plates went to other printers. */ moved: boolean }[];
    /** When its owner is away. */
    away: { from: string; to: string }[];
    /** Its last clean and the hours printed since; null when nobody has said. */
    cleaned: { at: string; hours: number } | null;
  }[];
  jobs: ScheduleJob[];
}

/** How far a printing plate has got, from its printer's last report over the LAN. */
export interface PlateLive {
  connected: boolean;
  state: string | null;
  percent: number | null;
  remainingMin: number | null;
  layer: number | null;
  layers: number | null;
  at: string;
}

// ---------- the guided New project flow (PARSEC-T-6.7) ----------

export interface LayoutItem {
  elem: string;
  x: number;
  y: number;
  w: number;
  d: number;
  h: number;
  rot: number;
  down: string;
}

export interface SetupProject {
  id: number;
  slug: string;
  name: string;
  createdAt: string;
  imports: number;
  /** In the files it has read, and the biggest of them. */
  pieces: number;
  picture: string | null;
}

// ---------- common prints and run-out prints (PARSEC-T-14.3) ----------

export interface CommonEstimate {
  grams: number;
  hours: number;
  sliced: boolean;
  /** Printers it fits on. */
  printers: number[];
}

export interface CommonItem {
  id: number;
  title: string;
  file: string;
  files: string[];
  createdAt: string;
  pieces: number;
  est: Partial<Record<Material, CommonEstimate>>;
  /** How many have been printed, and the last one. */
  printed: number;
  lastAt: string | null;
  lastFilament: { code: string; name: string; hex: string; material: Material } | null;
}

export interface AmsSpool {
  printerId: number;
  printer: string;
  where: string;
  unit: number | null;
  slot: number | null;
  percent: number | null;
  grams: number | null;
  material: Material;
  filamentCode: string;
  filament: string;
  hex: string;
  low: boolean;
  comingOut: string | null;
}

export interface CommonPlate {
  id: number;
  slug: string;
  seq: number;
  printerId: number;
  printer: string;
  printerCode: string;
  status: "queued" | "printing";
  filamentCode: string;
  filament: string;
  hex: string;
  grams: number;
  hours: number;
  pieces: number;
  project: string;
  names: string[];
}

export interface CommonView {
  threshold: number;
  items: CommonItem[];
  spools: AmsSpool[];
  plates: CommonPlate[];
}

/** A Parsec relay on your own network (PARSEC-T-23.4), and the printers it reaches. */
export interface RelayView {
  id: number;
  name: string;
  prefix: string;
  version: string | null;
  connected: boolean;
  createdAt: string;
  lastSeenAt: string | null;
  printers: { serial: string; model: string | null; name: string | null; connected: boolean | null; error: string | null; printerId: number | null; printerName: string | null }[];
}
