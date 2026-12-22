// What would trouble a 3D print, from the triangles the 3D view shows of each solid: walls thinner
// than a nozzle or the part can bear, faces that hang out over nothing, and solids that run into
// each other. Only closed solids are read for walls and overlaps: an open one has no inside.
//
// Which way round the faces are wound isn't read (check3d.ts says why): what is material is found
// by counting how many faces a line from the point crosses. A shell lying inside another is taken
// for a hollow in it; shells that cross are parts of one solid.
//
// Walls and overlaps are looked for at points spread over the faces and through the space two
// solids share, so a very small one can be missed; what is reported is measured, not estimated,
// but for an overlap's volume.

import { NO_WASM } from "@rodeo.build/format";
import { closureOf } from "./check3d.ts";
import { wasm } from "./wasm.ts";

type V3 = [number, number, number];

export type Up = "x" | "-x" | "y" | "-y" | "z" | "-z";

export interface PrintLimits {
  /** walls thinner than this are reported, mm (default 2) */
  readonly wall?: number;
  /** faces hanging out further than this from upright are reported, degrees (default 45; 90 is a level ceiling) */
  readonly overhang?: number;
  /** which way is up on the printer (default z) */
  readonly up?: Up;
}

export interface PrintSolid {
  readonly id: string;
  /** 9 numbers a triangle, world mm */
  readonly triangles: Float32Array;
  /** the group it is a part of, when that group's parts are checked each on its own */
  readonly group?: string;
}

export interface ThinWall {
  readonly id: string;
  /** on one side of the wall, and straight through it on the other, world mm */
  readonly at: V3;
  readonly to: V3;
  /** mm */
  readonly thickness: number;
}

export interface Overhang {
  readonly id: string;
  /** a point on it near its middle, world mm */
  readonly at: V3;
  /** mm² */
  readonly area: number;
  /** its two level extents, the shorter first, mm */
  readonly size: readonly [number, number];
  /** how far its furthest-hanging face is from upright, degrees: 90 is a level ceiling */
  readonly angle: number;
  /** its faces, 9 numbers a triangle */
  readonly triangles: Float32Array;
}

export interface Clash {
  readonly a: string;
  readonly b: string;
  /** a point inside both, world mm */
  readonly at: V3;
  /** about how much they share, mm³ */
  readonly volume: number;
}

export interface PrintCheck {
  /** how many solids there were, those with holes too */
  readonly solids: number;
  /** thinnest first */
  readonly thin: readonly ThinWall[];
  /** largest first */
  readonly overhangs: readonly Overhang[];
  /** largest first */
  readonly clashes: readonly Clash[];
  /** solids with holes, not checked for walls and overlaps */
  readonly open: readonly string[];
  /** pairs of solids near enough to overlap that were too many to check */
  readonly pairsLeft: number;
}

export const PRINT_WALL = 2;
export const PRINT_OVERHANG = 45;

/** points put on the faces to measure walls from, over the whole model */
const WALL_POINTS = 60_000;
/** the most points on one triangle */
const FACE_POINTS = 64;
/** faces looked at as overhangs, the largest first */
const OVERHANG_FACES = 40_000;
/** points put in the space two solids may share, over the whole model, and for one pair */
const CLASH_POINTS = 200_000;
const PAIR_POINTS = 600;
const PAIR_POINTS_MIN = 48;
const MOST_PAIRS = 4_000;
/** solids sharing less than this in any direction only touch, mm */
const TOUCH = 0.05;
/** a wall's two faces are within about 30° of parallel */
const PARALLEL = 0.866;
/** places reported for one solid */
const PLACES = 4;

/** directions along no axis, edge or diagonal a drawing is likely to have, to count crossings along */
const PROBES: readonly V3[] = [
  [0.267261, 0.534897, 0.801521],
  [-0.683013, 0.331295, 0.650976],
  [0.412289, -0.759836, 0.502611],
].map((d) => {
  const l = Math.hypot(d[0], d[1], d[2]);
  return [d[0] / l, d[1] / l, d[2] / l] as V3;
});

