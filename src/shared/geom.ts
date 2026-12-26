/**
 * 2D geometry for plate layouts (PARSEC-T-8.1, PARSEC-T-8.2), shared by the server and the plate editor, so both
 * judge a layout the same way. Pure: no Node or DOM imports.
 *
 * A footprint is a part's outline seen from above as it rests on the bed: outer loops in mm, centred on the oriented
 * bounding box's centre, holes ignored. A placed piece is that outline turned `rot` degrees about its centre and
 * moved to (x, y), which is exactly how the 3MF places the mesh.
 */

export type Pt = [number, number];
export type Poly = Pt[];

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function bbox(polys: Poly[]): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of polys)
    for (const [x, y] of p) {
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
  return { x0, y0, x1, y1 };
}

/** Signed area: positive when counter-clockwise. */
export function area(p: Poly): number {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j][0] - p[i][0]) * (p[j][1] + p[i][1]);
  return a / 2;
}

/** Turn by `deg` about the origin, scale, then move. */
export function place(polys: Poly[], x: number, y: number, deg: number, scale = 1): Poly[] {
  const r = (deg * Math.PI) / 180, c = Math.cos(r) * scale, s = Math.sin(r) * scale;
  return polys.map((p) => p.map(([px, py]) => [x + c * px - s * py, y + s * px + c * py] as Pt));
}

export function inside(pt: Pt, p: Poly): boolean {
  let hit = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i], [xj, yj] = p[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

function segDist(a: Pt, b: Pt, c: Pt, d: Pt): number {
  const cross = (o: Pt, p: Pt, q: Pt) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const d1 = cross(a, b, c), d2 = cross(a, b, d), d3 = cross(c, d, a), d4 = cross(c, d, b);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  const ptSeg = (p: Pt, s: Pt, e: Pt) => {
    const dx = e[0] - s[0], dy = e[1] - s[1];
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - s[0]) * dx + (p[1] - s[1]) * dy) / l2)) : 0;
    return Math.hypot(p[0] - s[0] - t * dx, p[1] - s[1] - t * dy);
  };
  return Math.min(ptSeg(a, c, d), ptSeg(b, c, d), ptSeg(c, a, b), ptSeg(d, a, b));
}

/** Gap between two outlines, 0 when they touch, cross or one holds the other. Stops early once under `stop`. */
export function gap(a: Poly[], b: Poly[], stop = 0): number {
  const ba = bbox(a), bb = bbox(b);
  const boxGap = Math.max(ba.x0 - bb.x1, bb.x0 - ba.x1, ba.y0 - bb.y1, bb.y0 - ba.y1, 0);
  if (boxGap > stop) return boxGap;
  for (const p of a) for (const q of b) if (inside(p[0], q) || inside(q[0], p)) return 0;
  let best = Infinity;
  for (const p of a)
    for (const q of b)
      for (let i = 0, i0 = p.length - 1; i < p.length; i0 = i++)
        for (let j = 0, j0 = q.length - 1; j < q.length; j0 = j++) {
          const d = segDist(p[i0], p[i], q[j0], q[j]);
          if (d < best) {
            best = d;
            if (best < stop) return best;
          }
        }
  return best;
}

export interface Placement {
  /** The piece's outline at print scale, already turned and moved. */
  outline: Poly[];
}

export type Problem = { i: number; kind: "edge" } | { i: number; kind: "reach" } | { i: number; kind: "exclude" } | { i: number; kind: "overlap"; j: number };

/**
 * What's wrong with a layout: pieces off the bed, in an excluded zone (the X1C's purge corner), or closer than
 * `spacing` to another piece. Edges and excluded zones allow the piece right up to them. `reach`: on a two-nozzle
 * printer, the stretches of the bed (x from-to) one of which must hold every piece; the pieces outside the one that
 * holds the most are the ones to move.
 */
export function problems(pieces: Placement[], bed: { x: number; y: number }, exclude: { x: number; y: number; w: number; h: number }[], spacing: number, reach?: [number, number][] | null): Problem[] {
  const out: Problem[] = [];
  const boxes = pieces.map((p) => bbox(p.outline));
  for (const [i, b] of boxes.entries()) {
    if (b.x0 < -1e-6 || b.y0 < -1e-6 || b.x1 > bed.x + 1e-6 || b.y1 > bed.y + 1e-6) out.push({ i, kind: "edge" });
    for (const e of exclude) {
      const rect: Poly = [[e.x, e.y], [e.x + e.w, e.y], [e.x + e.w, e.y + e.h], [e.x, e.y + e.h]];
      if (gap(pieces[i].outline, [rect]) <= 1e-6) {
        out.push({ i, kind: "exclude" });
        break;
      }
    }
  }
  if (reach?.length) {
    const beyond = reach.map(([from, to]) => boxes.flatMap((b, i) => (b.x0 < from - 1e-6 || b.x1 > to + 1e-6 ? [i] : [])));
    for (const i of beyond.reduce((a, b) => (b.length < a.length ? b : a))) if (!out.some((p) => p.i === i && p.kind === "edge")) out.push({ i, kind: "reach" });
  }
  for (let i = 0; i < pieces.length; i++)
    for (let j = i + 1; j < pieces.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.x0 - b.x1 >= spacing || b.x0 - a.x1 >= spacing || a.y0 - b.y1 >= spacing || b.y0 - a.y1 >= spacing) continue;
      if (gap(pieces[i].outline, pieces[j].outline, spacing - 1e-6) < spacing - 1e-6) out.push({ i, kind: "overlap", j });
    }
  return out;
}

/** Ramer–Douglas–Peucker on a closed loop. */
export function simplify(p: Poly, tol: number): Poly {
  if (p.length <= 4) return p;
  // Split the loop at its two farthest-apart points (by index of extremes) and simplify each half.
  let a = 0, b = 0;
  for (let i = 1; i < p.length; i++) {
    if (p[i][0] < p[a][0]) a = i;
    if (p[i][0] > p[b][0]) b = i;
  }
  if (a === b) b = Math.floor(p.length / 2);
  const [i0, i1] = a < b ? [a, b] : [b, a];
  const rdp = (pts: Poly): Poly => {
    if (pts.length < 3) return pts;
    const [s, e] = [pts[0], pts[pts.length - 1]];
    let far = 0, idx = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const d = segDist(pts[i], pts[i], s, e);
      if (d > far) [far, idx] = [d, i];
    }
    if (far <= tol) return [s, e];
    const left = rdp(pts.slice(0, idx + 1));
    return [...left.slice(0, -1), ...rdp(pts.slice(idx))];
  };
  const first = rdp(p.slice(i0, i1 + 1));
  const second = rdp([...p.slice(i1), ...p.slice(0, i0 + 1)]);
  return [...first.slice(0, -1), ...second.slice(0, -1)];
}

export function rectPoly(w: number, d: number): Poly {
  return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
}
