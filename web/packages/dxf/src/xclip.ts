// Clipped block references (AutoCAD's XCLIP). An INSERT can carry a spatial filter in its extension
// dictionary (ACAD_FILTER > SPATIAL): a boundary that shows only the part of the block inside it.
// Sheets drawn in model space often xref or insert a whole site plan and clip it to the sheet's
// frame, so without the clip the plan's long lines (roads, boundaries) run out across the drawing.
// clipOf reads the filter's group codes (a DXF SPATIAL_FILTER, or the same codes decoded from a DWG)
// into the boundary in the block's own coordinates; clipEntities then cuts what the walk drew of the
// insert to that boundary, once it is placed.

import polygonClipping, { type MultiPolygon, type Pair as PcPair, type Polygon } from "polygon-clipping";
import type { Pt } from "@rodeo.build/vwx/types";
import type { DxfEntity, DxfShape, Pair } from "./read.ts";

const DEG = Math.PI / 180;
/** A group's value as a number: Number(value.trim()), with an empty value not a number (Number("") would be 0). */
function numText(value: string): number {
  const t = value.trim();
  return t === "" ? NaN : Number(t);
}
/** Angle step when an arc that crosses the boundary is cut, in degrees. */
const ARC_STEP_DEG = 4;

/**
 * The boundary a SPATIAL_FILTER clips its insert's block to, in the block's coordinates; null when
 * it has too few points or its clipping is turned off (71 = 0). Two points are the corners of a
 * rectangle. The points are in the boundary's own frame: the second matrix takes world points into
 * that frame and the first (the inverse of the insert's transform when it was clipped) takes world
 * points into the block, so a point goes through the second's inverse and then the first. Each
 * matrix is twelve 40s, three rows of x, y, z and the move, and they are the last 24 of the 40s
 * (the front and back clip distances come before them).
 */
export function clipOf(pairs: readonly Pair[]): Pt[] | null {
  const num = (code: number, fallback: number): number => {
    const p = pairs.find((q) => q.code === code);
    const n = p ? numText(p.value) : NaN;
    return Number.isFinite(n) ? n : fallback;
  };
  if (num(71, 1) === 0) return null;
  const xs = pairs.filter((p) => p.code === 10).map((p) => numText(p.value));
  const ys = pairs.filter((p) => p.code === 20).map((p) => numText(p.value));
  let pts: Pt[] = [];
  for (let i = 0; i < Math.min(xs.length, ys.length); i++) if (Number.isFinite(xs[i]) && Number.isFinite(ys[i])) pts.push({ x: xs[i], y: ys[i] });
  if (pts.length === 2) {
    const [a, b] = pts;
    pts = [
      { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) },
      { x: Math.max(a.x, b.x), y: Math.min(a.y, b.y) },
      { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) },
      { x: Math.min(a.x, b.x), y: Math.max(a.y, b.y) },
    ];
  }
  if (pts.length < 3) return null;
  const forties = pairs.filter((p) => p.code === 40).map((p) => numText(p.value));
  if (forties.length >= 24 && forties.every(Number.isFinite)) {
    const toBlock = forties.slice(-24, -12);
    const toFrame = inverse(forties.slice(-12));
    if (!toFrame) return null;
    pts = pts.map((p) => apply(toBlock, apply(toFrame, p)));
  }
  return pts.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)) ? pts : null;
}

/** A point (z = 0) through a 3 x 4 matrix, row by row; only x and y are kept. */
function apply(m: readonly number[], p: Pt): Pt {
  return { x: m[0] * p.x + m[1] * p.y + m[3], y: m[4] * p.x + m[5] * p.y + m[7] };
}

/** The inverse of a 3 x 4 matrix (a 3 x 3 turn and scale, then a move); null when it is flat. */
function inverse(m: readonly number[]): number[] | null {
  const [a, b, c, tx, d, e, f, ty, g, h, i, tz] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!(Math.abs(det) > 1e-300)) return null;
  const r = [
    A, -(b * i - c * h), b * f - c * e,
    B, a * i - c * g, -(a * f - c * d),
    C, -(a * h - b * g), a * e - b * d,
  ].map((v) => v / det);
  // the move undone: -R⁻¹ t
  const mx = -(r[0] * tx + r[1] * ty + r[2] * tz);
  const my = -(r[3] * tx + r[4] * ty + r[5] * tz);
  const mz = -(r[6] * tx + r[7] * ty + r[8] * tz);
  return [r[0], r[1], r[2], mx, r[3], r[4], r[5], my, r[6], r[7], r[8], mz];
}

/**
 * Cuts the entities from index `from` on to the boundary `poly` (in the same coordinates as them),
 * in place: what lies outside goes, lines and outlines that cross it are cut where they cross,
 * fills are intersected with it, and a point or a text stays when its insertion point is inside.
 */
