import { describe, expect, it } from "vitest";
import { decide, isLanHost, jobRef, type Seen } from "../src/domain/watcher.ts";

const seen = (state: string | null, job: string | null = "parsec-X1C-0001-black"): Seen => ({ state, job, plateId: 1 });
const queued = { id: 1, status: "queued" as const };
const printing = { id: 1, status: "printing" as const };

describe("what a printer's state means for its plate (PARSEC-T-9.2)", () => {
  it("starts a queued plate when its job starts", () => {
    expect(decide(seen("IDLE", null), seen("PREPARE"), queued)).toEqual([{ kind: "start", plateId: 1 }]);
    expect(decide(seen("IDLE", null), seen("RUNNING"), printing)).toEqual([]);
  });
  it("finishes a printing plate, and leaves a finish it never saw start alone", () => {
    expect(decide(seen("RUNNING"), seen("FINISH"), printing)).toEqual([{ kind: "done", plateId: 1 }]);
    expect(decide(seen(null, null), seen("FINISH"), queued)).toEqual([]);
  });
  it("doesn't finish a plate on the last print's end arriving with the new job's name (2026-12-06)", () => {
    // The owner marked the plate started; the printer picks the file up and first reports FINISH with the new name.
    expect(decide(seen("FINISH", "parsec-X1C-0001-brown"), seen("FINISH", "parsec-X1C-0002-brown"), printing)).toEqual([]);
    expect(decide(seen("IDLE", null), seen("FINISH"), printing)).toEqual([]);
    expect(decide(seen("FAILED", "parsec-X1C-0001-brown"), seen("FAILED", "parsec-X1C-0002-brown"), printing)).toEqual([]);
    // After a restart Parsec hasn't seen it run, so a finish is left to the owner.
    expect(decide(seen(null, null), seen("FINISH"), printing)).toEqual([]);
    // Once it's seen running, its own finish counts.
    expect(decide(seen("RUNNING", "parsec-X1C-0002-brown"), seen("FINISH", "parsec-X1C-0002-brown"), printing)).toEqual([{ kind: "done", plateId: 1 }]);
  });
  it("asks, never decides, when a print fails or is stopped from the printer", () => {
    expect(decide(seen("RUNNING"), seen("FAILED"), printing)).toEqual([{ kind: "ask-failed", plateId: 1 }]);
    expect(decide(seen("PAUSE"), seen("IDLE"), printing)).toEqual([{ kind: "ask-failed", plateId: 1 }]);
    // Idle after finishing is just the plate coming off.
    expect(decide(seen("FINISH"), seen("IDLE"), printing)).toEqual([]);
  });
  it("does nothing for jobs that aren't ours, or when nothing changed", () => {
    expect(decide(seen("IDLE", null), seen("RUNNING", "benchy"), null)).toEqual([]);
    expect(decide(seen("RUNNING"), seen("RUNNING"), queued)).toEqual([]);
  });
  it("only dials addresses on the local network", () => {
    for (const ok of ["192.168.1.40", "10.0.0.7", "172.20.1.2", "x1c.local", "h2s.lan"]) expect(isLanHost(ok), ok).toBe(true);
    for (const no of ["8.8.8.8", "172.32.0.1", "127.0.0.1", "example.com", "192.168.1.300", "evil.local.example.com"]) expect(isLanHost(no), no).toBe(false);
  });
});

describe("job names (PARSEC-T-9.2)", () => {
  it("match a second printer of the same model, whose code has a dash (2026-12-18)", () => {
    expect(jobRef("parsec-trench-run-A1-2-0003-grey", "a1-2")).toEqual({ slug: "trench-run", seq: 3 });
    expect(jobRef("parsec-trench-run-A1-0003-grey", "a1")).toEqual({ slug: "trench-run", seq: 3 });
    // The first A1's code doesn't pick up the second one's plates, nor the other way round.
    expect(jobRef("parsec-trench-run-A1-2-0003-grey", "a1")).toBeNull();
    expect(jobRef("parsec-trench-run-A1-0003-grey", "a1-2")).toBeNull();
    expect(jobRef("parsec-X1C-2-0007-black_parsec-X1C-2-0007-black", "x1c-2")).toEqual({ slug: null, seq: 7 });
  });
});

describe("questions (PARSEC-T-9.2)", () => {
  it("the same job going again settles its question; another job doesn't", () => {
    expect(decide(seen("FAILED"), seen("RUNNING"), printing)).toEqual([{ kind: "clear-ask" }]);
    expect(decide(seen("FAILED", "parsec-X1C-0002-black"), seen("RUNNING"), queued)).toEqual([{ kind: "start", plateId: 1 }]);
  });
});