/** One closed solid ready to be asked about: its triangles in a tree of boxes, and the shells they form. */
class Solid {
  readonly n: number;
  readonly min: V3 = [Infinity, Infinity, Infinity];
  readonly max: V3 = [-Infinity, -Infinity, -Infinity];
  /** the rounding of the coordinates, a few times over */
  readonly eps: number;
  private readonly order: Int32Array;
  /** 6 a node: its box */
  private readonly box: Float64Array;
  /** a node's first child (the other follows it), or -1 - its first triangle */
  private readonly child: Int32Array;
  private readonly count: Int32Array;
  private readonly shell: Int32Array;
  /** by shell: 1 for one that is material, -1 for a hollow in another */
  private sign: Int8Array;
  private readonly odd: Uint8Array;
  private readonly stack = new Int32Array(128);

  constructor(
    readonly id: string,
    readonly t: Float32Array,
  ) {
    const n = (this.n = Math.floor(t.length / 9));
    let far = 0;
    for (let i = 0; i < n * 9; i++) {
      const k = i % 3;
      if (t[i] < this.min[k]) this.min[k] = t[i];
      if (t[i] > this.max[k]) this.max[k] = t[i];
      far = Math.max(far, Math.abs(t[i]));
    }
    this.eps = Math.max(1e-4, far * 5e-7);
    this.order = Int32Array.from({ length: n }, (_, i) => i);
    this.box = new Float64Array(Math.max(1, 2 * n) * 6);
    this.child = new Int32Array(Math.max(1, 2 * n));
    this.count = new Int32Array(Math.max(1, 2 * n));
    this.grow();
    const { of, count } = this.shells();
    this.shell = of;
    this.odd = new Uint8Array(count);
    this.sign = new Int8Array(count).fill(1);
    if (count > 1) this.findHollows(count);
  }

