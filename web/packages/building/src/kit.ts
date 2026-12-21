// The building objects' drawing kit: what a kind's builder returns (plan items and solid parts, in
// millimetres in the object's own frame) and the geometry it is made with. Everything here is pure:
// no drawing, window or clock is read, so builders run under Node and the same settings always give
// the same result.
//
// The frame: the object's insertion point is the origin, x runs along it and y to its left, z up from
// the layer. A face is a flat list of its corners' x, y, z, in order, counter-clockwise seen from
// outside the solid.

import earcut from "earcut";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import type { NewShape, Pt, RecordValue } from "@rodeo.build/vwx";

export type P3 = readonly [number, number, number];
/** A flat face: its corners' x, y, z one after another. */
export type Face = number[];

/** One 2D object of the plan drawing. */
export interface PlanItem {
  readonly shape: NewShape;
  /** pen colour (#rrggbb); null for no pen. Black when left out. */
  readonly pen?: string | null;
  /** pen width, mm on paper. 0.18 when left out. */
  readonly weight?: number;
  /** fill colour (#rrggbb); none when left out or null */
  readonly fill?: string | null;
  /** the fill's opacity, 0 to 1 */
  readonly opacity?: number;
}

/** One 3D part: a closed solid (or a few) of one material. Each part becomes one mesh. */
export interface SolidPart {
  /** what the part is, in the singular: "Tread", "Riser", "Handrail" */
  readonly role: string;
  /** a material's label (materials.ts): its colour, and its texture where one is set */
  readonly material: string;
  readonly faces: Face[];
}

/** What a builder makes of a kind's settings. */
export interface Built {
  readonly plan: PlanItem[];
  readonly solids: SolidPart[];
  /** values for the kind's "info" fields (an area, a riser count), by field name */
  readonly data?: Readonly<Record<string, RecordValue>>;
}

// ---- points in plan ----

export const pt = (x: number, y: number): Pt => ({ x, y });
export const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Pt, k: number): Pt => ({ x: a.x * k, y: a.y * k });
export const dist = (a: Pt, b: Pt): number => Math.hypot(b.x - a.x, b.y - a.y);
export const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
/** `p` turned `deg` degrees counter-clockwise about `about` (the origin when left out). */
export function rot(p: Pt, deg: number, about: Pt = { x: 0, y: 0 }): Pt {
  const r = (deg * Math.PI) / 180;
  const [c, s] = [Math.cos(r), Math.sin(r)];
  const [dx, dy] = [p.x - about.x, p.y - about.y];
  return { x: about.x + dx * c - dy * s, y: about.y + dx * s + dy * c };
}
/** The unit vector from `a` to `b` ((1, 0) when they are the same point). */
export function unit(a: Pt, b: Pt): Pt {
  const d = dist(a, b);
  return d > 1e-9 ? { x: (b.x - a.x) / d, y: (b.y - a.y) / d } : { x: 1, y: 0 };
}
/** `v` turned a quarter turn counter-clockwise: the left of a direction. */
export const left = (v: Pt): Pt => ({ x: -v.y, y: v.x });

// ---- rings (closed outlines, the last point joined to the first) ----

