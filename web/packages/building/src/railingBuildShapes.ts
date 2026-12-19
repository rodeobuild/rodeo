// A railing's whole build from plain numbers: its posts, rails, infill (balusters, glass panels, horizontal bars, cables, pickets),
// the plan drawn over them, and the totals. The editor's railing kind (features/building/kinds/railing.ts) reads its Values, reads
// the corners and the labels, and sets the solids' materials. building.wasm's op 2701 (rust/src/railing_build.rs, module 27) builds
// a whole railing in one call; the TypeScript below is what runs when the module is not in use or hands the railing over.

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { add, circleRing, cylinder, dist, lerp, left, planLine, planPoly, planText, prism, pt, rectRing, roundBar, scale, sub, unit, type Face, type P3, type PlanItem } from "./kit.ts";
import { wasm } from "./wasm.ts";

export const BALUSTERS = "Balusters";
export const GLASS = "Glass Panels";
export const BARS = "Horizontal Bars";
export const CABLES = "Cables";
export const PICKETS = "Pickets";

/** The infill's code the module reads: 0 balusters, 1 glass panels, 2 horizontal bars, 3 cables, 4 pickets, 5 none (any other label). */
export function infillCode(infill: string): number {
  return infill === BALUSTERS ? 0 : infill === GLASS ? 1 : infill === BARS ? 2 : infill === CABLES ? 3 : infill === PICKETS ? 4 : 5;
}

/** The infill's gap: widened by the caller until the parts fit. Pure: a check tests it directly. */
export function infillFit(clear: number, size: number, gap: number): { count: number; gap: number } {
  if (clear <= 0) return { count: 0, gap: 0 };
  // never more pieces than physically fit (a piece wider than the run's share is then a wider gap)
  const count = Math.min(Math.max(0, Math.ceil((clear - gap) / (size + gap) - 1e-9)), Math.floor(clear / size));
  return { count, gap: count ? (clear - count * size) / (count + 1) : clear };
}

/** What the railing is made of, its settings in millimetres, the corners of its path and the colours it is drawn in. */
export interface RailingBuildInput {
  /** the corners of the path, without repeats, in the object's frame */
  readonly path: readonly Pt[];
  readonly closed: boolean;
  readonly bottom: number;
  readonly height: number;
  /** one of the infill labels above (any other label is no infill) */
  readonly infill: string;
  readonly posts: boolean;
  readonly topRail: boolean;
  readonly bottomRail: boolean;
  readonly roundRail: boolean;
  readonly railSize: number;
  readonly railDepth: number;
  readonly postSize: number;
  readonly roundPost: boolean;
  readonly infillSize: number;
  readonly glassThk: number;
  readonly infillGap: number;
  readonly postSpacing: number;
  readonly bottomGap: number;
  readonly scale: number;
  /** the post colour in plan (#rrggbb) */
  readonly postFill: string;
  /** the mark's text (trimmed here) */
  readonly mark: string;
}

/** The solids by part, and the plan, with the totals the info fields show. */
export interface RailingFaces {
  readonly posts: Face[];
  readonly topRail: Face[];
  readonly bottomRail: Face[];
  readonly balusters: Face[];
  readonly pickets: Face[];
  readonly bars: Face[];
  readonly cables: Face[];
  readonly glass: Face[];
}

export interface RailingBuildGeometry {
  readonly faces: RailingFaces;
  readonly plan: PlanItem[];
  /** the run's total length */
  readonly length: number;
  readonly postCount: number;
  readonly infillCount: number;
}

/** A straight run between two corners: its unit along and left, its length, its bays and the bay's length. */
interface Run {
  readonly a: Pt;
  readonly b: Pt;
  /** along the run, and to its left */
  readonly u: Pt;
  readonly n: Pt;
  readonly length: number;
  readonly bays: number;
  /** a bay's length, centre of post to centre of post */
  readonly bay: number;
}

