import { readFileSync } from "node:fs";

/** package.json's version: one folder up from src/ when run from source, and from dist/ when bundled (the image keeps package.json beside dist). */
export const VERSION: string = (() => {
  try {
    return (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version?: string }).version ?? "unknown";
  } catch {
    return "unknown";
  }
})();
