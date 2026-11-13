import { bounds, type Triangles } from "./stl.ts";

/**
 * Technic axle holes, found in a mesh and cut wider (the hole allowance, migration 024). Bambu's xy_hole_compensation
 * only widens a hole that plastic closes all the way round, so where a slot opens the hole to the outside (4211865's
 * axle end has one for a third of its length) it left the hole at its modelled size and the axle met a ridge. Instead
 * the cross itself is found, grown by the allowance and added to the object as a negative part, which Bambu cuts from
 * every layer alike. The pin end's round bore is left alone.
 */

type P2 = [number, number];

// u, v across the hole and w along it: cyclic, so a CCW polygon in (u, v) stays outward-facing in (x, y, z).
const AXES: [number, number, number][] = [
  [0, 1, 2],
  [1, 2, 0],
  [2, 0, 1],
];

/** The section of the mesh at w = h: segments in (u, v). */
function section(
  t: Triangles,
  ax: [number, number, number],
  h: number,
): [P2, P2][] {
  const [iu, iv, iw] = ax;
  const segs: [P2, P2][] = [];
  for (let i = 0; i < t.length; i += 9) {
    const pts: P2[] = [];
    for (const [a, b] of [
      [0, 1],
      [1, 2],
      [2, 0],
    ]) {
      // Each edge is cut from its lower-ordered end, so the two triangles sharing it get the same point exactly.
      let A = i + a * 3,
        B = i + b * 3;
      if (
        t[A + iw] > t[B + iw] ||
        (t[A + iw] === t[B + iw] &&
          (t[A + iu] > t[B + iu] ||
            (t[A + iu] === t[B + iu] && t[A + iv] > t[B + iv])))
      )
        [A, B] = [B, A];
      const wa = t[A + iw],
        wb = t[B + iw];
      if (wa < h && wb > h) {
        const s = (h - wa) / (wb - wa);
        pts.push([
          t[A + iu] + s * (t[B + iu] - t[A + iu]),
          t[A + iv] + s * (t[B + iv] - t[A + iv]),
        ]);
      }
    }
    if (pts.length === 2) segs.push([pts[0], pts[1]]);
  }
  return segs;
}

/** Inside the material, by crossings of a ray in +u (a closed mesh's section always closes up). */
function solid(segs: [P2, P2][], p: P2): boolean {
  let n = 0;
  for (const [a, b] of segs)
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < a[0] + ((p[1] - a[1]) / (b[1] - a[1])) * (b[0] - a[0])
    )
      n++;
  return n % 2 === 1;
}

function loops(segs: [P2, P2][]): P2[][] {
  const key = (p: P2) => `${p[0]},${p[1]}`;
  const at = new Map<string, number[]>();
  segs.forEach(([a, b], i) => {
    for (const p of [a, b]) {
      const k = key(p);
      at.set(k, [...(at.get(k) ?? []), i]);
    }
  });
  const used = new Uint8Array(segs.length);
  const out: P2[][] = [];
  for (let s = 0; s < segs.length; s++) {
    if (used[s]) continue;
    used[s] = 1;
    const loop: P2[] = [segs[s][0]];
    let end = segs[s][1];
    for (;;) {
      if (key(end) === key(loop[0])) {
        out.push(loop);
        break;
      }
      loop.push(end);
      const next = (at.get(key(end)) ?? []).find((i) => !used[i]);
      if (next === undefined) break;
      used[next] = 1;
      end = key(segs[next][0]) === key(end) ? segs[next][1] : segs[next][0];
    }
  }
  return out;
}

const area = (p: P2[]) =>
  p.reduce(
    (a, q, i) =>
      a + (q[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * q[1]),
    0,
  ) / 2;

function inside(poly: P2[], p: P2): boolean {
  let n = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i],
      b = poly[j];
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < a[0] + ((p[1] - a[1]) / (b[1] - a[1])) * (b[0] - a[0])
    )
      n = !n;
  }
  return n;
}

interface Cross {
  poly: P2[];
  c: P2;
  w: number;
}