/** The straight runs between the corners (and back to the first when closed). */
function runsOf(pts: readonly Pt[], closed: boolean, spacing: number): Run[] {
  const ends: [Pt, Pt][] = [];
  for (let i = 0; i + 1 < pts.length; i++) ends.push([pts[i], pts[i + 1]]);
  if (closed) ends.push([pts[pts.length - 1], pts[0]]);
  return ends.map(([a, b]) => {
    const len = dist(a, b);
    const u = unit(a, b);
    const bays = Math.max(1, Math.ceil(len / spacing - 1e-9));
    return { a, b, u, n: left(u), length: len, bays, bay: len / bays };
  });
}

/** The centre of every post: at each bay's start, and at the last corner of an open path. */
function postSpots(runs: readonly Run[], closed: boolean): Pt[] {
  const out: Pt[] = [];
  for (const r of runs) for (let k = 0; k < r.bays; k++) out.push(add(r.a, scale(r.u, k * r.bay)));
  if (!closed && runs.length) out.push(runs[runs.length - 1].b);
  return out;
}

/** A rectangle centred on `c`, `along` either side of it along `u` and `across` to either side of it. */
function slab(c: Pt, u: Pt, along: number, across: number): Pt[] {
  const n = left(u);
  const corner = (s: number, t: number): Pt => pt(c.x + u.x * s + n.x * t, c.y + u.y * s + n.y * t);
  return [corner(-along, -across), corner(along, -across), corner(along, across), corner(-along, across)];
}

const p3 = (p: Pt, z: number): P3 => [p.x, p.y, z];

/** The mark's anchor: the middle of the longest run, off its outside (the first run when two are as long). */
function markAnchor(runs: readonly Run[], rw: number, sc: number): Pt | null {
  if (!runs.length) return null;
  const longest = runs.reduce((m, r) => (r.length > m.length ? r : m), runs[0]);
  return add(lerp(longest.a, longest.b, 0.5), scale(longest.n, rw / 2 + 2.5 * sc));
}

