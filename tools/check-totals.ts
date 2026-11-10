// Print catalogue totals at a few scales, to compare with docs/PLAN.md.
import { sql } from "../src/db/index.ts";
import { loadParts, totals } from "../src/domain/model.ts";
import { DEFAULT_SETTINGS } from "../src/domain/settings.ts";
for (const scale of [2, 2.5, 3]) {
  const parts = await loadParts(sql, { ...DEFAULT_SETTINGS, scale });
  const t = totals(parts);
  const kg = (g: number) => (g / 1000).toFixed(1);
  console.log(`${scale * 100}%: ${t.parts} parts ${t.pieces} pcs | strength ${kg(t.grams.strength)} kg, standard ${kg(t.grams.standard)} kg, mix ${kg(t.grams.mix)} kg | printer-days strength ${(t.seconds.strength / 86400).toFixed(0)} mix ${(t.seconds.mix / 86400).toFixed(0)} | split ${t.split.parts} (${t.split.pieces} pcs): ${parts.filter((p) => p.fit.needsSplit).map((p) => p.elem).join(",")} | H2S-only ${t.h2sOnly.parts} (${t.h2sOnly.pieces} pcs)`);
}
await sql.end();
