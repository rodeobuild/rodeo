// Check-only: main's pure command maths, frozen (sideOf, distToSegment and trimLine of modify.ts, sweepCcw and arcWithRadius
// of draw.ts, at 8a81afc33 before the port, with the editor's helpers copied in: angleRad, degOf, turn2, dist2 from
// engine.ts). lispCommandsWasm.check.ts holds the geom package's bodies and module to it. Not imported by the editor or
// the package.
type V3 = readonly [number, number, number];
const dist2 = (a: readonly number[], b: readonly number[]): number => Math.hypot((a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0));
const angleRad = (a: readonly number[], b: readonly number[]): number => Math.atan2((b[1] ?? 0) - (a[1] ?? 0), (b[0] ?? 0) - (a[0] ?? 0));
const degOf = (r: number): number => (r * 180) / Math.PI;
const turn2 = (r: number): number => ((r % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);

export function mainSideOf(a: readonly number[], b: readonly number[], p: readonly number[]): number {
  const dx = (b[0] ?? 0) - (a[0] ?? 0);
  const dy = (b[1] ?? 0) - (a[1] ?? 0);
  const cross = dx * ((p[1] ?? 0) - (a[1] ?? 0)) - dy * ((p[0] ?? 0) - (a[0] ?? 0));
  return cross >= 0 ? 1 : -1;
}

export function mainDistToSegment(p: readonly number[], a: readonly number[], b: readonly number[]): number {
  const dx = (b[0] ?? 0) - (a[0] ?? 0);
  const dy = (b[1] ?? 0) - (a[1] ?? 0);
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, (((p[0] ?? 0) - (a[0] ?? 0)) * dx + ((p[1] ?? 0) - (a[1] ?? 0)) * dy) / l2));
  return Math.hypot((a[0] ?? 0) + t * dx - (p[0] ?? 0), (a[1] ?? 0) + t * dy - (p[1] ?? 0));
}

export function mainSweepCcw(c: V3, s: V3, e: V3): { start: number; sweep: number } {
  const a1 = angleRad(c, s);
  return { start: degOf(a1), sweep: degOf(turn2(angleRad(c, e) - a1)) };
}

export function mainArcWithRadius(s: V3, e: V3, r: number): { c: V3; start: number; sweep: number } | null {
  const h = dist2(s, e) / 2;
  if (h <= 0 || h > r + 1e-9) return null;
  const d = Math.sqrt(Math.max(0, r * r - h * h));
  const len = dist2(s, e);
  const nx = -(e[1] - s[1]) / len;
  const ny = (e[0] - s[0]) / len;
  const c: V3 = [(s[0] + e[0]) / 2 + nx * d, (s[1] + e[1]) / 2 + ny * d, s[2]];
  return { c, ...mainSweepCcw(c, s, e) };
}

export function mainTrimLine(l: { a: V3; b: V3 }, t: V3, pick: V3): { a: V3; b: V3 } {
  const d = [l.b[0] - l.a[0], l.b[1] - l.a[1], l.b[2] - l.a[2]];
  const len2 = d[0] * d[0] + d[1] * d[1];
  const param = (p: V3): number => ((p[0] - l.a[0]) * d[0] + (p[1] - l.a[1]) * d[1]) / len2;
  return param(pick) > param(t) ? { a: t, b: l.b } : { a: l.a, b: t };
}

// The rest of main's command maths (draw.ts arcThrough and ringFaces, modify.ts offsetShape, joinPieces and cornerOf,
// extra.ts hitsOnLine and linePieces, core.ts intersect), frozen the same way. The shapes are the editor's, cut down to
// the plain fields the maths reads; main's guards (missing fields, the kinds) are the ones the editor keeps.

