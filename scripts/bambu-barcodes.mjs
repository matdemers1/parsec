#!/usr/bin/env node
// Refresh seed/bambu-barcodes.json: what the barcodes on Bambu's boxes and spools stand for, from the Open Filament
// Database (MIT, github.com/SimplyPrint/open-filament-database). Its article numbers are Bambu's color codes, the same as
// ours; the few entries without one are matched by line and color name, exactly or not at all.
// Run: node scripts/bambu-barcodes.mjs   (needs the GitHub CLI, signed in)
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const REPO = "SimplyPrint/open-filament-database";
const gh = (...args) => execFileSync("gh", ["api", ...args], { encoding: "utf8", maxBuffer: 1 << 28 });
const seed = (name) => JSON.parse(readFileSync(new URL(`../seed/${name}`, import.meta.url), "utf8"));

const commit = JSON.parse(gh(`repos/${REPO}/commits/main`)).sha;
const tree = JSON.parse(gh(`repos/${REPO}/git/trees/${commit}?recursive=1`));
if (tree.truncated) throw new Error("GitHub cut the file list short");
const paths = tree.tree.map((t) => t.path).filter((p) => /^data\/bambu_lab\/.*\.json$/.test(p));
const files = new Map();
for (let i = 0; i < paths.length; i += 100) {
  const some = paths.slice(i, i + 100);
  const ask = some.map((p, n) => `f${n}: object(expression: ${JSON.stringify(`${commit}:${p}`)}) { ... on Blob { text } }`).join("\n");
  const [owner, name] = REPO.split("/");
  const got = JSON.parse(gh("graphql", "-f", `query={ repository(owner: "${owner}", name: "${name}") { ${ask} } }`)).data.repository;
  some.forEach((p, n) => files.set(p, JSON.parse(got[`f${n}`].text)));
}

// Our colors: by code, and by line and name.
const plain = (s) => s.toLowerCase().replaceAll("grey", "gray").replace(/bambu( lab)?/g, "").replace(/[^a-z0-9+]/g, "");
const codes = new Set();
const byName = new Map();
const add = (line, c) => (codes.add(c.code), byName.set(`${plain(line)}/${plain(c.name)}`, c.code));
for (const [line, l] of Object.entries(seed("bambu-colours.json").lines)) for (const c of l.colours) add(line, c);
for (const [line, file] of [["PLA Basic", "bambu-pla-basic.json"], ["PETG HF", "bambu-petg-hf.json"]]) for (const c of seed(file).filaments) add(line, c);

const checks = (g) => {
  const d = g.padStart(14, "0");
  return /^\d{14}$/.test(d) && (10 - ([...d.slice(0, 13)].reduce((s, c, i) => s + Number(c) * (i % 2 ? 1 : 3), 0) % 10)) % 10 === Number(d[13]);
};
const found = new Map();
const skipped = [];
for (const [path, sizes] of files) {
  if (!path.endsWith("/sizes.json")) continue;
  const dir = path.slice(0, path.lastIndexOf("/"));
  const color = files.get(`${dir}/variant.json`).name;
  const line = files.get(`${dir.slice(0, dir.lastIndexOf("/"))}/filament.json`).name;
  for (const s of sizes) {
    const article = String(s.article_number ?? "");
    const code = codes.has(article) ? article : byName.get(`${plain(line)}/${plain(color)}`);
    // `ean` is the older name for `gtin`; `barcode_identifier` is the number on the spool's own label, not a GTIN.
    for (const [field, value] of [["gtin", s.gtin], ["ean", s.ean], ["label", s.barcode_identifier]]) {
      if (!value) continue;
      // As normalizeBarcode keeps them: a 12-digit code as 13 digits.
      const text = String(value).trim().replace(/^\d{12}$/, "0$&");
      if (!code || !(s.filament_weight > 0) || (field !== "label" && !checks(text))) {
        skipped.push(`${line} ${color}: ${text}`);
        continue;
      }
      if (!found.has(text)) found.set(text, new Set());
      found.get(text).add(`${code}/${s.filament_weight}`);
    }
  }
}
const barcodes = {};
for (const [text, of] of [...found].sort(([a], [b]) => (a < b ? -1 : 1))) {
  // One number for two different things can't be trusted for either.
  if (of.size > 1) skipped.push(`${text}: ${[...of].join(" or ")}`);
  else {
    const [code, grams] = [...of][0].split("/");
    barcodes[text] = [code, Number(grams)];
  }
}
const license = gh(`repos/${REPO}/contents/LICENSE?ref=${commit}`, "-H", "Accept: application/vnd.github.raw").trim();
const head = { source: `https://github.com/${REPO} at ${commit}, data/bambu_lab`, license, holds: "barcode: [color code, net grams]" };
const rows = Object.entries(barcodes).map(([t, v]) => `  ${JSON.stringify(t)}: ${JSON.stringify(v)}`);
writeFileSync(new URL("../seed/bambu-barcodes.json", import.meta.url), `${JSON.stringify(head, null, 1).slice(0, -2)},\n "barcodes": {\n${rows.join(",\n")}\n }\n}\n`);
console.log(`${rows.length} barcodes for ${new Set(Object.values(barcodes).map((v) => v[0])).size} colors`);
if (skipped.length) console.log(`left out:\n  ${skipped.join("\n  ")}`);
