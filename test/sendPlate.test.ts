import { describe, expect, it } from "vitest";
import { projectFile, SendInput, sendRefusal } from "../src/domain/sendPlate.ts";
import { parseTelemetry } from "../src/domain/telemetry.ts";

const input = (over: Record<string, unknown> = {}) => SendInput.parse({ bedClear: true, tray: { unit: 0, slot: 2 }, ...over });
const idle = parseTelemetry({ gcode_state: "FINISH", ams: { tray_now: "255", tray_exist_bits: "5", ams: [{ id: "0", tray: [{ id: "0", tray_type: "PLA" }, { id: "1" }, { id: "2", tray_type: "PLA" }, { id: "3" }] }] }, vt_tray: { id: "254", tray_type: "", tray_color: "00000000" } }, "00M");

describe("sending a plate to a printer (PARSEC-T-17.5)", () => {
  it("starts the file from the SD card on an X1, from the FTP root on an H2, with filament 1 on the chosen slot", () => {
    const x1 = projectFile("00M", "parsec-freighter-X1C-0054-black.3mf", input()).print as Record<string, unknown>;
    expect(x1).toMatchObject({ command: "project_file", param: "Metadata/plate_1.gcode", url: "file:///sdcard/parsec-freighter-X1C-0054-black.3mf", subtask_name: "parsec-freighter-X1C-0054-black", use_ams: true, ams_mapping: [2], ams_mapping2: [{ ams_id: 0, slot_id: 2 }], bed_leveling: true, auto_bed_leveling: 1, flow_cali: false, timelapse: false });
    const h2 = projectFile("093", "parsec-reindeer-for-mom-H2S-0002-beige.3mf", input({ tray: { unit: 1, slot: 0 }, timelapse: true })).print as Record<string, unknown>;
    expect(h2).toMatchObject({ url: "ftp:///parsec-reindeer-for-mom-H2S-0002-beige.3mf", ams_mapping: [4], timelapse: true });
    const ext = projectFile("093", "x.3mf", input({ tray: "external" })).print as Record<string, unknown>;
    expect(ext).toMatchObject({ use_ams: false, ams_mapping: [] });
    expect(ext).not.toHaveProperty("ams_mapping2");
  });
  it("needs the owner to say the bed is clear", () => {
    expect(SendInput.safeParse({ tray: "external" }).success).toBe(false);
    expect(SendInput.safeParse({ bedClear: false, tray: "external" }).success).toBe(false);
  });
  it("refuses a busy printer, a plate that isn't queued, and an empty slot", () => {
    expect(sendRefusal({ status: "queued" }, idle, input())).toBeNull();
    expect(sendRefusal({ status: "printing" }, idle, input())).toMatch(/already printing/);
    expect(sendRefusal({ status: "queued" }, parseTelemetry({ gcode_state: "RUNNING" }, "00M"), input())).toMatch(/busy/);
    expect(sendRefusal({ status: "queued" }, idle, input({ tray: { unit: 0, slot: 1 } }))).toMatch(/slot is empty/);
    expect(sendRefusal({ status: "queued" }, idle, input({ tray: { unit: 3, slot: 0 } }))).toMatch(/doesn't exist/);
    expect(sendRefusal({ status: "queued" }, idle, input({ tray: "external" }))).toMatch(/external spool/);
    expect(sendRefusal({ status: "queued" }, null, input())).toMatch(/hasn't reported/);
  });
});

describe("timelapse dates (PARSEC-T-17.5)", () => {
  it("come from the listing, or from the file's name when the printer doesn't say", async () => {
    const { timelapseDate } = await import("../src/domain/printerFiles.ts");
    expect(timelapseDate("video_2026-09-16_21-49-49.mp4")).toBe("2026-09-16T21:49:49");
    expect(timelapseDate("clip.mp4")).toBeNull();
    expect(timelapseDate("video_2026-09-16_21-49-49.mp4", new Date("2026-10-01T00:00:00Z"))).toBe("2026-10-01T00:00:00.000Z");
  });
});
