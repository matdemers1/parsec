/**
 * What a page looked like the last time, as grey blocks: sizes and places only, never a word of it. A refresh shows
 * them at once, so what loads lands where it already seemed to be. Kept in this browser, gone when you sign out.
 */
const KEY = "parsec.shapes";
const MOST = 40;
/** Further down than this isn't worth drawing: nobody sees it before the page is there. */
const DEEP = 2400;

/** x, y, width, height, corner, and what it is: 0 a card, 1 something on it (words, a picture, a button), 2 a card in a card. */
export type Block = [x: number, y: number, w: number, h: number, r: number, kind: 0 | 1 | 2];
export interface Shape {
  w: number;
  h: number;
  b: Block[];
}

/** Read each time: another tab may have kept some since. */
function shapes(): Record<string, Shape> {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Shape> | null) ?? {};
  } catch {
    return {};
  }
}

/** The same kind of page: another plate, another project. */
const kindOf = (name: string) => name.replace(/\?.*/, "").replace(/\/p\/[^/]+/, "/p/*").replace(/\/\d+(?=\/|$)/g, "/*");

/** How this looked last time, or else the last page of its kind; null if there's none, or the window was another size. */
export function shapeOf(name: string, width: number = innerWidth): Shape | null {
  const s = shapes();
  const kind = kindOf(name);
  const found = s[name] ?? s[Object.keys(s).filter((k) => kindOf(k) === kind).at(-1) ?? ""];
  return found && Math.abs(found.w - width) < 40 ? found : null;
}

export function keepShape(name: string, of: HTMLElement) {
  if (!of.getClientRects().length) return; // the sidebar, on a phone
  const s = shapes();
  delete s[name]; // the newest goes last
  s[name] = { w: innerWidth, ...measure(of) };
  for (const old of Object.keys(s).slice(0, -MOST)) delete s[old];
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // A private window, or full: the next refresh has plain placeholders.
  }
}

export function forgetShapes() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}

type Box = { l: number; t: number; r: number; b: number };
const within = (a: Box, b: Box): Box => ({ l: Math.max(a.l, b.l), t: Math.max(a.t, b.t), r: Math.min(a.r, b.r), b: Math.min(a.b, b.b) });
const seen = (c: string) => c !== "transparent" && !/,\s*0\)$|\/\s*0\)$/.test(c);

function measure(root: HTMLElement): { h: number; b: Block[] } {
  const at = root.getBoundingClientRect();
  const blocks: Block[] = [];
  const add = (x: Box, r: number, kind: Block[5]) => {
    const w = x.r - x.l, h = x.b - x.t;
    if (w >= 3 && h >= 2 && blocks.length < 500) blocks.push([x.l - at.left, x.t - at.top, w, h, Math.min(r, h / 2), kind].map(Math.round) as Block);
  };
  const walk = (el: Element, clip: Box, inCard: boolean) => {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return;
    const q = el.getBoundingClientRect();
    if (q.top - at.top > DEEP || (cs.position === "absolute" && q.width <= 1)) return;
    const box = within({ l: q.left, t: q.top, r: q.right, b: q.bottom }, clip);
    const round = parseFloat(cs.borderTopLeftRadius) || 0;
    if (/^(svg|img|canvas|video|input|select|textarea)$/i.test(el.tagName)) return add(box, round || 4, 1);
    let card = inCard;
    if (el !== root && seen(cs.backgroundColor)) {
      if (q.height <= 56) return add(box, round, 1); // a button, a bar, a row that's picked
      add(box, round, inCard ? 2 : 0);
      card = true;
    }
    const inner = cs.overflowX === "visible" ? clip : box;
    for (const n of el.childNodes) {
      if (n instanceof Element) walk(n, inner, card);
      else if (n.nodeType === Node.TEXT_NODE && n.textContent!.trim()) {
        const range = document.createRange();
        range.selectNodeContents(n);
        for (const l of [...range.getClientRects()].slice(0, 6)) add(within({ l: l.left, t: l.top + l.height * 0.22, r: l.right, b: l.bottom - l.height * 0.22 }, inner), 5, 1);
      }
    }
  };
  walk(root, { l: -1e5, t: -1e5, r: 1e5, b: 1e5 }, false);
  return { h: Math.round(at.height), b: blocks };
}
