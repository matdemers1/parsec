/**
 * VAULT recipes (PARSEC-T-10.5): which library files make one container, how many of each, in which colour role, and
 * the hardware it needs. From USSA Design's manuals (01 Instructions, 02 Drawer Assembly, hardware lists) and the files
 * themselves (a "Springs" or "Rods" file holds the pair one container needs). Anything the manuals don't settle is
 * returned as a check for the owner, never guessed silently.
 */

export type Role = "body" | "dark" | "accent";

/** The designer's colours: light grey bodies, dark grey drawers and hardware-ish parts, orange springs and latches. */
export const VAULT_COLOURS: Record<Role, string> = { body: "10104", dark: "10105", accent: "10300" };

export interface VaultFile {
  id: number;
  title: string;
  kind: string | null;
  family: string | null;
  depth: number | null;
  part: string | null;
  size: [number, number, number] | null;
}

export type Height = "1F" | "2F" | "4F";

export type DrawerRoof = "grid" | "table" | "bowl" | "heavyweight" | "under-table" | "none";

export interface RecipeOptions {
  type: "drawer" | "sustainer";
  family: "S" | "M" | "L" | "L²" | "XL" | "XL²";
  depth: 3 | 4 | 5 | 6 | 7;
  height: "1F" | "2F" | "4F";
  /**
   * Drawers: the boxes that fill the module, tallest first. A 2F or 4F module can take several shorter boxes (02 Drawer
   * Assembly, step 5): a 4F as one 4F, two 2F, a 2F and two 1F, or four 1F. Left out, one box of the module's height.
   */
  drawers?: Height[];
  /** Drawers: the roof (only the top module of a stack needs one). */
  roof?: DrawerRoof;
  /** L and XL sustainers. */
  interior?: "flat" | "dividers" | "sealed";
  /** Gridfinity baseplate inside: none, plain, or (S, M drawers) with lift handles. */
  baseplate?: "none" | "plain" | "1 handle" | "2 handles";
  /** Drawers: geared rails for extra locking force. */
  rails?: boolean;
  /** Sustainers: the dividers that go with the interior. */
  dividers?: boolean;
  /** Parts that come whole or in two: 'auto' takes the whole one when a printer fits it. */
  split?: "auto" | "whole" | "parts";
}

export interface RecipeItem {
  fileId: number;
  title: string;
  qty: number;
  role: Role;
  why: string;
}

export interface Recipe {
  name: string;
  items: RecipeItem[];
  hardware: { item: string; qty: number }[];
  checks: string[];
  /** Files the recipe wanted but the library doesn't have. */
  missing: string[];
}

export const FAMILIES: Record<RecipeOptions["type"], RecipeOptions["family"][]> = { drawer: ["S", "M", "L", "L²", "XL", "XL²"], sustainer: ["S", "M", "L", "XL"] };
/** XL and XL² come in one height only. */
export const heightsFor = (family: string): RecipeOptions["height"][] => (family.startsWith("XL") ? ["1F"] : ["1F", "2F", "4F"]);
/** The ways to fill a drawer module of this height with boxes, one box first. */
export const fillsFor = (height: Height): Height[][] =>
  height === "4F" ? [["4F"], ["2F", "2F"], ["2F", "1F", "1F"], ["1F", "1F", "1F", "1F"]] : height === "2F" ? [["2F"], ["1F", "1F"]] : [["1F"]];
const UNITS: Record<Height, number> = { "1F": 1, "2F": 2, "4F": 4 };
/** "4 × 1F", "2F + 2 × 1F" */
export const fillName = (fill: Height[]) =>
  (["4F", "2F", "1F"] as const)
    .map((b) => [b, fill.filter((x) => x === b).length] as const)
    .filter(([, n]) => n)
    .map(([b, n]) => (n > 1 ? `${n} × ${b}` : b))
    .join(" + ");
export const roofsFor = (family: string): DrawerRoof[] => ["grid", "table", "bowl", ...(family === "L" || family === "L²" || family.startsWith("XL") ? (["heavyweight"] as const) : []), "under-table", "none"];

