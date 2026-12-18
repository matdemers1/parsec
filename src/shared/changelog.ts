/**
 * CHANGELOG.md, read into versions for the What's new page and checked by test/changelog.test.ts. The format is the
 * file's own: "## <semver> — <YYYY-MM-DD>", then "### <section>" headings with "- " bullets (continuation lines are
 * indented two spaces), and optional plain lines under a version before its first section.
 */

export const SECTIONS = ["New", "Better", "Fixed", "Behind the scenes"] as const;
export type Section = (typeof SECTIONS)[number];

export interface Release {
  version: string;
  date: string;
  /** Plain lines under the version heading, before its first section. */
  note: string;
  sections: { title: string; items: string[] }[];
}

const HEADING = /^## (\d+\.\d+\.\d+) — (\d{4}-\d{2}-\d{2})\s*$/;

export function parseChangelog(text: string): Release[] {
  const out: Release[] = [];
  let rel: Release | null = null;
  let section: Release["sections"][number] | null = null;
  const note: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const h = HEADING.exec(line);
    if (h) {
      if (rel) rel.note = note.splice(0).join(" ").trim();
      rel = { version: h[1], date: h[2], note: "", sections: [] };
      out.push(rel);
      section = null;
      continue;
    }
    if (!rel) continue;
    if (line.startsWith("## ")) throw new Error(`changelog: a version heading should read "## 1.2.3 — 2026-12-31": ${line}`);
    if (line.startsWith("### ")) {
      section = { title: line.slice(4).trim(), items: [] };
      rel.sections.push(section);
    } else if (line.startsWith("- ")) {
      if (!section) throw new Error(`changelog: a bullet before any section in ${rel.version}`);
      section.items.push(line.slice(2).trim());
    } else if (/^\s+\S/.test(line) && section?.items.length) {
      section.items[section.items.length - 1] += ` ${line.trim()}`;
    } else if (line.trim() && !section) {
      note.push(line.trim());
    }
  }
  if (rel) rel.note = note.join(" ").trim();
  return out;
}

/** -1, 0 or 1, comparing "1.10.0" with "1.9.2" as numbers. */
export function compareVersions(a: string, b: string): number {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}
