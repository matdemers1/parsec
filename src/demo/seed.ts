import { randomBytes } from "node:crypto";
import type { Sql } from "../db/index.ts";
import { upsertOwner } from "../auth/login.ts";
import { issue } from "../auth/sessions.ts";
import { createToken } from "../auth/tokens.ts";
import { removeSeededBuild } from "../boot.ts";
import { addGroupMember, createGroup, createRole, setPrinterGroup, setProjectGroup } from "../domain/access.ts";
import { createDraft, commitDraft, editDraftPart } from "../domain/imports.ts";
import { addPrinter } from "../domain/printers.ts";
import { createInvite, createProject, updateProject, type Project } from "../domain/projects.ts";
import { checkInPlate, plateAction, seedFilaments } from "../domain/service.ts";
import { createShareLink } from "../domain/share.ts";
import { addProjectMember, setPrinterShare } from "../domain/sharing.ts";
import { addSpools, startShelf } from "../domain/shelf.ts";
import { addGeneratedFile } from "../domain/uploads.ts";
import { stl, type Shape } from "./shapes.ts";

/**
 * Demo data (PARSEC-T-37.1): a fresh install filled with made-up people, printers, projects, plates and months of
 * history, so every page has something real-looking to show (busy, empty and broken cases too) for checking screens and
 * for browser tests. Everything goes in through the app's own functions where one exists, then times are moved into
 * the past. Nothing here is real: names are invented, emails are @example.com, addresses are from the documentation
 * ranges, and no printer has a LAN address or access code, so nothing can reach a real printer.
 */

export class DemoRefused extends Error {}

export interface DemoOptions {
  seedDir: string;
  secretKey: string;
  pepper: string;
  baseUrl: string;
  /** Add a very large project and a crowded shelf (PARSEC-T-38.5), to see how the pages hold up. Takes a minute or two. */
  big?: boolean;
  /** Progress lines. */
  log?: (line: string) => void;
}

export interface DemoAccount {
  name: string;
  email: string;
  role: string;
  status: string;
}

export interface DemoResult {
  password: string;
  accounts: DemoAccount[];
  projects: number;
  plates: number;
  jobs: number;
  seconds: number;
}

const DAY = 86_400_000;
const HOUR = 3_600_000;
const MIN = 60_000;

/** A small seeded random (mulberry32): the same demo every run, relative to now. */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    between: (lo: number, hi: number) => lo + (hi - lo) * next(),
    int: (lo: number, hi: number) => Math.floor(lo + (hi - lo + 1) * next()),
    pick: <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)],
  };
}

// ---------- the cast ----------

const PEOPLE = [
  { key: "alex", name: "Alex Morgan", email: "alex@example.com", role: "admin" },
  { key: "priya", name: "Priya Shah", email: "priya@example.com", role: "maker" },
  { key: "sam", name: "Sam Rivera", email: "sam@example.com", role: "member" },
  { key: "jo", name: "Jo Park", email: "jo@example.com", role: "viewer" },
  { key: "dana", name: "Dana Brooks", email: "dana@example.com", role: "print-operator" },
  { key: "lee", name: "Lee Chen", email: "lee@example.com", role: "maker", disabled: true },
] as const;
type Who = (typeof PEOPLE)[number]["key"];

const REQUESTS = [
  { name: "Chris Lowe", email: "chris@example.com", note: "I run the robotics club at school and we'd like to print our parts here." },
  { name: "Mo Haddad", email: "mo@example.com", note: "Priya said I could ask for an account for the cosplay build." },
];

const AGENTS = [
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
];
/** Documentation addresses (RFC 5737), one per person. */
const IP: Record<Who, string> = { alex: "192.0.2.10", priya: "192.0.2.24", sam: "198.51.100.7", jo: "198.51.100.31", dana: "203.0.113.5", lee: "203.0.113.48" };

// ---------- the projects ----------

interface PartSpec {
  file: string;
  shape: Shape;
  qty: number;
  colour: string;
  /** The section of the build it goes in. */
  section?: string;
}
interface ProjectSpec {
  key: string;
  name: string;
  owner: Who;
  material: "pla-basic" | "petg-hf";
  /** Share of each printer's plates already printed. */
  done: number;
  /** Printers by key; the owner's by default. */
  printers: string[];
  due?: number;
  /** The newest printed plate ends this long ago (ms). */
  endedAgo: number;
  archived?: boolean;
  public?: boolean;
  source?: { url: string; title: string; designer: string; license: string };
  parts: PartSpec[];
}

