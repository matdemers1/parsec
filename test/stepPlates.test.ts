import { describe, expect, it } from "vitest";
import { stepPlates } from "../src/shared/stepPlates.ts";

describe("the plates a build step waits for", () => {
  const plates = [
    { id: 1, items: [{ elem: "pin", count: 3 }, { elem: "arm", count: 1 }] },
    { id: 2, items: [{ elem: "pin", count: 3 }] },
  ];
  it("gives the first plates' pieces to the first steps", () => {
    const m = stepPlates(
      [
        { id: 10, parts: [{ elem: "base", qty: 1, printed: 1 }] },
        { id: 11, parts: [{ elem: "arm", qty: 1, printed: 0 }, { elem: "pin", qty: 2, printed: 0 }] },
        { id: 12, parts: [{ elem: "pin", qty: 2, printed: 0 }] },
        { id: 13, parts: [{ elem: "pin", qty: 5, printed: 0 }] },
      ],
      plates,
    );
    expect(m.get(10)).toEqual([]);
    expect(m.get(11)).toEqual([{ id: 1, items: [{ elem: "arm", count: 1 }, { elem: "pin", count: 2 }] }]);
    expect(m.get(12)!.map((p) => [p.id, p.items[0].count])).toEqual([[1, 1], [2, 1]]);
    // Not all of it is planned: what there is.
    expect(m.get(13)).toEqual([{ id: 2, items: [{ elem: "pin", count: 2 }] }]);
  });
  it("needs no plate for pieces that are printed", () => {
    expect(stepPlates([{ id: 1, parts: [{ elem: "pin", qty: 3, printed: 3 }] }], plates).get(1)).toEqual([]);
  });
});
