/**
 * The product's name and icon (PARSEC-T-24.4), from the <meta name="parsec-brand"> tag the server puts on the page
 * (src/brand.ts), read once before anything draws. Under Vite's dev server there's no tag: it's Parsec.
 * User-facing text says `BRAND.name`, never "Parsec" itself.
 */
export interface Brand {
  name: string;
  domain: string;
  supportEmail: string | null;
  /** The configured icon's URL, or null for the built-in mark. */
  logo: string | null;
}

function read(): Brand {
  const fallback: Brand = { name: "Parsec", domain: typeof location !== "undefined" ? location.host : "", supportEmail: null, logo: null };
  if (typeof document === "undefined") return fallback;
  const raw = document.querySelector('meta[name="parsec-brand"]')?.getAttribute("content");
  if (!raw) return fallback;
  try {
    return { ...fallback, ...(JSON.parse(raw) as Partial<Brand>) };
  } catch {
    return fallback;
  }
}

export const BRAND: Brand = read();

/** "write to <support>" or "ask whoever runs it", for text that sends people for help. */
export const supportLine = () => (BRAND.supportEmail ? `write to ${BRAND.supportEmail}` : `ask whoever runs this ${BRAND.name}`);
