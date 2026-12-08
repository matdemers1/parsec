import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { describe, expect, it } from "vitest";
import { encryptSecret } from "../src/auth/totp.ts";
import { ftpTarget, uploadToPrinter } from "../src/domain/printerFiles.ts";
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
  it("reads the storage card the way Bambu Studio does, and won't send to a printer without one", () => {
    // Real reports, 2026-12-07: the X1C with its card in, the H2S with none (its FTP root lists empty; uploads get 553).
    const x1c = parseTelemetry({ gcode_state: "FINISH", home_flag: -1067072089, sdcard: true }, "00M");
    const h2s = parseTelemetry({ gcode_state: "FINISH", home_flag: -1066969968, sdcard: false }, "093");
    expect(x1c.storage).toBe("ok");
    expect(h2s.storage).toBe("none");
    expect(parseTelemetry({ home_flag: 0x300 }, "00M").storage).toBe("readonly");
    expect(parseTelemetry({ home_flag: 0x200 }, "00M").storage).toBe("abnormal");
    expect(parseTelemetry({ sdcard: false }, "01P").storage).toBe("none");
    expect(parseTelemetry({}, "01P").storage).toBeNull();
    expect(sendRefusal({ status: "queued" }, { ...idle, storage: "none" }, input())).toMatch(/no storage card/);
    expect(sendRefusal({ status: "queued" }, { ...idle, storage: "readonly" }, input())).toMatch(/read-only/);
    expect(sendRefusal({ status: "queued" }, { ...idle, storage: null }, input())).toBeNull();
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

describe("uploading to a printer's storage (PARSEC-T-17.5)", () => {
  it("tries a stalled upload once more, and the second copy replaces the first", async () => {
    const dir = mkdtempSync(join(tmpdir(), "parsec-ftp-"));
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=00M09A350100123", "-days", "1", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")], { stdio: "ignore" });
    const creds = { key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) };
    // A printer's FTPS that stops reading the first file partway, as an X1C writing to its card does, and takes the second.
    let stors = 0;
    const received: number[] = [];
    const control = tls.createServer(creds, (s) => {
      s.on("error", () => {});
      let data: Promise<tls.TLSSocket> | null = null;
      s.write("220 ready\r\n");
      let buf = "";
      s.on("data", async (b) => {
        buf += b.toString();
        for (let i = buf.indexOf("\r\n"); i >= 0; i = buf.indexOf("\r\n")) {
          const [cmd] = buf.slice(0, i).split(" ");
          buf = buf.slice(i + 2);
          if (cmd === "USER") s.write("331 password\r\n");
          else if (cmd === "PASS") s.write("230 in\r\n");
          else if (cmd === "FEAT") s.write("211-Features:\r\n EPSV\r\n211 End\r\n");
          else if (cmd === "EPSV") {
            const srv = tls.createServer(creds);
            data = new Promise((res) => srv.once("secureConnection", (d) => (d.on("error", () => {}), srv.close(), res(d))));
            await new Promise<void>((res) => srv.listen(0, "127.0.0.1", res));
            s.write(`229 Entering Extended Passive Mode (|||${(srv.address() as { port: number }).port}|)\r\n`);
          } else if (cmd === "STOR") {
            s.write("150 Ok to send data.\r\n");
            const d = await data!;
            if (++stors === 1) d.pause();
            else {
              let n = 0;
              d.on("data", (c: Buffer) => (n += c.length));
              d.on("end", () => (received.push(n), s.write("226 Transfer complete.\r\n")));
            }
          } else if (cmd === "QUIT") s.end("221 bye\r\n");
          else s.write("200 ok\r\n");
        }
      });
    });
    await new Promise<void>((res) => control.listen(0, "127.0.0.1", res));
    Object.assign(ftpTarget, { host: "127.0.0.1", port: (control.address() as { port: number }).port });
    const key = Buffer.alloc(32, 1).toString("base64");
    const sql = (async () => [{ host: "x1c.local", access_code: encryptSecret("12345678", key) }]) as never;
    const bytes = new Uint8Array(32 * 1024 * 1024);
    try {
      await uploadToPrinter(sql, key, 1, "plate.3mf", bytes, 500);
      expect(stors).toBe(2);
      expect(received).toEqual([bytes.length]);
    } finally {
      control.close();
      Object.assign(ftpTarget, { host: null, port: 990 });
    }
  }, 30_000);

  it("says the card is the problem when the printer takes the password and then goes quiet", async () => {
    const dir = mkdtempSync(join(tmpdir(), "parsec-ftp-"));
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=00M09A350100123", "-days", "1", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")], { stdio: "ignore" });
    // R2D2 on 2026-12-08: 220, 200, 331, then nothing after PASS while vsftpd waits on the SD card.
    const control = tls.createServer({ key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) }, (s) => {
      s.on("error", () => {});
      s.write("220 (vsFTPd 3.0.5)\r\n");
      s.on("data", (b) => {
        for (const line of b.toString().split("\r\n").filter(Boolean)) {
          const [cmd] = line.split(" ");
          if (cmd === "USER") s.write("331 Please specify the password.\r\n");
          else if (cmd !== "PASS") s.write("200 ok\r\n");
        }
      });
    });
    await new Promise<void>((res) => control.listen(0, "127.0.0.1", res));
    Object.assign(ftpTarget, { host: "127.0.0.1", port: (control.address() as { port: number }).port });
    const key = Buffer.alloc(32, 1).toString("base64");
    const sql = (async () => [{ host: "x1c.local", access_code: encryptSecret("12345678", key) }]) as never;
    try {
      await expect(uploadToPrinter(sql, key, 1, "plate.3mf", new Uint8Array(10), 500)).rejects.toThrow(/SD card/);
    } finally {
      control.close();
      Object.assign(ftpTarget, { host: null, port: 990 });
    }
  }, 30_000);
});
