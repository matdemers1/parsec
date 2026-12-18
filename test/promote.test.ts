import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script, no types
import { pickPromotion } from "../scripts/promote.mjs";

// A little history: a ← b ← c ← d on canary; x is an unrelated hotfix branch off a.
const parents: Record<string, string | null> = { a: null, b: "a", c: "b", d: "c", x: "a" };
const isAncestor = (p: string, q: string) => {
  for (let s: string | null = q; s; s = parents[s]) if (s === p) return true;
  return false;
};
const H = 3600_000;
const now = 1000 * H;
const dep = (tag: string, sha: string, hoursAgo: number) => ({ tag, sha, at: now - hoursAgo * H });
const pick = (deploys: ReturnType<typeof dep>[], main = "a") => pickPromotion({ deploys, now, soakHours: 48, main, isAncestor });

describe("canary promotion (scripts/promote.mjs)", () => {
  it("waits until a deploy has run 48 hours", () => {
    expect(pick([])).toMatchObject({ why: "no deploys yet" });
    expect(pick([dep("deployed/1", "b", 47)]).promote).toBeUndefined();
    expect(pick([dep("deployed/1", "b", 49)]).promote).toMatchObject({ sha: "b" });
  });
  it("promotes the newest ripe deploy even when newer ones keep landing", () => {
    const r = pick([dep("deployed/1", "b", 100), dep("deployed/2", "c", 60), dep("deployed/3", "d", 2)]);
    expect(r.promote).toMatchObject({ tag: "deployed/2", sha: "c" });
  });
  it("skips a deploy a later one rolled back, and falls back to one that held", () => {
    // c went live, then a rollback deployed b again: c didn't hold up; b did.
    const r = pick([dep("deployed/1", "b", 100), dep("deployed/2", "c", 60), dep("deployed/3", "b", 50)]);
    expect(r.promote).toMatchObject({ tag: "deployed/3", sha: "b" });
    const r2 = pick([dep("deployed/1", "b", 100), dep("deployed/2", "c", 60), dep("deployed/3", "b", 10)]);
    expect(r2.promote).toMatchObject({ tag: "deployed/1", sha: "b" });
  });
  it("an emergency deploy off canary holds promotion back until something after it has soaked", () => {
    expect(pick([dep("deployed/1", "c", 100), dep("deployed/2", "x", 10)]).promote).toBeUndefined();
  });
  it("does nothing when main has it already, and stops when main can't fast-forward", () => {
    expect(pick([dep("deployed/1", "b", 100)], "c")).toMatchObject({ why: expect.stringContaining("already") });
    expect(pick([dep("deployed/1", "c", 100)], "x")).toMatchObject({ stuck: true });
  });
});
