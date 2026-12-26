import type { PrintOrderRow } from "./catalogue.ts";

/**
 * Print Order.md matched each part to the page that first calls for it by picture, and flagged 63 matches it wasn't sure
 * of. On 2026-12-26 all 63 were looked up in the booklet by eye: 48 were right, these 15 are first called for on another
 * page. Same as migration 070.
 */
export const CHECKED_PAGES: Record<string, { page: number; steps: string }> = {
  "3005741": { page: 110, steps: "step 152" },
  "4164133": { page: 118, steps: "steps 171–173" },
  "4515337": { page: 139, steps: "step 233" },
  "4211483": { page: 146, steps: "steps 250–253" },
  "4537551": { page: 152, steps: "steps 275–276" },
  "4654432": { page: 153, steps: "steps 277–278" },
  "4556152": { page: 176, steps: "steps 334–337" },
  "6135014": { page: 192, steps: "step 396" },
  "4205760": { page: 280, steps: "steps 626–635" },
  "4210997": { page: 284, steps: "steps 647–652" },
  "4539102": { page: 336, steps: "steps 789–796" },
  "303401": { page: 387, steps: "steps 983–986" },
  "4556158": { page: 403, steps: "steps 1039–1040" },
  "4558168": { page: 440, steps: "steps 1171–1179" },
  "3005748": { page: 460, steps: "step 1262" },
};

/**
 * What's in the box but not in the ship, so it doesn't matter that there's no file for it: the figures, what they hold,
 * and the tool for taking bricks apart. Looked up in the booklet's inventory and Brickset's on 2026-12-26; no build step
 * of the ship calls for any of them. Same as migration 070.
 */
export const NOT_IN_THE_SHIP: Record<string, string> = {
  "4498713": "Figure's blaster, medium",
  "4609050": "Figure's blaster, small, black",
  "4632767": "Figure's hair, dark brown",
  "4653753": "Gold droid's head",
  "4654448": "Brick separator (a tool)",
  "6051334": "Trigger of a figure's stud shooter",
  "6058788": "Figure's torso, dark brown",
  "6063666": "Furry figure's head",
  "6063675": "Furry figure's legs",
  "6075237": "Figure's hair, gray",
  "6078373": "Gold droid's legs",
  "6117858": "Figure's crossbow",
  "6122095": "Figure's hair, dark brown with buns",
  "6122096": "Figure's hair, black",
  "6124646": "Ball droid's head",
  "6124903": "Figure's torso, gray",
  "6124907": "Figure's head",
  "6124928": "Figure's blaster, small, silver",
  "6125647": "Figure's legs, tan",
  "6127307": "Figure's head",
  "6127357": "Figure's torso, tan jacket",
  "6127399": "Figure's torso, dark brown jacket",
  "6127401": "Figure's legs, black",
  "6138412": "Gold droid's torso",
  "6159776": "Figure's hair, reddish brown",
  "6194148": "Figure's head",
  "6195427": "Ball droid's body",
  "6195431": "Figure's torso, dark blue jacket",
  "6195440": "Figure's head",
  "6195443": "Figure's head",
  "6195451": "Figure's torso, white",
  "6195522": "Figure's legs, dark brown",
  "6195524": "Figure's legs, white",
};

/** The order as checked against the booklet: right pages, nothing left in doubt, and only the ship's parts missing. */
export function checked(order: { rows: PrintOrderRow[]; unprintable: string[] }): { rows: PrintOrderRow[]; unprintable: string[] } {
  return {
    rows: order.rows.map((r) => ({ ...r, ...CHECKED_PAGES[r.elem], confidence: "" })),
    unprintable: order.unprintable.filter((e) => !(e in NOT_IN_THE_SHIP)),
  };
}
