// The CAD plug-in LISP point input's coordinate change (TRANS in features/cadplugins/lisp/builtins/input.ts): a point
// from one object coordinate system (given by its normal) to the world, then from the world to another. A null system is
// the world. The editor keeps the validation of the systems and the point text; transPoint runs in the geom module
// (rust/src/lisp_trans.rs, module 62, op 6201) and falls back to transPointTs until the module is handed over; the values
// are the same to the bit.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export type V3 = readonly [number, number, number];

const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The object coordinate system of normal n: its x and y axes and its normal (unit length). */
export function ocsAxes(n: V3): [V3, V3, V3] {
  const len = Math.hypot(n[0], n[1], n[2]);
  const nn: V3 = [n[0] / len, n[1] / len, n[2] / len];
  const small = Math.abs(nn[0]) < 1 / 64 && Math.abs(nn[1]) < 1 / 64;
  const ax0 = cross(small ? [0, 1, 0] : [0, 0, 1], nn);
  const al = Math.hypot(ax0[0], ax0[1], ax0[2]);
  const ax: V3 = [ax0[0] / al, ax0[1] / al, ax0[2] / al];
  return [ax, cross(nn, ax), nn];
}

export function ocsToWorldTs(p: V3, n: V3): V3 {
  const [ax, ay, nn] = ocsAxes(n);
  const at = (i: number): number => ax[i] * p[0] + ay[i] * p[1] + nn[i] * p[2];
  return [at(0), at(1), at(2)];
}

export function worldToOcsTs(p: V3, n: V3): V3 {
  const [ax, ay, nn] = ocsAxes(n);
  return [p[0] * ax[0] + p[1] * ax[1] + p[2] * ax[2], p[0] * ay[0] + p[1] * ay[1] + p[2] * ay[2], p[0] * nn[0] + p[1] * nn[1] + p[2] * nn[2]];
}

/** The point p, from the object coordinate system `from` (null: the world) to `to` (null: the world). */
export function transPoint(p: V3, from: V3 | null, to: V3 | null): V3 {
  const f = TRANS_IN;
  f[0] = p[0];
  f[1] = p[1];
  f[2] = p[2];
  f[3] = from?.[0] ?? 0;
  f[4] = from?.[1] ?? 0;
  f[5] = from?.[2] ?? 0;
  f[6] = to?.[0] ?? 0;
  f[7] = to?.[1] ?? 0;
  f[8] = to?.[2] ?? 0;
  f[9] = from === null ? 0 : 1;
  f[10] = to === null ? 0 : 1;
  const k = wasm.fastInto(6201, f, TRANS_OUT);
  if (k < 0) return transPointTs(p, from, to);
  return [TRANS_OUT[0]!, TRANS_OUT[1]!, TRANS_OUT[2]!];
}
/** transPoint's eleven numbers and three answers for the fast lane, kept from call to call. */
const TRANS_IN = new Float64Array(11);
const TRANS_OUT = new Float64Array(3);

export function transPointTs(p: V3, from: V3 | null, to: V3 | null): V3 {
  const world = from === null ? p : ocsToWorldTs(p, from);
  return to === null ? world : worldToOcsTs(world, to);
}
