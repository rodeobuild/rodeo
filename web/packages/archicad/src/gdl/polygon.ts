// GDL polygon lists: the (x, y, status) rows of PRISM_, CPRISM_, SPRISM_, BPRISM_ and the 2D POLY2_
// family, turned into closed contours with their arcs divided, and a triangulation of a polygon
// with holes for the solids built from them. A status is a sum of bits: 1 the lower horizontal
// edge, 2 the vertical edge, 4 the upper horizontal edge, 8 the side face, 64 viewed from the
// current direction only; a status of 100 or more is an additional code (a segment, an arc or a
// move) with its bits added to the code, as the GDL reference's status codes page has it. A point
// with status -1 closes a contour and starts a hole: its coordinates repeat the contour's first
// point, so the closing point is dropped. Every contour after the first is a hole.

import { arcSegments, TRIANGULATE_SHARE, type DrawState, type Vec2 } from "./runtime.ts";

/** Bit 8 of a status: the point's side face is present (the edge it starts is a wall of the body). */
export const SIDE_BIT = 8;

export interface PolyPoint {
  x: number;
  y: number;
  status: number;
  z?: number;
  /** a material or other per-point tag, carried to the edges the point starts (CPRISM_{2} gives one per side) */
  tag?: number;
}

export interface Contour {
  pts: Vec2[];
  /** per edge i (pts[i]→pts[i+1 mod n]): the status bits of the point it starts from */
  edgeStatus: number[];
  /** per edge i: the tag of the point it starts from (0 when none) */
  edgeTag: number[];
}

const EPS = 1e-9;
const TWO_PI = 2 * Math.PI;
const near = (a: Vec2, b: Vec2): boolean => Math.abs(a[0] - b[0]) <= EPS && Math.abs(a[1] - b[1]) <= EPS;
const mod2pi = (a: number): number => ((a % TWO_PI) + TWO_PI) % TWO_PI;