const mainCircum = (a: readonly number[], b: readonly number[], c: readonly number[]): V3 | null => {
  const ax = a[0] ?? 0;
  const ay = a[1] ?? 0;
  const bx = b[0] ?? 0;
  const by = b[1] ?? 0;
  const cx = c[0] ?? 0;
  const cy = c[1] ?? 0;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = ax * ax + ay * ay;
  const b2 = bx * bx + by * by;
  const c2 = cx * cx + cy * cy;
  return [(a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d, (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d, a[2] ?? 0];
};
const mainTurn2 = (r: number): number => ((r % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
const mainDist2 = (a: readonly number[], b: readonly number[]): number => Math.hypot((a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0));

export function mainArcThrough(s: V3, b: V3, e: V3): { c: V3; r: number; start: number; sweep: number } | null {
  const c = mainCircum(s, b, e);
  if (c === null) return null;
  const a1 = angleRad(c, s);
  const a2 = angleRad(c, b);
  const a3 = angleRad(c, e);
  const sw = mainTurn2(a3 - a1);
  if (mainTurn2(a2 - a1) < sw) return { c, r: mainDist2(c, s), start: degOf(a1), sweep: degOf(sw) };
  return { c, r: mainDist2(c, s), start: degOf(a3), sweep: degOf(mainTurn2(a1 - a3)) };
}

export function mainCrossLines(p: readonly number[], u: readonly number[], q: readonly number[], v: readonly number[]): V3 | null {
  const den = (u[0] ?? 0) * (v[1] ?? 0) - (u[1] ?? 0) * (v[0] ?? 0);
  if (Math.abs(den) < 1e-12) return null;
  const dx = (q[0] ?? 0) - (p[0] ?? 0);
  const dy = (q[1] ?? 0) - (p[1] ?? 0);
  const t = (dx * (v[1] ?? 0) - dy * (v[0] ?? 0)) / den;
  return [(p[0] ?? 0) + t * (u[0] ?? 0), (p[1] ?? 0) + t * (u[1] ?? 0), p[2] ?? 0];
}

export function mainRingFaces(centre: V3, inner: number, outer: number, segments = 48): number[][] {
  const faces: number[][] = [];
  const pt = (r: number, i: number): number[] => {
    const t = (2 * Math.PI * i) / segments;
    return [centre[0] + r * Math.cos(t), centre[1] + r * Math.sin(t), centre[2]];
  };
  for (let i = 0; i < segments; i++) {
    const o0 = pt(outer, i);
    const o1 = pt(outer, i + 1);
    if (inner <= 0) {
      faces.push([...centre, ...o0, ...o1]);
    } else {
      const i0 = pt(inner, i);
      const i1 = pt(inner, i + 1);
      faces.push([...o0, ...o1, ...i1], [...o0, ...i1, ...i0]);
    }
  }
  return faces;
}

export function mainJoin(first: readonly V3[], pool: readonly (readonly V3[])[], groups: readonly number[] = pool.map((_, k) => k)): { points: V3[]; closed: boolean; used: number[] } {
  const TOL = 1e-6;
  const near = (p: readonly number[], q: readonly number[]): boolean => mainDist2(p, q) <= TOL;
  let chain: V3[] = [...first];
  const used: number[] = [];
  let grew = true;
  while (grew) {
    grew = false;
    for (let k = 0; k < pool.length; k++) {
      if (used.some((u) => groups[u] === groups[k])) continue;
      const p = pool[k] as readonly V3[];
      const s = chain[0] as V3;
      const t = chain[chain.length - 1] as V3;
      const ps = p[0] as V3;
      const pe = p[p.length - 1] as V3;
      if (near(t, ps)) chain = [...chain, ...p.slice(1)];
      else if (near(t, pe)) chain = [...chain, ...p.slice(0, -1).reverse()];
      else if (near(s, pe)) chain = [...p.slice(0, -1), ...chain];
      else if (near(s, ps)) chain = [...p.slice(1).reverse(), ...chain];
      else continue;
      used.push(k);
      grew = true;
    }
  }
  if (used.length === 0) return { points: first.slice(), closed: false, used };
  const closed = chain.length > 2 && near(chain[0] as V3, chain[chain.length - 1] as V3);
  return { points: closed ? chain.slice(0, -1) : chain, closed, used };
}

export function mainCorner(l1a: V3, l1b: V3, l2a: V3, l2b: V3, pickA: V3, pickB: V3): { i: V3; u1: V3; u2: V3 } | null {
  const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const i = mainCrossLines(l1a, sub(l1b, l1a), l2a, sub(l2b, l2a));
  if (i === null) return null;
  const dir = (a: V3, b: V3, pick: V3): V3 => {
    const d = sub(b, a);
    const len = Math.hypot(d[0], d[1]);
    const u: V3 = [d[0] / len, d[1] / len, 0];
    const side = (pick[0] - i[0]) * u[0] + (pick[1] - i[1]) * u[1];
    return side >= 0 ? u : [-u[0], -u[1], 0];
  };
  return { i, u1: dir(l1a, l1b, pickA), u2: dir(l2a, l2b, pickB) };
}

export function mainHitsOnLine(a: V3, b: V3, edges: readonly ({ kind: "seg"; a: V3; b: V3 } | { kind: "arc"; c: V3; r: number; start: number; sweep: number })[]): number[] {
  const sub = (p: readonly number[], q: readonly number[]): number[] => [(p[0] ?? 0) - (q[0] ?? 0), (p[1] ?? 0) - (q[1] ?? 0), (p[2] ?? 0) - (q[2] ?? 0)];
  const dot2 = (u: readonly number[], v: readonly number[]): number => (u[0] ?? 0) * (v[0] ?? 0) + (u[1] ?? 0) * (v[1] ?? 0);
  const cross2 = (u: readonly number[], v: readonly number[]): number => (u[0] ?? 0) * (v[1] ?? 0) - (u[1] ?? 0) * (v[0] ?? 0);
  const DEG = Math.PI / 180;
  const mod360 = (d: number): number => ((d % 360) + 360) % 360;
  const angleDeg = (c: readonly number[], p: readonly number[]): number => mod360(Math.atan2((p[1] ?? 0) - (c[1] ?? 0), (p[0] ?? 0) - (c[0] ?? 0)) / DEG);
  const along = (p: V3, q: V3, t: number): V3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
  const EPS = 1e-9;
  const d = sub(b, a);
  const out: number[] = [];
  for (const ed of edges) {
    if (ed.kind === "seg") {
      const e = sub(ed.b, ed.a);
      const den = cross2(d, e);
      if (Math.abs(den) < EPS) continue;
      const w = sub(ed.a, a);
      const t = cross2(w, e) / den;
      const u = cross2(w, d) / den;
      if (u >= -EPS && u <= 1 + EPS) out.push(t);
    } else {
      const f = sub(a, ed.c);
      const A = dot2(d, d);
      if (A < EPS) continue;
      const B = 2 * dot2(d, f);
      const C = dot2(f, f) - ed.r * ed.r;
      const disc = B * B - 4 * A * C;
      if (disc < -EPS) continue;
      const root = Math.sqrt(Math.max(0, disc));
      for (const t of [(-B - root) / (2 * A), (-B + root) / (2 * A)]) {
        const p = along(a, b, t);
        const rel = mod360(angleDeg(ed.c, p) - ed.start);
        if (rel <= ed.sweep + 1e-7 || ed.sweep >= 360) out.push(t);
      }
    }
  }
  return out.sort((x, y) => x - y);
}

export function mainLinePieces(a: V3, b: V3, lo: number, hi: number): { a: V3; b: V3 }[] {
  const along = (p: V3, q: V3, t: number): V3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
  const out: { a: V3; b: V3 }[] = [];
  if (lo > 1e-9) out.push({ a, b: along(a, b, lo) });
  if (hi < 1 - 1e-9) out.push({ a: along(a, b, hi), b });
  return out;
}

export function mainIntersect(p1: number[], p2: number[], p3: number[], p4: number[], onSeg: boolean): [number, number] | null {
  const [x1, y1] = p1;
  const [x2, y2] = p2;
  const [x3, y3] = p3;
  const [x4, y4] = p4;
  const den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
  if (den === 0) return null;
  const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / den;
  const u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / den;
  if (onSeg && (t < 0 || t > 1 || u < 0 || u > 1)) return null;
  return [x1 + t * (x2 - x1), y1 + t * (y2 - y1)];
}

/** modify.ts's offsetShape over the plain shape (the editor's Ent with its guards already applied). */
export type MainShape =
  | { readonly kind: "line"; readonly a: V3; readonly b: V3 }
  | { readonly kind: "circle"; readonly center: V3; readonly radius: number }
  | { readonly kind: "arc"; readonly center: V3; readonly radius: number; readonly start: number; readonly sweep: number }
  | { readonly kind: "polyline"; readonly points: readonly V3[]; readonly closed: boolean };

export function mainOffsetShape(e: MainShape, d: number, side: V3): MainShape | null {
  if (e.kind === "line") {
    const [a, b] = [e.a, e.b];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len === 0) return null;
    const nx = -dy / len;
    const ny = dx / len;
    const s = (side[0] - a[0]) * nx + (side[1] - a[1]) * ny >= 0 ? 1 : -1;
    const ox = nx * d * s;
    const oy = ny * d * s;
    return { kind: "line", a: [a[0] + ox, a[1] + oy, a[2]], b: [b[0] + ox, b[1] + oy, b[2]] };
  }
  if (e.kind === "circle" || e.kind === "arc") {
    const inside = mainDist2(side, e.center) < e.radius;
    const r = inside ? e.radius - d : e.radius + d;
    if (r <= 0) return null;
    if (e.kind === "circle") return { kind: "circle", center: e.center, radius: r };
    return { kind: "arc", center: e.center, radius: r, start: e.start, sweep: e.sweep };
  }
  if (e.kind === "polyline" && e.points.length >= 2) {
    const pts = e.points;
    const n = pts.length;
    const closed = e.closed;
    const segs = closed ? n : n - 1;
    let best = Infinity;
    let s = 1;
    for (let i = 0; i < segs; i++) {
      const p = pts[i] as V3;
      const q = pts[(i + 1) % n] as V3;
      const dd = mainDistToSegment(side, p, q);
      if (dd < best) {
        best = dd;
        s = mainSideOf(p, q, side);
      }
    }
    const dirs: { p: V3; ux: number; uy: number; nx: number; ny: number }[] = [];
    for (let i = 0; i < segs; i++) {
      const p = pts[i] as V3;
      const q = pts[(i + 1) % n] as V3;
      const len = mainDist2(p, q);
      if (len === 0) return null;
      const ux = (q[0] - p[0]) / len;
      const uy = (q[1] - p[1]) / len;
      dirs.push({ p, ux, uy, nx: -uy * s, ny: ux * s });
    }
    const out: V3[] = [];
    for (let i = 0; i < n; i++) {
      const prev = closed ? dirs[(i - 1 + segs) % segs] : dirs[i - 1];
      const next = closed ? dirs[i % segs] : dirs[i];
      const at = pts[i] as V3;
      if (!prev && next) out.push([at[0] + next.nx * d, at[1] + next.ny * d, at[2]]);
      else if (prev && !next) out.push([at[0] + prev.nx * d, at[1] + prev.ny * d, at[2]]);
      else if (prev && next) {
        const x = mainCrossLines([at[0] + prev.nx * d, at[1] + prev.ny * d, at[2]], [prev.ux, prev.uy, 0], [at[0] + next.nx * d, at[1] + next.ny * d, at[2]], [next.ux, next.uy, 0]);
        out.push(x ?? [at[0] + next.nx * d, at[1] + next.ny * d, at[2]]);
      }
    }
    return { kind: "polyline", points: out, closed };
  }
  return null;
}
