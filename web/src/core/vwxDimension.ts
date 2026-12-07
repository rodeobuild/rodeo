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
const CHILD_LINE = 2;
const CHILD_ARC = 6;
/** Fewer line children than this (a radial's two leaders) and the dimension is not linear. */
const LINEAR_LINE_CHILDREN = 3;

const f64 = (d: Uint8Array, at: number): number => new DataView(d.buffer, d.byteOffset + at, 8).getFloat64(0, true);

/**
 * The two ticks of a linear dimension, in millimetres, as two-point line shapes. `childTypes` are the
 * record types of its children (2 line, 6 arc). Null when the record is not a linear dimension's: not the
 * 848-byte layout, an arc child, fewer than three line children, or a degenerate direction.
 */
export function dimensionTicks(data: Uint8Array, childTypes: readonly number[]): Shape[] | null {
  if (data.length !== DIMENSION_RECORD_SIZE) return null;
  if (childTypes.includes(CHILD_ARC)) return null;
  if (childTypes.filter((t) => t === CHILD_LINE).length < LINEAR_LINE_CHILDREN) return null;
  // the first and second measured points (y, x) at +0x9e and +0xae, the dimension line's offset from the
  // first along its left-hand normal at +0xbe, the unit direction (y, x) at +0xc6 and the tick size at +0xe6
  const p1 = { y: f64(data, 0x9e), x: f64(data, 0xa6) };
  const p2 = { y: f64(data, 0xae), x: f64(data, 0xb6) };
  const offset = f64(data, 0xbe);
  const dir = { y: f64(data, 0xc6), x: f64(data, 0xce) };
  const size = f64(data, 0xe6);
  if (!Number.isFinite(offset + size) || !(Math.abs(Math.hypot(dir.x, dir.y) - 1) < 1e-6) || !(size > 0)) return null;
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
