/** How colours compare, for matching a file's colours to filaments: used by the import and by the pages that show it. */

/** sRGB #RRGGBB to CIE L*a*b* (D65). */
function lab(hex: string): [number, number, number] {
  const lin = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const xyz = [
    (0.4124 * lin[0] + 0.3576 * lin[1] + 0.1805 * lin[2]) / 0.95047,
    0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2],
    (0.0193 * lin[0] + 0.1192 * lin[1] + 0.9505 * lin[2]) / 1.08883,
  ].map((v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116));
  return [116 * xyz[1] - 16, 500 * (xyz[0] - xyz[1]), 200 * (xyz[1] - xyz[2])];
}

/** How far apart two colours look (CIEDE2000 ΔE): about 2 is just noticeable, over 10 is plainly another colour. */
export function colourDistance(x: string, y: string): number {
  const [L1, a1, b1] = lab(x), [L2, a2, b2] = lab(y);
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2), Cm = (C1 + C2) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1, a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2);
  const h = (b: number, a: number) => (b === 0 && a === 0 ? 0 : (Math.atan2(b, a) / rad + 360) % 360);
  const h1 = h(b1, a1p), h2 = h(b2, a2p);
  const dL = L2 - L1, dC = C2p - C1p;
  let dh = h2 - h1;
  if (C1p * C2p === 0) dh = 0;
  else if (dh > 180) dh -= 360;
  else if (dh < -180) dh += 360;
  const dH = 2 * Math.sqrt(C1p * C2p) * Math.sin((dh / 2) * rad);
  const Lm = (L1 + L2) / 2, Cmp = (C1p + C2p) / 2;
  let hm = h1 + h2;
  if (C1p * C2p !== 0) hm = Math.abs(h1 - h2) > 180 ? (h1 + h2 + (h1 + h2 < 360 ? 360 : -360)) / 2 : (h1 + h2) / 2;
  const T = 1 - 0.17 * Math.cos((hm - 30) * rad) + 0.24 * Math.cos(2 * hm * rad) + 0.32 * Math.cos((3 * hm + 6) * rad) - 0.2 * Math.cos((4 * hm - 63) * rad);
  const SL = 1 + (0.015 * (Lm - 50) ** 2) / Math.sqrt(20 + (Lm - 50) ** 2), SC = 1 + 0.045 * Cmp, SH = 1 + 0.015 * Cmp * T;
  const RT = -2 * Math.sqrt(Cmp ** 7 / (Cmp ** 7 + 25 ** 7)) * Math.sin(60 * Math.exp(-(((hm - 275) / 25) ** 2)) * rad);
  return Math.sqrt((dL / SL) ** 2 + (dC / SC) ** 2 + (dH / SH) ** 2 + RT * (dC / SC) * (dH / SH));
}

/** Over this ΔE the import says which filament stood in for a colour. */
export const COLOUR_WARN = 10;

/** The colours people sort a shelf by, in the order it shows them. */
export const FAMILIES = ["White", "Gray", "Black", "Brown", "Red", "Orange", "Yellow", "Green", "Blue", "Purple", "Pink"] as const;
export type Family = (typeof FAMILIES)[number];

const lch = (hex: string) => {
  const [L, a, b] = lab(hex);
  return { L, C: Math.hypot(a, b), H: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 };
};
/** Where each hue starts, in L*C*h degrees: the sRGB primaries sit at 40 (red), 103 (yellow), 136 (green), 306 (blue). */
const HUES: [Family, number, number][] = [
  ["Red", 12, 47],
  ["Orange", 47, 74],
  ["Yellow", 74, 106],
  ["Green", 106, 185],
  ["Blue", 185, 305],
  ["Purple", 305, 335],
  ["Pink", 335, 372],
];

/** Which colour a filament is, in one word: navy and cyan are both Blue, beige and bronze are Brown. */
export function familyOf(hex: string): Family {
  const { L, C, H } = lch(hex);
  if (L > 88 && C < 14) return "White";
  if (C < 10 || (L < 20 && C < 14)) return L < 32 ? "Black" : L > 90 ? "White" : "Gray";
  const h = H < 12 ? H + 360 : H;
  // Muted yellows and oranges are browns: beige, tan, wood, bronze.
  if (h >= 47 && h < 109 && (C < 38 || (L < 52 && C < 62))) return "Brown";
  if (h >= 12 && h < 47 && L < 45 && C < (h >= 38 ? 52 : 34)) return "Brown";
  if (h >= 12 && h < 47 && ((L > 60 && C < 42) || (L > 58 && h < 30))) return "Pink";
  // Lavender has a blue's hue without a blue's strength.
  if (h >= 288 && h < 305 && C < 56) return "Purple";
  return HUES.find(([, from, to]) => h >= from && h < to)![0];
}

/** Whether a colour is that one or near enough to be looked for under it: "blue" finds teal and blue-gray too. */
export function closeTo(hex: string, f: Family): boolean {
  if (familyOf(hex) === f) return true;
  const { L, C, H } = lch(hex);
  if (f === "White") return L > 82 && C < 22;
  if (f === "Gray") return C < 16 && L > 25 && L < 90;
  if (f === "Black") return L < 32 && C < 9;
  if (f === "Brown") return H >= 40 && H < 100 && C >= 10 && C < 48;
  const [, from, to] = HUES.find(([n]) => n === f)!;
  const wide = f === "Red" ? 10 : 18;
  const h = H < from - wide ? H + 360 : H;
  // Warm neighbours are browns when they're dull; dull blues and greens are still blue and green.
  const dull = ["Red", "Orange", "Yellow"].includes(f) ? 36 : 8;
  return C >= dull && h >= from - wide && h < to + wide && (f !== "Yellow" || L > 60);
}

/** The colour a search word names ("blues", "grey"), if it names one. */
export function familyWord(word: string): Family | null {
  const w = word.trim().toLowerCase().replace(/^grey/, "gray").replace(/s$/, "");
  return FAMILIES.find((f) => f.toLowerCase() === w) ?? null;
}
