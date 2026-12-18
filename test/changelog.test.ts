import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compareVersions, parseChangelog, SECTIONS } from "../src/shared/changelog.ts";

const text = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

describe("CHANGELOG.md", () => {
  const releases = parseChangelog(text);
  it("its newest version is package.json's version", () => {
    expect(releases.length).toBeGreaterThan(0);
    expect(releases[0].version).toBe(pkg.version);
  });
  it("runs newest first, each version once, dates never going forward", () => {
    for (let i = 1; i < releases.length; i++) {
      expect(compareVersions(releases[i - 1].version, releases[i].version), `${releases[i - 1].version} before ${releases[i].version}`).toBe(1);
      expect(releases[i - 1].date >= releases[i].date, `${releases[i - 1].version}'s date`).toBe(true);
    }
  });
  it("every version says something, under the known sections", () => {
    for (const r of releases) {
      expect(r.sections.length, r.version).toBeGreaterThan(0);
      for (const s of r.sections) {
        expect(SECTIONS as readonly string[], `${r.version}: "${s.title}"`).toContain(s.title);
        expect(s.items.length, `${r.version} ${s.title}`).toBeGreaterThan(0);
      }
    }
  });
  it("joins wrapped bullets and keeps a version's note", () => {
    const [r] = parseChangelog("## 2.0.0 — 2027-01-02\n\nA note.\n\n### New\n\n- One\n  two.\n- Three\n");
    expect(r).toEqual({ version: "2.0.0", date: "2027-01-02", note: "A note.", sections: [{ title: "New", items: ["One two.", "Three"] }] });
    expect(compareVersions("1.10.0", "1.9.2")).toBe(1);
  });
});
