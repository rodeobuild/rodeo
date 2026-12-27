// The two architectural ticks of a linear dimension. Vectorworks does not store them as children of the
// dimension (its children are the dimension line and two more lines, its text and aux records), but its
// DWG export draws each as a two-point POLYLINE on the Dimension layer: a 45-degree stroke centred on the
// dimension line at each end of the dimension, with half its length the record's first size (+0xe6).
// Checked on the rosetta corpus against the DWG's POLYLINEs, for annotation.dimension.linear and
// annotation.dimension.associative and the document.units.* and document.layer_scale.* cases (ten
// dimensions, twenty ticks, each end within 1e-13 mm of the DWG, the DWG's units scaled to millimetres).
// A radial dimension (two leader lines) and an angular one (arcs) get no ticks in the DWG.

import type { Pt, Shape } from "./types.ts";

/** A type-63 dimension record is always this long (the layout dimension63.check.ts reads). */
const DIMENSION_RECORD_SIZE = 848;
const DIM_A = 0x9e;
const DIM_B = 0xae;
const DIM_OFFSET = 0xbe;
const DIM_DIR = 0xc6;
const DIM_SIZE = 0xe6;
const CHILD_LINE = 2;
const CHILD_ARC = 6;
/** Fewer line children than this (a radial's two leaders) and the dimension is not linear. */
const LINEAR_LINE_CHILDREN = 3;
/** The measured points must lie this far apart along the direction, in millimetres, to be a dimension. */
const MIN_LENGTH = 1e-6;
/** A line child's two ends, (y, x) each. */
const LINE_ENDS = 0x68;
/** How far a stored line may lie from where the record puts the dimension line and still be it, in millimetres. */
const ON_LINE = 0.05;

const f64 = (d: Uint8Array, at: number): number => new DataView(d.buffer, d.byteOffset + at, 8).getFloat64(0, true);

/** The measured points and dimension line of a linear dimension, in the drawing's millimetres. */
export interface DimensionFacts {
  /** the first measured point */
  a: Pt;
  /** the second measured point, further along `u` than `a` */
  b: Pt;
  /** the unit direction the dimension line runs in */
  u: Pt;
  /** how far the dimension line lies from `a`, to the left of `u` (along (-u.y, u.x)) */
  offset: number;
}

/** A child record as the dimension's children are read: its type and its bytes. */
export interface DimensionChild {
  type: number;
  data: Uint8Array;
}

/**
 * Which normal of the direction `u` a dimension record measures its offset (+0xbe) along: 1 the left-hand one
 * (-u.y, u.x), -1 the right-hand one. It is the one that points up, or to the right for a vertical dimension,
 * whichever way the dimension runs (all 157 linear dimensions with an offset in the files measured, 2026-12-27).
 */
export function offsetSense(u: Pt): 1 | -1 {
  return Math.abs(u.x) > 1e-9 ? (u.x > 0 ? 1 : -1) : u.y < 0 ? 1 : -1;
}

/**
 * The offset of a linear dimension along the left-hand normal of `u`. Rodeo wrote it along that normal until
 * 2026-12-27, so where the drawn dimension line lies on the other side from the one the record gives, the line is right.
 */
function leftOffset(raw: number, a: Pt, u: Pt, children: readonly DimensionChild[]): number {
  const offset = raw * offsetSense(u);
  const across = (d: Uint8Array, at: number): number => (f64(d, at + 8) - a.x) * -u.y + (f64(d, at) - a.y) * u.x;
  const drawnAt = (off: number): boolean =>
    children.some((c) => c.type === CHILD_LINE && c.data.length >= LINE_ENDS + 32 && Math.abs(across(c.data, LINE_ENDS) - off) <= ON_LINE && Math.abs(across(c.data, LINE_ENDS + 16) - off) <= ON_LINE);
  return drawnAt(-offset) && !drawnAt(offset) ? -offset : offset;
}

/**
 * The facts of a linear dimension from its record's bytes and its children (type 2 line, 6 arc):
 * the measured points at +0x9e and +0xae, the offset at +0xbe and the direction at +0xc6, each point stored (y, x).
 * Null for a record that is not a linear dimension's: not the 848-byte layout, an arc child (angular), fewer than
 * three line children (a radial's two leaders), a direction that is not unit length, or measured points that do
 * not run along it.
 */
