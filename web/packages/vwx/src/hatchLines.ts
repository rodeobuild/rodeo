// A named hatch's lines in drawing coordinates, for the exporters that write them (DXF, SVG and PDF). The rules are the
// canvas's (app/renderer.ts `hatchFrame`, `mappingFits` and `drawHatch`), copied here because the app module draws
// with a canvas and cannot load under Node: a hatch's line family runs through base + k·offset for every integer k,
// along `period`, and each period draws its first `dash` fraction (1 is a solid line, 0 draws nothing). Its lines
// lie in the hatch's frame, which the fill mapping gives: origin, and the directions of its u and v axes, each `k`
// drawing units a hatch unit (a page hatch takes the layer's scale as k, any other the object's pattern scale).
// Pure geometry, no file text, so every writer can use it.

import type { Affine, BBox, FillMapping, HatchFill, Pt } from "./types.ts";
import { applyAffine } from "./encode.ts";

/**
 * One line family in drawing coordinates: lines through base + j·offset for every integer j, each running along
 * `dir` (a unit vector). Along a line, the dash repeats every `period` drawing units and draws its first `on` of
 * each (on equals period for a solid line). `color` and `weight` are the family's own, as the HatchLine has them.
 */
export interface HatchFamily {
  color: number;
  /** pen weight in mils, as HatchLine.weight has it (the canvas draws every family as a hairline) */
  weight: number;
  base: Pt;
  offset: Pt;
  dir: Pt;
  period: number;
  on: number;
}

/** A family's segments inside a box, and whether the count was cut short at `max` segments. */
export interface FamilyStrokes {
  segments: [Pt, Pt][];
  capped: boolean;
}

/** Most line segments written for one object's hatch when no cap is given: a dense hatch over a big shape stops here. */
export const MAX_HATCH_SEGMENTS = 50000;

/** Most steps (lines visited, and dashes tested) one family takes inside a box: past it the family is cut short. */
export const MAX_HATCH_STEPS = 1000000;

/**
 * Whether a fill mapping lays its hatch over a shape with bounding box `b`: its u end is set, and the shape is not
 * more than twice its own size away from the origin. Otherwise the canvas lays the hatch from the origin with no map.
 * Mirrors renderer.ts `mappingFits`.
 */
export function mappingFits(map: FillMapping, b: BBox): boolean {
  const size = Math.max(b.x1 - b.x0, b.y1 - b.y0);
  const len = Math.hypot(map.u.x - map.origin.x, map.u.y - map.origin.y);
  const gap = Math.max(b.x0 - map.origin.x, map.origin.x - b.x1, b.y0 - map.origin.y, map.origin.y - b.y1, 0);
  return len > 0 && Number.isFinite(len) && gap <= 2 * size;
}

/**
 * Where a hatch lies: hatch coordinates to the drawing's, from the fill mapping's origin and the directions of its u
 * and v axes (their length is not the hatch's size), `k` drawing units per hatch unit. Mirrors renderer.ts `hatchFrame`:
 * the first column is the u direction, the second the v direction, as Affine's a, b and c, d have them.
 */
export function hatchFrame(map: FillMapping | undefined, k: number): Affine {
  if (map) {
    const ux = map.u.x - map.origin.x;
    const uy = map.u.y - map.origin.y;
    const vx = map.v.x - map.origin.x;
    const vy = map.v.y - map.origin.y;
    const lu = Math.hypot(ux, uy);
    const lv = Math.hypot(vx, vy);
    if (lu > 0 && lv > 0 && Math.abs(ux * vy - uy * vx) > 1e-6 * lu * lv) {
      return { a: (k * ux) / lu, b: (k * uy) / lu, c: (k * vx) / lv, d: (k * vy) / lv, e: map.origin.x, f: map.origin.y };
    }
  }
  return { a: k, b: 0, c: 0, d: k, e: 0, f: 0 };
}

