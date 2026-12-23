import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script, no types
import { american, americanDoc, british, britishDocs, findings } from "../scripts/spelling.mjs";

/** Everything people read is in American English; names in code keep their spelling. Fix: node scripts/spelling.mjs --fix */
describe("American spelling", () => {
  it("in the app's text", () => {
    expect(british().map((x: { file: string; line: number; text: string }) => `${x.file}:${x.line} ${x.text}`)).toEqual([]);
  }, 30_000);
  it("in the docs and What's new", () => expect(britishDocs()).toEqual([]));
  it("knows text from names", () => {
    const found = (src: string) => findings("x.tsx", src).filter((x: { name: boolean }) => !x.name).map((x: { text: string }) => x.text);
    expect(found('const a = "pick a colour"; const b = p.colour; fetch("/api/filament-colours"); sql`select colour from parts`;')).toEqual(['"pick a colour"']);
    expect(found('n === 1 ? "colour" : "colours"')).toHaveLength(2);
    expect(american("Grey, centred, catalogued; a multi-colour organiser, 3 metres, cancelled")).toBe("Gray, centered, cataloged; a multi-color organizer, 3 meters, canceled");
    expect(american("parameter, modeled, promise, license, cancellation")).toBe("parameter, modeled, promise, license, cancellation");
    expect(americanDoc("a colour in `colour_map`")).toBe("a color in `colour_map`");
  });
});