  private grow(): void {
    const { t, order, box, child, count } = this;
    const mid = (i: number, k: number): number => (t[i * 9 + k] + t[i * 9 + 3 + k] + t[i * 9 + 6 + k]) / 3;
    let nodes = 1;
    const todo: [number, number, number][] = [[0, 0, this.n]];
    while (todo.length) {
      const [node, from, to] = todo.pop()!;
      const lo: V3 = [Infinity, Infinity, Infinity];
      const hi: V3 = [-Infinity, -Infinity, -Infinity];
      const clo: V3 = [Infinity, Infinity, Infinity];
      const chi: V3 = [-Infinity, -Infinity, -Infinity];
      for (let q = from; q < to; q++) {
        const i = order[q];
        for (let k = 0; k < 3; k++) {
          for (let c = 0; c < 9; c += 3) {
            const v = t[i * 9 + c + k];
            if (v < lo[k]) lo[k] = v;
            if (v > hi[k]) hi[k] = v;
          }
          const m = mid(i, k);
          if (m < clo[k]) clo[k] = m;
          if (m > chi[k]) chi[k] = m;
        }
      }
      box.set([lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]], node * 6);
      const axis = [0, 1, 2].reduce((m, k) => (chi[k] - clo[k] > chi[m] - clo[m] ? k : m), 0);
      if (to - from <= 4 || !(chi[axis] > clo[axis])) {
        child[node] = -1 - from;
        count[node] = to - from;
        continue;
      }
      const half = (clo[axis] + chi[axis]) / 2;
      let a = from;
      let b = to - 1;
      while (a <= b) {
        if (mid(order[a], axis) < half) a++;
        else {
          const s = order[a];
          order[a] = order[b];
          order[b--] = s;
        }
      }
      // all on one side of the middle by rounding: cut the list in half
      if (a === from || a === to) a = (from + to) >> 1;
      child[node] = nodes;
      todo.push([nodes, from, a], [nodes + 1, a, to]);
      nodes += 2;
    }
  }

  /** Calls `hit` with the distance and triangle of every face a line from (x, y, z) along `d` (length 1) crosses, up to `reach`. */
  cross(x: number, y: number, z: number, d: V3, reach: number, hit: (at: number, triangle: number) => void): void {
    const { t, order, box, child, count, stack } = this;
    let top = 0;
    stack[top++] = 0;
    const [ix, iy, iz] = [1 / d[0], 1 / d[1], 1 / d[2]];
    while (top) {
      const node = stack[--top];
      const b = node * 6;
      // the box, a little grown: a flat face's has no thickness
      const g = this.eps;
      let near = 0;
      let far = reach;
      for (let k = 0; k < 3; k++) {
        const o = k === 0 ? x : k === 1 ? y : z;
        const inv = k === 0 ? ix : k === 1 ? iy : iz;
        if (d[k] === 0) {
          if (o < box[b + k] - g || o > box[b + 3 + k] + g) far = -1;
          continue;
        }
        const p = (box[b + k] - g - o) * inv;
        const q = (box[b + 3 + k] + g - o) * inv;
        near = Math.max(near, Math.min(p, q));
        far = Math.min(far, Math.max(p, q));
      }
      if (near > far) continue;
      if (child[node] >= 0) {
        stack[top++] = child[node];
        stack[top++] = child[node] + 1;
        continue;
      }
      const first = -1 - child[node];
      for (let q = first; q < first + count[node]; q++) {
        const i = order[q] * 9;
        const ax = t[i];
        const ay = t[i + 1];
        const az = t[i + 2];
        const e1x = t[i + 3] - ax;
        const e1y = t[i + 4] - ay;
        const e1z = t[i + 5] - az;
        const e2x = t[i + 6] - ax;
        const e2y = t[i + 7] - ay;
        const e2z = t[i + 8] - az;
        const px = d[1] * e2z - d[2] * e2y;
        const py = d[2] * e2x - d[0] * e2z;
        const pz = d[0] * e2y - d[1] * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (det === 0) continue;
        const sx = x - ax;
        const sy = y - ay;
        const sz = z - az;
        const u = (sx * px + sy * py + sz * pz) / det;
        if (u < 0 || u > 1) continue;
        const qx = sy * e1z - sz * e1y;
        const qy = sz * e1x - sx * e1z;
        const qz = sx * e1y - sy * e1x;
        const v = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
        if (v < 0 || u + v > 1) continue;
        const at = (e2x * qx + e2y * qy + e2z * qz) / det;
        if (at > 0 && at <= reach) hit(at, order[q]);
      }
    }
  }

  /** Which shell each triangle is of: those joined by their corners. */
  private shells(): { of: Int32Array; count: number } {
    const corner = weld(this.t, this.eps);
    const parent = Int32Array.from({ length: corner.count }, (_, i) => i);
    for (let i = 0; i < this.n; i++) {
      join(parent, corner.of[i * 3], corner.of[i * 3 + 1]);
      join(parent, corner.of[i * 3], corner.of[i * 3 + 2]);
    }
    const names = new Map<number, number>();
    const of = new Int32Array(this.n);
    for (let i = 0; i < this.n; i++) {
      const r = root(parent, corner.of[i * 3]);
      let s = names.get(r);
      if (s === undefined) names.set(r, (s = names.size));
      of[i] = s;
    }
    return { of, count: Math.max(1, names.size) };
  }

  /** A shell wholly inside an odd number of others is a hollow. */
  private findHollows(count: number): void {
    const lo = new Float64Array(count * 3).fill(Infinity);
    const hi = new Float64Array(count * 3).fill(-Infinity);
    const some = new Int32Array(count).fill(-1);
    for (let i = 0; i < this.n; i++) {
      const s = this.shell[i];
      if (some[s] < 0) some[s] = i;
      for (let c = 0; c < 9; c++) {
        const k = s * 3 + (c % 3);
        const v = this.t[i * 9 + c];
        if (v < lo[k]) lo[k] = v;
        if (v > hi[k]) hi[k] = v;
      }
    }
    const sign = new Int8Array(count).fill(1);
    for (let s = 0; s < count; s++) {
      const i = some[s] * 9;
      const at = [0, 1, 2].map((k) => (this.t[i + k] + this.t[i + 3 + k] + this.t[i + 6 + k]) / 3) as V3;
      const around = this.crossings(at, PROBES[0]);
      let depth = 0;
      for (let o = 0; o < count; o++) {
        if (o === s || !around[o]) continue;
        const within = [0, 1, 2].every((k) => lo[s * 3 + k] > lo[o * 3 + k] && hi[s * 3 + k] < hi[o * 3 + k]);
        if (within) depth++;
      }
      if (depth % 2) sign[s] = -1;
    }
    this.sign = sign;
  }

  /** By shell, whether a line from `at` along `d` crosses it an odd number of times (it starts inside it). */
  private crossings(at: V3, d: V3): Uint8Array {
    this.odd.fill(0);
    this.cross(at[0], at[1], at[2], d, Infinity, (_, i) => {
      this.odd[this.shell[i]] ^= 1;
    });
    return this.odd;
  }

  private materialAlong(at: V3, d: V3): boolean {
    const odd = this.crossings(at, d);
    let depth = 0;
    for (let s = 0; s < odd.length; s++) if (odd[s]) depth += this.sign[s];
    return depth > 0;
  }

  /** Whether `at` is inside the solid's material: two lines from it agreeing, or a third to settle it (one can graze an edge). */
  material(at: V3): boolean {
    for (let k = 0; k < 3; k++) if (at[k] < this.min[k] || at[k] > this.max[k]) return false;
    const a = this.materialAlong(at, PROBES[0]);
    return this.materialAlong(at, PROBES[1]) === a ? a : this.materialAlong(at, PROBES[2]);
  }

  /** Twice a triangle's area, and its normal (length 1), either way round. */
  normal(i: number): { area2: number; n: V3 } {
    const t = this.t;
    const o = i * 9;
    const [ax, ay, az] = [t[o + 3] - t[o], t[o + 4] - t[o + 1], t[o + 5] - t[o + 2]];
    const [bx, by, bz] = [t[o + 6] - t[o], t[o + 7] - t[o + 1], t[o + 8] - t[o + 2]];
    const n: V3 = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
    const l = Math.hypot(n[0], n[1], n[2]);
    return { area2: l, n: l > 0 ? [n[0] / l, n[1] / l, n[2] / l] : n };
  }
}