const norm = (s: string) => s.toLowerCase().replace(/['’]/g, "").replace(/[\s_]+/g, " ").trim();

const ROOF_TITLE: Record<Exclude<DrawerRoof, "none">, string> = { grid: "Grid", table: "Table", bowl: "Bowl", heavyweight: "Heavyweight", "under-table": "Under Table Mount" };

/** Resolve a recipe against the library's files. `fits` says whether some printer takes a file (for whole-or-parts). */
export function resolveVault(files: VaultFile[], o: RecipeOptions, fits: (f: VaultFile) => boolean = () => true): Recipe {
  const items = new Map<number, RecipeItem>();
  const hardware = new Map<string, number>();
  const checks: string[] = [];
  const missing: string[] = [];
  const index = new Map<string, VaultFile[]>();
  for (const f of files) {
    const k = `${f.kind}|${norm(f.title)}`;
    index.set(k, [...(index.get(k) ?? []), f]);
  }
  const find = (kind: string, title: string, family?: string): VaultFile | null => {
    const hits = index.get(`${kind}|${norm(title)}`) ?? [];
    return (family ? hits.find((f) => f.family === family) : undefined) ?? hits[0] ?? null;
  };
  const add = (kind: string, title: string, qty: number, role: Role, why: string, family?: string): boolean => {
    const f = find(kind, title, family);
    if (!f) {
      missing.push(title);
      return false;
    }
    const cur = items.get(f.id);
    if (cur) cur.qty += qty;
    else items.set(f.id, { fileId: f.id, title: f.title, qty, role, why });
    return true;
  };
  const hw = (item: string, qty: number) => hardware.set(item, (hardware.get(item) ?? 0) + qty);
  /** A part that comes whole or as Part 1 + Part 2 (+ extras for joining them). */
  const wholeOrParts = (kind: string, whole: string, parts: [string, string], role: Role, why: string, family?: string, joiner?: () => void) => {
    const w = find(kind, whole, family);
    const useWhole = w && (o.split === "whole" || (o.split !== "parts" && fits(w)));
    if (useWhole) return add(kind, whole, 1, role, why, family);
    add(kind, parts[0], 1, role, `${why}, in two parts`, family);
    add(kind, parts[1], 1, role, `${why}, in two parts`, family);
    joiner?.();
  };

  const { family: F, depth: d } = o;
  const h = heightsFor(F).includes(o.height) ? o.height : "1F";
  if (h !== o.height) checks.push(`${F} comes in 1F only, so this is a 1F.`);

  if (o.type === "drawer") {
    const roof = o.roof ?? "grid";
    const wide = F === "XL" || F === "XL²";
    // The boxes in the module: one of its height, or a mix that adds up to it.
    let fill: Height[] = [h];
    if (o.drawers?.length && !wide) {
      const asked = [...o.drawers].sort((a, b) => UNITS[b] - UNITS[a]);
      if (asked.reduce((a, b) => a + UNITS[b], 0) === UNITS[h]) fill = asked;
      else checks.push(`${o.drawers.join(" + ")} doesn't fill a ${h} module, so this has one ${h} box.`);
    }
    const several = fill.length > 1;
    if (several && !o.rails) checks.push(`More than one box in a ${h} module: the designer says to fit the geared rails (02 Drawer Assembly, step 5), so they're added.`);
    const drawerInnards = (box: "S" | "M" | "L" | "XL", count: number, bh: Height) => {
      // One pull-out box with its front ("facade"), lock, runners and label (02 Drawer Assembly, steps 1–11).
      if (box === "XL") {
        if (d <= 5) {
          add("drawer", `XL${d} Box 1F`, count, "dark", "the drawer box");
          add("drawer", `XL${d} Back Panel`, count, "dark", "the drawer box's back");
        } else wholeOrParts("drawer", `XL${d} Box 1F`, [`XL${d} Box 1F Part 1`, `XL${d} Box 1F Part 2`], "dark", "the drawer box");
        add("drawer", "XL Facade 1F", count, "body", "the drawer front");
      } else {
        add("drawer", `${box}${d} Box ${bh}`, count, "dark", several ? `the ${bh} drawer box${count > 1 ? "es" : ""}` : "the drawer box");
        add("drawer", `${box}${bh}`, count, "body", `the ${several ? `${bh} ` : ""}drawer front (print with supports)`, box);
      }
      const xl = box === "XL" ? " XL" : "";
      add("drawer", `x${d} Runner Guide${xl}`, 2 * count, "body", "runner guides, one each side");
      add("drawer", `x${d} Runner Slide${xl}`, 2 * count, "dark", "runner slides, one each side");
      add("drawer", "Runner Stopper", 2 * count, "accent", "runner stoppers, pushed in once the box is in");
      add("drawer", "Springs", count, "accent", "the pair of lock springs");
      add("drawer", "Key", count, "dark", "the key lock (print with supports)");
      add("drawer", "Key Cap", count, "body", "the key's cap");
      add("drawer", "Facade Cap", count, "body", "the front's cap");
      add("drawer", "Label", count, "body", "the label (add text in the slicer)");
      if (o.rails || several) add("drawer", `${box} Rails`, count, "accent", several ? "geared rails, top and bottom: they hold several boxes in one module" : "geared rails, top and bottom");
      hw("M4 × 14 mm bolt", (bh === "1F" ? 4 : 6) * count);
    };
    // The module (the shell the drawer slides into).
    if (F === "L²") {
      add("drawer", `L${d}² Module ${h}`, 1, "body", "the module: an L that takes two S drawers side by side");
      for (const bh of fill) drawerInnards("S", 2, bh);
      add("drawer", `x${d} Accessory 1st`, 1, "dark", "the guides between the two drawers");
      add("drawer", `x${d} Accessory 2nd`, 1, "dark", "the guides between the two drawers");
      checks.push("L² isn't in the manuals: read here as an L module taking two S drawers side by side, with the L² accessories between them. Check against the designer's pictures.");
    } else if (F === "XL²") {
      add("drawer", `XL${d}² Module 1F`, 1, "body", "the module");
      checks.push("Which drawers go in an XL² module isn't in the manuals: this has the module, roof and latch only. Add its boxes by hand.");
    } else {
      add("drawer", wide ? `XL${d} Module 1F` : `${F}${d} Module ${h}`, 1, "body", "the module");
      for (const bh of fill) drawerInnards(F as "S" | "M" | "L" | "XL", 1, bh);
    }
    add("drawer", "Latch", 1, "accent", "the latch that joins it to the module below");
    // Roof: one per tower, on top.
    const roofFamily = F === "L²" ? "L" : F === "XL²" ? "XL" : F;
    if (roof !== "none") {
      add("drawer", `${roofFamily}${d} ${ROOF_TITLE[roof]} Roof`, 1, "body", "the roof (only the top module of a stack needs one)");
      if (roof === "grid") {
        add("drawer", "Top Handle", 1, "dark", "the grid roof's handle (print with supports)");
        hw("M6 × 50 mm bolt", 2);
      }
      if (roof === "heavyweight") {
        add("drawer", "Heavyweight Roof Handle", 1, "dark", "the heavyweight roof's handle");
        add("drawer", "Heavyweight Roof Insert", 2, "dark", "the handle's inserts");
        checks.push("Heavyweight roof: the manuals don't say how many inserts the handle takes; this assumes one at each end (2).");
      }
    }
    const plate = o.baseplate ?? "none";
    if (plate !== "none") {
      if (F === "XL" || F === "XL²") {
        if (d <= 5) add("drawer", `XL${d} Baseplate`, 1, "body", "Gridfinity baseplate for the drawer");
        else wholeOrParts("drawer", `XL${d} Baseplate`, [`XL${d} Baseplate Part 1`, `XL${d} Baseplate Part 2`], "body", "Gridfinity baseplate for the drawer");
      } else {
        const box = F === "L²" ? "S" : F;
        // One per box.
        const count = (F === "L²" ? 2 : 1) * fill.length;
        const handles = plate === "plain" ? "" : `_With ${plate === "1 handle" ? "1 Handle" : "2 Handles"}`;
        // S has 1- and 2-handle versions, M a 2-handle one, L plain only: fall back to plain and say so.
        const withHandles = handles && find("drawer", `${box}${d} Baseplate${handles}`);
        if (handles && !withHandles) checks.push(`${box} baseplates don't come with ${plate}; this uses the plain one.`);
        add("drawer", `${box}${d} Baseplate${withHandles ? handles : ""}`, count, "body", "Gridfinity baseplate for the drawer");
      }
    }
    return { name: drawerName(o, h, fill, roof), items: [...items.values()], hardware: [...hardware].map(([item, qty]) => ({ item, qty })), checks, missing };
  }

  // ---------- sustainers: a box with a hinged lid (01 Instructions; hardware per module: 8 × M4 10, 16 × M4 14, 7 × M4 20) ----------
  const S = F as "S" | "M" | "L" | "XL";
  const big = S === "L" || S === "XL";
  const inside = o.interior ?? "flat";
  const insideTitle = inside[0].toUpperCase() + inside.slice(1);
  add("sustainer", big ? `${S}${d} ${h} ${insideTitle} Module` : `${S}${d} ${h} Module`, 1, "body", big ? `the module, ${inside} inside` : "the module");
  if (d <= 5) add("sustainer", `${S}${d} Roof`, 1, "body", "the lid", S);
  else
    wholeOrParts("sustainer", `${S}${d} Roof Whole`, [`${S}${d} Roof Part 1`, `${S}${d} Roof Part 2`], "body", "the lid", S, () => {
      add("sustainer", "Connector For Split Roof", 1, "dark", "joins the two halves of the lid", S);
      checks.push(`Split lid: the manuals don't say how many connectors join the two halves; this has 1. Check the ${S}${d} lid's joint.`);
    });
  add("sustainer", S === "XL" ? "XL1F Facade" : `${S}${h} Facade`, 1, "body", "the front", S);
  // Hinges: one file holds the pair a lid needs, as does the rods file.
  const hinge = S === "S" || S === "M" ? (h === "1F" ? "S-M 1F Hinge" : "S-M 2-4F Hinge") : h === "1F" ? "L-XL 1F Hinge" : "L 2-4F Hinge";
  add("sustainer", hinge, 1, "dark", "the pair of hinges");
  add("sustainer", S === "S" ? "S Hinge Top" : S === "M" ? "M Hinge Top" : "L-XL Hinge Top", 1, "dark", "the hinges' lid side");
  add("sustainer", big ? "L-XL Rods" : "S-M Rods", 1, "accent", "the hinge pins");
  const locks = S === "S" ? 1 : 2;
  for (const [title, role] of [["LOCK HOLDER", "dark"], ["LOCK INNER PART", "dark"], [h === "1F" ? "LOCK OUTER PART 1F" : "LOCK OUTER PART 2-4F", "dark"], ["1 SET OF PINS FOR 1 LOCK", "accent"]] as const)
    add("sustainer", title, locks, role, locks === 1 ? "the lock" : `the ${locks} locks`);
  checks.push(`Locks: the manual's pictures show ${S === "S" ? "one lock on narrow sustainers" : "two locks on wider sustainers"}; this has ${locks}. Check against your ${S}.`);
  add("sustainer", "Label for Sustainers", 1, "body", "the label");
  if (big && inside === "sealed") {
    if (S === "L") add("sustainer", `L-${h} Seal Divider`, 1, "dark", "the seal divider that makes two closed compartments");
    else {
      add("sustainer", "XL Seal Divider (Center)", 1, "dark", "the seal dividers");
      add("sustainer", "XL Seal Divider (Sides)", 1, "dark", "the seal dividers");
    }
    checks.push("Sealed: the manuals show the seal divider but not how many; this has one set.");
  }
  if (o.dividers) {
    if (S === "L") {
      add("sustainer", `L${d}-${h} Depth Divider`, 1, "dark", "dividers running front to back");
      add("sustainer", `L-${h} Width Divider`, 1, "dark", "a divider running side to side");
    } else if (S === "XL") {
      add("sustainer", `XL${d} Depth Divider`, 1, "dark", "dividers running front to back");
      add("sustainer", "XL Width Divider", 1, "dark", "a divider running side to side");
    } else add("sustainer", `${S}${h} Divider`, 1, "dark", "a divider");
    checks.push("Dividers: how many is up to you (the module has slots for several); this has one of each.");
  }
  if ((o.baseplate ?? "none") !== "none") {
    if (S === "XL") {
      if (d <= 5) add("sustainer", `XL${d} Gridfinity Baseplate`, 1, "body", "Gridfinity baseplate");
      else wholeOrParts("sustainer", `XL${d} Gridfinity Baseplate`, [`XL${d} Part 1 Gridfinity Baseplate`, `XL${d} Part 2 Gridfinity Baseplate`], "body", "Gridfinity baseplate");
    } else add("sustainer", `${S}${d} Baseplate`, 1, "body", "Gridfinity baseplate", S);
  }
  hw("M4 × 10 mm bolt", 8);
  hw("M4 × 14 mm bolt", 16);
  hw("M4 × 20 mm bolt", 7);
  return { name: `${S}${d} sustainer, ${h}${big ? `, ${inside}` : ""}`, items: [...items.values()], hardware: [...hardware].map(([item, qty]) => ({ item, qty })), checks, missing };
}

function drawerName(o: RecipeOptions, h: string, fill: Height[], roof: DrawerRoof) {
  const roofName = roof === "none" ? "no roof" : `${ROOF_TITLE[roof].toLowerCase()} roof`;
  const size = o.family.endsWith("²") ? `${o.family.slice(0, -1)}${o.depth}²` : `${o.family}${o.depth}`;
  return `${size} drawer, ${h}${fill.length > 1 ? ` with ${fillName(fill)} boxes` : ""}, ${roofName}`;
}
