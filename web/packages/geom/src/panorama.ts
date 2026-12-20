// The panorama's unroll: a 360° picture twice as wide as it is high, filled from six square sides round the eye (the
// cube, FACES in the editor's panorama.ts: +x, -x, +y, -y, up, down). Each output pixel is the side it looks through,
// sampled bilinearly between its four nearest pixels and rounded as a Uint8ClampedArray stores it. Rows are done in
// slices (exportPanorama's progress), so the function takes a range of rows and gives back just those rows' RGBA bytes.
//
// One call to the module per slice (rust/src/panorama.rs, module 20, op 2001). The faces cross as one Uint8Array of the
// six sides' RGBA bytes in FACES' order, each `size` × `size` pixels.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

type Vec3 = readonly [number, number, number];

/** The six sides: where each looks and its picture's up and right (world, z up). Same order as the editor's FACES. */
const SIDES: readonly { dir: Vec3; up: Vec3; right: Vec3 }[] = [
  { dir: [1, 0, 0], up: [0, 0, 1], right: [0, -1, 0] },
  { dir: [-1, 0, 0], up: [0, 0, 1], right: [0, 1, 0] },
  { dir: [0, 1, 0], up: [0, 0, 1], right: [1, 0, 0] },
  { dir: [0, -1, 0], up: [0, 0, 1], right: [-1, 0, 0] },
  { dir: [0, 0, 1], up: [0, -1, 0], right: [1, 0, 0] },
  { dir: [0, 0, -1], up: [0, 1, 0], right: [1, 0, 0] },
];

/**
 * Rows `from` to `to` (exclusive) of a panorama `width` × `height`, as RGBA bytes (`(to - from) × width × 4`): across, the
 * way round from behind on the left to behind on the right with `heading` (radians from +x, world z up) in the middle;
 * down, from straight up to straight down. `faces` is the six sides' bytes (`6 × size × size × 4`, FACES' order).
 */
export function unrollRows(faces: Uint8Array, size: number, width: number, height: number, heading: number, from: number, to: number): Uint8Array {
  const out = wasm.call(2001, [faces, size, width, height, heading, from, to]);
  return out !== NO_WASM ? (out as Uint8Array) : unrollRowsTs(faces, size, width, height, heading, from, to);
}

export function unrollRowsTs(faces: Uint8Array, size: number, width: number, height: number, heading: number, from: number, to: number): Uint8Array {
  const w = width;
  const h = height;
  const o = new Uint8Array((to - from) * w * 4);
  for (let y = from; y < to; y++) {
    const lat = (0.5 - (y + 0.5) / h) * Math.PI;
    const cl = Math.cos(lat);
    const dz = Math.sin(lat);
    for (let x = 0; x < w; x++) {
      // turning right is clockwise seen from above
      const t = heading - ((x + 0.5) / w - 0.5) * 2 * Math.PI;
      const d: Vec3 = [cl * Math.cos(t), cl * Math.sin(t), dz];
      const ax = Math.abs(d[0]);
      const ay = Math.abs(d[1]);
      const az = Math.abs(d[2]);
      const i = ax >= ay && ax >= az ? (d[0] > 0 ? 0 : 1) : ay >= az ? (d[1] > 0 ? 2 : 3) : d[2] > 0 ? 4 : 5;
      const f = SIDES[i];
      const along = dot(d, f.dir);
      const px = ((dot(d, f.right) / along + 1) / 2) * size - 0.5;
      const py = ((1 - dot(d, f.up) / along) / 2) * size - 0.5;
      sampleTs(faces, i * size * size * 4, size, px, py, o, ((y - from) * w + x) * 4);
    }
  }
  return o;
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** The colour at (px, py) of the side at byte `base` of `s`, between its four nearest pixels, into `o` at `at`. */
function sampleTs(s: Uint8Array, base: number, size: number, px: number, py: number, o: Uint8Array, at: number): void {
  const x = Math.min(size - 1, Math.max(0, px));
  const y = Math.min(size - 1, Math.max(0, py));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(size - 1, x0 + 1);
  const y1 = Math.min(size - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  const a = base + (y0 * size + x0) * 4;
  const b = base + (y0 * size + x1) * 4;
  const c = base + (y1 * size + x0) * 4;
  const e = base + (y1 * size + x1) * 4;
  for (let k = 0; k < 3; k++) {
    const top = s[a + k] + (s[b + k] - s[a + k]) * fx;
    const bottom = s[c + k] + (s[e + k] - s[c + k]) * fx;
    o[at + k] = clampRound(top + (bottom - top) * fy);
  }
  o[at + 3] = 255;
}

/** A number stored in a Uint8ClampedArray: NaN and below 0 as 0, above 255 as 255, halves to the even whole number. */
function clampRound(v: number): number {
  if (!(v > 0)) return 0;
  if (v >= 255) return 255;
  const f = Math.floor(v);
  const d = v - f;
  if (d < 0.5) return f;
  if (d > 0.5) return f + 1;
  return f % 2 === 0 ? f : f + 1;
}
