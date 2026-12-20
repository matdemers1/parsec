import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { upsertOwner } from "../src/auth/login.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";
import { drainSends, failInterruptedSends, sendsRunning } from "../src/domain/sendPlate.ts";

/** PARSEC-T-25.8: deploys that don't break sends or run a migration twice. */

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
}, 60_000);
afterAll(async () => {
  await sql.end();
});

describe("deploy safety", () => {
  it("runs each migration once when several processes start at the same time", async () => {
    // Without the lock, the second runner would try `create table` again and fail.
    await Promise.all([migrate(), migrate(), migrate()]);
    const rows = await sql<{ name: string; n: number }[]>`select name, count(*)::int as n from schema_migrations group by name having count(*) > 1`;
    expect(rows).toEqual([]);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from schema_migrations`;
    expect(n).toBeGreaterThan(50);
    const [{ held }] = await sql<{ held: number }[]>`select count(*)::int as held from pg_locks where locktype = 'advisory'`;
    expect(held).toBe(0);
  }, 60_000);

  it("marks sends cut off by a restart as failed, and leaves finished ones alone", async () => {
    const userId = await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, "deploy@parsec.test", "deploy-test-password");
    const [p] = await sql<{ id: number }[]>`insert into printers (owner_id, code, name, model, bed_x, bed_y, bed_z) values (${userId}, 'dep', 'Dep', 'x1c', 256, 256, 250) returning id`;
    await sql`insert into printer_sends (printer_id, user_id, status) values (${p.id}, ${userId}, 'slicing'), (${p.id}, ${userId}, 'uploading'), (${p.id}, ${userId}, 'starting'), (${p.id}, ${userId}, 'sent')`;
    expect(await failInterruptedSends(sql)).toBe(3);
    const rows = await sql<{ status: string; error: string | null }[]>`select status, error from printer_sends order by id`;
    expect(rows.map((r) => r.status)).toEqual(["failed", "failed", "failed", "sent"]);
    expect(rows[0].error).toMatch(/restarted during this send/);
    expect(await failInterruptedSends(sql)).toBe(0);
  });

  it("drains at once when nothing is sending", async () => {
    expect(sendsRunning()).toBe(0);
    const t = Date.now();
    expect(await drainSends(5000)).toBe(true);
    expect(Date.now() - t).toBeLessThan(100);
  });
});