/** A ring's area: positive when it runs counter-clockwise. */
export function ringAreaTs(ring: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const [p, q] = [ring[i], ring[(i + 1) % ring.length]];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}
/** The ring running counter-clockwise. */
export const ccw = (ring: readonly Pt[]): Pt[] => (ringAreaTs(ring) < 0 ? [...ring].reverse() : [...ring]);
/** The ring running clockwise. */
export const cw = (ring: readonly Pt[]): Pt[] => (ringAreaTs(ring) > 0 ? [...ring].reverse() : [...ring]);
/** The length round a ring (closed) or along a path. */
export function pathLengthTs(points: readonly Pt[], closed = false): number {
  let d = 0;
  for (let i = 0; i + 1 < points.length; i++) d += dist(points[i], points[i + 1]);
  return closed && points.length > 1 ? d + dist(points[points.length - 1], points[0]) : d;
}
/** A ring's centre of area (its corners' mean when it has no area). */
export function centroidTs(ring: readonly Pt[]): Pt {
  const a = ringAreaTs(ring);
  if (Math.abs(a) < 1e-9) return scale(ring.reduce(add, { x: 0, y: 0 }), 1 / Math.max(1, ring.length));
  let [cx, cy] = [0, 0];
  for (let i = 0; i < ring.length; i++) {
    const [p, q] = [ring[i], ring[(i + 1) % ring.length]];
    const k = p.x * q.y - q.x * p.y;
    cx += (p.x + q.x) * k;
    cy += (p.y + q.y) * k;
  }
  return { x: cx / (6 * a), y: cy / (6 * a) };
}
/** A ring without points repeated or closer than `tol` to the one before. */
export function cleanRingTs(ring: readonly Pt[], tol = 0.01): Pt[] {
  const out: Pt[] = [];
  for (const p of ring) if (!out.length || dist(out[out.length - 1], p) > tol) out.push(p);
  while (out.length > 1 && dist(out[0], out[out.length - 1]) <= tol) out.pop();
  return out;
}
export const rectRing = (x0: number, y0: number, x1: number, y1: number): Pt[] => [pt(Math.min(x0, x1), Math.min(y0, y1)), pt(Math.max(x0, x1), Math.min(y0, y1)), pt(Math.max(x0, x1), Math.max(y0, y1)), pt(Math.min(x0, x1), Math.max(y0, y1))];
/** Points round a circle or along an arc from `a0` to `a1` degrees (counter-clockwise when a1 > a0), ends included. */
export function arcPoints(center: Pt, radius: number, a0: number, a1: number, steps = 24): Pt[] {
  const n = Math.max(1, Math.round(steps));
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180;
    return { x: center.x + radius * Math.cos(a), y: center.y + radius * Math.sin(a) };
  });
}
/** A regular polygon standing in for a circle, counter-clockwise. */
export const circleRing = (center: Pt, radius: number, sides = 24): Pt[] => arcPoints(center, radius, 0, 360, sides).slice(0, -1);

/**
 * A ring moved out by `d` (in by a negative `d`), its corners mitred. Good for the plain outlines of
 * slabs and roofs; a ring whose sides would cross once offset comes back as it would be drawn, crossed.
 */
export function offsetRingTs(ring: readonly Pt[], d: number): Pt[] {
  const r = ccw(cleanRingTs(ring));
  const n = r.length;
  if (n < 3 || d === 0) return r;
  return r.map((p, i) => {
    const prev = r[(i + n - 1) % n];
    const next = r[(i + 1) % n];
    const [u, v] = [unit(prev, p), unit(p, next)];
    // outward of a counter-clockwise ring is the right of travel
    const [nu, nv] = [pt(u.y, -u.x), pt(v.y, -v.x)];
    const m = add(nu, nv);
    const len = Math.hypot(m.x, m.y);
    if (len < 1e-6) return add(p, scale(nu, d));
    const k = d / Math.max(0.2, (m.x * nu.x + m.y * nu.y) / len);
    return add(p, scale(m, k / len));
  });
}

/** Where a path is `d` along it, and which way it runs there; its end when `d` is past it. */
export function alongPath(points: readonly Pt[], d: number, closed = false): { at: Pt; dir: Pt; segment: number } {
  const pts = closed ? [...points, points[0]] : points;
  let left = Math.max(0, d);
  for (let i = 0; i + 1 < pts.length; i++) {
    const len = dist(pts[i], pts[i + 1]);
    if (left <= len || i + 2 === pts.length) return { at: lerp(pts[i], pts[i + 1], len > 0 ? Math.min(1, left / len) : 0), dir: unit(pts[i], pts[i + 1]), segment: i };
    left -= len;
  }
  return { at: pts[0] ?? pt(0, 0), dir: pt(1, 0), segment: 0 };
}

// ---- solids ----

const flat = (p: Pt, z: number): number[] => [p.x, p.y, z];