export function clipEntities(list: DxfEntity[], from: number, poly: readonly Pt[]): void {
  if (from >= list.length || poly.length < 3) return;
  const clip = new Boundary(poly);
  const kept: DxfEntity[] = [];
  for (let k = from; k < list.length; k++) {
    const e = list[k];
    for (const shape of clipShape(e.shape, clip)) kept.push(shape === e.shape ? e : { ...e, shape });
  }
  list.length = from;
  for (const e of kept) list.push(e);
}

/** The boundary: its edges, its box, and an even-odd test for whether a point is inside. */
class Boundary {
  readonly pts: readonly Pt[];
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;

  constructor(pts: readonly Pt[]) {
    this.pts = pts;
    this.minX = Math.min(...pts.map((p) => p.x));
    this.minY = Math.min(...pts.map((p) => p.y));
    this.maxX = Math.max(...pts.map((p) => p.x));
    this.maxY = Math.max(...pts.map((p) => p.y));
  }

  inside(p: Pt): boolean {
    if (p.x < this.minX || p.x > this.maxX || p.y < this.minY || p.y > this.maxY) return false;
    let inside = false;
    const n = this.pts.length;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const a = this.pts[i];
      const b = this.pts[j];
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }

  /** The parts of segment a–b inside, as [t0, t1] spans of it in order. */
  spans(a: Pt, b: Pt): [number, number][] {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    // wholly to one side of the box: nothing inside
    if (Math.max(a.x, b.x) < this.minX || Math.min(a.x, b.x) > this.maxX || Math.max(a.y, b.y) < this.minY || Math.min(a.y, b.y) > this.maxY) return [];
    const ts = [0, 1];
    const n = this.pts.length;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const p = this.pts[j];
      const q = this.pts[i];
      const ex = q.x - p.x;
      const ey = q.y - p.y;
      const den = dx * ey - dy * ex;
      if (den === 0) continue;
      const t = ((p.x - a.x) * ey - (p.y - a.y) * ex) / den;
      const u = ((p.x - a.x) * dy - (p.y - a.y) * dx) / den;
      if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
    }
    ts.sort((x, y) => x - y);
    const out: [number, number][] = [];
    for (let i = 0; i + 1 < ts.length; i++) {
      const t0 = ts[i];
      const t1 = ts[i + 1];
      if (t1 - t0 < 1e-12) continue;
      const tm = (t0 + t1) / 2;
      if (!this.inside({ x: a.x + dx * tm, y: a.y + dy * tm })) continue;
      const last = out[out.length - 1];
      if (last && Math.abs(last[1] - t0) < 1e-12) last[1] = t1;
      else out.push([t0, t1]);
    }
    return out;
  }
}

