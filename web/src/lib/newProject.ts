import type { PickedFile } from "./upload.ts";

/**
 * Files dropped on the Projects page before the new project exists (PARSEC-T-6.7): held here while it's named, then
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
export const peekFiles = (): PickedFile[] => pending;

/** A project name from a file: "Desk_Organizer v2.3mf" → "Desk Organizer v2". */
export const nameFromFile = (path: string) =>
  (path.split("/").pop() ?? path)
    .replace(/\.[^.]+$/, "")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
