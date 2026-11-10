/**
 * LEGO colours to Bambu PLA Basic (PARSEC-REQ-017): nearest by CIEDE2000, then small colours folded into
 * a filament that is already being bought, so the build uses as few spools as it can. The owner confirms.
 */

/** LEGO colour values (Rebrickable's published RGB for each colour name). */
export const LEGO_HEX: Record<string, string> = {
  "Light Bluish Gray": "#A0A5A9",
  "Dark Bluish Gray": "#6C6E68",
  Black: "#05131D",
  "Dark Tan": "#958A73",
  Tan: "#E4CD9E",
  White: "#FFFFFF",
  Blue: "#0055BF",
  "Dark Red": "#720E0F",
  Red: "#C91A09",
  Yellow: "#F2CD37",
  "Reddish Brown": "#582A12",
  "Medium Nougat": "#AA7D55",
  Orange: "#FE8A18",
  Green: "#237841",
  "Dark Blue": "#0A3463",
  "Medium Azure": "#36AEBF",
  "Olive Green": "#9B9A5A",
  Pink: "#FC97AC",
  "Dark Green": "#184632",
  "Bright Light Blue": "#9FC3E9",
};

export interface Filament {
  code: string;
  name: string;
  hex: string;
}

type Lab = [number, number, number];

export function hexToLab(hex: string): Lab {
  const h = hex.replace("#", "");
  const rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const [r, g, b] = rgb;
  const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

/** CIEDE2000 colour difference. */
export function deltaE00(a: Lab, b: Lab): number {
  const [L1, a1, b1] = a, [L2, a2, b2] = b;
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2);
  const Cm = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1, a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2);
  const h = (x: number, y: number) => (x === 0 && y === 0 ? 0 : (Math.atan2(y, x) / rad + 360) % 360);
  const h1p = h(a1p, b1), h2p = h(a2p, b2);
  const dLp = L2 - L1, dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * rad);
  const Lmp = (L1 + L2) / 2, Cmp = (C1p + C2p) / 2;
  let hmp = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) > 180) hmp = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
    else hmp = (h1p + h2p) / 2;
  }
  const T = 1 - 0.17 * Math.cos((hmp - 30) * rad) + 0.24 * Math.cos(2 * hmp * rad) + 0.32 * Math.cos((3 * hmp + 6) * rad) - 0.2 * Math.cos((4 * hmp - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hmp - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cmp ** 7 / (Cmp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lmp - 50) ** 2) / Math.sqrt(20 + (Lmp - 50) ** 2);
  const Sc = 1 + 0.045 * Cmp, Sh = 1 + 0.015 * Cmp * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh));
}

export interface Proposal {
  lego: string;
  legoHex: string;
  code: string;
  deltaE: number;
  /** Why it got this filament: 'nearest', or 'merged' into a filament a bigger colour already uses. */
  reason: "nearest" | "merged";
}

/** Below this many kg a colour joins its nearest already-bought filament rather than adding a spool. */
export const MERGE_KG = 0.3;

export function proposeMapping(colours: { lego: string; kg: number }[], palette: Filament[]): Proposal[] {
  const labs = new Map(palette.map((f) => [f.code, hexToLab(f.hex)]));
  const nearest = (hex: string, among: Filament[]) => {
    const lab = hexToLab(hex);
    let best = among[0], bestE = Infinity;
    for (const f of among) {
      const e = deltaE00(lab, labs.get(f.code)!);
      if (e < bestE) [best, bestE] = [f, e];
    }
    return { code: best.code, deltaE: bestE };
  };
  const out = new Map<string, Proposal>();
  const big = colours.filter((c) => c.kg >= MERGE_KG);
  for (const c of big) {
    const hex = LEGO_HEX[c.lego] ?? "#808080";
    out.set(c.lego, { lego: c.lego, legoHex: hex, ...nearest(hex, palette), reason: "nearest" });
  }
  const used = palette.filter((f) => [...out.values()].some((p) => p.code === f.code));
  for (const c of colours.filter((c) => c.kg < MERGE_KG)) {
    const hex = LEGO_HEX[c.lego] ?? "#808080";
    const own = nearest(hex, palette);
    // Already-used filament if one exists; a colour that is its own nearest match anyway stays 'nearest'.
    if (used.length > 0) {
      const merged = nearest(hex, used);
      out.set(c.lego, { lego: c.lego, legoHex: hex, ...merged, reason: merged.code === own.code ? "nearest" : "merged" });
    } else out.set(c.lego, { lego: c.lego, legoHex: hex, ...own, reason: "nearest" });
  }
  return colours.map((c) => out.get(c.lego)!);
}

/** Spools to buy: grams plus 15% for purge, failures and spare, in 1 kg spools. */
export function spoolsFor(grams: number): number {
  return Math.ceil((grams * 1.15) / 1000);
}