/** A railing's build, in TypeScript. The module (op 2701) gives the same values to the bit. */
export function railingBuildGeometryTs(i: RailingBuildInput): RailingBuildGeometry {
  const closed = i.closed;
  const b = i.bottom;
  const H = i.height;
  const infill = i.infill;
  const picket = infill === PICKETS;
  const hasPosts = i.posts;
  const hasTop = i.topRail;
  const hasBot = i.bottomRail;
  const roundRail = i.roundRail;
  const rw = i.railSize;
  const rd = roundRail ? rw : i.railDepth;
  const postW = i.postSize;
  const roundPost = i.roundPost;
  const half = hasPosts ? postW / 2 : 0;
  const size = i.infillSize;
  const thk = i.glassThk;
  const runs = runsOf(i.path, closed, Math.max(300, i.postSpacing));
  const spots = postSpots(runs, closed);

  // the levels, up from Bottom
  const botBot = b + i.bottomGap;
  const botTop = botBot + rd;
  const topTop = b + H - (picket && hasTop ? 150 : 0);
  const topBot = topTop - rd;
  const postTop = hasTop && !picket ? topBot : b + H;
  const infLo = hasBot ? botTop : b;
  const infHi = hasTop ? topBot : b + H;
  const glassHi = hasTop ? topBot - 20 : b + H;
  const pickLo = hasBot ? botBot : b;
  const pickHi = b + H - 100;

  // the infill's gap: widened, when there would be more than 600 parts in all, until there are not
  const countAt = (gap: number): number =>
    runs.reduce((sum, r) => {
      if (infill === BALUSTERS || picket) return sum + r.bays * infillFit(r.bay - 2 * half, size, gap).count;
      if (infill === BARS || infill === CABLES) return sum + r.bays * infillFit(infHi - infLo, size, gap).count;
      if (infill === GLASS) return sum + r.bays;
      return sum;
    }, 0);
  const budget = Math.max(0, 600 - (hasPosts ? spots.length : 0));
  let gap = Math.max(1, i.infillGap);
  for (let k = 0; k < 300 && countAt(gap) > budget; k++) gap *= 1.1;

  const posts: Face[] = [];
  if (hasPosts)
    for (const p of spots)
      posts.push(
        ...(roundPost ? cylinder(p, postW / 2, b, postTop, 16) : prism(rectRing(p.x - postW / 2, p.y - postW / 2, p.x + postW / 2, p.y + postW / 2), b, postTop)),
      );

  // the rails, each run from post face to post face
  const rail = (z0: number, z1: number, out: Face[]): void => {
    for (const r of runs) {
      const from = add(r.a, scale(r.u, half));
      const to = sub(r.b, scale(r.u, half));
      const len = dist(from, to);
      if (len < 1) continue;
      if (roundRail) out.push(...roundBar([p3(from, (z0 + z1) / 2), p3(to, (z0 + z1) / 2)], rw / 2, 12));
      else out.push(...prism(slab(lerp(from, to, 0.5), r.u, len / 2, rw / 2), z0, z1));
    }
  };
  const topFaces: Face[] = [];
  const botFaces: Face[] = [];
  if (hasTop) rail(topBot, topTop, topFaces);
  if (hasBot) rail(botBot, botTop, botFaces);

  // the infill, bay by bay
  const balusters: Face[] = [];
  const pickets: Face[] = [];
  const bars: Face[] = [];
  const cables: Face[] = [];
  const glass: Face[] = [];
  const plan: PlanItem[] = [];
  let infillCount = 0;
  if (infHi > infLo + 1 || picket) {
    for (const r of runs) {
      const at = (d: number): Pt => add(r.a, scale(r.u, d));
      for (let k = 0; k < r.bays; k++) {
        const clearStart = k * r.bay + half;
        const clear = r.bay - 2 * half;
        if (clear <= 0) continue;
        if (infill === BALUSTERS || picket) {
          const f = infillFit(clear, size, gap);
          for (let j = 0; j < f.count; j++) {
            const c0 = at(clearStart + f.gap + size / 2 + j * (size + f.gap));
            if (picket) {
              // a board fixed to the outside (right of travel) of the two rails, 20 thick
              const c = add(c0, scale(r.n, -(rw / 2 + 10)));
              pickets.push(...prism(slab(c, r.u, size / 2, 10), pickLo, pickHi));
              plan.push(planPoly(slab(c, r.u, size / 2, 10), true, { weight: 0.18 }));
            } else {
              balusters.push(...prism(slab(c0, r.u, size / 2, size / 2), infLo, infHi));
              plan.push(planPoly(slab(c0, r.u, size / 2, size / 2), true, { weight: 0.18 }));
            }
            infillCount++;
          }
        } else if (infill === BARS || infill === CABLES) {
          const fv = infillFit(infHi - infLo, size, gap);
          for (let j = 0; j < fv.count; j++) {
            const z = infLo + fv.gap * (j + 1) + size * j + size / 2;
            const run3: P3[] = [p3(at(clearStart), z), p3(at(clearStart + clear), z)];
            (infill === BARS ? bars : cables).push(...roundBar(run3, size / 2, infill === BARS ? 10 : 6));
            infillCount++;
          }
        } else if (infill === GLASS && glassHi > infLo + 1) {
          // one panel per bay, 20 clear of the posts each side
          const d0 = clearStart + 20;
          const d1 = clearStart + clear - 20;
          if (d1 - d0 > 1) {
            const c = at((d0 + d1) / 2);
            glass.push(...prism(slab(c, r.u, (d1 - d0) / 2, thk / 2), infLo, glassHi));
            plan.push(planLine(at(d0), at(d1), { weight: 0.18 }));
            infillCount++;
          }
        }
      }
    }
  }

  // the plan: the rail band, each post's section, and the mark
  if (hasTop || hasBot)
    for (const r of runs) {
      const from = add(r.a, scale(r.u, half));
      const to = sub(r.b, scale(r.u, half));
      for (const sideOf of [1, -1]) plan.push(planLine(add(from, scale(r.n, (sideOf * rw) / 2)), add(to, scale(r.n, (sideOf * rw) / 2)), { weight: 0.18 }));
    }
  if (hasPosts)
    for (const p of spots)
      plan.push(
        planPoly(roundPost ? circleRing(p, postW / 2, 16) : rectRing(p.x - postW / 2, p.y - postW / 2, p.x + postW / 2, p.y + postW / 2), true, {
          weight: 0.25,
          fill: i.postFill,
          opacity: 0.25,
        }),
      );
  const mark = i.mark.trim();
  const at = markAnchor(runs, rw, i.scale);
  if (mark && at) plan.push(planText(at, mark, 2.5 * i.scale));

  const total = runs.reduce((sum, r) => sum + r.length, 0);
  return {
    faces: { posts, topRail: topFaces, bottomRail: botFaces, balusters, pickets, bars, cables, glass },
    plan,
    length: total,
    postCount: hasPosts ? spots.length : 0,
    infillCount,
  };
}