function root(parent: Int32Array, i: number): number {
  while (parent[i] !== i) i = parent[i] = parent[parent[i]];
  return i;
}

function join(parent: Int32Array, a: number, b: number): void {
  const [ra, rb] = [root(parent, a), root(parent, b)];
  if (ra !== rb) parent[ra] = rb;
}

/** The corners of `t`, those closer than `near` taken as one: which one each of a triangle's three is. */
function weld(t: Float32Array, near: number): { of: Int32Array; count: number } {
  const corners = Math.floor(t.length / 9) * 3;
  const of = new Int32Array(corners);
  const pts: number[] = [];
  const next: number[] = [];
  const cells = new Map<number, number>();
  // wide cells, so a corner is seldom near enough to a cell's side to need the next one looked in
  const wide = near * 64;
  const key = (x: number, y: number, z: number): number => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) | 0;
  const cell = [0, 0, 0];
  const side = [0, 0, 0];
  for (let c = 0; c < corners; c++) {
    const p = [t[c * 3], t[c * 3 + 1], t[c * 3 + 2]];
    for (let k = 0; k < 3; k++) {
      cell[k] = Math.floor(p[k] / wide);
      const into = p[k] - cell[k] * wide;
      side[k] = into < near ? -1 : into > wide - near ? 1 : 0;
    }
    let found = -1;
    for (let m = 0; m < 8 && found < 0; m++) {
      if ((m & 1 && !side[0]) || (m & 2 && !side[1]) || (m & 4 && !side[2])) continue;
      const at = cells.get(key(cell[0] + (m & 1 ? side[0] : 0), cell[1] + (m & 2 ? side[1] : 0), cell[2] + (m & 4 ? side[2] : 0)));
      for (let q = at ?? -1; q >= 0; q = next[q]) {
        if (Math.abs(pts[q * 3] - p[0]) <= near && Math.abs(pts[q * 3 + 1] - p[1]) <= near && Math.abs(pts[q * 3 + 2] - p[2]) <= near) {
          found = q;
          break;
        }
      }
    }
    if (found < 0) {
      found = next.length;
      pts.push(p[0], p[1], p[2]);
      const k = key(cell[0], cell[1], cell[2]);
      next.push(cells.get(k) ?? -1);
      cells.set(k, found);
    }
    of[c] = found;
  }
  return { of, count: next.length };
}

/** The k-th of a run of points spread evenly over a triangle, as shares of its three corners; never on an edge. */
function spread(k: number): V3 {
  let u = (0.4142135 + k * 0.7548776662466927) % 1;
  let v = (0.3178372 + k * 0.5698402909980532) % 1;
  if (u + v > 1) [u, v] = [1 - u, 1 - v];
  return [1 - u - v, u, v];
}

