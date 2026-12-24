import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bambuBoxes } from "../src/domain/barcodes.ts";
import { normalizeBarcode } from "../src/domain/shelf.ts";

const seed = (name: string) => JSON.parse(readFileSync(`seed/${name}`, "utf8"));

describe("the built-in list of Bambu's barcodes", () => {
  const boxes = bambuBoxes();
  it("has them all, written the way a scan is looked up", () => {
    expect(boxes.size).toBeGreaterThanOrEqual(345);
    for (const text of boxes.keys()) expect(normalizeBarcode(text)).toBe(text);
  });
  it("only names colors Parsec has, in sizes a spool comes in", () => {
    const codes = new Set<string>([
      ...Object.values(seed("bambu-colours.json").lines as Record<string, { colours: { code: string }[] }>).flatMap((l) => l.colours.map((c) => c.code)),
      ...["bambu-pla-basic.json", "bambu-petg-hf.json"].flatMap((f) => (seed(f).filaments as { code: string }[]).map((c) => c.code)),
    ]);
    for (const [text, b] of boxes) {
      expect(codes.has(b.code), `${text} → ${b.code}`).toBe(true);
      expect(b.grams).toBeGreaterThan(0);
      expect(b.grams).toBeLessThanOrEqual(10_000);
    }
  });
  it("keeps the license it came with", () => expect(seed("bambu-barcodes.json").license).toMatch(/Permission is hereby granted/));
});
