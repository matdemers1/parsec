import type { PickedFile } from "./upload.ts";

/**
 * Files dropped on the Projects page before the new project exists (PARSEC-T-6.7): held here until it does, then
 * uploaded by the setup page. In memory only: a reload asks for them again.
 */
let pending: PickedFile[] = [];

export const holdFiles = (files: PickedFile[]) => {
  pending = files;
};
export const takeFiles = (): PickedFile[] => {
  const f = pending;
  pending = [];
  return f;
};

/** A project name from a file: "Desk_Organizer v2.3mf" → "Desk Organizer v2". */
const nameFromFile = (path: string) =>
  (path.split("/").pop() ?? path)
    .replace(/\.[^.]+$/, "")
    .replace(/[_]+|(?<=[a-z])-(?=[a-z])/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);

/** A name from what was dropped: one file's, else the folder they share. */
export function nameFromFiles(paths: string[]): string {
  const top = paths[0]?.includes("/") ? paths[0].split("/")[0] : null;
  const named = nameFromFile(paths.length === 1 ? paths[0] : top && paths.every((p) => p.startsWith(`${top}/`)) ? `${top}.` : "");
  return named ? named[0].toUpperCase() + named.slice(1) : "New project";
}