/** The caps of a prism over a ring with holes: triangles, since one face can't hold a hole. */
function cappedWithHoles(outer: readonly Pt[], holes: readonly (readonly Pt[])[], z: (p: Pt) => number, up: boolean): Face[] {
  const all = [...outer, ...holes.flat()];
  const starts: number[] = [];
  let at = outer.length;
  for (const h of holes) {
    starts.push(at);
    at += h.length;
  }
  const tri = earcut(all.flatMap((p) => [p.x, p.y]), starts);
  const out: Face[] = [];
  for (let i = 0; i < tri.length; i += 3) {
    const [a, b, c] = [all[tri[i]], all[tri[i + 1]], all[tri[i + 2]]];
    const turn = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (Math.abs(turn) < 1e-9) continue;
    const order = turn > 0 === up ? [a, b, c] : [a, c, b];
    out.push(order.flatMap((p) => flat(p, z(p))));
  }
  return out;
}

/**
 * The solid over `ring` between a bottom and a top that may each slope: `bottom` and `top` give the
 * height at a point of the plan (keep each one a plane, or its cap won't be flat). `holes` are cut
 * right through.
 */
export function slopedPrismTs(ring: readonly Pt[], bottom: (p: Pt) => number, top: (p: Pt) => number, holes: readonly (readonly Pt[])[] = []): Face[] {
  const outer = ccw(cleanRingTs(ring));
  if (outer.length < 3) return [];
  const inner = holes.map((h) => cw(cleanRingTs(h))).filter((h) => h.length >= 3);
  const faces: Face[] = [];
  for (const r of [outer, ...inner]) {
    r.forEach((a, i) => {
      const b = r[(i + 1) % r.length];
      const side = [...flat(a, bottom(a)), ...flat(b, bottom(b)), ...flat(b, top(b)), ...flat(a, top(a))];
      // a side with no height at one end is a triangle
      if (Math.abs(top(a) - bottom(a)) < 1e-9) side.splice(9, 3);
      else if (Math.abs(top(b) - bottom(b)) < 1e-9) side.splice(6, 3);
      if (side.length >= 9 && (Math.abs(top(a) - bottom(a)) > 1e-9 || Math.abs(top(b) - bottom(b)) > 1e-9)) faces.push(side);
    });
  }
  if (inner.length) {
    faces.push(...cappedWithHoles(outer, inner, top, true), ...cappedWithHoles(outer, inner, bottom, false));
  } else {
    faces.push(outer.flatMap((p) => flat(p, top(p))), [...outer].reverse().flatMap((p) => flat(p, bottom(p))));
  }
  return faces;
}

/** The solid over `ring` from `z0` up to `z1`, `holes` cut right through. */
export function prismTs(ring: readonly Pt[], z0: number, z1: number, holes: readonly (readonly Pt[])[] = []): Face[] {
  const [lo, hi] = [Math.min(z0, z1), Math.max(z0, z1)];
  return slopedPrismTs(ring, () => lo, () => hi, holes);
}

/** A box between two opposite corners. */
export const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Face[] => prism(rectRing(x0, y0, x1, y1), z0, z1);

/** An upright cylinder (a prism of `sides` sides). */
export const cylinder = (center: Pt, radius: number, z0: number, z1: number, sides = 20): Face[] => prism(circleRing(center, radius, sides), z0, z1);

type V3 = [number, number, number];
const sub3 = (a: P3, b: P3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: P3, b: P3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: P3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};
const at3 = (p: P3, s: P3, a: number, n: P3, b: number): V3 => [p[0] + s[0] * a + n[0] * b, p[1] + s[1] * a + n[1] * b, p[2] + s[2] * a + n[2] * b];

/** The side (level, to the left of travel) and the up of a section standing across direction `u`. */
function frame(u: P3): { side: V3; up: V3 } {
  const level = Math.hypot(u[0], u[1]);
  const side: V3 = level > 1e-9 ? [-u[1] / level, u[0] / level, 0] : [0, 1, 0];
  // side, up and u make a right-handed set, so a section given counter-clockwise faces the run's end
  return { side, up: norm(cross(u, side)) };
}

