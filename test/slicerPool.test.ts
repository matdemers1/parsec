import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { setEdition } from "../src/edition.ts";
import { httpBackend, SlicerPool } from "../src/domain/slicing.ts";
import { refreshTrustedProxies, setTrustedProxies, trustsForwarding } from "../src/net/trustedProxy.ts";

/** PARSEC-T-25.5: several single-job slicers, one claim for slices, exports and templates; whose forwarded address counts. */

interface Fake {
  url: string;
  server: Server;
  jobs: string[];
  busy: number;
}

/** A stand-in for slicer/server.py with one slot: /healthz says if it's free, a second job gets 503 {busy}. */
function fakeSlicer(ms: number, lie = false): Promise<Fake> {
  const f = { jobs: [] as string[], busy: 0 } as Fake;
  f.server = createServer((req, res) => {
    const reply = (code: number, body: unknown, type = "application/json") => {
      res.writeHead(code, { "Content-Type": type });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    };
    if (req.url === "/healthz") return reply(200, { ok: true, jobs: 1, free: lie ? 1 : 1 - f.busy });
    req.resume();
    req.on("end", () => {
      if (f.busy) return reply(503, { ok: false, busy: true, error: "busy" });
      f.busy = 1;
      f.jobs.push(req.url!);
      setTimeout(() => {
        f.busy = 0;
        if (req.url === "/export") return reply(200, "PK-sliced", "model/3mf");
        reply(200, { ok: true, grams: 10, seconds: 600 });
      }, ms);
    });
  });
  return new Promise((r) => f.server.listen(0, "127.0.0.1", () => r(Object.assign(f, { url: `http://127.0.0.1:${(f.server.address() as AddressInfo).port}` }))));
}

let fakes: Fake[] = [];
beforeAll(async () => {
  fakes = await Promise.all([fakeSlicer(300), fakeSlicer(300), fakeSlicer(300)]);
});
afterEach(() => {
  for (const f of fakes) f.jobs.length = 0;
  setTrustedProxies(undefined);
  setEdition("self");
});
afterAll(() => fakes.forEach((f) => f.server.close()));

const threeMf = new Uint8Array([0x50, 0x4b, 3, 4]);

describe("slicer pool", () => {
  it("runs three slices at once on three slicers, and an export waits its turn", async () => {
    const backend = httpBackend(fakes.map((f) => f.url).join(","), { pollMs: 50 });
    const t = Date.now();
    const slices = [backend.slice(threeMf), backend.slice(threeMf), backend.slice(threeMf)];
    await new Promise((r) => setTimeout(r, 30));
    const exported = backend.exportPrintable!(threeMf);
    const results = await Promise.all(slices);
    expect(results.every((r) => r.grams === 10)).toBe(true);
    expect(fakes.map((f) => f.jobs.filter((j) => j === "/slice").length)).toEqual([1, 1, 1]);
    // All three slicers were busy: the export went once one came free, never as a second job on a busy one.
    expect(Buffer.from(await exported).toString()).toBe("PK-sliced");
    expect(Date.now() - t).toBeGreaterThanOrEqual(550);
    expect(fakes.flatMap((f) => f.jobs).filter((j) => j === "/export")).toHaveLength(1);
  });

  it("moves on when a slicer turns the job away as busy", async () => {
    const liar = await fakeSlicer(300, true);
    try {
      liar.busy = 1;
      const pool = new SlicerPool([liar.url, fakes[0].url], { pollMs: 50 });
      const used = await pool.claim(async (u) => {
        const r = await fetch(new URL("/slice", u), { method: "POST", body: "x" });
        return r.status === 503 ? null : u;
      });
      expect(used).toBe(fakes[0].url);
    } finally {
      liar.server.close();
    }
  });

  it("gives up with a plain message when every slicer stays busy", async () => {
    const pool = new SlicerPool([fakes[0].url], { pollMs: 20 });
    fakes[0].busy = 1;
    try {
      await expect(pool.claim(async () => "never", 100)).rejects.toThrow(/stayed busy/);
    } finally {
      fakes[0].busy = 0;
    }
  });
});

describe("forwarded visitor addresses", () => {
  it("believes cf-connecting-ip only from the tunnel", async () => {
    setTrustedProxies("172.18.0.9");
    expect(trustsForwarding("172.18.0.9")).toBe(true);
    expect(trustsForwarding("::ffff:172.18.0.9")).toBe(true);
    // Another container on the same network sending the header is ignored.
    expect(trustsForwarding("172.18.0.4")).toBe(false);
    expect(trustsForwarding(undefined)).toBe(false);
  });

  it("looks the tunnel up by name", async () => {
    setTrustedProxies("localhost");
    await refreshTrustedProxies(true);
    expect(trustsForwarding("127.0.0.1") || trustsForwarding("::1")).toBe(true);
    expect(trustsForwarding("10.1.2.3")).toBe(false);
  });

  it("without a tunnel named: self-hosted believes it as before, hosted never", () => {
    expect(trustsForwarding("10.1.2.3")).toBe(true);
    setEdition("hosted");
    expect(trustsForwarding("10.1.2.3")).toBe(false);
  });
});