function thinWalls(solids: readonly Solid[], wall: number): ThinWall[] {
  let area = 0;
  let faces = 0;
  for (const s of solids) {
    faces += s.n;
    for (let i = 0; i < s.n; i++) area += s.normal(i).area2;
  }
  const spare = Math.max(0, WALL_POINTS - faces);
  // more faces than points: every so many
  const step = Math.max(1, Math.ceil(faces / WALL_POINTS));
  const out: ThinWall[] = [];
  for (const s of solids) {
    const found: ThinWall[] = [];
    const h = Math.max(4 * s.eps, wall * 0.01);
    for (let i = 0; i < s.n; i += step) {
      const { area2, n } = s.normal(i);
      if (area2 <= s.eps * s.eps) continue;
      const points = Math.min(FACE_POINTS, 1 + Math.floor((spare * area2) / Math.max(area, 1e-9)));
      for (let k = 0; k < points; k++) {
        const w = spread(k);
        const at = [0, 1, 2].map((c) => s.t[i * 9 + c] * w[0] + s.t[i * 9 + 3 + c] * w[1] + s.t[i * 9 + 6 + c] * w[2]) as V3;
        for (const way of [1, -1]) {
          const d: V3 = [n[0] * way, n[1] * way, n[2] * way];
          const hits: number[] = [];
          s.cross(at[0], at[1], at[2], d, wall * 0.99, (t, j) => {
            const m = s.normal(j).n;
            if (t > 2 * s.eps && Math.abs(m[0] * d[0] + m[1] * d[1] + m[2] * d[2]) >= PARALLEL) hits.push(t);
          });
          if (!hits.length) continue;
          const along = (t: number): V3 => [at[0] + d[0] * t, at[1] + d[1] * t, at[2] + d[2] * t];
          hits.sort((p, q) => p - q);
          // into the material here, and out of the open air behind
          if (!s.material(along(Math.min(h, hits[0] / 2))) || s.material(along(-h))) continue;
          // the first face with open air past it: others are where two of its shells meet
          const t = hits.find((x) => !s.material(along(x + h)));
          if (t !== undefined) found.push({ id: s.id, at, to: along(t), thickness: t });
        }
      }
    }
    out.push(...places(s, found, Math.max(5 * wall, Math.hypot(s.max[0] - s.min[0], s.max[1] - s.min[1], s.max[2] - s.min[2]) / 6)));
  }
  return out.sort((p, q) => p.thickness - q.thickness);
}

/** The thinnest places, one for each wall and no two nearer than `apart`. */
function places(s: Solid, found: ThinWall[], apart: number): ThinWall[] {
  found.sort((p, q) => p.thickness - q.thickness);
  const out: ThinWall[] = [];
  // those reported, and those on a wall already reported: what is near any of them is left out
  const seen: ThinWall[] = [];
  for (const f of found) {
    if (out.length >= PLACES) break;
    let nearest: ThinWall | null = null;
    let least = Infinity;
    for (const o of seen) {
      const d = Math.hypot(o.at[0] - f.at[0], o.at[1] - f.at[1], o.at[2] - f.at[2]);
      if (d < least) [nearest, least] = [o, d];
    }
    if (least < apart) continue;
    seen.push(f);
    if (!(nearest && sameWall(s, nearest, f)) && !out.some((o) => sameWall(s, o, f))) out.push(f);
  }
  return out;
}

/** Whether two thin places are one wall: the straight way between them stays inside it, with open air as near on both sides. */
function sameWall(s: Solid, a: ThinWall, b: ThinWall): boolean {
  const steps = 12;
  const out = (0.6 * Math.max(a.thickness, b.thickness)) / a.thickness;
  for (let i = 1; i < steps; i++) {
    const f = i / steps;
    const p = [0, 1, 2].map((k) => ((a.at[k] + a.to[k]) * (1 - f) + (b.at[k] + b.to[k]) * f) / 2) as V3;
    if (!s.material(p)) return false;
    for (const way of [out, -out]) if (s.material([p[0] + (a.to[0] - a.at[0]) * way, p[1] + (a.to[1] - a.at[1]) * way, p[2] + (a.to[2] - a.at[2]) * way])) return false;
  }
  return true;
}