/** Signed area of a ring: positive when it runs counter-clockwise. */
export function signedArea(pts: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

type Kind =
  | "vertex"
  | "start"
  | "close"
  | "tangent"
  | "centre"
  | "relative"
  | "polar"
  | "tangent-length"
  | "tangential-arc"
  | "radius-arc"
  | "centre-end"
  | "centre-angle"
  | "unknown";

/** What a status row does: its kind and the bits it carries (the edge bits of the segment it starts or the vertex's own). */
function decode(status: number): { kind: Kind; bits: number } {
  // The bits sum to at most 79 (1, 2, 4, 8 and 64), so a status from 100 up is a code.
  if (status < 100) return { kind: "vertex", bits: status };
  // The 600 to 900 codes take bits too (900 + 79 sets a centre whose point also carries bits).
  if (status >= 600 && status < 700) return { kind: "start", bits: status - 600 };
  if (status >= 700 && status < 800) return { kind: "close", bits: status - 700 };
  if (status >= 800 && status < 900) return { kind: "tangent", bits: status - 800 };
  if (status >= 900 && status < 1000) return { kind: "centre", bits: status - 900 };
  if (status < 200) return { kind: "relative", bits: status - 100 };
  if (status < 300) return { kind: "polar", bits: status - 200 };
  if (status < 400) return { kind: "tangent-length", bits: status - 300 };
  if (status >= 1000 && status < 2000) return { kind: "tangential-arc", bits: status - 1000 };
  if (status >= 2000 && status < 3000) return { kind: "radius-arc", bits: status - 2000 };
  if (status >= 3000 && status < 4000) return { kind: "centre-end", bits: status - 3000 };
  if (status >= 4000 && status < 5000) return { kind: "centre-angle", bits: status - 4000 };
  return { kind: "unknown", bits: 15 };
}

/**
 * The contours of a GDL polygon list, the outline first and then the holes, each oriented
 * (outline counter-clockwise, holes clockwise) with its arcs divided by arcSegments. `onWarn`
 * hears about a status it does not know; such a point is drawn as a plain vertex. `spend` is
 * charged the segments of each arc whose points are made (a count that is not finite is not charged). `room` is the
 * budget left (Runtime.room): an arc's segments are cut to it before its points are made.
 */
export function contours(points: readonly PolyPoint[], state: DrawState, onWarn?: (what: string) => void, spend?: (n: number) => void, room?: () => number): Contour[] {
  const out: Contour[] = [];
  // The points the arcs of this call have made: triangulating them is quadratic in their number, so the charge for the
  // arcs is the square of the total over TRIANGULATE_SHARE (each arc pays the growth of that) and an arc keeps within the
  // room left.
  let made = 0;
  const arcCount = (want: number): number => {
    const r = room ? room() : Infinity;
    const cap = Number.isFinite(r) ? Math.floor(Math.sqrt(made * made + Math.max(0, r) * TRIANGULATE_SHARE) - made) : Infinity;
    const n = Math.max(1, Math.min(want, cap));
    charge(Math.ceil((n * (2 * made + n)) / TRIANGULATE_SHARE));
    made += n;
    return n;
  };
  const charge = (n: number): void => {
    if (spend && Number.isFinite(n)) spend(n);
  };
  let cur: { p: Vec2; bits: number; tag: number }[] = [];
  let centre: Vec2 | null = null;
  /** the direction of travel at the last point, for tangential arcs and tangent-length segments */
  let tangent: Vec2 | null = null;

  const last = (): Vec2 => (cur.length ? cur[cur.length - 1].p : [0, 0]);

  // Adds a point; a point equal to the last one is the same point, so it takes the new bits when
  // `override` (a row of the list), and keeps the arc's bits when it ends an arc.
  const add = (p: Vec2, bits: number, tag: number, override = true): void => {
    const prev = cur[cur.length - 1];
    if (prev && near(prev.p, p)) {
      if (override) {
        prev.bits = bits;
        prev.tag = tag;
      }
      return;
    }
    cur.push({ p, bits, tag });
  };

  const ensureStart = (): void => {
    if (!cur.length) add([0, 0], 15, 0);
  };

  const moveTo = (p: Vec2, bits: number, tag: number): void => {
    // A plain point after a closed contour opens the next one: there is no earlier point to travel from.
    const from = last();
    const d: Vec2 = [p[0] - from[0], p[1] - from[1]];
    const len = Math.hypot(d[0], d[1]);
    if (cur.length && len > EPS) tangent = [d[0] / len, d[1] / len];
    add(p, bits, tag);
  };

  // The arc segments from the last point about c (sweep in radians, anticlockwise positive); its
  // interior points carry the arc's bits and its end is `end` or the point the sweep reaches.
  const arc = (c: Vec2, r: number, a0: number, sweep: number, bits: number, tag: number, end?: Vec2): void => {
    ensureStart();
    const start = last();
    const first = cur[cur.length - 1];
    first.bits = bits;
    first.tag = tag;
    const n = arcCount(arcSegments(state, r, (Math.abs(sweep) * 180) / Math.PI));
    for (let k = 1; k < n; k++) {
      const a = a0 + (sweep * k) / n;
      add([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)], bits, tag);
    }
    const e: Vec2 = end ?? [c[0] + r * Math.cos(a0 + sweep), c[1] + r * Math.sin(a0 + sweep)];
    add(e, 15, 0, false);
    // The direction of travel at the end: perpendicular to the radius, on the side the arc turns.
    const rx = e[0] - c[0], ry = e[1] - c[1];
    const rl = Math.hypot(rx, ry);
    if (rl > EPS && start) {
      const s = sweep >= 0 ? 1 : -1;
      tangent = [(-ry / rl) * s, (rx / rl) * s];
    }
  };

  const finish = (): void => {
    if (cur.length > 1 && near(cur[cur.length - 1].p, cur[0].p)) cur.pop();
    // A contour of fewer than three points encloses nothing: a stray start point is dropped.
    if (cur.length >= 3) out.push({ pts: cur.map((n) => n.p), edgeStatus: cur.map((n) => n.bits), edgeTag: cur.map((n) => n.tag) });
    cur = [];
    tangent = null;
  };

  for (const pt of points) {
    const P: Vec2 = [pt.x, pt.y];
    const tag = pt.tag ?? 0;
    if (pt.status === -1) {
      if (!cur.length) continue;
      add(P, 15, tag, false);
      finish();
      continue;
    }
    const { kind, bits } = decode(pt.status);
    switch (kind) {
      case "vertex":
        moveTo(P, bits, tag);
        break;
      case "start":
        // A new start point (600) opens a contour when the current one has been closed; otherwise it is a vertex.
        moveTo(P, 15, tag);
        break;
      case "close":
        finish();
        break;
      case "tangent": {
        const l = Math.hypot(pt.x, pt.y);
        if (l > EPS) tangent = [pt.x / l, pt.y / l];
        break;
      }
      case "centre":
        centre = P;
        break;
      case "relative": {
        const s = last();
        moveTo([s[0] + pt.x, s[1] + pt.y], bits, tag);
        break;
      }
      case "polar": {
        const s = last();
        const a = (pt.y * Math.PI) / 180;
        moveTo([s[0] + pt.x * Math.cos(a), s[1] + pt.x * Math.sin(a)], bits, tag);
        break;
      }
      case "tangent-length": {
        const s = last();
        const t: Vec2 = tangent ?? [1, 0];
        moveTo([s[0] + pt.x * t[0], s[1] + pt.x * t[1]], bits, tag);
        break;
      }
      case "tangential-arc": {
        ensureStart();
        const s = last();
        const t: Vec2 = tangent ?? [1, 0];
        const solved = tangentArc(s, t, P);
        if (!solved) moveTo(P, bits, tag);
        else arc(solved.c, solved.r, solved.a0, solved.sweep, bits, tag, P);
        break;
      }
      case "radius-arc": {
        // (radius, angle): an arc from the last point that starts along the travel direction and turns by the angle (anticlockwise when positive).
        ensureStart();
        const s = last();
        const t: Vec2 = tangent ?? [1, 0];
        const r = Math.abs(pt.x);
        const a = (pt.y * Math.PI) / 180;
        if (r <= EPS || Math.abs(a) <= EPS) {
          moveTo(s, bits, tag);
          break;
        }
        const sign = a >= 0 ? 1 : -1;
        const c: Vec2 = [s[0] - sign * r * t[1], s[1] + sign * r * t[0]];
        const a0 = Math.atan2(s[1] - c[1], s[0] - c[0]);
        arc(c, r, a0, a, bits, tag);
        const tan = Math.atan2(t[1], t[0]) + a;
        tangent = [Math.cos(tan), Math.sin(tan)];
        break;
      }
      case "centre-end": {
        ensureStart();
        if (!centre) {
          onWarn?.(`status ${pt.status} without a centre`);
          moveTo(P, bits, tag);
          break;
        }
        const c = centre;
        const s = last();
        const r = Math.hypot(s[0] - c[0], s[1] - c[1]);
        const a0 = Math.atan2(s[1] - c[1], s[0] - c[0]);
        const a1 = Math.atan2(P[1] - c[1], P[0] - c[0]);
        // the point is on the arc's final radius, not necessarily on the arc: the arc ends on its circle there.
        // It goes the shorter way round: a basin's bowl (Basin 27: from 0.0911,-0.168 to -0.0911,-0.168 about 0,0)
        // and a pendant lamp's barrel shade (Pendant Lamp 23, shade 12) both turn clockwise, where the long way
        // round would sweep back over the basin's rim and stretch the lamp 0.22 m past its ends, as Archicad's
        // sections of it don't.
        const ccw = mod2pi(a1 - a0);
        arc(c, r, a0, ccw > Math.PI ? ccw - 2 * Math.PI : ccw, bits, tag);
        break;
      }
      case "centre-angle": {
        ensureStart();
        if (!centre) {
          onWarn?.(`status ${pt.status} without a centre`);
          moveTo(P, bits, tag);
          break;
        }
        const c = centre;
        if (pt.x > EPS && Math.abs(pt.y - 360) < 1e-6) {
          // A full circle of radius x about the centre, a contour of its own.
          const n = arcCount(arcSegments(state, pt.x, 360));
          const pts: Vec2[] = [];
          for (let k = 0; k < n; k++) {
            const a = (TWO_PI * k) / n;
            pts.push([c[0] + pt.x * Math.cos(a), c[1] + pt.x * Math.sin(a)]);
          }
          out.push({ pts, edgeStatus: pts.map(() => bits), edgeTag: pts.map(() => tag) });
          break;
        }
        ensureStart();
        const s = last();
        const r = Math.hypot(s[0] - c[0], s[1] - c[1]);
        const a0 = Math.atan2(s[1] - c[1], s[0] - c[0]);
        arc(c, r, a0, (pt.y * Math.PI) / 180, bits, tag);
        break;
      }
      case "unknown":
        onWarn?.(`status ${pt.status}`);
        moveTo(P, 15, tag);
        break;
    }
  }
  finish();

  // Orientation: the outline counter-clockwise, the holes clockwise; a reversed ring keeps each
  // edge's bits with that edge.
  return out.map((c, i) => {
    const area = signedArea(c.pts);
    const want = i === 0 ? 1 : -1;
    if (Math.sign(area) === want || area === 0) return c;
    const n = c.pts.length;
    return {
      pts: c.pts.slice().reverse(),
      edgeStatus: Array.from({ length: n }, (_, j) => c.edgeStatus[(n - 2 - j + 2 * n) % n]),
      edgeTag: Array.from({ length: n }, (_, j) => c.edgeTag[(n - 2 - j + 2 * n) % n]),
    };
  });
}

