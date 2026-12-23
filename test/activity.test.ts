import { describe, expect, it } from "vitest";
import { sentence } from "../src/domain/activity.ts";

const said = (action: string, after: Record<string, unknown> = {}, more: object = {}) =>
  sentence({ action, after, before: null, printer: "Bench", by: "Sam", plate: { seq: 4, pieces: 12, outcome: null }, ...more }, (e) => (e === "p1" ? "Bracket" : e));

describe("activity in words", () => {
  it("names the plate and the printer", () => {
    expect(said("start")).toEqual({ title: "Plate 4 started on Bench", detail: "12 pieces" });
    expect(said("done", {}, { plate: { seq: 4, pieces: 1, outcome: "good" } })).toEqual({ title: "Plate 4 finished on Bench", detail: "1 piece, all good" });
  });
  it("says who changed what, by the piece's name", () => {
    expect(said("part_qty", { elem: "p1", qty: 8 }, { before: { qty: 5 } })).toEqual({ title: "Sam changed how many Bracket to print", detail: "5 to 8" });
    expect(said("project_updated", { name: "Shelf", public: true }).title).toBe("Sam renamed it to Shelf, made its page public");
  });
  it("still reads when the person is gone or the action is new", () => {
    expect(said("something_new", {}, { by: null }).title).toBe("Someone something new");
  });
});
