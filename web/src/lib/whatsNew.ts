import { useSyncExternalStore } from "react";
import changelog from "../../../CHANGELOG.md?raw";
import { compareVersions, parseChangelog } from "../../../src/shared/changelog.ts";
import { VERSION } from "./diag.ts";

export { VERSION };
export const RELEASES = parseChangelog(changelog);

/** The newest version this browser has opened What's new at; the version link shows a dot until then. */
const KEY = "parsec.seenVersion";
const listeners = new Set<() => void>();
const read = () => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return VERSION;
  }
};

export function useUnseen(): boolean {
  const seen = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    read,
  );
  return VERSION !== "dev" && (!seen || compareVersions(seen, VERSION) < 0);
}

export function markSeen() {
  try {
    if (read() === VERSION) return;
    localStorage.setItem(KEY, VERSION);
  } catch {
    return;
  }
  for (const cb of listeners) cb();
}

/** Versions newer than the one a browser last saw, so the page can mark them. */
export function isNewTo(version: string, seen: string | null) {
  return !seen || compareVersions(version, seen) > 0;
}
