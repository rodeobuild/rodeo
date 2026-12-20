// A curved wall's solids, plan and end cuts from plain numbers: each layer's pieces between its openings (and above and below
// them), the plan of each layer's band with its outline and paler fill (broken at doorways, clipped by the cuts across the ends),
// each opening's sides and glass, and the mark's anchor; and where the cuts across the ends meet the arc. The editor's curved wall
// kind (features/building/kinds/curvedWall.ts) reads its Values, parses the openings, the cuts and the layers, takes each layer's
// paler fill, and sets the info. building.wasm's ops 2801 (the wall, rust/src/curved_wall.rs, module 28) and 2802 (the cuts) run
// these in one call each; the TypeScript below is what runs when the module is not in use or hands the wall over.

import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { planLine, planPoly, planText, prism, pt, type Face, type PlanItem } from "./kit.ts";
import { wasm } from "./wasm.ts";

/** The centre line's arc: its centre and radius, the angle it starts at, and the angle it sweeps (negative: clockwise seen from above). */
export interface CurvedArc {
  readonly c: Pt;
  readonly r: number;
  readonly a0: number;
  readonly sweep: number;
}

/** An opening: its middle along the centre line, its width and height, its sill above the wall's foot (mm). */
export interface CurvedOpening {
  readonly at: number;
  readonly width: number;
  readonly height: number;
  readonly sill: number;
}

/** A cut across an end of the wall: the line through `p` along the unit direction `d`; the wall is kept on the left of `d`. */
export interface CurvedCut {
  readonly p: Pt;
  readonly d: Pt;
}

/**
 * The cuts across the ends, worked out: each line (null when there is none, or when it does not reach the wall), where it
 * crosses the centre line (mm along it from the start), and how far the arc runs past its radial end to reach it (mm).
 */
export interface CurvedCuts {
  readonly start: CurvedCut | null;
  readonly end: CurvedCut | null;
  readonly startS: number;
  readonly endS: number;
  readonly extStart: number;
  readonly extEnd: number;
}

/** One layer: its thickness, its top and bottom offsets (mm), and its paler plan fill (#rrggbb). */
export interface CurvedLayer {
  readonly thickness: number;
  readonly topOffset: number;
  readonly bottomOffset: number;
  readonly fill: string;
}

/** A curved wall's worked-out settings. `side` is +1 when the first layer is on the outside of the arc, -1 when on the inside. */
export interface CurvedWallInput {
  readonly arc: CurvedArc;
  /** the centre line's length, mm */
  readonly len: number;
  readonly thickness: number;
  readonly height: number;
  readonly bottom: number;
  readonly side: number;
  readonly layers: readonly CurvedLayer[];
  readonly openings: readonly CurvedOpening[];
  readonly cuts: CurvedCuts;
  /** the piece length the centre line is cut to, mm (at least 1) */
  readonly smooth: number;
  readonly scale: number;
  /** the mark's text, trimmed (blank for none) */
  readonly mark: string;
}

/** The solids by layer (one list of faces each), and the plan. */
export interface CurvedWallGeometry {
  readonly solids: Face[][];
  readonly plan: PlanItem[];
}

/** A piece of the centre line between two marks, from `sa` to `sb` along it (mm), and the index of its opening (-1 for none). */
interface Interval {
  readonly sa: number;
  readonly sb: number;
  readonly cut: number;
}

const ON_LINE = 1e-9;

/** The point at radius `r` on the arc `s` mm along the centre line from the start (past either end when s runs outside it). */
export function curvedArcPoint(arc: CurvedArc, len: number, r: number, s: number): Pt {
  const a = arc.a0 + (arc.sweep * s) / len;
  return pt(arc.c.x + r * Math.cos(a), arc.c.y + r * Math.sin(a));
}

/** How far `q` lies on the wall's side of a cut's line: 0 on it, more on the kept side. */
const sideOf = (c: CurvedCut, q: Pt): number => c.d.x * (q.y - c.p.y) - c.d.y * (q.x - c.p.x);

/** The ring cut along a line, keeping the side the wall is on (Sutherland-Hodgman, one half-plane). */
function clipRing(ring: readonly Pt[], c: CurvedCut): Pt[] {
  const out: Pt[] = [];
  const push = (q: Pt): void => {
    const last = out[out.length - 1];
    if (!last || Math.abs(last.x - q.x) > ON_LINE || Math.abs(last.y - q.y) > ON_LINE) out.push(q);
  };
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const fa = sideOf(c, a);
    const fb = sideOf(c, b);
    if (fa >= -ON_LINE) push(a);
    if ((fa > ON_LINE && fb < -ON_LINE) || (fa < -ON_LINE && fb > ON_LINE)) {
      const t = fa / (fa - fb);
      push(pt(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t));
    }
  }
  return out;
}

