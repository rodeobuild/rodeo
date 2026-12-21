// The numbers of an export feature (the editor's shapefileExport.ts featureOf): an arc sampled into points, and a polyline's
// points with each repeat of the one before dropped. Routed through shapefile.wasm's operations 14 and 15
// (rust/src/feature.rs) with these bodies as the fallback. The shape reading stays with the caller.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export interface XY {
  readonly x: number;
  readonly y: number;
}

/**
 * The points of an arc: `n` steps round a sweep of `sweep` degrees from `start`, the ellipse rx by ry about the centre;
 * a whole turn takes n points, a part n + 1. Flat x, y pairs, in shapefile.wasm when in use (operation 14).
 */
export function arcSamples(cx: number, cy: number, rx: number, ry: number, start: number, sweep: number, n: number, full: boolean): Float64Array {
  const got = wasm.call(14, [Float64Array.of(cx, cy, rx, ry, start, sweep, n, full ? 1 : 0)]);
  return got === NO_WASM ? arcSamplesTs(cx, cy, rx, ry, start, sweep, n, full) : (got as Float64Array);
}

/** arcSamples in TypeScript (the fallback, and the reference the module is checked against). */
export function arcSamplesTs(cx: number, cy: number, rx: number, ry: number, start: number, sweep: number, n: number, full: boolean): Float64Array {
  const last = full ? n - 1 : n;
  const out: number[] = [];
  for (let i = 0; i <= last; i++) {
    const a = ((start + (sweep * i) / n) * Math.PI) / 180;
    out.push(cx + rx * Math.cos(a), cy + ry * Math.sin(a));
  }
  return Float64Array.from(out);
}

/**
 * A flat x, y list with each point equal to the one before it left out, in shapefile.wasm when in use (operation 1015):
 * the points are written once into a room of the module's memory, the kept ones packed to its start there, and read back.
 */
export function distinctPoints(xy: Float64Array): Float64Array {
  const n = xy.length;
  if (n < 2) return distinctPointsTs(xy);
  const room = wasm.room(n * 8 + 8);
  if (!room) return distinctPointsTs(xy);
  const base = (8 - (room.at % 8)) % 8;
  new Float64Array(room.view.buffer, room.view.byteOffset + base, n).set(xy);
  const got = wasm.call(1015, [room.at + base, n]);
  let out: Float64Array | null = null;
  if (got !== NO_WASM && typeof got === "number" && room.view.byteLength === n * 8 + 8) {
    out = new Float64Array(room.view.buffer, room.view.byteOffset + base, got).slice();
  }
  room.free();
  return out ?? distinctPointsTs(xy);
}

/** distinctPoints in TypeScript (the fallback, and the reference the module is checked against). */
export function distinctPointsTs(xy: Float64Array): Float64Array {
  const out: number[] = [];
  const n = xy.length >> 1;
  for (let i = 0; i < n; i++) {
    const x = xy[2 * i]!;
    const y = xy[2 * i + 1]!;
    if (i === 0 || x !== xy[2 * i - 2] || y !== xy[2 * i - 1]) out.push(x, y);
  }
  return Float64Array.from(out);
}

/** A flat x, y list from points. */
export function flatOf(pts: readonly XY[]): Float64Array {
  const xy = new Float64Array(2 * pts.length);
  pts.forEach((p, i) => {
    xy[2 * i] = p.x;
    xy[2 * i + 1] = p.y;
  });
  return xy;
}

/** The points of a flat x, y list as objects. */
export function pointsOf(xy: Float64Array): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < xy.length; i += 2) out.push({ x: xy[i]!, y: xy[i + 1]! });
  return out;
}
