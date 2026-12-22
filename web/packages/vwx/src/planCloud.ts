// A point cloud's plan points in the loops that run on every plan redraw and pointer move with a cloud in view: the hit
// test (cloudHit's loop) and the pixels of the cloud's dots (drawCloud's loop), as planClouds.ts placed them. The module
// (vwx.wasm, ops 1442 to 1445, rust/src/plan_cloud.rs) holds each cloud's plan points under a key, so a call sends only
// the cloud's matrix and the view, and gets back the answer or the window's pixels. The TypeScript bodies below run when
// no module is in use, or when it hands over; both give the same values.
//
// A key is made for each planPoints result the first time it is asked, and dropped when that result is collected (its
// registry entry). A module that lost the points answers -1; the points are then held again and asked once more.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import type { PlanPoints } from "./cloudObject.ts";

const HOLD_OP = 1442;
const HIT_OP = 1443;
const PIXELS_OP = 1444;
const DROP_OP = 1445;

let nextKey = 1;
const keys = new WeakMap<PlanPoints, number>();
const registry = new FinalizationRegistry<number>((key) => {
  wasm.call(DROP_OP, [key]);
});

/** The key the module holds `pp` under (made the first time it is asked for). */
function keyOf(pp: PlanPoints): number {
  let key = keys.get(pp);
  if (key === undefined) {
    key = nextKey++;
    keys.set(pp, key);
    registry.register(pp, key);
  }
  return key;
}

/**
 * Holds `pp`'s points in the module under `key`: one room of the module's memory, the x, y pairs as f32 then the colour
 * bytes, written from the arrays once; the module copies them and the room is given back. False when no room is made.
 */
function holdPoints(key: number, pp: PlanPoints): boolean {
  const n = pp.xy.length / 2;
  const room = wasm.room(n * 11 + 4);
  if (!room) return false;
  // the f32s at a 4-byte boundary of the room, where the module reads them in place
  const base = (4 - (room.at % 4)) % 4;
  new Float32Array(room.view.buffer, room.view.byteOffset + base, n * 2).set(pp.xy.subarray(0, n * 2));
  new Uint8Array(room.view.buffer, room.view.byteOffset + base + 8 * n, n * 3).set(pp.rgb.subarray(0, n * 3));
  wasm.call(HOLD_OP, [key, room.at + base, n]);
  room.free();
  return true;
}

/**
 * One call of a held operation: the module's answer, or NO_WASM when no module answers. A module that does not hold the
 * points (-1) is given them again, and asked once more.
 */
function askHeld(op: number, pp: PlanPoints, args: readonly number[]): unknown {
  const key = keyOf(pp);
  let out = wasm.call(op, [key, ...args]);
  if (out === NO_WASM) return NO_WASM;
  if (out === -1) {
    if (!holdPoints(key, pp)) return NO_WASM;
    out = wasm.call(op, [key, ...args]);
  }
  return out === -1 ? NO_WASM : out;
}

/** Whether a click at (px, py) lies within `tol` of one of `pp`'s points placed by the matrix a..f (cloudHit's loop). */
export function planCloudHit(pp: PlanPoints, a: number, b: number, c: number, d: number, e: number, f: number, px: number, py: number, tol: number): boolean {
  const out = askHeld(HIT_OP, pp, [a, b, c, d, e, f, px, py, tol]);
  return out === NO_WASM ? planCloudHitTs(pp.xy, a, b, c, d, e, f, px, py, tol) : out === 1;
}

/** The TypeScript body of planCloudHit: the fallback (no module, or a hand-off). */
export function planCloudHitTs(xy: Float32Array, a: number, b: number, c: number, d: number, e: number, f: number, px: number, py: number, tol: number): boolean {
  const t2 = tol * tol;
  for (let i = 0; i + 1 < xy.length; i += 2) {
    const dx = a * xy[i] + c * xy[i + 1] + e - px;
    const dy = b * xy[i] + d * xy[i + 1] + f - py;
    if (dx * dx + dy * dy <= t2) return true;
  }
  return false;
}

/**
 * The RGBA bytes of the window (left, top, w, h, device pixels) that `pp`'s points paint, each `side` device pixels square,
 * placed by the device matrix A..F (drawCloud's loop). Pixels no point covers are 0 (transparent).
 */
export function planCloudPixels(
  pp: PlanPoints,
  A: number,
  B: number,
  C: number,
  D: number,
  E: number,
  F: number,
  left: number,
  top: number,
  w: number,
  h: number,
  side: number,
): Uint8Array {
  const out = askHeld(PIXELS_OP, pp, [A, B, C, D, E, F, left, top, w, h, side]);
  if (out !== NO_WASM) return out as Uint8Array;
  return planCloudPixelsTs(pp, A, B, C, D, E, F, left, top, w, h, side);
}

/** The TypeScript body of planCloudPixels: the fallback (no module, or a hand-off). */
export function planCloudPixelsTs(
  pp: PlanPoints,
  A: number,
  B: number,
  C: number,
  D: number,
  E: number,
  F: number,
  left: number,
  top: number,
  w: number,
  h: number,
  side: number,
): Uint8Array {
  const bytes = new Uint8Array(w * h * 4);
  const px = new Uint32Array(bytes.buffer);
  const { xy, rgb } = pp;
  const half = side >> 1;
  for (let i = 0, k = 0; i + 1 < xy.length; i += 2, k += 3) {
    const sx = Math.round(A * xy[i] + C * xy[i + 1] + E) - left - half;
    const sy = Math.round(B * xy[i] + D * xy[i + 1] + F) - top - half;
    if (sx + side <= 0 || sy + side <= 0 || sx >= w || sy >= h) continue;
    // little-endian RGBA
    const v = (0xff << 24) | (rgb[k + 2] << 16) | (rgb[k + 1] << 8) | rgb[k];
    for (let y = Math.max(0, sy); y < Math.min(h, sy + side); y++) {
      const row = y * w;
      for (let x = Math.max(0, sx); x < Math.min(w, sx + side); x++) px[row + x] = v;
    }
  }
  return bytes;
}