/**
 * A hatch's families in drawing coordinates for an object with bounding box `b`, fill mapping `map` (or none) and
 * scale `k`. A family whose dash draws nothing (its first dash is 0) is left out, as the canvas leaves it out. A
 * family whose lines are parallel to its own offset (no spacing between them) is left out too.
 */
export function hatchFamilies(hatch: HatchFill, map: FillMapping | undefined, b: BBox, k: number): HatchFamily[] {
  const frame = hatchFrame(map && mappingFits(map, b) ? map : undefined, k);
  const linear = { a: frame.a, b: frame.b, c: frame.c, d: frame.d, e: 0, f: 0 };
  const out: HatchFamily[] = [];
  for (const h of hatch.lines) {
    const len = Math.hypot(h.period.x, h.period.y);
    if (!(len > 0) || !(h.dash > 0)) continue;
    // the family's direction and period in the drawing: the hatch's unit direction mapped by the frame
    const along = applyAffine(linear, h.period);
    const period = Math.hypot(along.x, along.y);
    if (!(period > 0)) continue;
    const dir = { x: along.x / period, y: along.y / period };
    const offset = applyAffine(linear, h.offset);
    const base = applyAffine(frame, h.base);
    // lines are spaced by the offset across their direction; none is drawn when they would coincide
    const gap = offset.y * dir.x - offset.x * dir.y;
    if (!(Math.abs(gap) > 1e-12)) continue;
    const on = h.dash >= 1 ? period : h.dash * period;
    out.push({ color: h.color, weight: h.weight, base, offset, dir, period, on });
  }
  return out;
}

/**
 * A family's lines inside box `b`, cut to their dashes, as the canvas draws them: each line through the box, then
 * its dashes from where each starts (a dash at each multiple of the period from the line's base point). At most `max`
 * segments; `capped` says the cut came short.
 */
export function familyStrokes(fam: HatchFamily, b: BBox, max: number = MAX_HATCH_SEGMENTS): FamilyStrokes {
  const { dir: u, base, offset, period, on } = fam;
  const gap = offset.y * u.x - offset.x * u.y;
  const corners: Pt[] = [
    { x: b.x0, y: b.y0 },
    { x: b.x1, y: b.y0 },
    { x: b.x1, y: b.y1 },
    { x: b.x0, y: b.y1 },
  ];
  // the lines whose index j crosses the box: each corner's position across the family, as a line index
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of corners) {
    const v = ((c.y - base.y) * u.x - (c.x - base.x) * u.y) / gap;
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  const segments: [Pt, Pt][] = [];
  let capped = false;
  // A hatch over an infinite or enormous coordinate ends rather than spinning: its lines' range is no range, and a line
  // whose extent overflows to ±Infinity is left out, as the loops stop where a count stops stepping by one (past 2^53).
  // A finite drawing has none of these, so it is drawn as before. Also a family takes at most MAX_HATCH_STEPS steps (lines and
  // dashes), so a line range of 2^53 lines that draws nothing ends too, cut short and reported capped.
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { segments, capped: false };
  let steps = 0;
  for (let j = Math.ceil(lo); j <= hi && Number.isSafeInteger(j); j++) {
    if (++steps > MAX_HATCH_STEPS) return { segments, capped: true };
    const q = { x: base.x + j * offset.x, y: base.y + j * offset.y };
    // the line's extent inside the box, along it from q
    let t0 = Infinity;
    let t1 = -Infinity;
    for (const c of corners) {
      const t = (c.x - q.x) * u.x + (c.y - q.y) * u.y;
      t0 = Math.min(t0, t);
      t1 = Math.max(t1, t);
    }
    if (!Number.isFinite(t0) || !Number.isFinite(t1)) continue;
    const at = (t: number): Pt => ({ x: q.x + u.x * t, y: q.y + u.y * t });
    if (on >= period) {
      if (segments.length >= max) return { segments, capped: true };
      segments.push([at(t0), at(t1)]);
      continue;
    }
    if (!(on > 0)) continue;
    for (let n = Math.floor(t0 / period); n * period <= t1 && Number.isSafeInteger(n); n++) {
      if (++steps > MAX_HATCH_STEPS) return { segments, capped: true };
      const a = Math.max(t0, n * period);
      const e = Math.min(t1, n * period + on);
      if (e <= a) continue;
      if (segments.length >= max) return { segments, capped: true };
      segments.push([at(a), at(e)]);
    }
  }
  return { segments, capped };
}

