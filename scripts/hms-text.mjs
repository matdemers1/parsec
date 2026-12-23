#!/usr/bin/env node
// Refresh src/domain/hms-text.json: what Bambu's printer error codes mean (PARSEC-T-17.2).
// Bambu publishes them per printer family at e.bambulab.com/query.php (the same text Bambu Studio and Handy show).
// The file keeps each text once: `common` holds what every family agrees on, `models[prefix]` only what differs.
// Run: node scripts/hms-text.mjs
import { writeFileSync } from "node:fs";
import { american } from "./spelling.mjs";

// Serial number prefix → printer family. The prefix is the first three characters of a printer's serial.
const FAMILIES = { "00M": "X1 / X1C", "03W": "X1E", "01S": "P1P", "01P": "P1S", "22E": "P2S", "039": "A1", "030": "A1 mini", "093": "H2S", "094": "H2D" };

const tables = {};
for (const prefix of Object.keys(FAMILIES)) {
  const res = await fetch(`https://e.bambulab.com/query.php?lang=en&d=${prefix}`);
  if (!res.ok) throw new Error(`${prefix}: HTTP ${res.status}`);
  const j = await res.json();
  if (j.result !== 0) throw new Error(`${prefix}: result ${j.result}`);
  const pick = (list) => Object.fromEntries((list ?? []).filter((e) => e.intro?.trim()).map((e) => [e.ecode.toUpperCase(), american(e.intro.trim().replace(/\s+/g, " "))]));
  tables[prefix] = { hms: pick(j.data?.device_hms?.en), error: pick(j.data?.device_error?.en) };
  console.log(prefix, Object.keys(tables[prefix].hms).length, "hms,", Object.keys(tables[prefix].error).length, "error");
}

const out = { source: "https://e.bambulab.com/query.php", fetched: new Date().toISOString().slice(0, 10), families: FAMILIES, common: { hms: {}, error: {} }, models: {} };
for (const kind of ["hms", "error"]) {
  const texts = new Map();
  for (const [prefix, t] of Object.entries(tables)) for (const [code, text] of Object.entries(t[kind])) {
    if (!texts.has(code)) texts.set(code, new Map());
    texts.get(code).set(prefix, text);
  }
  for (const [code, byPrefix] of texts) {
    // The most common wording is the default; families that word it differently keep their own.
    const counts = new Map();
    for (const text of byPrefix.values()) counts.set(text, (counts.get(text) ?? 0) + 1);
    const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    out.common[kind][code] = best;
    for (const [prefix, text] of byPrefix) if (text !== best) ((out.models[prefix] ??= { hms: {}, error: {} })[kind][code] = text);
  }
}
writeFileSync(new URL("../src/domain/hms-text.json", import.meta.url), JSON.stringify(out));
console.log("common:", Object.keys(out.common.hms).length, "hms,", Object.keys(out.common.error).length, "error");