const PROJECTS: ProjectSpec[] = [
  {
    key: "desk",
    name: "Desk organizer",
    owner: "alex",
    material: "pla-basic",
    done: 0.6,
    printers: ["x1c", "h2s"],
    due: 5,
    endedAgo: 2 * HOUR,
    public: true,
    source: { url: "https://example.com/models/desk-organizer", title: "Modular desk organizer", designer: "Example Designs", license: "CC BY 4.0" },
    parts: [
      { file: "drawer-bin-2x3.stl", shape: { tray: [84, 126, 42, 1.6] }, qty: 12, colour: "Jade White" },
      { file: "drawer-bin-1x1.stl", shape: { tray: [42, 42, 42, 1.6] }, qty: 24, colour: "Jade White" },
      { file: "drawer-bin-2x2.stl", shape: { tray: [84, 84, 42, 1.6] }, qty: 12, colour: "Gray" },
      { file: "pen-cup.stl", shape: { tube: [36, 34, 100] }, qty: 2, colour: "Black" },
      { file: "cable-clip.stl", shape: { bracket: [20, 14, 12, 2.4] }, qty: 24, colour: "Black" },
      { file: "monitor-riser-leg.stl", shape: { box: [60, 200, 80] }, qty: 4, colour: "Gray" },
      { file: "phone-stand.stl", shape: { bracket: [80, 90, 110, 6] }, qty: 1, colour: "Cobalt Blue" },
      { file: "label-tag.stl", shape: { box: [40, 12, 1.2] }, qty: 30, colour: "Sunflower Yellow" },
    ],
  },
  {
    key: "helmet",
    name: "Cosplay helmet",
    owner: "alex",
    material: "petg-hf",
    done: 0.15,
    printers: ["h2s", "p1s"],
    due: 2,
    endedAgo: 9 * HOUR,
    parts: [
      { file: "helmet-crown.stl", shape: { tube: [118, 114, 120] }, qty: 1, colour: "White" },
      { file: "helmet-visor.stl", shape: { box: [200, 90, 60] }, qty: 1, colour: "Black" },
      { file: "cheek-left.stl", shape: { box: [80, 140, 90] }, qty: 1, colour: "White" },
      { file: "cheek-right.stl", shape: { box: [80, 140, 90] }, qty: 1, colour: "White" },
      { file: "fin.stl", shape: { bracket: [30, 160, 120, 4] }, qty: 2, colour: "Red" },
      { file: "ear-disc.stl", shape: { cylinder: [30, 12] }, qty: 2, colour: "Gray" },
      { file: "chin-strap-loop.stl", shape: { tube: [10, 6, 8] }, qty: 4, colour: "Black" },
    ],
  },
  {
    key: "garden",
    name: "Garden tool rack",
    owner: "alex",
    material: "petg-hf",
    done: 1,
    printers: ["x1c", "h2s"],
    endedAgo: 21 * DAY,
    parts: [
      { file: "rack-hook.stl", shape: { bracket: [30, 60, 90, 6] }, qty: 30, colour: "Forest Green" },
      { file: "rail-clip.stl", shape: { bracket: [40, 20, 30, 4] }, qty: 24, colour: "Black" },
      { file: "end-cap.stl", shape: { cylinder: [14, 20] }, qty: 12, colour: "Forest Green" },
      { file: "label-plate.stl", shape: { box: [80, 30, 3] }, qty: 10, colour: "White" },
    ],
  },
  {
    key: "boardgame",
    name: "Board game inserts",
    owner: "alex",
    material: "pla-basic",
    done: 1,
    printers: ["x1c"],
    endedAgo: 47 * DAY,
    archived: true,
    parts: [
      { file: "card-tray.stl", shape: { tray: [95, 70, 30, 1.2] }, qty: 12, colour: "Bambu Green" },
      { file: "token-bowl.stl", shape: { tube: [30, 28, 25] }, qty: 24, colour: "Red" },
      { file: "lid.stl", shape: { box: [95, 70, 2] }, qty: 12, colour: "Bambu Green" },
    ],
  },
  {
    key: "robot",
    name: "Robot arm",
    owner: "priya",
    material: "pla-basic",
    done: 0.35,
    printers: ["a1mini", "p1s"],
    due: 18,
    endedAgo: 26 * HOUR,
    source: { url: "https://example.com/models/desktop-robot-arm", title: "Desktop robot arm", designer: "Example Robotics", license: "CC BY-SA 4.0" },
    parts: [
      { file: "base.stl", shape: { cylinder: [55, 30] }, qty: 1, colour: "Black" },
      { file: "shoulder.stl", shape: { box: [60, 60, 70] }, qty: 1, colour: "Orange" },
      { file: "upper-arm.stl", shape: { box: [30, 140, 25] }, qty: 4, colour: "Orange" },
      { file: "forearm.stl", shape: { box: [26, 120, 22] }, qty: 2, colour: "Orange" },
      { file: "gripper-finger.stl", shape: { bracket: [16, 40, 30, 3] }, qty: 2, colour: "Black" },
      { file: "servo-horn-adapter.stl", shape: { cylinder: [12, 6] }, qty: 6, colour: "Gray" },
    ],
  },
];
PROJECTS.push(
  {
    key: "shelves",
    name: "Shop shelf brackets",
    owner: "alex",
    material: "pla-basic",
    done: 1,
    printers: ["x1c", "h2s", "p1s"],
    endedAgo: 30 * DAY,
    parts: [
      { file: "shelf-bracket.stl", shape: { bracket: [60, 120, 120, 6] }, qty: 24, colour: "Black" },
      { file: "shelf-gusset.stl", shape: { box: [12, 80, 80] }, qty: 24, colour: "Black" },
      { file: "wall-anchor-cap.stl", shape: { cylinder: [9, 8] }, qty: 48, colour: "Gray" },
    ],
  },
  {
    key: "ornaments",
    name: "Holiday ornaments",
    owner: "alex",
    material: "pla-basic",
    done: 1,
    printers: ["x1c", "h2s"],
    endedAgo: 55 * DAY,
    parts: [
      { file: "bauble.stl", shape: { tube: [32, 30, 64] }, qty: 18, colour: "Red" },
      { file: "star.stl", shape: { box: [70, 70, 4] }, qty: 12, colour: "Gold" },
      { file: "hanger-loop.stl", shape: { tube: [6, 4, 3] }, qty: 30, colour: "Gold" },
    ],
  },
);

/**
 * A build the size of the largest real ones: 7,505 pieces of 96 kinds in ten colours, about 450 plates on two printers,
 * in 24 sections. Only with `big`.
 */
function bigProject(): ProjectSpec {
  const AREAS = ["Keel", "Hull, port side", "Hull, starboard side", "Lower deck", "Cargo hold", "Engine room", "Boiler", "Propellers", "Rudder", "Main deck", "Railings", "Stairs", "Bridge", "Wheelhouse", "Cabins", "Windows", "Masts", "Rigging", "Cranes", "Lifeboats", "Funnels", "Lights", "Anchors", "Stand"];
  const COLOURS = ["Black", "Jade White", "Gray", "Red", "Black", "Gray", "Jade White", "Blue Gray", "Brown", "Orange", "Cobalt Blue", "Gold"];
  // `d` makes every section's a little different: the same bytes twice count as one file.
  const KINDS: { name: string; shape: (d: number) => Shape; qty: number }[] = [
    { name: "panel", shape: (d) => ({ box: [108 + d, 78, 14] }), qty: 40 },
    { name: "rib", shape: (d) => ({ bracket: [18, 66 + d, 44, 4] }), qty: 64 },
    { name: "pin", shape: (d) => ({ cylinder: [7, 20 + d] }), qty: 160 },
    { name: "frame", shape: (d) => ({ tray: [104, 80 + d, 18, 2.4] }), qty: 48 },
  ];
  const parts: PartSpec[] = AREAS.flatMap((section, a) =>
    KINDS.map((k, i) => ({
      file: `${section.toLowerCase().replace(/[^a-z]+/g, "-")}-${k.name}.stl`,
      shape: k.shape(a / 4),
      qty: k.qty,
      colour: COLOURS[(a + i * 3) % COLOURS.length],
      section,
    })),
  );
  parts[0].qty += 7_505 - parts.reduce((n, p) => n + p.qty, 0);
  return { key: "ship", name: "Harbour freighter", owner: "alex", material: "pla-basic", done: 0.34, printers: ["x1c", "h2s"], due: 90, endedAgo: 3 * HOUR, public: true, parts };
}

