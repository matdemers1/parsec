/** What the Library's pages and the server both read (PARSEC-P-44). */

/** One of your common prints, printed again on one of your printers: when it would start, and what waits for it. */
export interface WhenOnPrinter {
  printerId: number;
  start: string;
  end: string;
  /** The plate that would have been next, now after it. */
  before: { project: string; slug: string; seq: number; start: string } | null;
}

export interface KitRole {
  role: "body" | "dark" | "accent";
  code: string;
  name: string;
  hex: string;
  pieces: number;
}

/** A kit on the Library's first page, whichever model set it comes from. */
export interface KitCard {
  id: number;
  name: string;
  library: { slug: string; name: string };
  mine: boolean;
  parts: number;
  pieces: number;
  checks: number;
  /** Up to four of its files, biggest first, for its picture. */
  files: number[];
  roles: KitRole[];
  grams: number;
  hours: number;
  /** Made from slices, not worked out from the models' size. */
  sliced: boolean;
  /** Your printers that every piece of it fits. */
  printers: number[];
  /** How many have been printed or are printing, in projects you can see. */
  printed: number;
  lastProject: { slug: string; name: string; at: string } | null;
}