/** Faces joining a run of sections (each the same number of corners, counter-clockwise seen from the run's end), capped at both ends. */
function skin(sections: readonly (readonly V3[])[]): Face[] {
  const faces: Face[] = [];
  for (let i = 0; i + 1 < sections.length; i++) {
    const [a, b] = [sections[i], sections[i + 1]];
    for (let k = 0; k < a.length; k++) {
      const n = (k + 1) % a.length;
      faces.push([...a[k], ...a[n], ...b[n], ...b[k]]);
    }
  }
  if (sections.length) {
    faces.push([...sections[0]].reverse().flat(), sections[sections.length - 1].flat());
  }
  return faces;
}

/**
 * A bar of a rectangular section swept along `path` (two points make a straight bar): `width` across
 * it, level, and `depth` the other way (upright for a level bar), centred on the path. Bends are mitred.
 */
export function bar(path: readonly P3[], width: number, depth: number): Face[] {
  return swept(path, [[-width / 2, -depth / 2], [width / 2, -depth / 2], [width / 2, depth / 2], [-width / 2, depth / 2]]);
}

/** A round bar swept along `path`. */
export function roundBar(path: readonly P3[], radius: number, sides = 10): Face[] {
  return swept(path, Array.from({ length: sides }, (_, i) => [radius * Math.cos((2 * Math.PI * i) / sides), radius * Math.sin((2 * Math.PI * i) / sides)] as const));
}

/**
 * A section swept along `path`: `section` is its corners as (across, up) about the path, across
 * positive to the left of travel, counter-clockwise as (across, up) are drawn on paper.
 */
export function sweptTs(path: readonly P3[], section: readonly (readonly [number, number])[]): Face[] {
  const pts = path.filter((p, i) => i === 0 || Math.hypot(...sub3(p, path[i - 1])) > 1e-6);
  if (pts.length < 2) return [];
  const dirs = pts.slice(1).map((p, i) => norm(sub3(p, pts[i])));
  const sections = pts.map((p, i) => {
    const [before, after] = [dirs[Math.max(0, i - 1)], dirs[Math.min(dirs.length - 1, i)]];
    const t = norm([before[0] + after[0], before[1] + after[1], before[2] + after[2]]);
    const { side, up } = frame(t[0] || t[1] || t[2] ? t : after);
    // a mitre is wider than the bar by one over the cosine of half the bend
    const cos = Math.max(0.3, before[0] * t[0] + before[1] * t[1] + before[2] * t[2]);
    const level = Math.hypot(before[0], before[1]) > 1e-9 && Math.hypot(after[0], after[1]) > 1e-9;
    const [ka, kb] = level ? [1 / cos, 1] : [1, 1 / cos];
    return section.map(([a, b]) => at3(p, side, a * ka, up, b * kb));
  });
  return skin(sections);
}

// ---- routed through building.wasm (module 35, rust/src/kit_ops.rs): each runs in the module once the program hands
// the module over (wasm.use), else its ...Ts body; the ...Wasm form is the module's answer alone (for the check). ----

/** The faces the module answers: each face's corner count, then every coordinate, one after another. */
interface WireFaces {
  readonly lens: ArrayLike<number>;
  readonly coords: ArrayLike<number>;
}

const xyOf = (pts: readonly Pt[]): Float64Array => {
  const a = new Float64Array(pts.length * 2);
  pts.forEach((p, i) => {
    a[2 * i] = p.x;
    a[2 * i + 1] = p.y;
  });
  return a;
};
/** A ring's corners with the bottom and the top height at each (4 numbers a corner), as the module reads them. */
const heightsOf = (pts: readonly Pt[], bottom: (p: Pt) => number, top: (p: Pt) => number): Float64Array => {
  const a = new Float64Array(pts.length * 4);
  pts.forEach((p, i) => {
    a[4 * i] = p.x;
    a[4 * i + 1] = p.y;
    a[4 * i + 2] = bottom(p);
    a[4 * i + 3] = top(p);
  });
  return a;
};
const facesArgs = (faces: readonly Face[]): Float64Array[] => [Float64Array.from(faces, (f) => f.length), Float64Array.from(faces.flat())];
/** The face of `len` numbers from `at` in a flat coordinate list, as its own array. A loop, not Array.from on a view: that is about 17 times slower (sanitary fixtures, 2026-12-21). */
export function faceAt(coords: ArrayLike<number>, at: number, len: number): Face {
  const f: Face = [];
  for (let j = 0; j < len; j++) f.push(coords[at + j]!);
  return f;
}
const facesOf = (w: unknown): Face[] => {
  const { lens, coords } = w as WireFaces;
  const c = coords;
  const out: Face[] = [];
  let at = 0;
  for (let i = 0; i < lens.length; i++) {
    const n = lens[i];
    out.push(faceAt(c, at, n));
    at += n;
  }
  return out;
};
const xyPts = (w: unknown): Pt[] => {
  const a = Float64Array.from(w as ArrayLike<number>);
  const out: Pt[] = [];
  for (let i = 0; i < a.length; i += 2) out.push({ x: a[i], y: a[i + 1] });
  return out;
};

