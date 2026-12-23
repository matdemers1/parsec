import { Hono } from "hono";
import { z } from "zod";
import { check, clear, recordFailure } from "../auth/throttle.ts";
import { config } from "../config.ts";
import { sql } from "../db/index.ts";
import { capabilities } from "../edition.ts";
import { diag } from "../domain/diag.ts";
import { bearerOf, pairRelay, relayHub, resolveRelay, RELAY_PROTOCOL } from "../domain/relay.ts";
import { clientIp, type Env } from "./auth.ts";
import { BRAND } from "../brand.ts";

/**
 * What a relay itself calls (PARSEC-T-23.4), with no session: trading a pairing code for its secret, and fetching a
 * plate file it was asked to put on a printer. The WebSocket, /api/relay/ws, is upgraded in main.ts.
 */
export function relayRoutes() {
  const r = new Hono<Env>();
  r.use("*", async (c, next) => (capabilities().relay ? next() : c.json({ error: "relays are off on this server" }, 404)));

  /** A pairing code from Settings → its secret, once. Wrong codes slow down per address, like signing in. */
  r.post("/pair", async (c) => {
    const b = z
      .object({ code: z.string().min(4).max(20), name: z.string().max(60).optional(), version: z.string().max(40).optional() })
      .safeParse(await c.req.json().catch(() => null));
    if (!b.success) return c.json({ error: `send the pairing code from ${BRAND.name}'s Settings → Connections` }, 400);
    const ip = clientIp(c);
    const keys = { account: `relay-pair:${ip}`, ip };
    const t = await check(sql, keys);
    if (!t.allowed) {
      const seconds = Math.ceil(t.retryAfterMs / 1000);
      c.header("Retry-After", String(seconds));
      return c.json({ error: `too many tries; wait ${seconds} s` }, 429);
    }
    const paired = await pairRelay(sql, b.data.code, b.data);
    if (!paired) {
      await recordFailure(sql, keys);
      return c.json({ error: "that pairing code isn't valid: it may have expired (15 minutes) or been used. Make a new one in Settings → Connections" }, 401);
    }
    await clear(sql, keys);
    void diag(sql, "relay.paired", { message: `relay ${paired.name} paired`, detail: { relayId: paired.relayId } });
    const ws = `${config.baseUrl.replace(/^http/, "ws").replace(/\/$/, "")}/api/relay/ws`;
    return c.json({ relayId: paired.relayId, name: paired.name, token: paired.token, ws, protocol: RELAY_PROTOCOL });
  });

  /** A plate file waiting for this relay, by the key in its upload message. */
  r.get("/files/:key", async (c) => {
    const token = bearerOf(c.req.header("authorization"));
    const relay = token ? await resolveRelay(sql, token) : null;
    if (!relay) return c.json({ error: "that relay secret isn't valid" }, 401);
    const f = relayHub.file(relay.id, c.req.param("key"));
    if (!f) return c.json({ error: "no such file, or it's no longer waiting" }, 404);
    return new Response(Buffer.from(f.bytes), {
      headers: { "Content-Type": "application/octet-stream", "Content-Length": String(f.bytes.length), "Cache-Control": "no-store", "X-Parsec-File": f.name },
    });
  });
  return r;
}