/**
 * The part of each segment inside a set of rings, by the even-odd rule (a ring inside another is a hole). The segment is
 * cut where it crosses a ring's edge, and each piece is kept when its middle lies inside the rings. A segment wholly
 * inside the rings is kept whole.
 */
export function clipStrokes(segments: readonly [Pt, Pt][], rings: readonly (readonly Pt[])[]): [Pt, Pt][] {
  const out: [Pt, Pt][] = [];
  for (const [a, b] of segments) {
    const d = { x: b.x - a.x, y: b.y - a.y };
    const ts: number[] = [0, 1];
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i];
        const q = ring[(i + 1) % ring.length];
        const e = { x: q.x - p.x, y: q.y - p.y };
        const denom = d.x * e.y - d.y * e.x;
        if (Math.abs(denom) < 1e-12) continue;
        const ap = { x: p.x - a.x, y: p.y - a.y };
        const t = (ap.x * e.y - ap.y * e.x) / denom;
        const s = (ap.x * d.y - ap.y * d.x) / denom;
        if (t > 0 && t < 1 && s >= 0 && s <= 1) ts.push(t);
      }
    }
    ts.sort((x, y) => x - y);
    for (let i = 0; i + 1 < ts.length; i++) {
      const t0 = ts[i];
      const t1 = ts[i + 1];
      if (!(t1 > t0)) continue;
      const mid = { x: a.x + d.x * ((t0 + t1) / 2), y: a.y + d.y * ((t0 + t1) / 2) };
      if (!insideRings(mid, rings)) continue;
      out.push([
        { x: a.x + d.x * t0, y: a.y + d.y * t0 },
        { x: a.x + d.x * t1, y: a.y + d.y * t1 },
      ]);
    }
  }
  return out;
}

/** Whether a point lies inside a set of rings by the even-odd rule: each ring's edge to the right of the point toggles it. */
function insideRings(p: Pt, rings: readonly (readonly Pt[])[]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if (a.y > p.y !== b.y > p.y) {
        const x = a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y);
        if (p.x < x) inside = !inside;
      }
    }
  }
  return inside;
}

/**
 * A hatch's families with their lines clipped to a shape's rings (its outline and holes, even-odd), ready to write.
 * `k` is the hatch's scale for this object (the layer's for a page hatch, else the object's pattern scale). `map` is
 * the object's fill mapping in the same coordinates as `rings`. Families with no line inside the shape are dropped.
 */
export function hatchStrokes(
  hatch: HatchFill,
  map: FillMapping | undefined,
  rings: readonly (readonly Pt[])[],
  k: number,
  max: number = MAX_HATCH_SEGMENTS,
): { family: HatchFamily; segments: [Pt, Pt][]; capped: boolean }[] {
  const b = boxOf(rings);
  if (!b) return [];
  const out: { family: HatchFamily; segments: [Pt, Pt][]; capped: boolean }[] = [];
  let budget = max;
  for (const family of hatchFamilies(hatch, map, b, k)) {
    const lines = familyStrokes(family, b, budget);
    const segments = clipStrokes(lines.segments, rings);
    budget -= lines.segments.length;
    if (segments.length > 0) out.push({ family, segments, capped: lines.capped });
    if (lines.capped) break;
  }
  return out;
}

/** The bounding box of a set of rings' points, or null when there are none. */
export function boxOf(rings: readonly (readonly Pt[])[]): BBox | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rings) {
    for (const p of r) {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
  }
  return Number.isFinite(x0) ? { x0, y0, x1, y1 } : null;
}
