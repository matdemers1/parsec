/** What a draft import would become if it went in now: GET /api/p/<slug>/imports/<id>/plan (PARSEC-T-42.1). */
export interface DraftPlan {
  scale: number;
  spacing: number;
  /** Kinds still slicing: hours and grams firm up as they finish. */
  slicing: number;
  printers: { id: number; code: string; name: string; bed: { x: number; y: number; z: number }; exclude: { x: number; y: number; w: number; h: number }[]; paused: boolean }[];
  /** Every plate the planner would queue, in order; `added` ones hold something from this draft. */
  plates: DraftPlate[];
  /** When the project would be done, from its owner's printers with every other project on them; null when nothing plans it. */
  finish: string | null;
  /** That date waits for filament the shelf doesn't have. */
  needsFilament: boolean;
  /** How it is without the draft; null for a project still being set up, or one with nothing left to print. */
  now: { finish: string; plates: number } | null;
  /** Plates left once it's in, those that stay as they are included. */
  platesLeft: number;
  /** What the draft's own pieces need of each filament, against the shelf of whoever's project it is. */
  filaments: { code: string; name: string; hex: string; grams: number; onHand: number; tracked: boolean }[];
  /** Everything on that shelf in the project's filament, for picking a colour you have. */
  shelf: { code: string; onHand: number }[];
  /** The draft's pieces no printer of the project takes, with their longest side in mm. */
  tooBig: { elem: string; name: string; qty: number; longest: number }[];
  /** Only a paused printer takes these. */
  waiting: { elem: string; name: string; qty: number }[];
  /** Piece outlines per `elem|side`, when asked for with ?outlines=1. */
  footprints?: Record<string, [number, number][][]>;
}

export interface DraftPlate {
  printerId: number;
  added: boolean;
  filament: { code: string; name: string; hex: string };
  /** A plate in several filaments: all of them, in slot order. */
  filaments: { code: string; name: string; hex: string }[] | null;
  preset: "strength" | "standard";
  grams: number;
  hours: number;
  pieces: number;
  items: { elem: string; name: string; count: number; section: string }[];
  layout: { elem: string; x: number; y: number; w: number; d: number; h: number; rot: number; down: string }[];
}
