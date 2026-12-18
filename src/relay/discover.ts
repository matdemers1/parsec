import dgram from "node:dgram";
import { MODEL_CODES } from "../lan/bambu.ts";

/**
 * Finding printers on the network (PARSEC-T-23.5). Bambu printers announce themselves every few seconds with an
 * SSDP-style NOTIFY broadcast to UDP port 2021, the way Bambu Studio finds them:
 *
 *   NOTIFY * HTTP/1.1
 *   Location: 192.168.1.40
 *   NT: urn:bambulab-com:device:3dprinter:1
 *   USN: 00M09A350100123
 *   DevModel.bambu.com: BL-P001
 *   DevName.bambu.com: Workshop X1C
 *   DevConnect.bambu.com: lan
 *
 * The relay listens and lists what it hears, so adding one is picking it and typing its access code. It needs to be
 * on the same network as the printers (in Docker, `--network host`). Nothing is sent.
 */

export interface Found {
  serial: string;
  host: string;
  /** Parsec's model key when the code is one it knows (x1c, a1…), else Bambu's code. */
  model: string | null;
  name: string | null;
  /** "lan" when the printer says it's in LAN-only mode, "cloud" when it's on Bambu's cloud. */
  connect: string | null;
  seenAt: number;
}

/** One announcement, or null when it isn't a Bambu printer's. */
export function parseNotify(text: string, from: string): Found | null {
  const lines = text.split(/\r?\n/);
  if (!/^NOTIFY \* HTTP\/1\.1/i.test(lines[0] ?? "")) return null;
  const h = new Map<string, string>();
  for (const line of lines.slice(1)) {
    const i = line.indexOf(":");
    if (i > 0) h.set(line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim());
  }
  if (!/bambulab/i.test(h.get("nt") ?? "")) return null;
  const serial = h.get("usn") ?? "";
  if (!/^[A-Z0-9]{6,32}$/.test(serial)) return null;
  const host = h.get("location") || from;
  const code = h.get("devmodel.bambu.com") ?? null;
  return {
    serial,
    host: /^[\w.-]{1,253}$/.test(host) ? host : from,
    model: code ? (MODEL_CODES[code] ?? code) : null,
    name: h.get("devname.bambu.com")?.slice(0, 80) || null,
    connect: h.get("devconnect.bambu.com") ?? null,
    seenAt: Date.now(),
  };
}

export class Discovery {
  private sock: dgram.Socket | null = null;
  private found = new Map<string, Found>();
  error: string | null = null;

  constructor(private port = 2021) {}

  start(): Promise<void> {
    return new Promise((ok) => {
      const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
      this.sock = sock;
      sock.on("message", (buf, rinfo) => {
        const f = parseNotify(buf.toString("utf8"), rinfo.address);
        if (f) this.found.set(f.serial, f);
      });
      sock.on("error", (e) => {
        // Port 2021 taken (Bambu Studio on the same machine) or no network: printers are still added by address.
        this.error = `can't listen for printers on UDP port ${this.port} (${e.message}); add them by address`;
        sock.close();
        this.sock = null;
        ok();
      });
      sock.bind(this.port, () => {
        try {
          sock.setBroadcast(true);
        } catch {
          // Only needed on some systems to hear broadcasts.
        }
        ok();
      });
    });
  }

  /** The port it listens on (tests listen on any free one). */
  get boundPort(): number | null {
    return this.sock ? this.sock.address().port : null;
  }

  stop() {
    this.sock?.close();
    this.sock = null;
  }

  /** Printers heard in the last 2 minutes, newest name first. */
  list(): Found[] {
    const since = Date.now() - 120_000;
    return [...this.found.values()].filter((f) => f.seenAt >= since).sort((a, b) => (a.name ?? a.serial).localeCompare(b.name ?? b.serial));
  }

  get(serial: string): Found | undefined {
    return this.found.get(serial);
  }
}