function overhangs(solids: readonly Solid[], limit: number, up: Up): Overhang[] {
  const axis = "xyz".indexOf(up[up.length - 1]);
  const way = up.startsWith("-") ? -1 : 1;
  const level = [0, 1, 2].filter((k) => k !== axis);
  // a little over the limit, so faces drawn at exactly 45° pass
  const least = Math.sin((Math.min(89.5, limit + 0.5) * Math.PI) / 180);
  const all: { s: Solid; i: number; area2: number; tilt: number }[] = [];
  for (const s of solids) {
    // what stands on the bed needs no support
    const bed = way > 0 ? s.min[axis] : -s.max[axis];
    const rest = bed + Math.max(4 * s.eps, 0.05);
    for (let i = 0; i < s.n; i++) {
      const { area2, n } = s.normal(i);
      const tilt = Math.abs(n[axis]);
      if (tilt <= least || area2 <= 0) continue;
      if ([0, 3, 6].every((c) => s.t[i * 9 + c + axis] * way <= rest)) continue;
      all.push({ s, i, area2, tilt });
    }
  }
  if (all.length > OVERHANG_FACES) all.sort((p, q) => q.area2 - p.area2).splice(OVERHANG_FACES);
  const bySolid = new Map<Solid, typeof all>();
  for (const f of all) {
    // only faces with air under them and material over them hang
    const w = spread(0);
    const at = [0, 1, 2].map((c) => f.s.t[f.i * 9 + c] * w[0] + f.s.t[f.i * 9 + 3 + c] * w[1] + f.s.t[f.i * 9 + 6 + c] * w[2]) as V3;
    const h = Math.max(4 * f.s.eps, 0.01);
    const over = [...at] as V3;
    const under = [...at] as V3;
    over[axis] += h * way;
    under[axis] -= h * way;
    if (!f.s.material(over) || f.s.material(under)) continue;
    const list = bySolid.get(f.s);
    if (list) list.push(f);
    else bySolid.set(f.s, [f]);
  }
  const out: Overhang[] = [];
  for (const [s, list] of bySolid) {
    // faces joined by a corner hang together
    const t = new Float32Array(list.length * 9);
    list.forEach((f, k) => t.set(s.t.subarray(f.i * 9, f.i * 9 + 9), k * 9));
    const corner = weld(t, s.eps);
    const parent = Int32Array.from({ length: corner.count }, (_, i) => i);
    list.forEach((_, k) => {
      join(parent, corner.of[k * 3], corner.of[k * 3 + 1]);
      join(parent, corner.of[k * 3], corner.of[k * 3 + 2]);
    });
    const groups = new Map<number, number[]>();
    list.forEach((_, k) => {
      const r = root(parent, corner.of[k * 3]);
      const g = groups.get(r);
      if (g) g.push(k);
      else groups.set(r, [k]);
    });
    for (const g of groups.values()) {
      const lo = [Infinity, Infinity];
      const hi = [-Infinity, -Infinity];
      const mid: V3 = [0, 0, 0];
      let area2 = 0;
      let tilt = 0;
      const middle = (k: number): V3 => [0, 1, 2].map((c) => (t[k * 9 + c] + t[k * 9 + 3 + c] + t[k * 9 + 6 + c]) / 3) as V3;
      for (const k of g) {
        const f = list[k];
        const m = middle(k);
        for (let c = 0; c < 3; c++) mid[c] += m[c] * f.area2;
        area2 += f.area2;
        tilt = Math.max(tilt, f.tilt);
        for (let c = 0; c < 9; c += 3) {
          level.forEach((axisAt, e) => {
            lo[e] = Math.min(lo[e], t[k * 9 + c + axisAt]);
            hi[e] = Math.max(hi[e], t[k * 9 + c + axisAt]);
          });
        }
      }
      const size = [hi[0] - lo[0], hi[1] - lo[1]].sort((p, q) => p - q) as [number, number];
      // a printer bridges a gap this small
      if (size[0] < 1) continue;
      for (let c = 0; c < 3; c++) mid[c] /= area2;
      const from = (k: number): number => {
        const m = middle(k);
        return Math.hypot(m[0] - mid[0], m[1] - mid[1], m[2] - mid[2]);
      };
      const at = middle(g.reduce((best, k) => (from(k) < from(best) ? k : best), g[0]));
      const triangles = new Float32Array(g.length * 9);
      g.forEach((k, q) => triangles.set(t.subarray(k * 9, k * 9 + 9), q * 9));
      out.push({ id: s.id, at, area: area2 / 2, size, angle: (Math.asin(Math.min(1, tilt)) * 180) / Math.PI, triangles });
    }
  }
  return out.sort((p, q) => q.area - p.area);
}