export function linearDimensionFacts(data: Uint8Array, children: readonly DimensionChild[]): DimensionFacts | null {
  if (data.length !== DIMENSION_RECORD_SIZE) return null;
  if (children.some((c) => c.type === CHILD_ARC)) return null;
  if (children.filter((c) => c.type === CHILD_LINE).length < LINEAR_LINE_CHILDREN) return null;
  const a = { x: f64(data, DIM_A + 8), y: f64(data, DIM_A) };
  const b = { x: f64(data, DIM_B + 8), y: f64(data, DIM_B) };
  const u = { x: f64(data, DIM_DIR + 8), y: f64(data, DIM_DIR) };
  const offset = f64(data, DIM_OFFSET);
  if (![a.x, a.y, b.x, b.y, u.x, u.y, offset].every(Number.isFinite)) return null;
  if (Math.abs(Math.hypot(u.x, u.y) - 1) > 1e-9) return null;
  if (!((b.x - a.x) * u.x + (b.y - a.y) * u.y > MIN_LENGTH)) return null;
  return { a, b, u, offset: leftOffset(offset, a, u, children) };
}

/**
 * The two ticks of a linear dimension, in millimetres, as two-point line shapes. Null when the record is not a linear dimension's
 * (linearDimensionFacts) or its tick size (+0xe6) is not a length.
 */
export function dimensionTicks(data: Uint8Array, children: readonly DimensionChild[]): Shape[] | null {
  const f = linearDimensionFacts(data, children);
  if (!f) return null;
  const size = f64(data, DIM_SIZE);
  if (!(Number.isFinite(size) && size > 0)) return null;
  const { a: p1, b: p2, u: dir, offset } = f;
  const normal = { x: -dir.y, y: dir.x };
  // where a measured point lies on the dimension line: its projection on the direction, pushed out by the offset
  const onLine = (p: Pt): Pt => {
    const t = (p.x - p1.x) * dir.x + (p.y - p1.y) * dir.y;
    return { x: p1.x + t * dir.x + offset * normal.x, y: p1.y + t * dir.y + offset * normal.y };
  };
  // the tick runs 45 degrees to the dimension line, through its end
  const k = Math.SQRT1_2;
  const along = { x: (dir.x - dir.y) * k, y: (dir.x + dir.y) * k };
  return [onLine(p1), onLine(p2)].map((c) => {
    const a = { x: c.x - size * along.x, y: c.y - size * along.y };
    const b = { x: c.x + size * along.x, y: c.y + size * along.y };
    return {
      kind: "line",
      points: [a, b],
      closed: false,
      bbox: {
        x0: Math.min(a.x, b.x),
        y0: Math.min(a.y, b.y),
        x1: Math.max(a.x, b.x),
        y1: Math.max(a.y, b.y),
      },
    };
  });
}

// ---- angular and radial dimensions ----------------------------------------------------------------------
// Their records are the same 848-byte layout as a linear one's. What tells the kinds apart is the u16 at +0x9c, just before the first point (a u32
// there would take in the point's low bytes, zero only for round coordinates):
// 0 for a linear dimension, 3 for a radius, 4 for a diameter and 5 for a three-point angular one (checked on the
// rosetta corpus against Vectorworks' DWG DIMENSIONs, 2026-12-07: the two radial records carry 3 and 4 and the
// DWG kinds 164 (radius) and 163 (diameter) beside them, the angular one 5 and kind 165). The vertex of an angular
// dimension is not stored in the record: it is the centre of the arcs the dimension is drawn with (children of
// type 6, centre (y, x) at +0xb0 of each arc), and its arc point is the vertex moved `offset` along (-u.y, u.x).

const DIM_KIND = 0x9c;
const KIND_RADIUS = 3;
const KIND_DIAMETER = 4;
const KIND_ANGULAR = 5;
const ARC_CENTRE = 0xb0;

/**
 * The kind a dimension record stores as a u16 at +0x9c: 0 linear, 3 radius, 4 diameter, 5 three-point angular (other values
 * are not known; no two-line angular dimension is in the corpus). Null for a record that is not the 848-byte layout.
 */
export function dimensionKindOf(data: Uint8Array): number | null {
  if (data.length !== DIMENSION_RECORD_SIZE) return null;
  return new DataView(data.buffer, data.byteOffset + DIM_KIND, 2).getUint16(0, true);
}

/**
 * A three-point angular dimension: group 13 and 14 are the two measured points, one on each of the two lines the angle
 * is taken between, group 15 the vertex (the centre of its arcs) and group 10 the point its arc passes through.
 */
export interface AngularDimensionFacts {
  kind: "angular";
  /** the first measured point (group 13), on the first line */
  a: Pt;
  /** the second measured point (group 14), on the second line */
  b: Pt;
  /** the vertex (group 15), the centre of the dimension's arcs */
  vertex: Pt;
  /** the arc point (group 10): the vertex moved `offset` along the left-hand normal of `u` */
  arc: Pt;
}