const prismArgs = (ring: readonly Pt[], z0: number, z1: number, holes: readonly (readonly Pt[])[]): Float64Array[] => [
  Float64Array.from([z0, z1]),
  xyOf(ring),
  Float64Array.from(holes, (h) => h.length),
  xyOf(holes.flat()),
];
/** A prism over `ring` from z0 up to z1, `holes` cut right through. */
export function prism(ring: readonly Pt[], z0: number, z1: number, holes: readonly (readonly Pt[])[] = []): Face[] {
  if (!wasm.inUse()) return prismTs(ring, z0, z1, holes);
  const out = wasm.call(3501, prismArgs(ring, z0, z1, holes));
  return out === NO_WASM ? prismTs(ring, z0, z1, holes) : facesOf(out);
}
export function prismWasm(ring: readonly Pt[], z0: number, z1: number, holes: readonly (readonly Pt[])[] = []): Face[] {
  return facesOf(wasm.strict(3501, prismArgs(ring, z0, z1, holes)));
}

const slopedArgs = (ring: readonly Pt[], bottom: (p: Pt) => number, top: (p: Pt) => number, holes: readonly (readonly Pt[])[]): Float64Array[] => [
  heightsOf(ring, bottom, top),
  Float64Array.from(holes, (h) => h.length),
  heightsOf(holes.flat(), bottom, top),
];
/** The solid over `ring` between the bottom and top heights of each point (a plane each, for a flat cap), `holes` cut through. */
export function slopedPrism(ring: readonly Pt[], bottom: (p: Pt) => number, top: (p: Pt) => number, holes: readonly (readonly Pt[])[] = []): Face[] {
  if (!wasm.inUse()) return slopedPrismTs(ring, bottom, top, holes);
  const out = wasm.call(3502, slopedArgs(ring, bottom, top, holes));
  return out === NO_WASM ? slopedPrismTs(ring, bottom, top, holes) : facesOf(out);
}
export function slopedPrismWasm(ring: readonly Pt[], bottom: (p: Pt) => number, top: (p: Pt) => number, holes: readonly (readonly Pt[])[] = []): Face[] {
  return facesOf(wasm.strict(3502, slopedArgs(ring, bottom, top, holes)));
}