function clashes(solids: readonly Solid[]): { found: Clash[]; left: number } {
  const sorted = [...solids].sort((p, q) => p.min[0] - q.min[0]);
  const pairs: [Solid, Solid][] = [];
  let left = 0;
  sorted.forEach((a, i) => {
    for (let j = i + 1; j < sorted.length && sorted[j].min[0] < a.max[0] - TOUCH; j++) {
      const b = sorted[j];
      if (![0, 1, 2].every((k) => Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k]) > TOUCH)) continue;
      if (pairs.length < MOST_PAIRS) pairs.push([a, b]);
      else left++;
    }
  });
  const points = Math.max(PAIR_POINTS_MIN, Math.min(PAIR_POINTS, Math.floor(CLASH_POINTS / Math.max(1, pairs.length))));
  const found: Clash[] = [];
  for (const [a, b] of pairs) {
    const lo = [0, 1, 2].map((k) => Math.max(a.min[k], b.min[k]));
    const side = [0, 1, 2].map((k) => Math.min(a.max[k], b.max[k]) - lo[k]);
    const both: V3[] = [];
    for (let i = 0; i < points; i++) {
      const at: V3 = [
        lo[0] + side[0] * ((0.5 + (i + 1) * 0.8191725133961645) % 1),
        lo[1] + side[1] * ((0.5 + (i + 1) * 0.6710436067037893) % 1),
        lo[2] + side[2] * ((0.5 + (i + 1) * 0.5497004779019703) % 1),
      ];
      if (a.material(at) && b.material(at)) both.push(at);
    }
    if (!both.length) continue;
    const mid = [0, 1, 2].map((k) => both.reduce((n, p) => n + p[k], 0) / both.length);
    const from = (p: V3): number => Math.hypot(p[0] - mid[0], p[1] - mid[1], p[2] - mid[2]);
    found.push({ a: a.id, b: b.id, at: both.reduce((best, p) => (from(p) < from(best) ? p : best)), volume: (side[0] * side[1] * side[2] * both.length) / points });
  }
  return { found: found.sort((p, q) => q.volume - p.volume), left };
}

function joined(solids: readonly PrintSolid[]): Float32Array {
  const out = new Float32Array(solids.reduce((n, s) => n + s.triangles.length, 0));
  let at = 0;
  for (const s of solids) {
    out.set(s.triangles, at);
    at += s.triangles.length;
  }
  return out;
}

/**
 * The open pieces that meet each other, together: some files bring one solid in as a piece for each
 * of its colours or faces, grouped, and only together do they close.
 */
function touching(pieces: readonly PrintSolid[]): PrintSolid[][] {
  if (pieces.length < 2) return pieces.map((s) => [s]);
  const all = joined(pieces);
  let size = 0;
  for (const v of all) size = Math.max(size, Math.abs(v));
  const { of, count } = weld(all, Math.max(1e-4, size * 5e-7));
  const parent = Int32Array.from({ length: count + pieces.length }, (_, i) => i);
  let corner = 0;
  pieces.forEach((s, i) => {
    for (let k = 0; k < s.triangles.length / 3; k++) join(parent, count + i, of[corner++]);
  });
  const sets = new Map<number, PrintSolid[]>();
  pieces.forEach((s, i) => {
    const r = root(parent, count + i);
    const set = sets.get(r);
    if (set) set.push(s);
    else sets.set(r, [s]);
  });
  return [...sets.values()];
}

const UPS: readonly Up[] = ["x", "-x", "y", "-y", "z", "-z"];

/** What the module answers (print3d.rs print_check): flat numbers and strings, read back by fromWire. */
interface PrintWire {
  readonly solids: number;
  readonly thinIds: readonly string[];
  readonly thin: ArrayLike<number>;
  readonly overhangIds: readonly string[];
  readonly overhang: ArrayLike<number>;
  readonly overhangLens: ArrayLike<number>;
  readonly overhangTris: ArrayLike<number>;
  readonly clashIds: readonly string[];
  readonly clash: ArrayLike<number>;
  readonly open: readonly string[];
  readonly pairsLeft: number;
}

/**
 * Checks `solids` for 3D printing: thin walls, overhangs and solids that run into each other. The module (op 404,
 * print3d.rs) does the work when it is in use, to the bit; printCheckTs is the TypeScript, and does it when it is not,
 * or when the module hands the solids back (a coordinate that is not finite, or numbers that are not whole triangles).
 */