/**
 * The facts of a three-point angular dimension from its record and its children (the arcs, type 6). Null for a record
 * that is not the 848-byte layout with kind 5, a record with no arc child, arcs with different centres, points that
 * coincide with the vertex, or a direction that is not unit length.
 */
export function angularDimensionFacts(data: Uint8Array, children: readonly DimensionChild[]): AngularDimensionFacts | null {
  if (data.length !== DIMENSION_RECORD_SIZE || dimensionKindOf(data) !== KIND_ANGULAR) return null;
  let vertex: Pt | null = null;
  for (const c of children) {
    if (c.type !== CHILD_ARC) continue;
    if (c.data.length < ARC_CENTRE + 16) return null;
    const centre = { x: f64(c.data, ARC_CENTRE + 8), y: f64(c.data, ARC_CENTRE) };
    if (!Number.isFinite(centre.x) || !Number.isFinite(centre.y)) return null;
    if (vertex && (Math.abs(vertex.x - centre.x) > 1e-9 || Math.abs(vertex.y - centre.y) > 1e-9)) return null;
    vertex = centre;
  }
  if (!vertex) return null;
  const a = { x: f64(data, DIM_A + 8), y: f64(data, DIM_A) };
  const b = { x: f64(data, DIM_B + 8), y: f64(data, DIM_B) };
  const u = { x: f64(data, DIM_DIR + 8), y: f64(data, DIM_DIR) };
  const offset = f64(data, DIM_OFFSET);
  if (![a.x, a.y, b.x, b.y, u.x, u.y, offset].every(Number.isFinite)) return null;
  if (Math.abs(Math.hypot(u.x, u.y) - 1) > 1e-9) return null;
  const v = vertex;
  if (Math.hypot(a.x - v.x, a.y - v.y) < MIN_LENGTH || Math.hypot(b.x - v.x, b.y - v.y) < MIN_LENGTH) return null;
  const n = { x: -u.y, y: u.x };
  return { kind: "angular", a, b, vertex: v, arc: { x: v.x + offset * n.x, y: v.y + offset * n.y } };
}

/**
 * A radius or a diameter. Group 10 is the first stored point and group 15 the second: for a radius the first is the
 * circle's centre and the second a point on it (the leader starts there); for a diameter both lie on the circle.
 * The measured distance between the two is the radius or the diameter (the same for both kinds of record, so the
 * distance alone does not tell them apart; the kind does).
 */
export interface RadialDimensionFacts {
  kind: "radial";
  /** true for a diameter, false for a radius */
  diameter: boolean;
  /** group 10 */
  a: Pt;
  /** group 15 */
  b: Pt;
}

/**
 * The facts of a radius or diameter from its record's bytes and its child types: kind 3 or 4 at +0x9c, the two points
 * at +0x9e and +0xae (stored (y, x), as a linear one's), at least two line children (the leaders) and no arc. Null
 * otherwise.
 */
export function radialDimensionFacts(data: Uint8Array, childTypes: readonly number[]): RadialDimensionFacts | null {
  const kind = dimensionKindOf(data);
  if (kind !== KIND_RADIUS && kind !== KIND_DIAMETER) return null;
  if (childTypes.includes(CHILD_ARC)) return null;
  if (childTypes.filter((t) => t === CHILD_LINE).length < 2) return null;
  const a = { x: f64(data, DIM_A + 8), y: f64(data, DIM_A) };
  const b = { x: f64(data, DIM_B + 8), y: f64(data, DIM_B) };
  if (![a.x, a.y, b.x, b.y].every(Number.isFinite)) return null;
  if (Math.hypot(b.x - a.x, b.y - a.y) < MIN_LENGTH) return null;
  return { kind: "radial", diameter: kind === KIND_DIAMETER, a, b };
}

/** Any dimension's facts: the three kinds above. A kind the record does not name is read as linear, as before. */
export type AnyDimensionFacts = DimensionFacts | AngularDimensionFacts | RadialDimensionFacts;

/** The facts of a dimension record by its kind at +0x9c (see dimensionKindOf), with its children's types and bytes. */
export function dimensionFactsOf(data: Uint8Array, children: readonly DimensionChild[]): AnyDimensionFacts | null {
  const kind = dimensionKindOf(data);
  if (kind === KIND_ANGULAR) return angularDimensionFacts(data, children);
  if (kind === KIND_RADIUS || kind === KIND_DIAMETER) return radialDimensionFacts(data, children.map((c) => c.type));
  return linearDimensionFacts(data, children);
}
