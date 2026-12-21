// The box of the points in a selection's 3D shapes (Rotate 3D's selectionBox, rotate3d.ts): the least and greatest x, y
// and z over the x, y, z triples of each array, in order. The arrays are a Mesh3D's triangles and edges (Float32Array),
// read as Float64 so their values come across exactly; a trailing part short of a triple is left out, as the loop
// leaves it. One call (op 1470, vwx/rust/src/points_box.rs); pointsBoxTs when the module is not in use. A selection of
// Float32Arrays goes through a room of the module's memory instead (op 1478, pointsBoxRoom): its triples are written
// into the room straight from the arrays (one copy, not two), and the call reads them there.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

const ROOM_OP = 1478;

/** A box: the least corner `lo` and the greatest `hi`, each [x, y, z]. Both are Infinity and -Infinity when there is no point. */
export interface PointsBox {
  readonly lo: number[];
  readonly hi: number[];
}

// the buffers kept between calls (grown when a bigger selection comes), not made and zeroed a call
let packed32 = new Float32Array(0);
let packed64 = new Float64Array(0);

/** The box of the points in `arrays` (one call, op 1470); pointsBoxTs when the module is not in use. */
export function pointsBox(arrays: readonly ArrayLike<number>[]): PointsBox {
  let n = 0;
  let wide = false;
  for (const a of arrays) {
    n += a.length - (a.length % 3);
    if (!(a instanceof Float32Array)) wide = true;
  }
  if (n === 0) return pointsBoxTs(arrays);
  if (!wide) {
    const box = pointsBoxRoom(arrays as readonly Float32Array[]);
    if (box) return box;
  }
  return pointsBoxMessage(arrays, n, wide);
}

/**
 * The box of Float32Arrays through a room (op 1478): their whole triples are written into the room once, from the arrays,
 * and the call reads them in place. Null when there are no points, the room cannot be made, or the module is not in use:
 * the caller takes the message path (pointsBoxMessage) or the TypeScript.
 */
export function pointsBoxRoom(arrays: readonly Float32Array[]): PointsBox | null {
  let n = 0;
  for (const a of arrays) n += a.length - (a.length % 3);
  if (n === 0) return null;
  const room = wasm.room(n * 4 + 4);
  if (!room) return null;
  // the f32s at a 4-byte boundary of the room, where the module reads them in place
  const base = (4 - (room.at % 4)) % 4;
  const xyz = new Float32Array(room.view.buffer, room.view.byteOffset + base, n);
  let at = 0;
  for (const a of arrays) {
    const m = a.length - (a.length % 3);
    if (m === a.length) xyz.set(a, at);
    else xyz.set(a.subarray(0, m), at);
    at += m;
  }
  const got = wasm.call(ROOM_OP, [room.at + base, n]);
  room.free();
  if (got === NO_WASM) return null;
  const v = got as Float64Array;
  return { lo: [v[0], v[1], v[2]], hi: [v[3], v[4], v[5]] };
}

/** The box through the message (op 1470): the whole triples packed and sent as one argument; pointsBoxTs when not in use. */
export function pointsBoxMessage(arrays: readonly ArrayLike<number>[], n = 0, wide = true): PointsBox {
  if (n === 0) for (const a of arrays) n += a.length - (a.length % 3);
  if (n === 0) return pointsBoxTs(arrays);
  // Float32Array values cross as they are (the module reads them as f64, exactly: every f32 is an f64), so a selection of
  // Float32Arrays is not widened in JavaScript, and is half the bytes; any other array crosses as f64, as it was
  const xyz = wide ? widened(arrays, n) : narrowed(arrays as readonly Float32Array[], n);
  const out = wasm.call(1470, [xyz]);
  if (out === NO_WASM) return pointsBoxTs(arrays);
  const v = out as Float64Array;
  return { lo: [v[0], v[1], v[2]], hi: [v[3], v[4], v[5]] };
}

/** The whole triples of `arrays` packed end to end, as f32 (all Float32Array). */
function narrowed(arrays: readonly Float32Array[], n: number): Float32Array {
  if (packed32.length < n) packed32 = new Float32Array(n);
  const xyz = packed32.subarray(0, n);
  let at = 0;
  for (const a of arrays) {
    const m = a.length - (a.length % 3);
    if (m === a.length) xyz.set(a, at);
    else xyz.set(a.subarray(0, m), at);
    at += m;
  }
  return xyz;
}

/** The whole triples of `arrays` packed end to end, as f64. */
function widened(arrays: readonly ArrayLike<number>[], n: number): Float64Array {
  if (packed64.length < n) packed64 = new Float64Array(n);
  const xyz = packed64.subarray(0, n);
  let at = 0;
  for (const a of arrays) {
    const m = a.length - (a.length % 3);
    // a whole array goes in with one set (the engine converts it), a part short of a triple is left out by a loop
    if (m === a.length) xyz.set(a, at);
    else for (let i = 0; i < m; i++) xyz[at + i] = a[i];
    at += m;
  }
  return xyz;
}

/** pointsBox's TypeScript body (the fallback when the module is not in use). */
export function pointsBoxTs(arrays: readonly ArrayLike<number>[]): PointsBox {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const pts of arrays) {
    for (let i = 0; i + 2 < pts.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], pts[i + k]);
        hi[k] = Math.max(hi[k], pts[i + k]);
      }
    }
  }
  return { lo, hi };
}
