// The 3D shapes of a script, as triangle soups (nine numbers a triangle, anticlockwise from outside): primitives,
// extrusions, transforms, hull, sections and shadows. After SketchCraft's geom.rs (MIT, see ../NOTICES.md).

import { triangulate, type Point3 } from "@rodeo.build/format";
import { ScadError } from "./errors.ts";
import { boolean2, trianglesOf, type MultiPolygon, type Pair, type Ring } from "./flat.ts";
import { cosDeg, sinDeg } from "./values.ts";

export type V3 = [number, number, number];
/** a 3×4 affine matrix, row by row */
export type Affine = readonly [number, number, number, number, number, number, number, number, number, number, number, number];

export const IDENTITY: Affine = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

export function compose(a: Affine, b: Affine): Affine {
  const out = new Array<number>(12);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) out[4 * r + c] = a[4 * r]! * b[c]! + a[4 * r + 1]! * b[4 + c]! + a[4 * r + 2]! * b[8 + c]! + (c === 3 ? a[4 * r + 3]! : 0);
  }
  return out as unknown as Affine;
}

export const determinant = (m: Affine): number =>
  m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);

export const apply = (m: Affine, x: number, y: number, z: number): V3 => [
  m[0] * x + m[1] * y + m[2] * z + m[3],
  m[4] * x + m[5] * y + m[6] * z + m[7],
  m[8] * x + m[9] * y + m[10] * z + m[11],
];

/** Triangles being gathered; one with two corners in one place is dropped. */
export class Mesh {
  private readonly out: number[] = [];
  tri(a: readonly number[], b: readonly number[], c: readonly number[]): void {
    const same = (p: readonly number[], q: readonly number[]): boolean => Math.abs(p[0]! - q[0]!) < 1e-9 && Math.abs(p[1]! - q[1]!) < 1e-9 && Math.abs(p[2]! - q[2]!) < 1e-9;
    if (same(a, b) || same(b, c) || same(c, a)) return;
    this.out.push(a[0]!, a[1]!, a[2]!, b[0]!, b[1]!, b[2]!, c[0]!, c[1]!, c[2]!);
  }
  quad(a: readonly number[], b: readonly number[], c: readonly number[], d: readonly number[]): void {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }
  done(): Float64Array {
    return Float64Array.from(this.out);
  }
}

export function volume(t: ArrayLike<number>): number {
  let v = 0;
  for (let i = 0; i + 8 < t.length; i += 9) {
    v += t[i]! * (t[i + 4]! * t[i + 8]! - t[i + 5]! * t[i + 7]!) - t[i + 1]! * (t[i + 3]! * t[i + 8]! - t[i + 5]! * t[i + 6]!) + t[i + 2]! * (t[i + 3]! * t[i + 7]! - t[i + 4]! * t[i + 6]!);
  }
  return v / 6;
}

function turned(t: Float64Array): Float64Array {
  for (let i = 0; i + 8 < t.length; i += 9) for (let k = 3; k < 6; k++) [t[i + k], t[i + k + 3]] = [t[i + k + 3]!, t[i + k]!];
  return t;
}
/** turned outward, for a whole solid that came inside out */
export const outwards = (t: Float64Array): Float64Array => (volume(t) < 0 ? turned(t) : t);

export function transform(t: Float64Array, m: Affine): Float64Array {
  const out = new Float64Array(t.length);
  for (let i = 0; i + 2 < t.length; i += 3) out.set(apply(m, t[i]!, t[i + 1]!, t[i + 2]!), i);
  return determinant(m) < 0 ? turned(out) : out;
}

export function bounds(t: ArrayLike<number>): number[] {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i++) {
    const k = i % 3;
    if (t[i]! < b[k]!) b[k] = t[i]!;
    if (t[i]! > b[k + 3]!) b[k + 3] = t[i]!;
  }
  return b;
}

export function join(meshes: readonly Float64Array[]): Float64Array {
  const out = new Float64Array(meshes.reduce((n, m) => n + m.length, 0));
  let at = 0;
  for (const m of meshes) {
    out.set(m, at);
    at += m.length;
  }
  return out;
}