function lerp(a: Pt, b: Pt, t: number): Pt {
  return t === 0 ? a : t === 1 ? b : { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** The shapes left of one shape inside the boundary: itself when it is wholly inside, none when wholly out. */
function clipShape(s: DxfShape, clip: Boundary): DxfShape[] {
  switch (s.kind) {
    case "point":
      return clip.inside(s.at) ? [s] : [];
    case "text":
      return clip.inside(s.at) ? [s] : [];
    case "line": {
      const spans = clip.spans(s.a, s.b);
      if (spans.length === 1 && spans[0][0] === 0 && spans[0][1] === 1) return [s];
      return spans.map(([t0, t1]): DxfShape => ({ kind: "line", a: lerp(s.a, s.b, t0), b: lerp(s.a, s.b, t1) }));
    }
    case "polyline":
      return clipPath(s.points, s.closed, clip, s);
    case "arc": {
      const pts = arcPoints(s);
      const cut = clipPath(pts, s.sweepAngle >= 360, clip, null);
      // wholly inside: the arc itself
      return cut.length === 1 && cut[0] === WHOLE ? [s] : cut;
    }
    case "strokes": {
      const segments: [Pt, Pt][] = [];
      let whole = true;
      for (const [a, b] of s.segments) {
        const spans = clip.spans(a, b);
        if (!(spans.length === 1 && spans[0][0] === 0 && spans[0][1] === 1)) whole = false;
        for (const [t0, t1] of spans) segments.push([lerp(a, b, t0), lerp(a, b, t1)]);
      }
      if (whole) return [s];
      return segments.length > 0 ? [{ kind: "strokes", segments }] : [];
    }
    case "fill":
      return clipFill(s, clip);
    case "picture": {
      // a picture inside the boundary is kept whole; one that meets it is cut to the part inside, as its own clip (the
      // import cuts a picture to its clip). An inverted picture, or one cut into several pieces, is kept whole as before.
      if (s.corners.every((p) => clip.inside(p))) return [s];
      const kept = s.corners.some((p) => clip.inside(p)) ? [s] : [];
      if (s.inverted) return kept;
      const cut = pictureCut(s.clip ?? s.corners, clip.pts);
      if (cut === undefined) return kept;
      return cut === null ? [] : [{ ...s, clip: cut }];
    }
  }
}

/**
 * The part of a picture's outline inside the boundary, as one outline: null when none of it is inside, undefined when it
 * comes in several pieces or with holes (polygon-clipping's intersection).
 */
function pictureCut(outline: readonly Pt[], boundary: readonly Pt[]): Pt[] | null | undefined {
  try {
    const out = polygonClipping.intersection([outline.map((p): PcPair => [p.x, p.y])], [boundary.map((p): PcPair => [p.x, p.y])]);
    if (out.length === 0) return null;
    if (out.length !== 1 || out[0]!.length !== 1) return undefined;
    return out[0]![0]!.slice(0, -1).map(([x, y]): Pt => ({ x, y }));
  } catch {
    // an outline polygon-clipping cannot take
    return undefined;
  }
}

/** Marks a path left whole, for an arc that is then kept as an arc. */
const WHOLE: DxfShape = { kind: "polyline", points: [], closed: false };

/**
 * The parts of a path inside the boundary, as polylines. A path wholly inside comes back as
 * `whole` (or WHOLE when that is null); a closed one cut open joins its last part to its first.
 */
function clipPath(points: readonly Pt[], closed: boolean, clip: Boundary, whole: DxfShape | null): DxfShape[] {
  const n = points.length;
  const segs = closed ? n : n - 1;
  const parts: Pt[][] = [];
  let cur: Pt[] | null = null;
  let cut = false;
  for (let i = 0; i < segs; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const spans = clip.spans(a, b);
    if (!(spans.length === 1 && spans[0][0] === 0 && spans[0][1] === 1)) cut = true;
    for (const [t0, t1] of spans) {
      const p0 = lerp(a, b, t0);
      const p1 = lerp(a, b, t1);
      if (cur && t0 === 0) cur.push(p1);
      else {
        cur = [p0, p1];
        parts.push(cur);
      }
      if (t1 !== 1) cur = null;
    }
    if (spans.length === 0 || spans[spans.length - 1][1] !== 1) cur = null;
  }
  if (!cut && segs > 0) return [whole ?? WHOLE];
  // a closed path cut open: its last part runs on into its first
  if (closed && parts.length > 1) {
    const first = parts[0];
    const last = parts[parts.length - 1];
    if (sameP(last[last.length - 1], points[0]) && sameP(first[0], points[0])) {
      parts.pop();
      parts[0] = [...last, ...first.slice(1)];
    }
  }
  return parts.filter((p) => p.length >= 2).map((p): DxfShape => ({ kind: "polyline", points: p, closed: false }));
}

function sameP(a: Pt, b: Pt): boolean {
  return Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9;
}

/** An arc's outline as points, a step of at most ARC_STEP_DEG; a full turn leaves out its repeated end. */
function arcPoints(s: Extract<DxfShape, { kind: "arc" }>): Pt[] {
  const rx = s.radius;
  const ry = s.radiusY ?? s.radius;
  const full = s.sweepAngle >= 360;
  const steps = Math.max(4, Math.ceil(Math.abs(s.sweepAngle) / ARC_STEP_DEG));
  const pts: Pt[] = [];
  for (let k = 0; k < (full ? steps : steps + 1); k++) {
    const t = (s.startAngle + (s.sweepAngle * k) / steps) * DEG;
    pts.push({ x: s.center.x + rx * Math.cos(t), y: s.center.y + ry * Math.sin(t) });
  }
  return pts;
}

/** A fill's area (its loops even-odd) less what is outside the boundary. */
function clipFill(s: Extract<DxfShape, { kind: "fill" }>, clip: Boundary): DxfShape[] {
  let anyOut = false;
  let anyIn = false;
  for (const ring of s.rings) {
    for (const p of ring) {
      if (clip.inside(p)) anyIn = true;
      else anyOut = true;
    }
  }
  // every corner inside and no edge crossing the boundary: kept as it is
  if (!anyOut) {
    const crosses = s.rings.some((ring) => ring.some((p, i) => clip.spans(p, ring[(i + 1) % ring.length]).length !== 1));
    if (!crosses) return [s];
  }
  if (!anyIn && !bboxOverlaps(s.rings, clip)) return [];
  try {
    const rings = s.rings.filter((r) => r.length >= 3).map((r): Polygon => [r.map((p): PcPair => [p.x, p.y])]);
    if (rings.length === 0) return [];
    const area: MultiPolygon = rings.length === 1 ? [rings[0]] : polygonClipping.xor(rings[0], ...rings.slice(1));
    const boundary: Polygon = [clip.pts.map((p): PcPair => [p.x, p.y])];
    const out = polygonClipping.intersection(area, boundary);
    const loops = out.flatMap((poly) => poly.map((ring) => ring.slice(0, -1).map(([x, y]): Pt => ({ x, y }))));
    return loops.length > 0 ? [{ kind: "fill", rings: loops }] : [];
  } catch {
    // a ring polygon-clipping cannot take: kept whole rather than lost
    return [s];
  }
}

function bboxOverlaps(rings: readonly (readonly Pt[])[], clip: Boundary): boolean {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rings) {
    for (const p of r) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }
  return !(maxX < clip.minX || minX > clip.maxX || maxY < clip.minY || minY > clip.maxY);
}