/** A ring with the wall's end cuts applied; an empty array when nothing of it is left. Without cuts, the ring itself. */
function clipped(ring: Pt[], cuts: CurvedCuts): Pt[] {
  let out = ring;
  for (const c of [cuts.start, cuts.end]) {
    if (c && out.length >= 3) out = clipRing(out, c);
  }
  return out.length >= 3 ? out : [];
}

/** Where a cut's line crosses the arc at radius r, as mm along the centre line from the start (searched out to `cap` past the end). */
function crossing(arc: CurvedArc, len: number, c: CurvedCut, r: number, dir: 1 | -1, cap: number): number | null {
  const from = dir > 0 ? 0 : len;
  const reach = dir > 0 ? len + cap : -cap;
  const f = (s: number): number => sideOf(c, curvedArcPoint(arc, len, r, s));
  if (f(from) < 0) return null;
  const steps = 400;
  let prev = from;
  for (let k = 1; k <= steps; k++) {
    const s = from + (reach - from) * (k / steps);
    if (f(s) < 0) {
      let a = prev;
      let b = s;
      for (let i = 0; i < 60; i++) {
        const m = (a + b) / 2;
        if (f(m) >= 0) a = m;
        else b = m;
      }
      return (a + b) / 2;
    }
    prev = s;
  }
  return null;
}

/** Where a cut meets a radius, as crossing() gives it; when the edge at that radius runs out on the kept side, the edge's end stands in. */
function meetOrEnd(arc: CurvedArc, len: number, c: CurvedCut, r: number, dir: 1 | -1, cap: number): number | null {
  const x = crossing(arc, len, c, r, dir, cap);
  if (x !== null) return x;
  const from = dir > 0 ? 0 : len;
  if (sideOf(c, curvedArcPoint(arc, len, r, from)) < 0) return null;
  return dir > 0 ? len : 0;
}

/** The cuts across the ends, worked out (curvedCutsOf's TypeScript body). A cut that does not reach the wall is ignored (null). */
export function curvedCutsTs(arc: CurvedArc, len: number, thickness: number, side: number, startCut: CurvedCut | null, endCut: CurvedCut | null): CurvedCuts {
  const cap = 3 * thickness;
  const radii = [arc.r, arc.r + side * (thickness / 2), arc.r - side * (thickness / 2)];
  let out: CurvedCuts = { start: null, end: null, startS: 0, endS: len, extStart: 0, extEnd: 0 };
  if (endCut) {
    const at = radii.map((r) => meetOrEnd(arc, len, endCut, r, 1, cap));
    if (at.every((c) => c !== null)) {
      const [c0, c1, c2] = at as number[];
      out = { ...out, end: endCut, endS: c0, extEnd: Math.max(0, c1 - len, c2 - len) };
    }
  }
  if (startCut) {
    const at = radii.map((r) => meetOrEnd(arc, len, startCut, r, -1, cap));
    if (at.every((c) => c !== null)) {
      const [c0, c1, c2] = at as number[];
      out = { ...out, start: startCut, startS: c0, extStart: Math.max(0, -c1, -c2) };
    }
  }
  return out;
}

/** The numbers curvedCutsOf's module reads (see rust/src/curved_wall.rs, op 2802). */
function cutsNumbers(arc: CurvedArc, len: number, thickness: number, side: number, startCut: CurvedCut | null, endCut: CurvedCut | null): Float64Array {
  const line = (c: CurvedCut | null): number[] => (c ? [c.p.x, c.p.y, c.d.x, c.d.y] : [0, 0, 0, 0]);
  return Float64Array.from([arc.c.x, arc.c.y, arc.r, arc.a0, arc.sweep, len, thickness, side, startCut ? 1 : 0, ...line(startCut), endCut ? 1 : 0, ...line(endCut)]);
}

/** The end cuts, worked out: building.wasm's op 2802 when it is in use, else (or when it hands them over) curvedCutsTs. */
export function curvedCutsOf(arc: CurvedArc, len: number, thickness: number, side: number, startCut: CurvedCut | null, endCut: CurvedCut | null): CurvedCuts {
  const out = wasm.call(2802, [cutsNumbers(arc, len, thickness, side, startCut, endCut)]);
  if (out === NO_WASM) return curvedCutsTs(arc, len, thickness, side, startCut, endCut);
  return cutsFromWire(out as ArrayLike<number>, startCut, endCut);
}

/** The end cuts from the module's answer: flags, then startS, endS, extStart and extEnd. */
function cutsFromWire(o: ArrayLike<number>, startCut: CurvedCut | null, endCut: CurvedCut | null): CurvedCuts {
  return { start: o[0] ? startCut : null, end: o[1] ? endCut : null, startS: o[2], endS: o[3], extStart: o[4], extEnd: o[5] };
}