/** What a workshop with a lot of filament has on the shelf: 40-odd colours of ten kinds. */
const BIG_SHELF: [string, number, number[]][] = [
  // [material, how many of its colours, spools of each: grams]
  ["pla-basic", 14, [1000, 640]],
  ["bambu-pla-matte", 6, [1000]],
  ["bambu-pla-silk-plus", 5, [820]],
  ["petg-hf", 7, [1000, 310]],
  ["bambu-petg-translucent", 3, [450]],
  ["bambu-asa", 4, [1000, 90]],
  ["bambu-abs", 3, [700]],
  ["bambu-tpu-for-ams", 2, [380]],
  ["bambu-pa6-gf", 1, [900]],
  ["bambu-pla-wood", 2, [500]],
];

/** How many days ago each project was started. */
const CREATED: Record<string, number> = { ship: 88, ornaments: 75, boardgame: 70, shelves: 50, garden: 40, desk: 16, robot: 12, helmet: 6 };

/** And one with nothing in it yet, for the empty screens. */
const EMPTY_PROJECT = { name: "Lamp shades", owner: "alex" as Who };

// ---------- printers ----------

const PRINTERS = [
  { key: "x1c", owner: "alex" as Who, model: "x1c", name: "Workshop X1C", watched: "printing" },
  { key: "h2s", owner: "alex" as Who, model: "h2s", name: "Big H2S", watched: "idle" },
  { key: "p1s", owner: "alex" as Who, model: "p1s", name: "Garage P1S", watched: "offline" },
  { key: "a1mini", owner: "priya" as Who, model: "a1-mini", name: "Priya's A1 mini", watched: null },
] as const;

/**
 * Fill a fresh database. Refuses if anyone has an account: demo data is for an install nobody uses yet.
 */
