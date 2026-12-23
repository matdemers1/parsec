import type { Permission } from "../../../../src/shared/access.ts";

/** Who can reach what, and why, in words (PARSEC-T-35.4). */
export const LEVELS: Record<string, string> = { owner: "Owner", edit: "Can edit", view: "Can view", watch: "Watch", use: "Print", control: "Control" };

export type Source = { kind: "role" | "group" | "owner" | "member" | "share"; name: string; level?: string };
export interface PersonAccess {
  person: { id: string; email: string; name: string; status: string; role: string; roleName: string };
  groups: { id: number; name: string; roleName: string | null }[];
  permissions: { id: Permission; label: string; held: boolean; from: Source[] }[];
  projects: { id: number; slug: string; name: string; level: string; why: Source[]; capped: boolean }[];
  printers: { id: number; name: string; level: string; why: Source[] }[];
}

/** Where something comes from, in words. */
export function why(s: Source): string {
  switch (s.kind) {
    case "role":
      return `their role, ${s.name}`;
    case "group":
      return `from ${s.name}`;
    case "owner":
      return "it's theirs";
    case "member":
      return "added to the project";
    case "share":
      return "shared with them";
  }
}
export const whyList = (ss: Source[]) => (ss.length ? ss.map((s) => (ss.length > 1 && s.level ? `${why(s)} (${(LEVELS[s.level] ?? s.level).toLowerCase()})` : why(s))).join("; ") : "nothing gives it");