const sweptArgs = (path: readonly P3[], section: readonly (readonly [number, number])[]): Float64Array[] => [
  Float64Array.from(path.flatMap((p) => [p[0], p[1], p[2]])),
  Float64Array.from(section.flatMap((s) => [s[0], s[1]])),
];
/** The fast lane's kept buffers for swept, by length (made once per length, then reused): its input and its answer. */
const sweptIns: Float64Array[] = [];
const sweptOuts: Float64Array[] = [];
function keptNums(bufs: Float64Array[], n: number): Float64Array {
  if (n > 4096) return new Float64Array(n);
  return (bufs[n] ??= new Float64Array(n));
}
/** A section swept along `path`: see sweptTs. The fast lane (op 3503) takes the path and the section as numbers and answers the faces' counts and coordinates in a kept buffer. */
export function swept(path: readonly P3[], section: readonly (readonly [number, number])[]): Face[] {
  if (!wasm.inUse()) return sweptTs(path, section);
  const fast = sweptFast(path, section, false);
  if (fast !== null) return fast;
  const general = wasm.call(3503, sweptArgs(path, section));
  return general === NO_WASM ? sweptTs(path, section) : facesOf(general);
}
/** swept through the fast lane alone (strict: the module must answer), for the check. */
export function sweptFastWasm(path: readonly P3[], section: readonly (readonly [number, number])[]): Face[] {
  const f = sweptFast(path, section, true);
  if (f === null) throw new Error("swept's fast form gave no answer");
  return f;
}
/** swept's fast form (op 3503 on numbers), or null when the module gives none (strict throws instead). */
function sweptFast(path: readonly P3[], section: readonly (readonly [number, number])[], strict: boolean): Face[] | null {
  const np = path.length;
  const m = section.length;
  const input = keptNums(sweptIns, 2 + 3 * np + 2 * m);
  input[0] = np;
  for (let i = 0; i < np; i++) {
    const p = path[i]!;
    input[1 + 3 * i] = p[0];
    input[2 + 3 * i] = p[1];
    input[3 + 3 * i] = p[2];
  }
  input[1 + 3 * np] = m;
  for (let j = 0; j < m; j++) {
    input[2 + 3 * np + 2 * j] = section[j]![0];
    input[3 + 3 * np + 2 * j] = section[j]![1];
  }
  // the answer: the face count, each face's corner count, then the coordinates (at most (np - 1) * m + 2 faces of 12 numbers, and the caps)
  const faces = np >= 2 ? (np - 1) * m + 2 : 0;
  const out = keptNums(sweptOuts, 1 + faces + 12 * Math.max(0, np - 1) * m + 6 * m);
  const k = wasm.fastInto(3503, input, out, strict);
  if (k < 1 || k > out.length) return null;
  const count = out[0]!;
  const res: Face[] = [];
  let at = 1 + count;
  for (let f = 0; f < count; f++) {
    const n = out[1 + f]!;
    res.push(faceAt(out, at, n));
    at += n;
  }
  return res;
}
export function sweptWasm(path: readonly P3[], section: readonly (readonly [number, number])[]): Face[] {
  return facesOf(wasm.strict(3503, sweptArgs(path, section)));
}

const turnedArgs = (faces: readonly Face[], deg: number, about: Pt): Float64Array[] => [...facesArgs(faces), Float64Array.from([deg, about.x, about.y])];
/** The faces turned `deg` degrees counter-clockwise about an upright line through `about`. */
export function turned(faces: readonly Face[], deg: number, about: Pt = { x: 0, y: 0 }): Face[] {
  if (!wasm.inUse()) return turnedTs(faces, deg, about);
  const out = wasm.call(3504, turnedArgs(faces, deg, about));
  return out === NO_WASM ? turnedTs(faces, deg, about) : facesOf(out);
}
export function turnedWasm(faces: readonly Face[], deg: number, about: Pt = { x: 0, y: 0 }): Face[] {
  return facesOf(wasm.strict(3504, turnedArgs(faces, deg, about)));
}

/** The volume the faces close, mm³ (see volumeTs). */
export function volume(faces: readonly Face[]): number {
  if (!wasm.inUse()) return volumeTs(faces);
  const out = wasm.call(3505, facesArgs(faces));
  return out === NO_WASM ? volumeTs(faces) : (out as number);
}
export function volumeWasm(faces: readonly Face[]): number {
  return wasm.strict(3505, facesArgs(faces)) as number;
}

const boundsOfOf = (w: unknown): { min: V3; max: V3 } | null => {
  const n = w as ArrayLike<number>;
  if (n.length === 0) return null;
  return { min: [n[0], n[1], n[2]], max: [n[3], n[4], n[5]] };
};
/** The box round the faces, or null with none (see boundsOfTs). */
export function boundsOf(faces: readonly Face[]): { min: V3; max: V3 } | null {
  if (!wasm.inUse()) return boundsOfTs(faces);
  const out = wasm.call(3506, facesArgs(faces));
  return out === NO_WASM ? boundsOfTs(faces) : boundsOfOf(out);
}
export function boundsOfWasm(faces: readonly Face[]): { min: V3; max: V3 } | null {
  return boundsOfOf(wasm.strict(3506, facesArgs(faces)));
}