export async function seedDemo(sql: Sql, o: DemoOptions): Promise<DemoResult> {
  const t0 = Date.now();
  const log = o.log ?? (() => {});
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from users`;
  if (n > 0) throw new DemoRefused(`this install already has ${n} account${n === 1 ? "" : "s"}; demo data only goes into a fresh one`);
  const r = rng(37_1);
  const now = Date.now();
  // Project events are written as things happen; this moves the ones written since the last call to when they "happened".
  let mark = 0;
  const stamp = async (at: number) => {
    const [{ top }] = await sql<{ top: number }[]>`select coalesce(max(id), 0)::int as top from events`;
    await sql`update events set at = ${new Date(at)} where id > ${mark} and id <= ${top}`;
    mark = top;
  };

  await seedFilaments(sql, o.seedDir);
  await removeSeededBuild();
  const fil = await sql<{ code: string; name: string; material: string; hex: string; cost_per_kg: number | null }[]>`select code, name, material, hex, cost_per_kg from filaments where owner_id is null`;
  const code = (material: string, name: string) => {
    const f = fil.find((x) => x.material === material && x.name === name);
    if (!f) throw new Error(`no ${material} filament called ${name}`);
    return f.code;
  };

  // People. One password for all of them, made here and handed back once.
  const password = `demo-${randomBytes(9).toString("base64url")}`;
  const deps = { sql, secretKey: o.secretKey, pepper: o.pepper };
  const id = {} as Record<Who, string>;
  for (const p of PEOPLE) id[p.key] = await upsertOwner(deps, p.email, password, p.name);
  const alex = id.alex;
  const who = { actorId: alex, ip: IP.alex };
  await createRole(sql, who, {
    name: "Print operator",
    blurb: "Runs the printers for everyone's projects",
    permissions: ["printers.watch", "printers.use", "printers.control", "schedule.view", "stats.view"],
  });
  for (const p of PEOPLE) if (p.key !== "alex") await sql`update users set role = ${p.role}, status = ${"disabled" in p && p.disabled ? "disabled" : "active"} where id = ${id[p.key]}`;
  const joined = (k: Who, daysAgo: number) => sql`update users set created_at = ${new Date(now - daysAgo * DAY)} where id = ${id[k]}`;
  await joined("alex", 120);
  await joined("priya", 95);
  await joined("sam", 60);
  await joined("jo", 40);
  await joined("dana", 30);
  await joined("lee", 80);
  await sql`update users set power_rate = 0.21 where id = ${alex}`;
  const past: PastEntry[] = [];
  for (const [i, q] of REQUESTS.entries()) {
    const [u] = await sql<{ id: string }[]>`
      insert into users (email, display_name, status, role, signup_note, created_at) values (${q.email}, ${q.name}, 'pending', 'member', ${q.note}, ${new Date(now - (i + 1) * 7 * HOUR)}) returning id`;
    past.push({ at: now - (i + 1) * 7 * HOUR, action: "signup.requested", targetUserId: u.id, detail: { email: q.email, name: q.name, note: q.note }, ip: i ? "198.51.100.77" : "203.0.113.90" });
  }
  // The audit log lists entries in the order they went in, so the past goes in first, oldest first.
  await pastActivity(sql, id, r, now, past);
  log(`people: ${PEOPLE.length} accounts, ${REQUESTS.length} waiting to be let in`);

  const crew = await createGroup(sql, who, { name: "Workshop crew", note: "Everyone who prints on the shared shelf" });
  for (const k of ["priya", "sam", "dana"] as Who[]) await addGroupMember(sql, who, crew.id, id[k]);

  // Printers, none with a LAN address or access code.
  const printer = {} as Record<string, { id: number; code: string; name: string; model: string }>;
  for (const p of PRINTERS) {
    const row = await addPrinter(sql, o.seedDir, id[p.owner], { model: p.model, name: p.name });
    printer[p.key] = { id: row.id, code: row.code, name: row.name, model: p.model };
    await sql`update printers set created_at = ${new Date(now - 110 * DAY)}, connection = ${p.watched ? "lan" : "none"} where id = ${row.id}`;
  }
  const ctx = { actorId: alex, ip: IP.alex, secretKey: o.secretKey, baseUrl: o.baseUrl };
  await setPrinterShare(sql, ctx, printer.p1s.id, { email: "priya@example.com" }, "use");
  await setPrinterShare(sql, ctx, printer.x1c.id, { email: "dana@example.com" }, "control");
  await setPrinterGroup(sql, who, { id: printer.x1c.id, name: printer.x1c.name }, crew.id, "watch");
  log(`printers: ${PRINTERS.length}`);

  // Filament shelves: opened before the history, so finished plates are charged to them.
  await startShelf(sql, alex, [
    { code: code("pla-basic", "Jade White"), grams: 860 },
    { code: code("pla-basic", "Black"), grams: 140 },
    { code: code("pla-basic", "Gray"), grams: 610 },
    { code: code("petg-hf", "White"), grams: 920 },
    { code: code("petg-hf", "Black"), grams: 75 },
  ]);
  await addSpools(sql, alex, { code: code("pla-basic", "Jade White"), grams: 1000, count: 2, note: "From the bulk order" });
  await addSpools(sql, alex, { code: code("pla-basic", "Cobalt Blue"), grams: 1000, count: 1 });
  await addSpools(sql, alex, { code: code("pla-basic", "Gray"), grams: 1000, count: 3, note: "Restock" });
  await addSpools(sql, alex, { code: code("pla-basic", "Black"), grams: 1000, count: 3 });
  await addSpools(sql, alex, { code: code("petg-hf", "Forest Green"), grams: 1000, count: 1 });
  await addSpools(sql, alex, { code: code("petg-hf", "Red"), grams: 1000, count: 1 });
  await sql`update spools set status = 'empty', emptied_at = ${new Date(now - 12 * DAY)}, grams = 0 where owner_id = ${alex} and code = ${code("petg-hf", "Forest Green")}`;
  await sql`update spools set added_at = ${new Date(now - 100 * DAY)}, weighed_at = ${new Date(now - 100 * DAY)} where owner_id = ${alex}`;
  if (o.big) for (const c of ["Black", "Jade White", "Gray", "Red", "Orange"]) await addSpools(sql, alex, { code: code("pla-basic", c), grams: 1000, count: 6, note: "Case" });
  if (o.big)
    for (const [material, colours, spools] of BIG_SHELF)
      for (const f of fil.filter((x) => x.material === material).slice(0, colours)) for (const grams of spools) await addSpools(sql, alex, { code: f.code, grams, count: 1 });
  await startShelf(sql, id.priya, [
    { code: code("pla-basic", "Orange"), grams: 700 },
    { code: code("pla-basic", "Black"), grams: 450 },
  ]);

  // Projects, through the import pipeline like a real upload.
  const project = {} as Record<string, Project>;
  const specs = o.big ? [...PROJECTS, bigProject()] : PROJECTS;
  for (const spec of specs) {
    const ownerId = id[spec.owner];
    const p = await createProject(sql, ownerId, {
      name: spec.name,
      material: spec.material,
      printerIds: spec.printers.map((k) => printer[k].id),
      dueDate: spec.due ? new Date(now + spec.due * DAY).toISOString().slice(0, 10) : null,
      public: spec.public ?? false,
    });
    project[spec.key] = p;
    const paths: string[] = [];
    for (const part of spec.parts) paths.push(await addGeneratedFile(sql, p, ownerId, part.file, stl(part.shape)));
    const d = await createDraft(sql, p, ownerId, paths, spec.source ?? null);
    const byFile = new Map(spec.parts.map((x) => [x.file.replace(/\.stl$/, ""), x]));
    const rows = await sql<{ elem: string; stl: string }[]>`select elem, stl from parts where project_id = ${p.id} and import_id = ${d.id}`;
    for (const row of rows) {
      const part = byFile.get(row.stl.replace(/^.*\//, "").replace(/\.stl$/i, ""));
      if (part) await editDraftPart(sql, p, d.id, row.elem, { qty: part.qty, filament: code(spec.material, part.colour) });
      if (part?.section) await sql`update parts set steps = ${part.section} where project_id = ${p.id} and elem = ${row.elem}`;
    }
    await commitDraft(sql, p, d.id, ownerId);
    await sql`update projects set created_at = ${new Date(now - CREATED[spec.key] * DAY)} where id = ${p.id}`;
    await stamp(now - CREATED[spec.key] * DAY);
    log(`project ${spec.name}: ${spec.parts.length} models`);
  }
  const empty = await createProject(sql, alex, { name: EMPTY_PROJECT.name, printerIds: [printer.x1c.id] });
  await sql`update projects set created_at = ${new Date(now - DAY)} where id = ${empty.id}`;
  await stamp(now - DAY);

  // Who's in what.
  await addProjectMember(sql, ctx, project.desk, "priya@example.com", "edit");
  await addProjectMember(sql, ctx, project.desk, "jo@example.com", "view");
  await addProjectMember(sql, ctx, project.helmet, "sam@example.com", "edit");
  await setProjectGroup(sql, who, project.desk, crew.id, "edit");
  await addProjectMember(sql, { ...ctx, actorId: id.priya, ip: IP.priya }, project.robot, "alex@example.com", "edit");
  await stamp(now - 10 * DAY);

  // Printing history: per printer, newest plate first, walking back in time from each project's last print.
  const free = new Map<number, number>();
  const jobs: { printerId: number; plateId: number | null; name: string; start: number; end: number; result: string; grams: number; seconds: number; filament: string }[] = [];
  let plateCount = 0;
  for (const spec of [...specs].sort((a, b) => a.endedAgo - b.endedAgo)) {
    const p = project[spec.key];
    const ownerId = id[spec.owner];
    const plates = await sql<{ id: number; printer_id: number; seq: number; seconds: number; grams: number; filament_code: string; position: number }[]>`
      select id, printer_id, seq, seconds, grams, filament_code, position from plates where project_id = ${p.id} order by printer_id, position`;
    plateCount += plates.length;
    type PlateRow = (typeof plates)[number];
    const byPrinter = new Map<number, PlateRow[]>();
    for (const pl of plates) byPrinter.set(pl.printer_id, [...(byPrinter.get(pl.printer_id) ?? []), pl]);
    for (const [printerId, list] of byPrinter) {
      const k = Math.round(list.length * spec.done);
      const done = list.slice(0, k);
      let cursor = Math.min(free.get(printerId) ?? now, now - spec.endedAgo);
      for (const pl of [...done].reverse()) {
        const end = cursor - r.between(10 * MIN, 5 * HOUR);
        const seconds = pl.seconds * r.between(0.92, 1.12);
        const start = end - seconds * 1000;
        cursor = start;
        await plateAction(sql, p.id, pl.id, "start", ownerId);
        await stamp(start);
        await plateAction(sql, p.id, pl.id, "done", ownerId);
        await stamp(end);
        await sql`update plates set started_at = ${new Date(start)}, done_at = ${new Date(end)} where id = ${pl.id}`;
        await sql`update spool_charges set at = ${new Date(end)} where plate_id = ${pl.id}`;
        jobs.push({ printerId, plateId: pl.id, name: jobFile(p.slug, codeOf(printer, printerId), pl.seq, fil.find((f) => f.code === pl.filament_code)?.name ?? ""), start, end, result: "finished", grams: pl.grams, seconds, filament: pl.filament_code });
        // A failed attempt before some plates: the same plate, stopped part way.
        if (r.next() < 0.12) {
          const fEnd = start - r.between(20 * MIN, 2 * HOUR);
          const fStart = fEnd - seconds * 1000 * r.between(0.1, 0.4);
          cursor = fStart;
          jobs.push({ printerId, plateId: pl.id, name: jobFile(p.slug, codeOf(printer, printerId), pl.seq, ""), start: fStart, end: fEnd, result: r.next() < 0.6 ? "failed" : "stopped", grams: pl.grams * 0.3, seconds: (fEnd - fStart) / 1000, filament: pl.filament_code });
          await sql`update plates set fail_count = fail_count + 1 where id = ${pl.id}`;
        }
      }
      free.set(printerId, cursor);
    }
  }
  log(`history: ${jobs.length} print jobs`);

  // Check-ins: every plate older than a day said how it went; one had a piece fail and is printing again.
  const doneRows = await sql<{ id: number; project_id: number; done_at: Date; printer_id: number }[]>`
    select id, project_id, done_at, printer_id from plates where status = 'done' order by done_at desc`;
  let someDone = false;
  for (const pl of doneRows) {
    const ownerId = (await sql<{ user_id: string }[]>`select user_id from project_members where project_id = ${pl.project_id} and role = 'owner'`)[0].user_id;
    if (pl.done_at.getTime() > now - 6 * HOUR && pl.printer_id === printer.h2s.id) continue; // the H2S plate waiting for its answer
    if (!someDone && pl.project_id === project.desk.id && pl.done_at.getTime() < now - 2 * DAY) {
      const [item] = await sql<{ elem: string }[]>`select elem from plate_items where plate_id = ${pl.id} limit 1`;
      await checkInPlate(sql, pl.project_id, pl.id, "some", [{ elem: item.elem, count: 1 }], ownerId);
      someDone = true;
    } else await checkInPlate(sql, pl.project_id, pl.id, "good", [], ownerId);
    await sql`update plates set checked_at = done_at + interval '12 minutes' where id = ${pl.id}`;
    await stamp(pl.done_at.getTime() + 12 * MIN);
  }

  // Right now: the X1C is printing the next desk plate; a helmet plate failed once and waits at the front.
  const [next] = await sql<{ id: number; seq: number; seconds: number; grams: number; filament_code: string }[]>`
    select id, seq, seconds, grams, filament_code from plates where project_id = ${project.desk.id} and printer_id = ${printer.x1c.id} and status = 'queued' order by position limit 1`;
  if (next) {
    await plateAction(sql, project.desk.id, next.id, "start", alex);
    const started = now - next.seconds * 1000 * 0.62;
    await sql`update plates set started_at = ${new Date(started)} where id = ${next.id}`;
    await stamp(started);
    jobs.push({ printerId: printer.x1c.id, plateId: next.id, name: jobFile(project.desk.slug, printer.x1c.code, next.seq, fil.find((f) => f.code === next.filament_code)?.name ?? ""), start: started, end: 0, result: "", grams: next.grams, seconds: next.seconds, filament: next.filament_code });
  }
  const [hq] = await sql<{ id: number }[]>`select id from plates where project_id = ${project.helmet.id} and printer_id = ${printer.h2s.id} and status = 'queued' order by position limit 1`;
  if (hq) {
    await plateAction(sql, project.helmet.id, hq.id, "start", alex);
    await stamp(now - 7 * HOUR);
    await plateAction(sql, project.helmet.id, hq.id, "failed", alex);
    await stamp(now - 4 * HOUR);
  }
  // A print from outside the app, and finished projects marked done.
  // One printer sticks to the colour that's next on it, until the project has no more of it.
  await sql`update project_printers pp set focus_filament = (
      select filament_code from plates p where p.project_id = pp.project_id and p.printer_id = pp.printer_id and p.status = 'queued' and p.filaments is null order by position limit 1)
    where pp.project_id = ${project.desk.id} and pp.printer_id = ${printer.x1c.id}`;
  jobs.push({ printerId: printer.p1s.id, plateId: null, name: "3DBenchy", start: now - 9 * DAY - 3 * HOUR, end: now - 9 * DAY - 2 * HOUR, result: "finished", grams: 15, seconds: 3600, filament: code("pla-basic", "Orange") });
  for (const k of ["boardgame", "ornaments"]) await updateProject(sql, project[k].id, { archived: true });
  await stamp(now - 20 * DAY);


  const jobIds = await writeJobs(sql, jobs, fil, r, now);
  await printerState(sql, printer, jobs, jobIds, r, now);
  log(`printers: live status and ${jobIds.length} print jobs written`);

  // The project log, a drop-off link, invites, an API token.
  await sql`insert into posts (project_id, at, title, body, photos) values
    (${project.desk.id}, ${new Date(now - 9 * DAY)}, 'Drawer bins are in', 'The first six 2×3 bins came off the X1C overnight. They fit the drawer with a millimeter to spare.', '[]'),
    (${project.desk.id}, ${new Date(now - 3 * DAY)}, 'Switched the clips to black', 'White showed every scuff. The rest of the clips print in black.', '[]'),
    (${project.garden.id}, ${new Date(now - 21 * DAY)}, 'Done and on the wall', 'All ten hooks hold a spade each. PETG was the right call outdoors.', '[]')`;
  // Events list in the order they went in, so what's made after the history happened lately.
  await createShareLink(sql, project.desk.id, alex, "Priya's club", o.secretKey);
  await stamp(now - HOUR);
  await createInvite(sql, alex, { canCreateProjects: true, note: "For the new workshop volunteer", siteRole: "member" });
  await createInvite(sql, alex, { projectId: project.helmet.id, role: "view", note: "Mo, to follow the helmet" });
  await createToken(sql, alex, { name: "Home Assistant", scope: "read" });
  await createToken(sql, id.dana, { name: "Shelf scanner", scope: "write" });

  await liveSessions(sql, id);
  await operations(sql, r, now);

  const [{ plates }] = await sql<{ plates: number }[]>`select count(*)::int as plates from plates`;
  return {
    password,
    accounts: [
      ...PEOPLE.map((p) => ({ name: p.name, email: p.email, role: p.role, status: "disabled" in p && p.disabled ? "turned off" : "active" })),
      ...REQUESTS.map((q) => ({ name: q.name, email: q.email, role: "member", status: "waiting to be let in" })),
    ],
    projects: specs.length + 1,
    plates: Math.max(plates, plateCount),
    jobs: jobIds.length,
    seconds: (Date.now() - t0) / 1000,
  };
}

const codeOf = (printer: Record<string, { id: number; code: string }>, printerId: number) => Object.values(printer).find((p) => p.id === printerId)?.code ?? "printer";
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
/** The file name a sent plate has on the printer (src/domain/assets.ts). */
const jobFile = (projectSlug: string, printerCode: string, seq: number, filament: string) =>
  `parsec-${projectSlug}-${printerCode.toUpperCase()}-${String(seq).padStart(4, "0")}${filament ? `-${slug(filament)}` : ""}`;

/** An audit entry at a time in the past (the log only takes inserts, so it goes in with its time). */
async function auditAt(sql: Sql, at: number, e: { action: string; actorId?: string | null; targetUserId?: string; projectId?: number; printerId?: number; object?: string; detail?: Record<string, unknown>; ip?: string; userAgent?: string }) {
  await sql`
    insert into audit_log (at, actor_id, action, target_user_id, project_id, printer_id, object, detail, ip, user_agent)
    values (${new Date(at)}, ${e.actorId ?? null}, ${e.action}, ${e.targetUserId ?? null}, ${e.projectId ?? null}, ${e.printerId ?? null},
      coalesce(${e.object ?? null}, (select name from projects where id = ${e.projectId ?? null}), (select name from printers where id = ${e.printerId ?? null})),
      ${sql.json((e.detail ?? {}) as never)}, ${e.ip ?? null}, ${e.userAgent ?? null})`;
}

/** Print jobs as the printer watcher records them, with readings for the last few. Returns the jobs' ids. */
async function writeJobs(
  sql: Sql,
  jobs: { printerId: number; plateId: number | null; name: string; start: number; end: number; result: string; grams: number; seconds: number; filament: string }[],
  fil: { code: string; material: string; hex: string; cost_per_kg: number | null }[],
  r: ReturnType<typeof rng>,
  now: number,
) {
  // As the print file lists them (src/domain/printerArchive.ts): PLA is about 0.335 m a gram at 1.75 mm, PETG a little less.
  const filamentsOf = (j: { grams: number; filament: string }) => {
    const f = fil.find((x) => x.code === j.filament);
    const type = f?.material === "petg-hf" ? "PETG" : "PLA";
    return [{ type, colour: f ? `${f.hex.replace(/^#/, "").toUpperCase()}FF` : null, grams: Math.round(j.grams * 100) / 100, metres: Math.round(j.grams * (type === "PLA" ? 0.335 : 0.317) * 100) / 100, profile: type === "PLA" ? "Bambu PLA Basic" : "Bambu PETG HF" }];
  };
  const ids: number[] = [];
  let fromBambu = false;
  const sorted = [...jobs].sort((a, b) => a.start - b.start);
  const recent = new Set(sorted.filter((j) => j.end === 0 || j.end > now - 4 * DAY).map((j) => j));
  for (const j of sorted) {
    const layers = Math.max(20, Math.round(j.seconds / 40));
    const running = j.end === 0;
    const pct = running ? 62 : j.result === "finished" ? 100 : r.int(8, 45);
    const [row] = await sql<{ id: number }[]>`
      insert into printer_jobs (printer_id, name, plate_id, started_at, running_at, ended_at, result, source, gcode_file, print_type, layers, last_layer, last_percent, est_seconds, est_grams, filaments)
      values (${j.printerId}, ${j.name}, ${j.plateId}, ${new Date(j.start)}, ${new Date(j.start + 6 * MIN)}, ${running ? null : new Date(j.end)}, ${running ? null : j.result},
        'watcher', ${`${j.name}.gcode.3mf`}, 'local', ${layers}, ${Math.round((layers * pct) / 100)}, ${pct}, ${Math.round(j.seconds)}, ${j.grams},
        ${sql.json(filamentsOf(j) as never)})
      returning id`;
    const f = fil.find((x) => x.code === j.filament);
    await sql`update printer_jobs set cost = ${Math.round(((j.grams * (f?.cost_per_kg ?? 20)) / 1000) * 100) / 100} where id = ${row.id}`;
    ids.push(row.id);
    // One from before the printer was watched, known from Bambu's own history.
    if (j.plateId === null && j.result === "finished" && !running && !fromBambu) {
      fromBambu = true;
      await sql`update printer_jobs set source = 'cloud' where id = ${row.id}`;
    }
    if (j.plateId) await sql`insert into printer_sends (printer_id, plate_id, status, file, created_at, updated_at) values (${j.printerId}, ${j.plateId}, 'sent', ${`${j.name}.3mf`}, ${new Date(j.start - 2 * MIN)}, ${new Date(j.start - MIN)})`;
    await sql`insert into printer_log (printer_id, at, job_id, kind, detail) values (${j.printerId}, ${new Date(j.start)}, ${row.id}, 'job_start', ${sql.json({ name: j.name } as never)})`;
    if (!running) await sql`insert into printer_log (printer_id, at, job_id, kind, detail) values (${j.printerId}, ${new Date(j.end)}, ${row.id}, 'job_end', ${sql.json({ name: j.name, result: j.result } as never)})`;
    if (j.result === "failed")
      await sql`insert into printer_log (printer_id, at, job_id, kind, detail) values (${j.printerId}, ${new Date(j.end - MIN)}, ${row.id}, 'hms_on',
        ${sql.json({ code: "0C00_0300_0003_000B", severity: "serious", text: "Spaghetti-like failure detected" } as never)})`;
    if (!recent.has(j)) continue;
    // Readings every two minutes: heat up, print, cool down.
    const end = running ? now : j.end;
    const samples: unknown[][] = [];
    for (let at = j.start, i = 0; at <= end; at += 2 * MIN, i++) {
      const warm = Math.min(1, i / 4);
      const done = (at - j.start) / ((j.seconds || 1) * 1000);
      const layer = Math.min(layers, Math.round(layers * done));
      samples.push([j.printerId, new Date(at), row.id, "RUNNING", Math.min(100, Math.round(done * 100)), Math.max(0, Math.round((j.seconds * (1 - done)) / 60)), layer, layers,
        25 + (220 - 25) * warm + r.between(-1.2, 1.2), 220, 25 + (55 - 25) * warm + r.between(-0.5, 0.5), 55, 28 + 6 * warm, 100, -48 - r.int(0, 8)]);
    }
    for (let i = 0; i < samples.length; i += 500) {
      const chunk = samples.slice(i, i + 500);
      await sql`insert into printer_samples (printer_id, at, job_id, state, percent, remaining_min, layer, layers, nozzle, nozzle_target, bed, bed_target, chamber, speed_pct, wifi_dbm) values ${sql(chunk as never)}`;
    }
  }
  return ids;
}

/** What the Printers page shows now: one printing, one idle with a plate to check in, one that can't be reached. */
async function printerState(sql: Sql, printer: Record<string, { id: number; code: string; name: string }>, jobs: { printerId: number; plateId: number | null; name: string; end: number }[], jobIds: number[], r: ReturnType<typeof rng>, now: number) {
  const running = jobs.find((j) => j.end === 0 && j.printerId === printer.x1c.id);
  const ams = (loaded: number, trays: { type: string; colour: string; remain: number }[]) => ({
    tray_now: String(loaded),
    ams: [{ id: "0", humidity: "3", temp: "24.6", tray: trays.map((t, i) => ({ id: String(i), tray_type: t.type, tray_sub_brands: t.type === "PLA" ? "PLA Basic" : "PETG HF", tray_color: `${t.colour}FF`, remain: t.remain, tray_weight: "1000" })) }],
  });
  const base = { stg_cur: 0, spd_lvl: 2, spd_mag: 100, wifi_signal: "-52dBm", nozzle_diameter: "0.4", nozzle_type: "hardened_steel", lights_report: [{ node: "chamber_light", mode: "on" }], _modules: [{ name: "ota", sw_ver: "01.08.02.00" }], hms: [], print_error: 0 };
  const x1c = {
    ...base,
    gcode_state: "RUNNING",
    subtask_name: running?.name ?? "",
    mc_percent: 62,
    mc_remaining_time: 74,
    layer_num: 148,
    total_layer_num: 240,
    nozzle_temper: 219.6,
    nozzle_target_temper: 220,
    bed_temper: 55.2,
    bed_target_temper: 55,
    chamber_temper: 33,
    cooling_fan_speed: "12",
    ams: ams(2, [
      { type: "PLA", colour: "FFFFFF", remain: 71 },
      { type: "PLA", colour: "000000", remain: 14 },
      { type: "PLA", colour: "8E9089", remain: 58 },
      { type: "PLA", colour: "0056B8", remain: 96 },
    ]),
  };
  const h2s = {
    ...base,
    gcode_state: "FINISH",
    subtask_name: jobs.filter((j) => j.printerId === printer.h2s.id && j.end > 0).sort((a, b) => b.end - a.end)[0]?.name ?? "",
    mc_percent: 100,
    mc_remaining_time: 0,
    nozzle_temper: 38,
    nozzle_target_temper: 0,
    bed_temper: 31,
    bed_target_temper: 0,
    chamber_temper: 24,
    ams: ams(0, [
      { type: "PLA", colour: "8E9089", remain: 88 },
      { type: "PETG", colour: "000000", remain: 7 },
      { type: "PETG", colour: "C12E1F", remain: 100 },
      { type: "PETG", colour: "8E9089", remain: 40 },
    ]),
  };
  const put = (p: { id: number }, s: { connected: boolean; error?: string | null; state?: string; job?: string; percent?: number; left?: number; report?: unknown; at: number }) => sql`
    insert into printer_status (printer_id, connected, error, state, job, percent, remaining_min, updated_at, report, report_at)
    values (${p.id}, ${s.connected}, ${s.error ?? null}, ${s.state ?? null}, ${s.job ?? null}, ${s.percent ?? null}, ${s.left ?? null}, ${new Date(s.at)}, ${s.report ? sql.json(s.report as never) : null}, ${new Date(s.at)})
    on conflict (printer_id) do update set connected = excluded.connected, error = excluded.error, state = excluded.state, job = excluded.job, percent = excluded.percent,
      remaining_min = excluded.remaining_min, updated_at = excluded.updated_at, report = excluded.report, report_at = excluded.report_at`;
  await put(printer.x1c, { connected: true, state: "RUNNING", job: x1c.subtask_name, percent: 62, left: x1c.mc_remaining_time, report: x1c, at: now - 20_000 });
  await put(printer.h2s, { connected: true, state: "FINISH", job: h2s.subtask_name, percent: 100, report: h2s, at: now - 45_000 });
  await put(printer.p1s, { connected: false, error: "couldn't reach the printer: no answer on the network for 3 hours", at: now - 3 * HOUR });
  // Counters and events for Stats: print hours, spool changes, a few warnings.
  for (const [key, hours] of [["x1c", 1840], ["h2s", 612], ["p1s", 2210]] as const) {
    for (let d = 90; d >= 0; d -= 15) await sql`insert into printer_log (printer_id, at, kind, detail) values (${printer[key].id}, ${new Date(now - d * DAY)}, 'print_hours', ${sql.json({ to: Math.round(hours - d * r.between(3, 6)) } as never)})`;
  }
  for (let i = 0; i < 14; i++) {
    const p = r.pick([printer.x1c, printer.h2s]);
    await sql`insert into printer_log (printer_id, at, kind, detail) values (${p.id}, ${new Date(now - r.between(1, 60) * DAY)}, 'spool_swap', ${sql.json({ tray: r.int(0, 3) } as never)})`;
  }
  await sql`insert into printer_log (printer_id, at, kind, detail) values
    (${printer.h2s.id}, ${new Date(now - 5 * DAY)}, 'hms_on', ${sql.json({ code: "0700_2000_0002_0001", severity: "common", text: "AMS A Slot 1 filament has run out" } as never)}),
    (${printer.p1s.id}, ${new Date(now - 3 * HOUR)}, 'disconnected', ${sql.json({ reason: "timeout" } as never)})`;
  void jobIds;
}

type PastEntry = Parameters<typeof auditAt>[2] & { at: number };

/** Sign-ins, failed sign-ins, a lockout and admin changes over the last weeks, written oldest first; and what admins were told. */
async function pastActivity(sql: Sql, id: Record<Who, string>, r: ReturnType<typeof rng>, now: number, past: PastEntry[]) {
  for (const [i, k] of ACTIVE.entries())
    for (let d = 30; d > 0; d -= r.int(1, 5)) past.push({ at: now - d * DAY - r.between(0, 10) * HOUR, action: "auth.signed_in", actorId: id[k], detail: { method: "password" }, ip: IP[k], userAgent: AGENTS[i % AGENTS.length] });
  for (let i = 0; i < 6; i++) past.push({ at: now - 2 * DAY - (6 - i) * 90_000, action: "auth.failed", detail: { email: "jo@example.com", reason: "wrong password" }, ip: "203.0.113.200", userAgent: AGENTS[3] });
  past.push({ at: now - 2 * DAY + 5 * 60_000, action: "auth.locked", targetUserId: id.jo, detail: { email: "jo@example.com" }, ip: "203.0.113.200" });
  past.push({ at: now - 2 * DAY + 3 * HOUR, action: "auth.unlocked", actorId: id.alex, targetUserId: id.jo, ip: IP.alex });
  past.push({ at: now - 30 * DAY, action: "user.disabled", actorId: id.alex, targetUserId: id.lee, ip: IP.alex });
  for (const e of past.sort((a, b) => a.at - b.at)) await auditAt(sql, e.at, e);
  // What admins were told.
  const alerts: [string, string, string, number][] = [
    ["signup", "Someone wants an account", "Chris Lowe: I run the robotics club at school and we'd like to print our parts here.", 7 * HOUR],
    ["signup", "Someone wants an account", "Mo Haddad: Priya said I could ask for an account for the cosplay build.", 14 * HOUR],
    ["failed_signins", "An account was locked", "jo@example.com: too many wrong passwords in a row", 2 * DAY],
    ["printer_token", "An API token that can run printers", "Dana Brooks made the write token “Shelf scanner”", 1 * HOUR],
  ];
  for (const [kind, title, body, ago] of alerts) await sql`insert into admin_alerts (kind, title, body, at) values (${kind}, ${title}, ${body}, ${new Date(now - ago)})`;
  await sql`insert into admin_alert_seen (user_id, alert_id) select ${id.alex}, id from admin_alerts where at < ${new Date(now - DAY)} on conflict do nothing`;
}

/** Health samples, backups and service check-ins for the Instance pages. */
async function operations(sql: Sql, r: ReturnType<typeof rng>, now: number) {
  const total = 2_000_000_000_000;
  for (let d = 60; d >= 0; d--) {
    const day = new Date(now - d * DAY).toISOString().slice(0, 10);
    await sql`insert into health_samples (day, db_bytes, disk_free, disk_total) values (${day}, ${Math.round(18e6 + (60 - d) * 0.35e6)}, ${Math.round(total * (0.42 - (60 - d) * 0.0012))}, ${total})
      on conflict (day) do nothing`;
  }
  for (let d = 14; d >= 1; d--) {
    const at = now - d * DAY - 2 * HOUR;
    const failed = d === 9;
    await sql`insert into backup_runs (status, created_at, started_at, finished_at, file, bytes, error)
      values (${failed ? "failed" : "ok"}, ${new Date(at)}, ${new Date(at)}, ${new Date(at + 40_000)}, ${failed ? null : `parsec-${new Date(at).toISOString().slice(0, 10).replace(/-/g, "")}.sql.gz`},
        ${failed ? null : Math.round(4.6e6 + (14 - d) * 0.05e6 + r.between(0, 1e5))}, ${failed ? "pg_dump: could not connect to the database: the server was restarting" : null})`;
  }
  await sql`insert into service_beats (service, at, detail) values ('backup', ${new Date(now - 4 * MIN)}, ${sql.json({ encrypted: false, dir: "/backups" } as never)})
    on conflict (service) do update set at = excluded.at, detail = excluded.detail`;
}

const ACTIVE: Who[] = ["alex", "priya", "sam", "jo", "dana"];

/** Who's signed in now, from where. */
async function liveSessions(sql: Sql, id: Record<Who, string>) {
  for (const [i, k] of ACTIVE.entries()) await issue(sql, id[k], "password", { ip: IP[k], userAgent: AGENTS[i % AGENTS.length] });
  await issue(sql, id.alex, "password", { ip: "192.0.2.11", userAgent: AGENTS[2] });
  await sql`update sessions set created_at = now() - (random() * interval '9 days'), last_seen_at = now() - (random() * interval '20 hours')`;
}