/** The meshes in groups whose boxes touch: ones in different groups can't overlap, so need no boolean. */
export function touching(meshes: readonly Float64Array[]): Float64Array[][] {
  const boxes = meshes.map(bounds);
  const root = meshes.map((_, i) => i);
  const find = (i: number): number => {
    while (root[i] !== i) i = root[i] = root[root[i]!]!;
    return i;
  };
  const order = meshes.map((_, i) => i).sort((a, b) => boxes[a]![0]! - boxes[b]![0]!);
  for (let i = 0; i < order.length; i++) {
    const a = boxes[order[i]!]!;
    for (let j = i + 1; j < order.length; j++) {
      const b = boxes[order[j]!]!;
      if (b[0]! > a[3]! + 1e-7) break;
      if (b[1]! <= a[4]! + 1e-7 && a[1]! <= b[4]! + 1e-7 && b[2]! <= a[5]! + 1e-7 && a[2]! <= b[5]! + 1e-7) root[find(order[j]!)] = find(order[i]!);
    }
  }
  const groups = new Map<number, Float64Array[]>();
  meshes.forEach((m, i) => {
    const r = find(i);
    const g = groups.get(r);
    if (g) g.push(m);
    else groups.set(r, [m]);
  });
  // along the longest way through them, so that ones joined two at a time are neighbours
  return [...groups.values()].map((g) => {
    const boxes = new Map(g.map((m) => [m, bounds(m)]));
    const lo = [0, 1, 2].map((k) => g.reduce((n, m) => Math.min(n, boxes.get(m)![k]!), Infinity));
    const hi = [0, 1, 2].map((k) => g.reduce((n, m) => Math.max(n, boxes.get(m)![k + 3]!), -Infinity));
    const size = hi.map((v, k) => v - lo[k]!);
    const k = size.indexOf(Math.max(...size));
    return g.sort((a, b) => boxes.get(a)![k]! - boxes.get(b)![k]!);
  });
}

export function cube(x: number, y: number, z: number, center: boolean): Float64Array {
  if (!(x > 0 && y > 0 && z > 0)) return new Float64Array();
  const [ox, oy, oz] = center ? [-x / 2, -y / 2, -z / 2] : [0, 0, 0];
  const c = (i: number, j: number, k: number): V3 => [ox! + i * x, oy! + j * y, oz! + k * z];
  const m = new Mesh();
  m.quad(c(0, 0, 0), c(0, 1, 0), c(1, 1, 0), c(1, 0, 0));
  m.quad(c(0, 0, 1), c(1, 0, 1), c(1, 1, 1), c(0, 1, 1));
  m.quad(c(0, 0, 0), c(1, 0, 0), c(1, 0, 1), c(0, 0, 1));
  m.quad(c(1, 0, 0), c(1, 1, 0), c(1, 1, 1), c(1, 0, 1));
  m.quad(c(1, 1, 0), c(0, 1, 0), c(0, 1, 1), c(1, 1, 1));
  m.quad(c(0, 1, 0), c(0, 0, 0), c(0, 0, 1), c(0, 1, 1));
  return m.done();
}

export function sphere(r: number, sides: number): Float64Array {
  if (!(r > 0)) return new Float64Array();
  const rings = Math.max(2, Math.floor(sides / 2));
  const at = (i: number, j: number): V3 => {
    const phi = (180 * j) / rings;
    const across = j === 0 || j === rings ? 0 : r * sinDeg(phi);
    const theta = (360 * (i % sides)) / sides;
    return [across * cosDeg(theta), across * sinDeg(theta), r * cosDeg(phi)];
  };
  const m = new Mesh();
  for (let j = 0; j < rings; j++) for (let i = 0; i < sides; i++) m.quad(at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j));
  return m.done();
}