/** The end cuts, strictly from the module: throws where the module would hand them to the TypeScript (for the check). */
export function curvedCutsOfWasm(arc: CurvedArc, len: number, thickness: number, side: number, startCut: CurvedCut | null, endCut: CurvedCut | null): CurvedCuts {
  return cutsFromWire(wasm.strict(2802, [cutsNumbers(arc, len, thickness, side, startCut, endCut)]) as ArrayLike<number>, startCut, endCut);
}

/** The centre line cut into pieces: evenly spaced pieces no longer than `smooth` (8 to 128 of them), and the sides of every opening. */
function curvedMarks(len: number, lo: number, hi: number, smooth: number, openings: readonly CurvedOpening[]): Interval[] {
  const n = Math.min(128, Math.max(8, Math.ceil(len / smooth)));
  const raw = [lo, hi];
  for (let i = 1; i < n; i++) raw.push(lo + ((hi - lo) * i) / n);
  for (const o of openings) raw.push(o.at - o.width / 2, o.at + o.width / 2);
  const clampd = raw.map((s) => Math.min(hi, Math.max(lo, s))).sort((a, b) => a - b);
  const marks: number[] = [];
  for (const s of clampd) if (!marks.length || s - marks[marks.length - 1] > 0.01) marks.push(s);
  if (marks[marks.length - 1] < hi) marks.push(hi);
  const intervals: Interval[] = [];
  for (let i = 0; i + 1 < marks.length; i++) {
    const [sa, sb] = [marks[i], marks[i + 1]];
    const mid = (sa + sb) / 2;
    const cut = openings.findIndex((o) => mid > o.at - o.width / 2 && mid < o.at + o.width / 2);
    intervals.push({ sa, sb, cut });
  }
  return intervals;
}

/** The radius `u` mm across the wall from the first layer's face (u = 0); the centre line is at half the thickness. */
const radiusAt = (w: CurvedWallInput, u: number): number => w.arc.r + w.side * (w.thickness / 2 - u);

/** Each layer's band between its two radii, from the outside (ro) to the inside (ri). */
function bandOf(w: CurvedWallInput, layerIndex: number): { ro: number; ri: number } {
  let u = 0;
  for (let i = 0; i < layerIndex; i++) u += w.layers[i].thickness;
  const a = radiusAt(w, u);
  const b = radiusAt(w, u + w.layers[layerIndex].thickness);
  return { ro: Math.max(a, b), ri: Math.min(a, b) };
}

/** A curved wall's solids and plan, in TypeScript. The module (op 2801) gives the same values to the bit. */
export function curvedWallGeometryTs(w: CurvedWallInput): CurvedWallGeometry {
  const lo = w.cuts.extStart > 0 ? -w.cuts.extStart : 0;
  const hi = w.len + w.cuts.extEnd;
  const intervals = curvedMarks(w.len, lo, hi, w.smooth, w.openings);
  const at = (r: number, s: number): Pt => curvedArcPoint(w.arc, w.len, r, s);

  const solids: Face[][] = w.layers.map((layer, li) => {
    const zb = w.bottom + layer.bottomOffset;
    const zt = w.bottom + w.height - layer.topOffset;
    const { ro, ri } = bandOf(w, li);
    const faces: Face[] = [];
    for (const iv of intervals) {
      const ring = clipped([at(ro, iv.sa), at(ro, iv.sb), at(ri, iv.sb), at(ri, iv.sa)], w.cuts);
      if (ring.length < 3) continue;
      if (iv.cut < 0) {
        faces.push(...prism(ring, zb, zt));
        continue;
      }
      // the layer is left out from the sill to the head of the opening: what is below and above it stays
      const cut = w.openings[iv.cut];
      const sill = w.bottom + cut.sill;
      const head = sill + cut.height;
      const lowTop = Math.min(zt, sill);
      if (lowTop > zb) faces.push(...prism(ring, zb, lowTop));
      const highBottom = Math.max(zb, head);
      if (zt > highBottom) faces.push(...prism(ring, highBottom, zt));
    }
    return faces;
  });

  const plan: PlanItem[] = [];
  w.layers.forEach((layer, li) => {
    const { ro, ri } = bandOf(w, li);
    const ink = { weight: 0.25, fill: layer.fill };
    const runs: number[][] = [];
    let run: number[] | null = null;
    for (const iv of intervals) {
      if (iv.cut >= 0 && w.openings[iv.cut].sill === 0) {
        if (run) runs.push(run);
        run = null;
        continue;
      }
      if (!run) run = [iv.sa];
      run.push(iv.sb);
    }
    if (run) runs.push(run);
    for (const marks of runs) {
      const ring = clipped([...marks.map((s) => at(ro, s)), ...[...marks].reverse().map((s) => at(ri, s))], w.cuts);
      if (ring.length >= 3) plan.push(planPoly(ring, true, ink));
    }
  });
  const wallOuter = Math.max(radiusAt(w, 0), radiusAt(w, w.thickness));
  const wallInner = Math.min(radiusAt(w, 0), radiusAt(w, w.thickness));
  for (const o of w.openings) {
    if (o.sill === 0) continue;
    const [s1, s2] = [o.at - o.width / 2, o.at + o.width / 2];
    plan.push(planLine(at(wallInner, s1), at(wallOuter, s1), { weight: 0.13 }));
    plan.push(planLine(at(wallInner, s2), at(wallOuter, s2), { weight: 0.13 }));
    const glass = [...new Set(intervals.flatMap((iv) => [iv.sa, iv.sb]))].filter((s) => s >= s1 - 1e-6 && s <= s2 + 1e-6).sort((a, b) => a - b);
    plan.push(planPoly(glass.map((s) => at(w.arc.r, s)), false, { weight: 0.13 }));
  }
  if (w.mark) plan.push(planText(at(wallOuter + 5 * w.scale, w.len / 2), w.mark, 2.5 * w.scale));
  return { solids, plan };
}

