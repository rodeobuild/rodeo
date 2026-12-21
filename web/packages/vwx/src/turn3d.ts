// Rotate 3D's turn in 3D: a turn is a 3 × 3 matrix (unit rows at right angles) about a centre point. turnPoint3D carries one
// point; turnPointsFlat carries a flat list of x, y, z triples in one call (op 1466, vwx/rust/src/turn3d.rs). The records
// that hold the points (encode.ts) and the command's own rows (edit.ts) stay where they are.

import { NO_WASM } from "@rodeo.build/format";
import type { BBox } from "./types.ts";
import { wasm } from "./wasm.ts";

/** A turn in 3D, as Rotate 3D gives it: `rows` the 3 × 3 matrix (unit rows at right angles), about the point `centre`. */
export interface Turn3D {
  readonly rows: readonly (readonly number[])[];
  readonly centre: readonly number[];
}

/** A point (x, y, z) carried round t's centre. */
export function turnPoint3D(t: Turn3D, p: readonly number[]): number[] {
  const c = t.centre;
  const q = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
  return t.rows.map((r, i) => r[0] * q[0] + r[1] * q[1] + r[2] * q[2] + c[i]);
}

/**
 * The points of a flat list of x, y, z triples, each carried round t's centre (turnPoint3D on each), one call (op 1466);
 * turnPointsFlatTs when the module is not in use.
 */
export function turnPointsFlat(xyz: Float64Array, t: Turn3D): Float64Array {
  const r = t.rows;
  const out = wasm.call(1466, [xyz, Float64Array.from([...r[0], ...r[1], ...r[2]]), Float64Array.from(t.centre)]);
  return out === NO_WASM ? turnPointsFlatTs(xyz, t) : (out as Float64Array);
}

/**
 * The plan box of a flat list of triangle points (x, y, z triples) once turned: the box of their turned x and y (Rotate
 * 3D's symbol instance box, edit.ts rotateObjects3D); null for no points. One call (op 1474); turnedBox3DTs when the
 * module is not in use.
 */
export function turnedBox3D(xyz: Float64Array, t: Turn3D): BBox | null {
  const r = t.rows;
  const out = wasm.call(1474, [xyz, Float64Array.from([...r[0], ...r[1], ...r[2]]), Float64Array.from(t.centre)]);
  if (out === NO_WASM) return turnedBox3DTs(xyz, t);
  if (out === null) return null;
  const b = out as Float64Array;
  return { x0: b[0], y0: b[1], x1: b[2], y1: b[3] };
}

/** turnedBox3D's TypeScript body: turnPoint3D on each point, then the box of their x and y. */
export function turnedBox3DTs(xyz: Float64Array, t: Turn3D): BBox | null {
  let box: BBox | null = null;
  for (let i = 0; i + 2 < xyz.length; i += 3) {
    const [x, y] = turnPoint3D(t, [xyz[i], xyz[i + 1], xyz[i + 2]]);
    box = box ? { x0: Math.min(box.x0, x), y0: Math.min(box.y0, y), x1: Math.max(box.x1, x), y1: Math.max(box.y1, y) } : { x0: x, y0: y, x1: x, y1: y };
  }
  return box;
}

/** turnPointsFlat's TypeScript body (the fallback when the module is not in use). */
export function turnPointsFlatTs(xyz: Float64Array, t: Turn3D): Float64Array {
  const out = new Float64Array(xyz.length);
  for (let i = 0; i + 2 < xyz.length; i += 3) {
    const p = turnPoint3D(t, [xyz[i], xyz[i + 1], xyz[i + 2]]);
    out[i] = p[0];
    out[i + 1] = p[1];
    out[i + 2] = p[2];
  }
  return out;
}
