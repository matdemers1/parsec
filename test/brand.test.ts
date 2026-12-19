import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";
import { BRAND, brandIndex, brandManifest, publicBrand, setBrand, supportLine, type Brand } from "../src/brand.ts";
import { createApp } from "../src/server.ts";

/** PARSEC-T-24.4: the product's name, domain, support address and icon come from config. */

const START: Brand = { ...BRAND };
afterEach(() => setBrand(START));
const app = createApp(() => null);

describe("the brand", () => {
  it("is Parsec unless configured", () => {
    expect(BRAND.name).toBe("Parsec");
    expect(supportLine()).toBe("ask whoever runs this Parsec");
  });

  it("names the page, the installed app and its icon", () => {
    const html = readFileSync("web/index.html", "utf8");
    const manifest = readFileSync("web/public/manifest.webmanifest", "utf8");
    const b: Brand = { name: "Printwell Cloud", domain: "printwell.test", supportEmail: "help@printwell.test", logoFile: "/srv/brand/logo.png" };
    const page = brandIndex(html, b);
    expect(page).toContain("<title>Printwell Cloud</title>");
    expect(page).not.toContain("<title>Parsec</title>");
    expect(page).toContain('<link rel="icon" href="/brand/logo" type="image/png" />');
    const meta = /<meta name="parsec-brand" content="([^"]+)"/.exec(page)![1].replace(/&quot;/g, '"').replace(/&amp;/g, "&");
    expect(JSON.parse(meta)).toEqual({ name: "Printwell Cloud", domain: "printwell.test", supportEmail: "help@printwell.test", logo: "/brand/logo" });
    const m = JSON.parse(brandManifest(manifest, b));
    expect(m).toMatchObject({ name: "Printwell Cloud", short_name: "Printwell", icons: [{ src: "/brand/logo", type: "image/png" }] });
    expect(supportLine(b)).toBe("write to help@printwell.test");
    // A name can't break out of the page.
    expect(brandIndex(html, { ...b, name: '</title><script>x</script>' })).not.toContain("<script>x");
  });

  it("the session tells the web app, and /brand/logo serves the icon", async () => {
    const dir = mkdtempSync(join(tmpdir(), "brand-"));
    const logo = join(dir, "logo.svg");
    writeFileSync(logo, '<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect((await app.request("/brand/logo")).status).toBe(404);
    setBrand({ name: "Printwell", logoFile: logo, supportEmail: "help@printwell.test" });
    const s = (await (await app.request("/api/auth/session")).json()) as { brand: ReturnType<typeof publicBrand> };
    expect(s.brand).toMatchObject({ name: "Printwell", logo: "/brand/logo", supportEmail: "help@printwell.test" });
    const r = await app.request("/brand/logo");
    expect(r.headers.get("content-type")).toBe("image/svg+xml");
    expect(await r.text()).toContain("<svg");
  });
});

// Every user-facing string says BRAND.name, never "Parsec" itself. Comments, code names (X-Parsec-*, parsec-…,
// PARSEC_*) and SQL comments are fine. The relay app, the CLI and migrations aren't the hosted product's text.
describe("no hard-coded product name in user-facing text", () => {
  const WORD = /(?<![-\w/.$])Parsec(?![-\w])/;
  const SKIP = [/^src\/relay\//, /^src\/lan\//, /^src\/cli\//, /^src\/db\//, /^src\/shared\//, /^src\/brand\.ts$/, /^web\/src\/lib\/brand\.ts$/];
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
    });
  it("in the server and the web app", () => {
    const found: string[] = [];
    for (const file of [...files("src"), ...files("web/src")].filter((f) => !SKIP.some((re) => re.test(f)))) {
      const text = readFileSync(file, "utf8");
      const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const visit = (n: ts.Node) => {
        // sql`…` holds SQL, whose comments are for us.
        if (ts.isTaggedTemplateExpression(n) && n.tag.getText(sf) === "sql") return;
        const literal = ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n) || ts.isJsxText(n);
        if (literal && WORD.test(n.getText(sf)) && !(ts.isPropertyAssignment(n.parent) && n.parent.name === n)) {
          found.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}: ${n.getText(sf).trim().slice(0, 80)}`);
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    expect(found).toEqual([]);
  });
});
