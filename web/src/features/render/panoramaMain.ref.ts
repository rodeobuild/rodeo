// FROZEN COPY of main's panorama.ts pure maths (201019c39), for panoramaMain.check.ts only: never imported by the app.
// panorama.ts itself loads the app's CSS and dialogs, which Node cannot read, so only its pure parts are kept here: the
// cube's sides, unroll and sample as they were before the port. Do not edit.

import type { Vec3 } from "@rodeo.build/vwx";

export interface Face {
  readonly dir: Vec3;
  readonly up: Vec3;
  readonly right: Vec3;
}

/**
 * The cube's sides. Straight up and down are as a camera kept upright (three's lookAt, up the z axis)
 * aims there a hair towards +y: +x to the picture's right, so the render engines' cameras match them.
 */
export const FACES: readonly Face[] = [
  { dir: [1, 0, 0], up: [0, 0, 1], right: [0, -1, 0] },
  { dir: [-1, 0, 0], up: [0, 0, 1], right: [0, 1, 0] },
  { dir: [0, 1, 0], up: [0, 0, 1], right: [1, 0, 0] },
  { dir: [0, -1, 0], up: [0, 0, 1], right: [-1, 0, 0] },
  { dir: [0, 0, 1], up: [0, -1, 0], right: [1, 0, 0] },
  { dir: [0, 0, -1], up: [0, 1, 0], right: [1, 0, 0] },
];

/**
 * Fills rows `from` to `to` of `out` (an equirectangular picture, twice as wide as high) from the
 * cube's sides (`faces`, in FACES' order, `size` px square): across, the way round from behind on
 * the left to behind on the right with `heading` (radians from +x, world z up) in the middle;
 * down, from straight up to straight down. Each pixel is the side it looks through, sampled between
 * its four nearest pixels.
 */
export function unroll(faces: readonly ImageData[], size: number, out: ImageData, heading: number, from = 0, to = out.height): void {
  const w = out.width;
  const h = out.height;
  const o = out.data;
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
      const f = FACES[i];
      const along = dot(d, f.dir);
      const px = ((dot(d, f.right) / along + 1) / 2) * size - 0.5;
      const py = ((1 - dot(d, f.up) / along) / 2) * size - 0.5;
      sample(faces[i], size, px, py, o, (y * w + x) * 4);
    }
  }
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** The colour at (`px`, `py`) of a `size` px square picture, between its four nearest pixels, into `o` at `at`. */
function sample(img: ImageData, size: number, px: number, py: number, o: Uint8ClampedArray, at: number): void {
  const x = Math.min(size - 1, Math.max(0, px));
  const y = Math.min(size - 1, Math.max(0, py));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(size - 1, x0 + 1);
  const y1 = Math.min(size - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  const s = img.data;
  const a = (y0 * size + x0) * 4;
  const b = (y0 * size + x1) * 4;
  const c = (y1 * size + x0) * 4;
  const e = (y1 * size + x1) * 4;
  for (let k = 0; k < 3; k++) {
    const top = s[a + k] + (s[b + k] - s[a + k]) * fx;
    const bottom = s[c + k] + (s[e + k] - s[c + k]) * fx;
    o[at + k] = top + (bottom - top) * fy;
  }
  o[at + 3] = 255;
}

