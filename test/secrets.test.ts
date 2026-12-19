import { createCipheriv, randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { upsertOwner } from "../src/auth/login.ts";
import { resealSecrets } from "../src/auth/reseal.ts";
import { decryptSecret, encryptSecret, keyId, retireKeys, sealedWith } from "../src/auth/totp.ts";
import { config } from "../src/config.ts";
import { migrate, sql } from "../src/db/index.ts";

/** PARSEC-T-24.1: sealed secrets name their key, so PARSEC_SECRET_KEY can be changed without losing them. */

const OLD = randomBytes(32).toString("base64");
const NEW = randomBytes(32).toString("base64");

// The format before key ids: iv.ciphertext.tag.
function legacySeal(plaintext: string, kek: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", Buffer.from(kek, "base64").subarray(0, 32), iv);
  const enc = Buffer.concat([c.update(plaintext, "utf8"), c.final()]);
  return [iv, enc, c.getAuthTag()].map((b) => b.toString("base64url")).join(".");
}

beforeAll(async () => {
  await sql.unsafe("drop schema if exists public cascade; create schema public;");
  await migrate();
}, 60_000);
afterEach(() => retireKeys([]));
afterAll(async () => {
  await sql.end();
});

describe("sealed secrets and key rotation", () => {
  it("a new secret names its key; one sealed before key ids still opens", () => {
    const s = encryptSecret("12345678", OLD);
    expect(sealedWith(s)).toBe(keyId(OLD));
    expect(decryptSecret(s, OLD)).toBe("12345678");
    expect(sealedWith(legacySeal("abc", OLD))).toBeNull();
    expect(decryptSecret(legacySeal("abc", OLD), OLD)).toBe("abc");
  });

  it("after a key change, old secrets open with the old key retired, and not without it", () => {
    const s = encryptSecret("12345678", OLD);
    const legacy = legacySeal("abc", OLD);
    expect(() => decryptSecret(s, NEW)).toThrow(/PARSEC_SECRET_KEY_OLD/);
    expect(() => decryptSecret(legacy, NEW)).toThrow();
    retireKeys([OLD]);
    expect(decryptSecret(s, NEW)).toBe("12345678");
    expect(decryptSecret(legacy, NEW)).toBe("abc");
    // New secrets are sealed with the current key only.
    expect(sealedWith(encryptSecret("x", NEW))).toBe(keyId(NEW));
  });

  it("`secrets reseal` moves every stored secret to the new key, and running it again changes nothing", async () => {
    const userId = await upsertOwner({ sql, secretKey: config.secretKey, pepper: config.pepper }, "reseal@parsec.test", "reseal-test-password");
    await sql`update credentials set totp_secret = ${legacySeal("TOTPSECRET", OLD)} where user_id = ${userId}`;
    await sql`insert into app_keys (name, value) values ('vapid_private', ${encryptSecret("vapid-key", OLD)}), ('vapid_public', 'not-sealed')`;
    retireKeys([OLD]);
    const r = await resealSecrets(sql, NEW);
    expect(r.resealed).toBe(2);
    expect(r.byColumn).toMatchObject({ "credentials.totp_secret": 1, "app_keys.value": 1 });
    expect((await resealSecrets(sql, NEW)).resealed).toBe(0);
    retireKeys([]);
    const [c] = await sql<{ totp_secret: string }[]>`select totp_secret from credentials where user_id = ${userId}`;
    expect(decryptSecret(c.totp_secret, NEW)).toBe("TOTPSECRET");
    const [k] = await sql<{ value: string }[]>`select value from app_keys where name = 'vapid_private'`;
    expect(decryptSecret(k.value, NEW)).toBe("vapid-key");
    expect((await sql`select value from app_keys where name = 'vapid_public'`)[0].value).toBe("not-sealed");
  });
});