/** A plus-shaped loop with air in its middle: an axle hole (a solid axle's own outline has plastic there). */
function asCross(poly: P2[], segs: [P2, P2][]): Cross | null {
  if (poly.length < 12) return null;
  const us = poly.map((p) => p[0]),
    vs = poly.map((p) => p[1]);
  const w = Math.max(...us) - Math.min(...us),
    hh = Math.max(...vs) - Math.min(...vs);
  if (w <= 0 || w / hh < 0.9 || w / hh > 1.11) return null;
  const fill = Math.abs(area(poly)) / (w * hh);
  if (fill < 0.45 || fill > 0.75) return null;
  const c: P2 = [
    (Math.max(...us) + Math.min(...us)) / 2,
    (Math.max(...vs) + Math.min(...vs)) / 2,
  ];
  const arms: P2[] = [
    [c[0] + 0.42 * w, c[1]],
    [c[0] - 0.42 * w, c[1]],
    [c[0], c[1] + 0.42 * w],
    [c[0], c[1] - 0.42 * w],
  ];
  const corners: P2[] = [
    [c[0] + 0.4 * w, c[1] + 0.4 * w],
    [c[0] - 0.4 * w, c[1] + 0.4 * w],
    [c[0] + 0.4 * w, c[1] - 0.4 * w],
    [c[0] - 0.4 * w, c[1] - 0.4 * w],
  ];
  if (
    !inside(poly, c) ||
    !arms.every((p) => inside(poly, p)) ||
    corners.some((p) => inside(poly, p))
  )
    return null;
  if (solid(segs, c)) return null;
  // Points a whisker apart (the mesh has some) would throw the mitres in grow() far out.
  const clean = (area(poly) < 0 ? poly.slice().reverse() : poly).filter(
    (q, i, a) => {
      const r = a[(i + 1) % a.length];
      return Math.hypot(q[0] - r[0], q[1] - r[1]) > w / 200;
    },
  );
  return { poly: clean, c, w };
}

/** Is the cross still a hole at this height: air down the middle and out along its arms, plastic somewhere round it. */
function holeAt(
  t: Triangles,
  ax: [number, number, number],
  h: number,
  x: Cross,
): boolean {
  const segs = section(t, ax, h);
  const { c, w } = x;
  const air: P2[] = [
    c,
    [c[0] + 0.42 * w, c[1]],
    [c[0] - 0.42 * w, c[1]],
    [c[0], c[1] + 0.42 * w],
    [c[0], c[1] - 0.42 * w],
  ];
  if (air.some((p) => solid(segs, p))) return false;
  const round: P2[] = [
    [c[0] + 0.56 * w, c[1]],
    [c[0] - 0.56 * w, c[1]],
    [c[0], c[1] + 0.56 * w],
    [c[0], c[1] - 0.56 * w],
    [c[0] + 0.3 * w, c[1] + 0.3 * w],
    [c[0] - 0.3 * w, c[1] + 0.3 * w],
    [c[0] + 0.3 * w, c[1] - 0.3 * w],
    [c[0] - 0.3 * w, c[1] - 0.3 * w],
  ];
  return round.filter((p) => solid(segs, p)).length >= 2;
}

/** Grow a CCW polygon outward by d, mitred (corners stay sharp, as the axle's are). */
export function grow(poly: P2[], d: number): P2[] {
  const p = poly.filter((q, i) => {
    const r = poly[(i + 1) % poly.length];
    return Math.hypot(q[0] - r[0], q[1] - r[1]) > 1e-6;
  });
  return p.map((q, i) => {
    const a = p[(i + p.length - 1) % p.length],
      b = p[(i + 1) % p.length];
    const n = (s: P2, e: P2): P2 => {
      const l = Math.hypot(e[0] - s[0], e[1] - s[1]);
      return [(e[1] - s[1]) / l, -(e[0] - s[0]) / l];
    };
    const n1 = n(a, q),
      n2 = n(q, b);
    const m: P2 = [n1[0] + n2[0], n1[1] + n2[1]];
    const ml = Math.hypot(m[0], m[1]);
    if (ml < 1e-9) return [q[0] + n1[0] * d, q[1] + n1[1] * d];
    const k = Math.min(4, 1 / ((m[0] / ml) * n1[0] + (m[1] / ml) * n1[1]));
    return [q[0] + (m[0] / ml) * d * k, q[1] + (m[1] / ml) * d * k];
  });
}