export function cylinder(h: number, r1: number, r2: number, sides: number, center: boolean): Float64Array {
  if (!(h > 0) || r1 < 0 || r2 < 0 || !(r1 > 0 || r2 > 0)) return new Float64Array();
  const [z0, z1] = center ? [-h / 2, h / 2] : [0, h];
  const at = (r: number, z: number, i: number): V3 => [r * cosDeg((360 * (i % sides)) / sides), r * sinDeg((360 * (i % sides)) / sides), z];
  const m = new Mesh();
  for (let i = 0; i < sides; i++) m.quad(at(r1, z0!, i), at(r1, z0!, i + 1), at(r2, z1!, i + 1), at(r2, z1!, i));
  for (let i = 1; i + 1 < sides; i++) {
    m.tri(at(r1, z0!, 0), at(r1, z0!, i + 1), at(r1, z0!, i));
    m.tri(at(r2, z1!, 0), at(r2, z1!, i), at(r2, z1!, i + 1));
  }
  return m.done();
}

/** `faces` wound clockwise from outside, as OpenSCAD has them; one wound wrongly all over is turned outward. */
export function polyhedron(points: readonly V3[], faces: readonly (readonly number[])[]): Float64Array {
  const m = new Mesh();
  for (const f of faces) {
    const loop = f.filter((i) => points[i] !== undefined).reverse();
    if (loop.length < 3) continue;
    const pts = loop.map((i): Point3 => points[i]!);
    for (const [a, b, c] of triangulate(pts)) m.tri(pts[a]!, pts[b]!, pts[c]!);
  }
  return outwards(m.done());
}

/** The sides no longer than `most`, so that twisted walls bend. */
function divided(ring: Ring, most: number): Ring {
  if (!(most > 0)) return ring;
  const out: Ring = [];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    const n = Math.min(200, Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / most - 1e-9)));
    for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  });
  return out;
}

export function linearExtrude(region: MultiPolygon, height: number, center: boolean, twist: number, slices: number, sx: number, sy: number, most: number): Float64Array {
  if (!(height > 0)) return new Float64Array();
  const layers = twist !== 0 ? slices : 1;
  const z0 = center ? -height / 2 : 0;
  const at = (p: Pair, layer: number): V3 => {
    const f = layer / layers;
    const [x, y] = [p[0] * (1 + (sx - 1) * f), p[1] * (1 + (sy - 1) * f)];
    // a positive twist turns clockwise on the way up (the manual's left-hand rule)
    const [c, s] = [cosDeg(-twist * f), sinDeg(-twist * f)];
    return [x * c - y * s, x * s + y * c, z0 + height * f];
  };
  const m = new Mesh();
  for (const poly of region) {
    const rings = twist !== 0 ? poly.map((r) => divided(r, most)) : poly;
    const pts = rings.flat();
    for (const [a, b, c] of trianglesOf(rings)) {
      m.tri(at(pts[c]!, 0), at(pts[b]!, 0), at(pts[a]!, 0));
      m.tri(at(pts[a]!, layers), at(pts[b]!, layers), at(pts[c]!, layers));
    }
    for (const ring of rings) {
      for (let layer = 0; layer < layers; layer++) {
        ring.forEach((a, i) => {
          const b = ring[(i + 1) % ring.length]!;
          m.quad(at(a, layer), at(b, layer), at(b, layer + 1), at(a, layer + 1));
        });
      }
    }
  }
  return m.done();
}

/** The region's x as the radius and y as the height, swept `angle` degrees about z in `steps`. */
export function rotateExtrude(region: MultiPolygon, angle: number, steps: number): Float64Array {
  const full = Math.abs(angle) >= 360;
  const sweep = full ? 360 : angle;
  const at = (p: Pair, i: number): V3 => {
    const t = full ? (360 * (i % steps)) / steps : (sweep * i) / steps;
    const r = Math.abs(p[0]) < 1e-9 ? 0 : p[0];
    return [r * cosDeg(t), r * sinDeg(t), p[1]];
  };
  const m = new Mesh();
  for (const poly of region) {
    for (const ring of poly) {
      for (let s = 0; s < steps; s++) {
        ring.forEach((p, i) => {
          const q = ring[(i + 1) % ring.length]!;
          m.quad(at(q, s), at(p, s), at(p, s + 1), at(q, s + 1));
        });
      }
    }
    if (full) continue;
    const pts = poly.flat();
    for (const [a, b, c] of trianglesOf(poly)) {
      m.tri(at(pts[a]!, 0), at(pts[b]!, 0), at(pts[c]!, 0));
      m.tri(at(pts[c]!, steps), at(pts[b]!, steps), at(pts[a]!, steps));
    }
  }
  return outwards(m.done());
}

