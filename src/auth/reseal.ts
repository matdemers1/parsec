import type { Sql } from "../db/index.ts";
import { decryptSecret, encryptSecret, keyId, sealedWith } from "./totp.ts";

/**
 * Every column that holds a sealed secret (PARSEC-T-24.1). A new sealed column is added here, or rotating
 * PARSEC_SECRET_KEY leaves it behind under the old key.
 */
export const SEALED_COLUMNS: { table: string; key: string; column: string; where?: string }[] = [
  { table: "credentials", key: "user_id", column: "totp_secret" },
  { table: "credentials", key: "user_id", column: "totp_pending" },
  { table: "printer_lan", key: "printer_id", column: "access_code" },
  { table: "share_links", key: "id", column: "token_sealed" },
  { table: "alert_settings", key: "user_id", column: "bark_url" },
  { table: "bambu_accounts", key: "id", column: "access_token" },
  { table: "bambu_accounts", key: "id", column: "refresh_token" },
  { table: "app_keys", key: "name", column: "value", where: "name = 'vapid_private'" },
];

/**
 * Seals every secret again under `kek`: anything sealed by a retired key, or before key ids, is opened and sealed with
 * the current key. Safe to run twice. Run it after setting a new PARSEC_SECRET_KEY with the old one in
 * PARSEC_SECRET_KEY_OLD; once it reports nothing left, the old key can go.
 */
export async function resealSecrets(sql: Sql, kek: string): Promise<{ resealed: number; byColumn: Record<string, number> }> {
  const current = keyId(kek);
  const byColumn: Record<string, number> = {};
  let resealed = 0;
  for (const c of SEALED_COLUMNS) {
    const rows = await sql.unsafe<{ k: string; v: string }[]>(
      `select ${c.key}::text as k, ${c.column} as v from ${c.table} where ${c.column} is not null${c.where ? ` and ${c.where}` : ""}`,
    );
    let n = 0;
    for (const r of rows) {
      if (sealedWith(r.v) === current) continue;
      const again = encryptSecret(decryptSecret(r.v, kek), kek);
      await sql.unsafe(`update ${c.table} set ${c.column} = $1 where ${c.key}::text = $2`, [again, r.k]);
      n++;
    }
    byColumn[`${c.table}.${c.column}`] = n;
    resealed += n;
  }
  return { resealed, byColumn };
}
