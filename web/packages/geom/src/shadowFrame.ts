// The shadow box of the 2D redraw (renderer.ts drawShadow), in geom.wasm (module 71, op 7100, rust/src/shadow_frame.rs)
// once the program hands the module over, and in TypeScript (shadowFrameTs) until then. The renderer packs the
// canvas numbers (SHADOW_HEAD numbers, then four per member's bounds, see the header of the Rust) and reads the
// answer: status 1 when the shadow canvas is drawn, then the clipped box and its w and h.

import { wasm } from "./wasm.ts";

const SHADOW_OP = 7100;
/** Numbers before the member bounds in. */
export const SHADOW_HEAD = 15;
/** Numbers out: status, x0, y0, x1, y1, w, h. */
export const SHADOW_OUT = 7;

/** The fast lane's answer, kept from call to call (2026-12-21): the renderer reads it at once, before the next call. */
const SHADOW_KEPT = new Float64Array(SHADOW_OUT);

/** The shadow box for a group's member bounds (see the header), in the module when it has it (the fast lane). */
export function shadowFrame(input: Float64Array): Float64Array {
  const k = wasm.fastInto(SHADOW_OP, input, SHADOW_KEPT);
  return k < 0 ? shadowFrameTs(input) : SHADOW_KEPT;
}

export function shadowFrameTs(input: Float64Array): Float64Array {
  const out = new Float64Array(SHADOW_OUT);
  const [a, b, c, d, e, f, vx, vy, blur, cw, ch, pad, maxPx, dx, dy] = input;
  let box: [number, number, number, number] | null = null;
  for (let o = SHADOW_HEAD; o + 3 < input.length; o += 4) {
    const bx0 = input[o];
    const by0 = input[o + 1];
    const bx1 = input[o + 2];
    const by1 = input[o + 3];
    for (const [x, y] of [
      [bx0, by0],
      [bx1, by0],
      [bx0, by1],
      [bx1, by1],
    ]) {
      const px = a * (x + dx) + c * (y + dy) + e;
      const py = b * (x + dx) + d * (y + dy) + f;
      box = box
        ? [Math.min(box[0], px), Math.min(box[1], py), Math.max(box[2], px), Math.max(box[3], py)]
        : [px, py, px, py];
    }
  }
  if (!box) return out;
  const ox = a * vx + c * vy;
  const oy = b * vx + d * vy;
  const reach = Math.hypot(ox, oy) + 3 * blur + pad;
  const x0 = Math.floor(Math.max(box[0] - pad, -reach));
  const y0 = Math.floor(Math.max(box[1] - pad, -reach));
  const x1 = Math.ceil(Math.min(box[2] + pad, cw + reach));
  const y1 = Math.ceil(Math.min(box[3] + pad, ch + reach));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0 || w > maxPx || h > maxPx) return out;
  out[0] = 1;
  out[1] = x0;
  out[2] = y0;
  out[3] = x1;
  out[4] = y1;
  out[5] = w;
  out[6] = h;
  return out;
}
