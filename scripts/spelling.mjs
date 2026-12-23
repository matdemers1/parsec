// Text people see is in American English. Finds British spellings in the strings and JSX text of src/ and web/src,
// and in the docs people read,
// leaving out what isn't prose: names in code, SQL, URLs, keys. `--fix` rewrites them. test/spelling.test.ts runs it.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const WORDS = [
  [/(colour)(?=s?\b|ed\b|ing\b|ful\b|less\b|-)/, "color"], [/grey/, "gray"], [/centred\b/, "centered"], [/centre(?=s?\b)/, "center"], [/centring\b/, "centering"],
  [/catalogued\b/, "cataloged"], [/cataloguing\b/, "cataloging"], [/catalogue(?!d)/, "catalog"], [/licence/, "license"], [/(?<=\b|milli|centi|kilo)metre/, "meter"], [/\blitre/, "liter"], [/tonne/, "metric ton"],
  [/modell(?=ed|ing)/, "model"], [/labell(?=ed|ing)/, "label"], [/cancell(?=ed\b|ing\b)/, "cancel"], [/travell(?=ed|ing|er)/, "travel"],
  [/enrol(?=s?\b|ment)/, "enroll"], [/fibre/, "fiber"], [/behaviour/, "behavior"], [/neighbour/, "neighbor"], [/favourite/, "favorite"],
  [/artefact/, "artifact"], [/\btyre/, "tire"], [/\btowards\b/, "toward"], [/\bafterwards\b/, "afterward"], [/anti-?clockwise/, "counterclockwise"],
  [/\blearnt\b/, "learned"], [/\bspelt\b/, "spelled"], [/aluminium/, "aluminum"], [/programme(?=s?\b)/, "program"], [/judgement/, "judgment"],
  [/(?<=organ|recogn|summar|normal|standard|custom|optim|util|real|final|initial|author|synchron|categor|prioriti|minim|maxim|special|visual|local|apolog)is(?=e|ing|ation)/, "iz"],
].map(([re, to]) => [new RegExp(re.source, "gi"), to]);

const cased = (from, to) => (from === from.toUpperCase() ? to.toUpperCase() : from[0] === from[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to);
export const american = (text) => WORDS.reduce((t, [re, to]) => t.replace(re, (m) => cased(m, to)), text);

/** A string that names something rather than says something: one bare word or key, a path, a class list, SQL. */
function isName(node, text) {
  const p = node.parent;
  if (/\b(select|insert into|update|delete from|alter table)\b[\s\S]*\b(from|set|values|table|where)\b/i.test(text)) return true;
  if (/^(GET|POST|PUT|PATCH|DELETE) \//.test(text) || /gl_FragColor|gl_Position/.test(text)) return true;
  // "1 color" / "2 colors": a bare word picked by a count is text.
  if (ts.isConditionalExpression(p) && /^[a-z]+$/.test(text)) return false;
  if (ts.isImportDeclaration(p) || ts.isLiteralTypeNode(p) || ts.isElementAccessExpression(p)) return true;
  if (ts.isPropertyAssignment(p) && p.name === node) return true;
  if (ts.isJsxAttribute(p) && /^(className|id|htmlFor|to|href|name|type|value|src|viewBox)$/.test(p.name.getText())) return true;
  return /^\S*$/.test(text.trim()) && !/^[A-Z][a-z]+[.,:]?$/.test(text.trim());
}

export function findings(file, source) {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = [];
  const check = (node, name) => {
    const start = node.getStart(sf, false), text = source.slice(start, node.end);
    if (american(text) !== text) out.push({ file, start, end: node.end, line: sf.getLineAndCharacterOfPosition(start).line + 1, text, name });
  };
  const visit = (node) => {
    if (ts.isTaggedTemplateExpression(node) && /^(sql|tx|t|conn|db)$|sql/i.test(node.tag.getText(sf).split("<")[0])) {
      if (ts.isTemplateExpression(node.template)) node.template.templateSpans.forEach((s) => visit(s.expression));
      return;
    }
    if (ts.isJsxText(node)) check(node, false);
    else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) check(node, isName(node, node.text));
    else if (ts.isTemplateExpression(node)) {
      const whole = [node.head, ...node.templateSpans.map((s) => s.literal)];
      const prose = !isName(node, whole.map((w) => w.text).join("x"));
      whole.forEach((w) => check(w, !prose));
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Markdown, outside code spans, fences and link targets. */
export const americanDoc = (md) => md.split(/(```[\s\S]*?```|`[^`\n]*`|\]\([^)]*\)|https?:\/\/\S+)/).map((x, i) => (i % 2 ? x : american(x))).join("");
const DOCS = ["CHANGELOG.md", "README.md", "docs/API.md", "integrations/home-assistant/README.md"];
export const britishDocs = () => DOCS.filter((f) => { const t = readFileSync(f, "utf8"); return americanDoc(t) !== t; });

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
export const british = (names = false) => ["src", "web/src"].flatMap(walk).flatMap((f) => findings(f, readFileSync(f, "utf8"))).filter((x) => names || !x.name);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const all = british(process.argv.includes("--names"));
  if (process.argv.includes("--fix")) {
    for (const file of new Set(all.map((x) => x.file))) {
      let t = readFileSync(file, "utf8");
      for (const x of all.filter((y) => y.file === file).sort((a, b) => b.start - a.start)) t = t.slice(0, x.start) + american(t.slice(x.start, x.end)) + t.slice(x.end);
      writeFileSync(file, t);
    }
  }
  for (const f of britishDocs()) {
    console.log(`${f}: British spellings in its text`);
    if (process.argv.includes("--fix")) writeFileSync(f, americanDoc(readFileSync(f, "utf8")));
  }
  for (const x of all) console.log(`${x.file}:${x.line} ${x.name ? "[name] " : ""}${x.text.replace(/\s+/g, " ").slice(0, 170)}`);
  console.log(`${all.length} British spelling${all.length === 1 ? "" : "s"}`);
}
