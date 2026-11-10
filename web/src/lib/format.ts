export const kg = (g: number) => (g >= 10_000 ? `${(g / 1000).toFixed(0)} kg` : g >= 1000 ? `${(g / 1000).toFixed(1)} kg` : `${Math.round(g)} g`);
export const hours = (h: number) => (h >= 48 ? `${(h / 24).toFixed(0)} d` : h >= 1 ? `${Math.floor(h)}h ${String(Math.round((h % 1) * 60)).padStart(2, "0")}m` : `${Math.round(h * 60)} m`);
export const int = (n: number) => Math.round(n).toLocaleString("en-US");
export const pct = (n: number, digits = 1) => `${n.toFixed(digits)}%`;
export const printerName = (p: string) => (p === "x1c" ? "X1 Carbon" : "H2S");
export const plateName = (p: { printer: string; seq: number }) => `${p.printer === "x1c" ? "X1C" : "H2S"} #${String(p.seq).padStart(4, "0")}`;
export const date = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
export const ago = (iso: string) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 90) return "just now";
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};
/** Readable ink on a swatch. */
export const inkOn = (hex: string) => {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#1c1620" : "#f6ecdc";
};
