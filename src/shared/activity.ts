/** A project's activity (PARSEC-T-41.5), newest first. */
export const ACTIVITY_KINDS = ["all", "prints", "posts", "changes"] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export interface ActivityItem {
  key: string;
  /** Its event, or its post. */
  id: number;
  at: string;
  kind: "print" | "post" | "change";
  action: string;
  title: string;
  /** A second line; for a post, its words. */
  detail: string;
  by: string | null;
  plate: { id: number; seq: number; hex: string | null; pieces: number; printer: string } | null;
  undone: boolean;
  undoable: boolean;
  /** A finished plate nobody has said anything about yet. */
  ask: boolean;
  photos?: { file: string; thumb: string; w: number; h: number }[];
}