/**
 * The arc from s, leaving along the unit direction t, that reaches e: its centre, radius, start
 * angle and signed sweep. Null when e lies on the travel direction (a straight line).
 */
function tangentArc(s: Vec2, t: Vec2, e: Vec2): { c: Vec2; r: number; a0: number; sweep: number } | null {
  const n: Vec2 = [-t[1], t[0]];
  const d: Vec2 = [e[0] - s[0], e[1] - s[1]];
  const nd = n[0] * d[0] + n[1] * d[1];
  if (Math.abs(nd) < 1e-12) return null;
  const k = (d[0] * d[0] + d[1] * d[1]) / (2 * nd);
  const c: Vec2 = [s[0] + k * n[0], s[1] + k * n[1]];
  const a0 = Math.atan2(s[1] - c[1], s[0] - c[0]);
  const a1 = Math.atan2(e[1] - c[1], e[0] - c[0]);
  const sweep = k > 0 ? mod2pi(a1 - a0) : -mod2pi(a0 - a1);
  return { c, r: Math.abs(k), a0, sweep };
}

// ---- triangulation -------------------------------------------------------------------------------

/**
 * Triangles of a polygon with holes: the first contour is the outline, the rest are holes. Returns
 * index triples into the concatenation of the contours' points (the outline's first, then each
 * hole's), counter-clockwise seen from above. Holes are joined to the outline by bridges and the
 * result is ear-clipped; collinear and repeated points are allowed.
 */