/** The convex hull of points in space (incremental), as triangles; empty when they are all in one plane. */
export function hull3(input: ArrayLike<number>): Float64Array {
  const none = new Float64Array();
  const box = bounds(input);
  const eps = 1e-9 * Math.max(box[3]! - box[0]!, box[4]! - box[1]!, box[5]! - box[2]!, 1);
  const seen = new Set<string>();
  const pts: V3[] = [];
  for (let i = 0; i + 2 < input.length; i += 3) {
    const key = `${Math.round(input[i]! / eps / 10)},${Math.round(input[i + 1]! / eps / 10)},${Math.round(input[i + 2]! / eps / 10)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pts.push([input[i]!, input[i + 1]!, input[i + 2]!]);
  }
  if (pts.length < 4) return none;
  interface Face {
    v: [number, number, number];
    n: V3;
    d: number;
    next: Face[];
    dead: boolean;
    seen: number;
  }
  const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const crs = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const best = (score: (p: V3) => number): number => pts.reduce((k, p, i) => (score(p) > score(pts[k]!) ? i : k), 0);
  const i0 = best((p) => -p[0]);
  const i1 = best((p) => Math.hypot(...sub(p, pts[i0]!)));
  const line = sub(pts[i1]!, pts[i0]!);
  const i2 = best((p) => Math.hypot(...crs(line, sub(p, pts[i0]!))));
  const normal = crs(line, sub(pts[i2]!, pts[i0]!));
  const i3 = best((p) => Math.abs(dot(normal, sub(p, pts[i0]!))));
  if (!(Math.abs(dot(normal, sub(pts[i3]!, pts[i0]!))) > eps * Math.hypot(...normal))) return none;
  const face = (a: number, b: number, c: number): Face => {
    const n = crs(sub(pts[b]!, pts[a]!), sub(pts[c]!, pts[a]!));
    const len = Math.hypot(...n) || 1;
    const unit: V3 = [n[0] / len, n[1] / len, n[2] / len];
    return { v: [a, b, c], n: unit, d: dot(unit, pts[a]!), next: [], dead: false, seen: -1 };
  };
  const flip = dot(normal, sub(pts[i3]!, pts[i0]!)) > 0;
  const [a, b, c] = flip ? [i0, i2, i1] : [i0, i1, i2];
  let faces = [face(a, b, c), face(a, i3, b), face(b, i3, c), face(c, i3, a)];
  // next[k] is the face across the side from v[k] to v[k + 1]
  const link = (list: readonly Face[]): void => {
    const at = new Map<string, Face>();
    for (const f of list) for (let k = 0; k < 3; k++) at.set(`${f.v[k]},${f.v[(k + 1) % 3]}`, f);
    for (const f of list) for (let k = 0; k < 3; k++) f.next[k] = at.get(`${f.v[(k + 1) % 3]},${f.v[k]}`)!;
  };
  link(faces);
  const height = (f: Face, p: V3): number => dot(f.n, p) - f.d;
  let dead = 0;
  for (let pi = 0; pi < pts.length; pi++) {
    const p = pts[pi]!;
    const first = faces.find((f) => !f.dead && height(f, p) > eps);
    if (!first) continue;
    // every face it sees or lies in the plane of, reached from one it sees
    const visible = [first];
    first.seen = pi;
    const horizon: [number, number, Face][] = [];
    for (let i = 0; i < visible.length; i++) {
      const f = visible[i]!;
      for (let k = 0; k < 3; k++) {
        const g = f.next[k]!;
        if (g.seen === pi) continue;
        if (height(g, p) > -eps) {
          g.seen = pi;
          visible.push(g);
        } else horizon.push([f.v[k]!, f.v[(k + 1) % 3]!, g]);
      }
    }
    const fan = new Map<number, Face>();
    for (const [u, v] of horizon) fan.set(u, face(u, v, pi));
    for (const [u, v, g] of horizon) {
      const f = fan.get(u)!;
      f.next[0] = g;
      g.next[g.v.indexOf(v)] = f;
      const after = fan.get(v);
      if (after) {
        f.next[1] = after;
        after.next[2] = f;
      }
    }
    for (const f of visible) f.dead = true;
    dead += visible.length;
    for (const f of fan.values()) faces.push(f);
    if (dead > faces.length / 2) {
      faces = faces.filter((f) => !f.dead);
      dead = 0;
    }
  }
  const m = new Mesh();
  for (const f of faces) if (!f.dead) m.tri(pts[f.v[0]]!, pts[f.v[1]]!, pts[f.v[2]]!);
  return m.done();
}

/** `projection(cut = false)`: the shadow on the XY plane, which a closed solid's upward faces cover. */
export function shadow(t: Float64Array): MultiPolygon {
  const faces: [Ring][] = [];
  for (let i = 0; i + 8 < t.length; i += 9) {
    const ring: Ring = [
      [t[i]!, t[i + 1]!],
      [t[i + 3]!, t[i + 4]!],
      [t[i + 6]!, t[i + 7]!],
    ];
    if ((ring[1]![0] - ring[0]![0]) * (ring[2]![1] - ring[0]![1]) - (ring[1]![1] - ring[0]![1]) * (ring[2]![0] - ring[0]![0]) > 1e-9) faces.push([ring]);
  }
  return boolean2("union", faces);
}

/** `projection(cut = true)`: the section at z = 0, taken a hair above it, or else a hair below. */
export function section(t: Float64Array): MultiPolygon {
  const box = bounds(t);
  const hair = 1e-6 * Math.max(box[5]! - box[2]!, 1);
  for (const z of [hair, -hair]) {
    const next = new Map<string, { to: string; at: Pair }>();
    const key = (p: Pair): string => `${Math.round(p[0] * 1e6)},${Math.round(p[1] * 1e6)}`;
    for (let i = 0; i + 8 < t.length; i += 9) {
      let from: Pair | undefined;
      let to: Pair | undefined;
      for (let k = 0; k < 3; k++) {
        const a = i + 3 * k;
        const b = i + 3 * ((k + 1) % 3);
        const [za, zb] = [t[a + 2]! - z, t[b + 2]! - z];
        if (za > 0 === zb > 0) continue;
        // worked from the lower end, so that the two triangles on a side agree to the bit
        const [lo, hi, zl, zh] = za > 0 ? [b, a, zb, za] : [a, b, za, zb];
        const f = zl / (zl - zh);
        const p: Pair = [t[lo]! + f * (t[hi]! - t[lo]!), t[lo + 1]! + f * (t[hi + 1]! - t[lo + 1]!)];
        if (za > 0) to = p;
        else from = p;
      }
      if (from && to && key(from) !== key(to)) next.set(key(from), { to: key(to), at: from });
    }
    const rings: [Ring][] = [];
    while (next.size) {
      let k: string = next.keys().next().value!;
      const ring: Ring = [];
      for (let step = next.get(k); step; step = next.get(k)) {
        next.delete(k);
        ring.push(step.at);
        k = step.to;
      }
      if (ring.length > 2) rings.push([ring]);
    }
    // a ring within a ring is a hole in it
    if (rings.length) return rings.length === 1 ? boolean2("union", rings) : boolean2("xor", rings);
  }
  return [];
}

export function checkSize(triangles: number): void {
  if (triangles > 4_000_000) throw new ScadError("the script makes too many triangles (try a lower $fn)");
}