/** The numbers the module reads (see rust/src/railing_build.rs): the settings, then the corners. */
export function railingBuildNumbers(i: RailingBuildInput): Float64Array {
  const rw = i.railSize;
  const head = [
    i.bottom,
    i.height,
    infillCode(i.infill),
    i.posts ? 1 : 0,
    i.topRail ? 1 : 0,
    i.bottomRail ? 1 : 0,
    i.roundRail ? 1 : 0,
    rw,
    i.roundRail ? rw : i.railDepth,
    i.postSize,
    i.roundPost ? 1 : 0,
    i.infillSize,
    i.glassThk,
    i.infillGap,
    i.postSpacing,
    i.bottomGap,
    i.scale,
    i.closed ? 1 : 0,
    i.path.length,
  ];
  for (const p of i.path) head.push(p.x, p.y);
  return Float64Array.from(head);
}

/** The module's answer (op 2701), as the wire gives it. */
interface WireRailing {
  readonly counts: ArrayLike<number>;
  readonly faceLens: ArrayLike<number>;
  readonly coords: ArrayLike<number>;
  readonly plan: readonly {
    readonly op: number;
    readonly pts?: ArrayLike<number>;
    readonly closed?: boolean;
    readonly weight?: number;
    readonly fill?: number;
    readonly opacity?: number;
  }[];
  readonly length: number;
  readonly postCount: number;
  readonly infillCount: number;
  readonly markAt: ArrayLike<number>;
}

/** A railing's build from the module's answer. */
function railingFromWire(w: WireRailing, i: RailingBuildInput): RailingBuildGeometry {
  const coords = Float64Array.from(w.coords);
  const lens = Float64Array.from(w.faceLens);
  const groups: Face[][] = [];
  let face = 0;
  let at = 0;
  for (let g = 0; g < 8; g++) {
    const faces: Face[] = [];
    for (let j = 0; j < w.counts[g]; j++) {
      const len = lens[face++];
      faces.push(Array.from(coords.subarray(at, at + len)));
      at += len;
    }
    groups.push(faces);
  }
  const plan: PlanItem[] = [];
  for (const o of w.plan) {
    const p: Pt[] = [];
    if (o.pts) for (let k = 0; k < o.pts.length; k += 2) p.push({ x: o.pts[k], y: o.pts[k + 1] });
    if (o.op === 0) {
      const ink = o.fill === undefined || o.fill < 0 ? { weight: o.weight! } : { weight: o.weight!, fill: i.postFill, opacity: o.opacity! };
      plan.push(planPoly(p, o.closed!, ink));
    } else {
      plan.push(planLine(p[0], p[1], { weight: o.weight! }));
    }
  }
  const mark = i.mark.trim();
  if (mark && w.markAt.length) plan.push(planText(pt(w.markAt[0], w.markAt[1]), mark, 2.5 * i.scale));
  return {
    faces: { posts: groups[0], topRail: groups[1], bottomRail: groups[2], balusters: groups[3], pickets: groups[4], bars: groups[5], cables: groups[6], glass: groups[7] },
    plan,
    length: w.length,
    postCount: w.postCount,
    infillCount: w.infillCount,
  };
}

/** A railing's build: building.wasm's op 2701 when it is in use, else (or when it hands the railing over) railingBuildGeometryTs. */
export function railingBuildGeometry(i: RailingBuildInput): RailingBuildGeometry {
  const out = wasm.call(2701, [railingBuildNumbers(i)]);
  if (out === NO_WASM) return railingBuildGeometryTs(i);
  return railingFromWire(out as WireRailing, i);
}

/** The module's railing, strictly: throws where the module would hand the railing to the TypeScript (for the check). */
export function railingBuildGeometryWasm(i: RailingBuildInput): RailingBuildGeometry {
  return railingFromWire(wasm.strict(2701, [railingBuildNumbers(i)]) as WireRailing, i);
}
