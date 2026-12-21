// The hatch and tile frames of the 2D redraw (renderer.ts: hatchFrame, tileFrame and sourceBox, as drawHatch and drawTile
// use them), in geom.wasm (module 68, op 6800, rust/src/fill_frames.rs) once the program hands the module over, and in
// TypeScript (framesTs) until then. The renderer packs one record per filled object of a layer's pass (RECORD numbers,
// in the order the Rust header gives) and reads the answers back: per record, OUT numbers, the status (1 when the
// visible part is not empty and the box exists), the frame's six numbers, then the box's four.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

const FRAMES_OP = 6800;
/** Numbers per record in. */
export const RECORD = 23;
/** Numbers per record out. */
export const OUT = 11;

/** The frames and visible boxes of every record (see the header). */
export function fillFrames(records: Float64Array): Float64Array {
  const out = wasm.call(FRAMES_OP, records);
  return out !== NO_WASM ? (out as Float64Array) : framesTs(records);
}

type Affine = { a: number; b: number; c: number; d: number; e: number; f: number };

function frameOf(r: Float64Array, o: number): Affine {
  const k = r[o + 2];
  const plain: Affine = { a: k, b: 0, c: 0, d: k, e: 0, f: 0 };
  if (r[o + 1] === 0) return plain;
  const ox = r[o + 3];
  const oy = r[o + 4];
  if (r[o] === 0) {
    const ux = r[o + 5] - ox;
    const uy = r[o + 6] - oy;
    const vx = r[o + 7] - ox;
    const vy = r[o + 8] - oy;
    const lu = Math.hypot(ux, uy);
    const lv = Math.hypot(vx, vy);
    if (lu > 0 && lv > 0 && Math.abs(ux * vy - uy * vx) > 1e-6 * lu * lv) {
      return { a: (k * ux) / lu, b: (k * uy) / lu, c: (k * vx) / lv, d: (k * vy) / lv, e: ox, f: oy };
    }
    return plain;
  }
  const tu = [r[o + 9], r[o + 10]];
  const tv = [r[o + 11], r[o + 12]];
  const [rx, ry] = Math.abs(tu[0]) >= Math.abs(tv[0]) ? [tu, tv] : [tv, tu];
  const U = [r[o + 5] - ox, r[o + 6] - oy];
  const V = [r[o + 7] - ox, r[o + 8] - oy];
  const det = rx[0] * ry[1] - ry[0] * rx[1];
  const span = U[0] * V[1] - V[0] * U[1];
  if (Math.abs(det) > 0 && Math.abs(span) > 1e-6 * Math.hypot(U[0], U[1]) * Math.hypot(V[0], V[1])) {
    const a = (U[0] * ry[1] - V[0] * rx[1]) / det;
    const c = (V[0] * rx[0] - U[0] * ry[0]) / det;
    const b = (U[1] * ry[1] - V[1] * rx[1]) / det;
    const d = (V[1] * rx[0] - U[1] * ry[0]) / det;
    const hx = (rx[0] + ry[0]) / 2;
    const hy = (rx[1] + ry[1]) / 2;
    return { a, b, c, d, e: ox + a * hx + c * hy, f: oy + b * hx + d * hy };
  }
  return plain;
}

function sourceBoxTs(m: Affine, b: [number, number, number, number]): [number, number, number, number] | null {
  const det = m.a * m.d - m.b * m.c;
  if (!(Math.abs(det) > 0)) return null;
  const out = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of [
    [b[0], b[1]],
    [b[2], b[1]],
    [b[2], b[3]],
    [b[0], b[3]],
  ]) {
    const u = x - m.e;
    const v = y - m.f;
    const sx = (m.d * u - m.c * v) / det;
    const sy = (m.a * v - m.b * u) / det;
    out[0] = Math.min(out[0], sx);
    out[1] = Math.min(out[1], sy);
    out[2] = Math.max(out[2], sx);
    out[3] = Math.max(out[3], sy);
  }
  return out as [number, number, number, number];
}

/** The TypeScript body of fillFrames: the same numbers, record by record. */
export function framesTs(records: Float64Array): Float64Array {
  const n = Math.floor(records.length / RECORD);
  const out = new Float64Array(n * OUT);
  for (let i = 0; i < n; i++) {
    const r = records;
    const o = RECORD * i;
    const fr = frameOf(r, o);
    const p = OUT * i;
    out[p + 1] = fr.a;
    out[p + 2] = fr.b;
    out[p + 3] = fr.c;
    out[p + 4] = fr.d;
    out[p + 5] = fr.e;
    out[p + 6] = fr.f;
    const vx0 = Math.max(r[o + 13], r[o + 17] - r[o + 21]);
    const vy0 = Math.max(r[o + 14], r[o + 18] - r[o + 22]);
    const vx1 = Math.min(r[o + 15], r[o + 19] - r[o + 21]);
    const vy1 = Math.min(r[o + 16], r[o + 20] - r[o + 22]);
    if (vx0 >= vx1 || vy0 >= vy1) continue;
    const box = sourceBoxTs(fr, [vx0, vy0, vx1, vy1]);
    if (!box) continue;
    out[p] = 1;
    out[p + 7] = box[0];
    out[p + 8] = box[1];
    out[p + 9] = box[2];
    out[p + 10] = box[3];
  }
  return out;
}
