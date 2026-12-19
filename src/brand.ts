import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";

/**
 * The product's name and the rest of its brand, from config (PARSEC-T-24.4), so a hosted install can be renamed
 * without touching code: page titles, the web app's text, the installed app's name and icon, notifications, the MCP
 * server's name and the server's own messages all read it. Unset, it's Parsec.
 *
 * - `PARSEC_BRAND_NAME`: the product name ("Parsec").
 * - `PARSEC_BRAND_DOMAIN`: the domain people know it by; defaults to BASE_URL's host.
 * - `PARSEC_SUPPORT_EMAIL`: where people write for help; unset, the app says "ask whoever runs it".
 * - `PARSEC_BRAND_LOGO`: an SVG or PNG file on the server, served at /brand/logo and used as the icon; unset, Parsec's.
 *
 * Code names stay as they are: the `parsec` CLI, `PARSEC_*` variables, `X-Parsec-*` headers, `parsec-…` file names.
 */
export interface Brand {
  name: string;
  domain: string;
  supportEmail: string | null;
  /** Path of the logo file on the server, or null for the built-in mark. */
  logoFile: string | null;
}

function fromEnv(env: NodeJS.ProcessEnv = process.env): Brand {
  const base = env.BASE_URL ?? "http://localhost:5183";
  let host = "localhost";
  try {
    host = new URL(base).host;
  } catch {
    /* a bad BASE_URL is reported by config */
  }
  const logo = env.PARSEC_BRAND_LOGO?.trim() || null;
  if (logo && !/\.(svg|png)$/i.test(logo)) throw new Error("PARSEC_BRAND_LOGO must be an .svg or .png file");
  return {
    name: env.PARSEC_BRAND_NAME?.trim() || "Parsec",
    domain: env.PARSEC_BRAND_DOMAIN?.trim() || host,
    supportEmail: env.PARSEC_SUPPORT_EMAIL?.trim() || null,
    logoFile: logo,
  };
}

/**
 * The brand. Read at call time where it can be: text built when a module loads keeps the name the server started
 * with, which is the only one a running server has.
 */
export const BRAND: Brand = fromEnv();

/** Tests only: change the brand for the next requests. */
export function setBrand(b: Partial<Brand>) {
  Object.assign(BRAND, b);
}

/** What the web app is told, in a <meta> tag on its page (read before it draws anything). */
export function publicBrand(b: Brand = BRAND) {
  return { name: b.name, domain: b.domain, supportEmail: b.supportEmail, logo: b.logoFile ? "/brand/logo" : null };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The SPA's index.html with the brand's title, icon and the meta tag the web app reads. */
export function brandIndex(html: string, b: Brand = BRAND): string {
  const pub = publicBrand(b);
  let out = html.replace(/<title>[^<]*<\/title>/, `<title>${esc(b.name)}</title>`);
  out = out.replace("</head>", `  <meta name="parsec-brand" content="${esc(JSON.stringify(pub))}" />\n  </head>`);
  if (pub.logo) out = out.replace(/<link rel="icon"[^>]*>/, `<link rel="icon" href="${pub.logo}" type="${logoType(b)}" />`);
  return out;
}

/** The installed app's manifest, with the brand's name and icon. */
export function brandManifest(json: string, b: Brand = BRAND): string {
  const m = JSON.parse(json) as { name?: string; short_name?: string; icons?: { src: string; sizes: string; type: string; purpose?: string }[] };
  m.name = b.name;
  m.short_name = b.name.length > 12 ? b.name.split(/\s+/)[0].slice(0, 12) : b.name;
  if (b.logoFile) m.icons = [{ src: "/brand/logo", sizes: "any", type: logoType(b), purpose: "any" }];
  return JSON.stringify(m, null, 2);
}

export function logoType(b: Brand = BRAND) {
  return extname(b.logoFile ?? "").toLowerCase() === ".png" ? "image/png" : "image/svg+xml";
}

/** The logo's bytes, or null when there's no logo file (or it's gone). */
export function logoBytes(b: Brand = BRAND): Buffer | null {
  return b.logoFile && existsSync(b.logoFile) ? readFileSync(b.logoFile) : null;
}

/** "write to <support>" or "ask whoever runs it", for messages that send people for help. */
export function supportLine(b: Brand = BRAND) {
  return b.supportEmail ? `write to ${b.supportEmail}` : `ask whoever runs this ${b.name}`;
}