/** The numbers the wall's module reads (see rust/src/curved_wall.rs, op 2801). */
export function curvedWallNumbers(w: CurvedWallInput): Float64Array {
  const line = (c: CurvedCut | null): number[] => (c ? [c.p.x, c.p.y, c.d.x, c.d.y] : [0, 0, 0, 0]);
  const head = [
    w.arc.c.x, w.arc.c.y, w.arc.r, w.arc.a0, w.arc.sweep, w.len, w.thickness, w.height, w.bottom, w.side, w.scale, w.smooth,
    w.cuts.extStart, w.cuts.extEnd,
    w.cuts.start ? 1 : 0, ...line(w.cuts.start),
    w.cuts.end ? 1 : 0, ...line(w.cuts.end),
    w.layers.length,
  ];
  for (const l of w.layers) head.push(l.thickness, l.topOffset, l.bottomOffset);
  head.push(w.openings.length);
  for (const o of w.openings) head.push(o.at, o.width, o.height, o.sill);
  return Float64Array.from(head);
}

/** The module's answer (op 2801), as the wire gives it. */
interface WireCurvedWall {
  readonly counts: ArrayLike<number>;
  readonly faceLens: ArrayLike<number>;
  readonly coords: ArrayLike<number>;
  readonly plan: readonly {
    readonly op: number;
    readonly pts?: ArrayLike<number>;
    readonly closed?: boolean;
    readonly weight?: number;
    readonly fill?: number;
  }[];
  readonly markAt: ArrayLike<number>;
}

/** A curved wall's solids and plan from the module's answer. */
function curvedFromWire(o: WireCurvedWall, w: CurvedWallInput): CurvedWallGeometry {
  const coords = Float64Array.from(o.coords);
  const lens = Float64Array.from(o.faceLens);
  let face = 0;
  let at = 0;
  const solids: Face[][] = [];
  for (let li = 0; li < w.layers.length; li++) {
    const faces: Face[] = [];
    for (let j = 0; j < o.counts[li]; j++) {
      const len = lens[face++];
      faces.push(Array.from(coords.subarray(at, at + len)));
      at += len;
    }
    solids.push(faces);
  }
  const plan: PlanItem[] = [];
  for (const p0 of o.plan) {
    const p: Pt[] = [];
    if (p0.pts) for (let k = 0; k < p0.pts.length; k += 2) p.push({ x: p0.pts[k], y: p0.pts[k + 1] });
    if (p0.op === 0) {
      const ink = p0.fill === undefined || p0.fill < 0 ? { weight: p0.weight! } : { weight: p0.weight!, fill: w.layers[p0.fill].fill };
      plan.push(planPoly(p, p0.closed!, ink));
    } else {
      plan.push(planLine(p[0], p[1], { weight: p0.weight! }));
    }
  }
  if (w.mark) plan.push(planText(pt(o.markAt[0], o.markAt[1]), w.mark, 2.5 * w.scale));
  return { solids, plan };
}

/** A curved wall's geometry: building.wasm's op 2801 when it is in use, else (or when it hands the wall over) curvedWallGeometryTs. */
export function curvedWallGeometry(w: CurvedWallInput): CurvedWallGeometry {
  const out = wasm.call(2801, [curvedWallNumbers(w)]);
  if (out === NO_WASM) return curvedWallGeometryTs(w);
  return curvedFromWire(out as WireCurvedWall, w);
}

/** The module's wall, strictly: throws where the module would hand the wall to the TypeScript (for the check). */
export function curvedWallGeometryWasm(w: CurvedWallInput): CurvedWallGeometry {
  return curvedFromWire(wasm.strict(2801, [curvedWallNumbers(w)]) as WireCurvedWall, w);
}