const pathLengthArgs = (points: readonly Pt[], closed: boolean): Float64Array[] => [xyOf(points), Float64Array.from([closed ? 1 : 0])];
/** The length along the points, and back to the first when closed (see pathLengthTs). */
export function pathLength(points: readonly Pt[], closed = false): number {
  if (!wasm.inUse()) return pathLengthTs(points, closed);
  const out = wasm.call(3507, pathLengthArgs(points, closed));
  return out === NO_WASM ? pathLengthTs(points, closed) : (out as number);
}
export function pathLengthWasm(points: readonly Pt[], closed = false): number {
  return wasm.strict(3507, pathLengthArgs(points, closed)) as number;
}

/** A ring's centre of area (see centroidTs). */
export function centroid(ring: readonly Pt[]): Pt {
  if (!wasm.inUse()) return centroidTs(ring);
  const out = wasm.call(3508, [xyOf(ring)]);
  if (out === NO_WASM) return centroidTs(ring);
  const c = out as ArrayLike<number>;
  return { x: c[0], y: c[1] };
}
export function centroidWasm(ring: readonly Pt[]): Pt {
  const c = wasm.strict(3508, [xyOf(ring)]) as ArrayLike<number>;
  return { x: c[0], y: c[1] };
}

/** A ring moved out by `d` with its corners mitred (see offsetRingTs). */
export function offsetRing(ring: readonly Pt[], d: number): Pt[] {
  if (!wasm.inUse()) return offsetRingTs(ring, d);
  const out = wasm.call(3509, [xyOf(ring), Float64Array.from([d])]);
  return out === NO_WASM ? offsetRingTs(ring, d) : xyPts(out);
}
export function offsetRingWasm(ring: readonly Pt[], d: number): Pt[] {
  return xyPts(wasm.strict(3509, [xyOf(ring), Float64Array.from([d])]));
}

/** A ring without points repeated or closer than `tol` to the one before (see cleanRingTs). */
export function cleanRing(ring: readonly Pt[], tol = 0.01): Pt[] {
  if (!wasm.inUse()) return cleanRingTs(ring, tol);
  const out = wasm.call(3510, [xyOf(ring), Float64Array.from([tol])]);
  return out === NO_WASM ? cleanRingTs(ring, tol) : xyPts(out);
}
export function cleanRingWasm(ring: readonly Pt[], tol = 0.01): Pt[] {
  return xyPts(wasm.strict(3510, [xyOf(ring), Float64Array.from([tol])]));
}

/** A ring's area: positive when it runs counter-clockwise (see ringAreaTs). */
export function ringArea(ring: readonly Pt[]): number {
  if (!wasm.inUse()) return ringAreaTs(ring);
  const out = wasm.call(3511, [xyOf(ring)]);
  return out === NO_WASM ? ringAreaTs(ring) : (out as number);
}
export function ringAreaWasm(ring: readonly Pt[]): number {
  return wasm.strict(3511, [xyOf(ring)]) as number;
}

/** Faces moved by (dx, dy, dz). */
export const moved = (faces: readonly Face[], dx: number, dy: number, dz = 0): Face[] => faces.map((f) => f.map((v, i) => v + (i % 3 === 0 ? dx : i % 3 === 1 ? dy : dz)));

/** Faces turned `deg` degrees counter-clockwise about an upright line through `about` (the origin when left out). */
export function turnedTs(faces: readonly Face[], deg: number, about: Pt = { x: 0, y: 0 }): Face[] {
  const r = (deg * Math.PI) / 180;
  const [c, s] = [Math.cos(r), Math.sin(r)];
  return faces.map((f) => {
    const out = [...f];
    for (let i = 0; i < f.length; i += 3) {
      const [dx, dy] = [f[i] - about.x, f[i + 1] - about.y];
      out[i] = about.x + dx * c - dy * s;
      out[i + 1] = about.y + dx * s + dy * c;
    }
    return out;
  });
}

/** Faces mirrored in the x axis (y negated), turned so they still face out. */
export const mirroredY = (faces: readonly Face[]): Face[] =>
  faces.map((f) => {
    const corners: number[][] = [];
    for (let i = 0; i < f.length; i += 3) corners.push([f[i], -f[i + 1], f[i + 2]]);
    return corners.reverse().flat();
  });