export function triangulate(cs: readonly (readonly Vec2[])[]): number[][] {
  const pts: Vec2[] = [];
  const rings: number[][] = [];
  for (const c of cs) {
    const idx: number[] = [];
    for (const p of c) {
      idx.push(pts.length);
      pts.push(p);
    }
    rings.push(idx);
  }
  if (!rings.length || rings[0].length < 3) return [];
  const outer = orientRing(rings[0], pts, 1);
  const holes = rings.slice(1).filter((r) => r.length >= 3).map((r) => orientRing(r, pts, -1));
  // Holes sort by their largest x, rightmost first. A NaN x sorts as -Infinity: a comparator that gives NaN would leave the
  // order to each engine's own sort (the holes' order decides the bridges), so the comparator is a total order.
  const top = (r: number[]): number => {
    const m = maxX(r, pts);
    return Number.isNaN(m) ? -Infinity : m;
  };
  holes.sort((a, b) => {
    const x = top(b);
    const y = top(a);
    return x > y ? 1 : x < y ? -1 : 0;
  });
  let ring = outer;
  for (const h of holes) ring = bridge(ring, h, pts);
  return earClip(ring, pts);
}

function orientRing(ring: number[], pts: Vec2[], sign: 1 | -1): number[] {
  const area = signedArea(ring.map((i) => pts[i]));
  return Math.sign(area) === sign || area === 0 ? ring : ring.slice().reverse();
}

