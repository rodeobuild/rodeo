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

/**
 * The facts of a linear dimension from its record's bytes and the record types of its children (2 line, 6 arc):
 * the measured points at +0x9e and +0xae, the offset at +0xbe and the direction at +0xc6, each point stored (y, x).
 * Null for a record that is not a linear dimension's: not the 848-byte layout, an arc child (angular), fewer than
 * three line children (a radial's two leaders), a direction that is not unit length, or measured points that do
 * not run along it.
 */
export function linearDimensionFacts(data: Uint8Array, childTypes: readonly number[]): DimensionFacts | null {
  if (data.length !== DIMENSION_RECORD_SIZE) return null;
  if (childTypes.includes(CHILD_ARC)) return null;
  if (childTypes.filter((t) => t === CHILD_LINE).length < LINEAR_LINE_CHILDREN) return null;
  const a = { x: f64(data, DIM_A + 8), y: f64(data, DIM_A) };
  const b = { x: f64(data, DIM_B + 8), y: f64(data, DIM_B) };
  const u = { x: f64(data, DIM_DIR + 8), y: f64(data, DIM_DIR) };
  const offset = f64(data, DIM_OFFSET);
  if (![a.x, a.y, b.x, b.y, u.x, u.y, offset].every(Number.isFinite)) return null;
  if (Math.abs(Math.hypot(u.x, u.y) - 1) > 1e-9) return null;
  if (!((b.x - a.x) * u.x + (b.y - a.y) * u.y > MIN_LENGTH)) return null;
  return { a, b, u, offset };
}

/**
 * The two ticks of a linear dimension, in millimetres, as two-point line shapes. `childTypes` are the
 * record types of its children (2 line, 6 arc). Null when the record is not a linear dimension's
 * (linearDimensionFacts) or its tick size (+0xe6) is not a length.
 */
export function dimensionTicks(data: Uint8Array, childTypes: readonly number[]): Shape[] | null {
  const f = linearDimensionFacts(data, childTypes);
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