/** The volume the faces close, mm³ (a closed solid's; positive when its faces face out). */
export function volumeTs(faces: readonly Face[]): number {
  let v = 0;
  for (const f of faces) {
    for (let i = 3; i + 5 < f.length; i += 3) {
      const [a, b, c] = [f.slice(0, 3), f.slice(i, i + 3), f.slice(i + 3, i + 6)];
      v += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    }
  }
  return v / 6;
}

/** The box round faces, or null with none. */
export function boundsOfTs(faces: readonly Face[]): { min: V3; max: V3 } | null {
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  for (const f of faces)
    for (let i = 0; i < f.length; i++) {
      min[i % 3] = Math.min(min[i % 3], f[i]);
      max[i % 3] = Math.max(max[i % 3], f[i]);
    }
  return Number.isFinite(min[0]) ? { min, max } : null;
}

/** Why the faces can't be drawn (a number that isn't one, a face of under three corners), or null. */
export function facesProblem(faces: readonly Face[]): string | null {
  for (const f of faces) {
    if (f.length < 9 || f.length % 3 !== 0) return `a face of ${f.length / 3} corners`;
    if (!f.every(Number.isFinite)) return "a corner that isn't a number";
  }
  return null;
}

// ---- plan items ----

export interface Ink {
  readonly pen?: string | null;
  readonly weight?: number;
  readonly fill?: string | null;
  readonly opacity?: number;
}

export const planLine = (a: Pt, b: Pt, ink: Ink = {}): PlanItem => ({ shape: { kind: "line", a, b }, ...ink });
/** An outline (closed) or a run of lines (open) through `points`. */
export const planPoly = (points: readonly Pt[], closed: boolean, ink: Ink = {}): PlanItem => ({ shape: { kind: "polygon", points: [...points], closed }, ...ink });
/** A circle, or an arc from `start` sweeping `sweep` degrees counter-clockwise. */
export const planArc = (center: Pt, radius: number, start = 0, sweep = 360, ink: Ink = {}): PlanItem => ({ shape: { kind: "arc", center, radius, startAngle: start, sweepAngle: sweep }, ...ink });
/** Text `height` mm tall in the world (a builder multiplies paper mm by the layer's scale), centred on `at` unless `align` says otherwise. */
export function planText(at: Pt, text: string, height: number, opts: { align?: "left" | "centre" | "right"; angle?: number; color?: string } = {}): PlanItem {
  const hAlign = opts.align === "left" ? 1 : opts.align === "right" ? 3 : 2;
  return { shape: { kind: "text", at, text, height, hAlign, vAlign: 3, angle: opts.angle ?? 0 }, pen: opts.color ?? "#000000" };
}
/** A dashed run through `points`: `on` drawn, `off` not, mm in the world. One object, its gaps hidden edges. */
export function planDashes(points: readonly Pt[], on: number, off: number, ink: Ink = {}): PlanItem {
  const out: Pt[] = [];
  const hidden: number[] = [];
  const step = Math.max(1e-6, on + off);
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, b] = [points[i], points[i + 1]];
    const len = dist(a, b);
    for (let d = 0; d < len; d += step) {
      if (out.length) hidden.push(out.length - 1);
      out.push(lerp(a, b, d / len), lerp(a, b, Math.min(len, d + on) / len));
    }
  }
  return { shape: { kind: "polyline", points: out, closed: false, hidden }, ...ink, fill: null };
}
/** An arrow from `a` to `b` with a filled head `size` long: its shaft and its head. */
export function planArrow(a: Pt, b: Pt, size: number, ink: Ink = {}): PlanItem[] {
  const u = unit(a, b);
  const n = left(u);
  const base = sub(b, scale(u, size));
  const colour = ink.pen ?? "#000000";
  return [planLine(a, base, ink), planPoly([b, add(base, scale(n, size * 0.3)), sub(base, scale(n, size * 0.3))], true, { pen: colour, weight: ink.weight, fill: colour })];
}