/** A closed prism of a polygon that is star-shaped from c, from w = lo to w = hi, in (x, y, z). */
export function prism(
  poly: P2[],
  c: P2,
  lo: number,
  hi: number,
  ax: [number, number, number] = [0, 1, 2],
): Triangles {
  const out: number[] = [];
  const put = (u: number, v: number, w: number) => {
    const p = [0, 0, 0];
    p[ax[0]] = u;
    p[ax[1]] = v;
    p[ax[2]] = w;
    out.push(...p);
  };
  const tri = (
    a: [number, number, number],
    b: [number, number, number],
    d: [number, number, number],
  ) => {
    put(...a);
    put(...b);
    put(...d);
  };
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length];
    tri([c[0], c[1], hi], [a[0], a[1], hi], [b[0], b[1], hi]);
    tri([c[0], c[1], lo], [b[0], b[1], lo], [a[0], a[1], lo]);
    tri([a[0], a[1], lo], [b[0], b[1], lo], [b[0], b[1], hi]);
    tri([a[0], a[1], lo], [b[0], b[1], hi], [a[0], a[1], hi]);
  }
  return Float32Array.from(out);
}

/**
 * Every Technic axle hole in the mesh (along x, y or z), each grown by `d` per side (mesh units) and as long as the hole
 * runs, slots and all; past an open end it runs on through the face. Null when the mesh has none.
 */
export function axleHoleCutters(t: Triangles, d: number): Triangles | null {
  const b = bounds(t);
  const parts: Triangles[] = [];
  for (const ax of AXES) {
    const [lo, hi] = [b.min[ax[2]], b.max[ax[2]]];
    const len = hi - lo;
    if (len <= 0) continue;
    const step = len / 64;
    const found: { h: number; x: Cross }[] = [];
    for (let h = lo + step / 2; h < hi; h += step) {
      const segs = section(t, ax, h);
      for (const l of loops(segs)) {
        const x = asCross(l, segs);
        if (x) found.push({ h, x });
      }
    }
    const done: { c: P2; w: number; lo: number; hi: number }[] = [];
    for (const { h, x } of found) {
      if (
        done.some(
          (r) =>
            Math.hypot(r.c[0] - x.c[0], r.c[1] - x.c[1]) < 0.1 * x.w &&
            h >= r.lo &&
            h <= r.hi,
        )
      )
        continue;
      // Walk out from this height while it's still a hole, then pin the end down to a thousandth of the hole's width.
      const end = (dir: 1 | -1) => {
        let ok = h;
        while (
          ok + dir * step >= lo - step &&
          ok + dir * step <= hi + step &&
          holeAt(t, ax, ok + dir * step, x)
        )
          ok += dir * step;
        let bad = ok + dir * step;
        while (Math.abs(bad - ok) > x.w / 1000) {
          const mid = (ok + bad) / 2;
          if (holeAt(t, ax, mid, x)) ok = mid;
          else bad = mid;
        }
        // An end at the mesh's own face is open: carry the cut on through it.
        return (dir > 0 ? hi - ok : ok - lo) < x.w / 100
          ? ok + dir * x.w * 0.25
          : ok;
      };
      const r = { c: x.c, w: x.w, lo: end(-1), hi: end(1) };
      done.push(r);
      const g = grow(x.poly, d);
      // The fan needs every edge to face away from the middle; a cross does.
      const star = g.every((q, i) => {
        const n = g[(i + 1) % g.length];
        return (
          (q[0] - x.c[0]) * (n[1] - x.c[1]) -
            (n[0] - x.c[0]) * (q[1] - x.c[1]) >=
          -1e-9
        );
      });
      if (star) parts.push(prism(g, x.c, r.lo, r.hi, ax));
    }
  }
  if (!parts.length) return null;
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