function maxX(ring: number[], pts: Vec2[]): number {
  let m = -Infinity;
  for (const i of ring) m = Math.max(m, pts[i][0]);
  return m;
}

const cross3 = (a: Vec2, b: Vec2, c: Vec2): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** Whether segments ab and cd cross at a point interior to both. */
function properCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const d1 = cross3(a, b, c), d2 = cross3(a, b, d), d3 = cross3(c, d, a), d4 = cross3(c, d, b);
  return ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS));
}

/**
 * Joins a hole into the outline: from the hole's rightmost point, the nearest outline point that
 * a straight bridge reaches without crossing an edge of either ring; the ring is then walked out
 * to the hole, round it, and back.
 */
function bridge(outer: number[], hole: number[], pts: Vec2[]): number[] {
  let mi = 0;
  for (let i = 1; i < hole.length; i++) if (pts[hole[i]][0] > pts[hole[mi]][0]) mi = i;
  const M = pts[hole[mi]];
  const edges: [Vec2, Vec2][] = [];
  for (const ring of [outer, hole]) for (let i = 0; i < ring.length; i++) edges.push([pts[ring[i]], pts[ring[(i + 1) % ring.length]]]);
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < outer.length; i++) {
    const V = pts[outer[i]];
    const d = (V[0] - M[0]) ** 2 + (V[1] - M[1]) ** 2;
    if (d >= bestD) continue;
    let blocked = false;
    for (const [a, b] of edges) {
      if (near(a, V) || near(b, V) || near(a, M) || near(b, M)) continue;
      if (properCross(M, V, a, b)) {
        blocked = true;
        break;
      }
    }
    if (!blocked) {
      best = i;
      bestD = d;
    }
  }
  if (best < 0) best = outer.indexOf(outer.reduce((a, b) => (pts[b][0] > pts[a][0] ? b : a)));
  const h = hole.slice(mi).concat(hole.slice(0, mi));
  return outer.slice(0, best + 1).concat(h, [h[0]], outer.slice(best));
}

/** Ear clipping of a ring (counter-clockwise, possibly with bridged repeats). Degenerate corners are dropped. */
function earClip(ring: number[], pts: Vec2[]): number[][] {
  const idx = ring.slice();
  const tris: number[][] = [];
  let guard = idx.length * idx.length + 10;
  while (idx.length > 3 && guard-- > 0) {
    const n = idx.length;
    let clipped = false;
    for (let i = 0; i < n; i++) {
      const a = idx[(i - 1 + n) % n], b = idx[i], c = idx[(i + 1) % n];
      const A = pts[a], B = pts[b], C = pts[c];
      const cr = cross3(A, B, C);
      if (cr <= EPS) continue;
      let inside = false;
      for (let j = 0; j < n && !inside; j++) {
        const q = idx[j];
        if (q === a || q === b || q === c) continue;
        const P = pts[q];
        if (near(P, A) || near(P, B) || near(P, C)) continue;
        if (cross3(A, B, P) >= -EPS && cross3(B, C, P) >= -EPS && cross3(C, A, P) >= -EPS) inside = true;
      }
      if (inside) continue;
      tris.push([a, b, c]);
      idx.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) {
      // Nothing ears: a collinear or repeated corner goes, otherwise the ring is broken and stops.
      let k = -1;
      for (let i = 0; i < n; i++) {
        if (Math.abs(cross3(pts[idx[(i - 1 + n) % n]], pts[idx[i]], pts[idx[(i + 1) % n]])) <= EPS) {
          k = i;
          break;
        }
      }
      if (k < 0) break;
      idx.splice(k, 1);
    }
  }
  if (idx.length === 3 && Math.abs(cross3(pts[idx[0]], pts[idx[1]], pts[idx[2]])) > EPS) tris.push(idx);
  return tris.map((t) => (cross3(pts[t[0]], pts[t[1]], pts[t[2]]) < 0 ? [t[0], t[2], t[1]] : t));
}