export function printCheck(solids: readonly PrintSolid[], limits: PrintLimits = {}): PrintCheck {
  const wall = limits.wall !== undefined && limits.wall > 0 ? limits.wall : PRINT_WALL;
  const overhang = limits.overhang !== undefined && limits.overhang >= 0 && limits.overhang < 90 ? limits.overhang : PRINT_OVERHANG;
  const code = UPS.indexOf(limits.up ?? "z");
  const all = solids.filter((s) => s.triangles.length >= 9);
  if (code >= 0 && all.every((s) => s.triangles.length % 9 === 0)) {
    const tris = new Float32Array(all.reduce((n, s) => n + s.triangles.length, 0));
    let at = 0;
    for (const s of all) {
      tris.set(s.triangles, at);
      at += s.triangles.length;
    }
    const out = wasm.call(404, [
      tris,
      all.map((s) => s.triangles.length),
      all.map((s) => s.id),
      all.map((s) => s.group ?? ""),
      all.map((s) => (s.group === undefined ? 0 : 1)),
      wall,
      overhang,
      code,
    ]);
    if (out !== NO_WASM) return fromWire(out as PrintWire);
  }
  return printCheckTs(solids, limits);
}

/** printCheck's answer from the module's flat one, in the same objects and key order as printCheckTs makes. */
function fromWire(w: PrintWire): PrintCheck {
  const thin: ThinWall[] = w.thinIds.map((id, i) => {
    const o = i * 7;
    const at: V3 = [w.thin[o], w.thin[o + 1], w.thin[o + 2]];
    const to: V3 = [w.thin[o + 3], w.thin[o + 4], w.thin[o + 5]];
    return { id, at, to, thickness: w.thin[o + 6] };
  });
  let start = 0;
  const overhangs: Overhang[] = w.overhangIds.map((id, i) => {
    const o = i * 7;
    const len = w.overhangLens[i];
    const triangles = Float32Array.from(Array.from(w.overhangTris).slice(start, start + len));
    start += len;
    const at: V3 = [w.overhang[o], w.overhang[o + 1], w.overhang[o + 2]];
    return { id, at, area: w.overhang[o + 3], size: [w.overhang[o + 4], w.overhang[o + 5]] as [number, number], angle: w.overhang[o + 6], triangles };
  });
  const clashes: Clash[] = Array.from({ length: w.clashIds.length / 2 }, (_, i) => {
    const o = i * 4;
    const at: V3 = [w.clash[o], w.clash[o + 1], w.clash[o + 2]];
    return { a: w.clashIds[2 * i], b: w.clashIds[2 * i + 1], at, volume: w.clash[o + 3] };
  });
  return { solids: w.solids, thin, overhangs, clashes, open: [...w.open], pairsLeft: w.pairsLeft };
}

/** printCheck's TypeScript (the module's op 404 answers to the bit, and falls back to this). */
export function printCheckTs(solids: readonly PrintSolid[], limits: PrintLimits = {}): PrintCheck {
  const wall = limits.wall !== undefined && limits.wall > 0 ? limits.wall : PRINT_WALL;
  const overhang = limits.overhang !== undefined && limits.overhang >= 0 && limits.overhang < 90 ? limits.overhang : PRINT_OVERHANG;
  const open: string[] = [];
  const closed: Solid[] = [];
  const pieces: PrintSolid[] = [];
  const all = solids.filter((s) => s.triangles.length >= 9);
  for (const s of all) {
    if (!closureOf(s.triangles).open) closed.push(new Solid(s.id, s.triangles));
    else if (s.group === undefined) open.push(s.id);
    else pieces.push(s);
  }
  for (const together of touching(pieces)) {
    const whole = together.length > 1 ? joined(together) : null;
    if (!whole || closureOf(whole).open) open.push(...together.map((s) => s.id));
    // all there is in its group: the group itself; else the largest of the pieces stands for them
    else closed.push(new Solid(together.length === all.length ? together[0].group! : together.reduce((p, q) => (q.triangles.length > p.triangles.length ? q : p)).id, whole));
  }
  const { found, left } = clashes(closed);
  return { solids: closed.length + open.length, thin: thinWalls(closed, wall), overhangs: overhangs(closed, overhang, limits.up ?? "z"), clashes: found, open, pairsLeft: left };
}

const many = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`;

/** In a sentence: what a print check found. */
export function printVerdict(c: PrintCheck): string {
  if (!c.solids) return "There are no solids to check.";
  const found = [
    c.thin.length ? many(c.thin.length, "thin wall") : "",
    c.overhangs.length ? many(c.overhangs.length, "overhang") : "",
    c.clashes.length ? `${many(c.clashes.length, "pair")} of parts overlapping` : "",
    c.open.length ? `${many(c.open.length, "solid")} with holes, not checked` : "",
  ].filter(Boolean);
  return `${many(c.solids, "solid")}: ${found.length ? found.join(", ") : "nothing found"}.`;
}
