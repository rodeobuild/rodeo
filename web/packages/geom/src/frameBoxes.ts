// The box each part of a set of 3D points fills in a frame (Align and Distribute 3D's items3d): every point is projected
// onto the frame's three axes, after taking away its origin, and the least and the greatest of each axis are kept.
// Pure, so frameBoxesWasm.check.ts covers it. A part is a flat list of x, y, z (a whole number of points: a trailing
// partial point is left out), and parts with the same key are one object: the boxes come back in the order their
// first point is met, with a key's box made at that point, as a Map would keep them.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A point list as flat x, y, z numbers, of one key (an object's number, from the caller's table). */
export interface FramePart {
  readonly key: number;
  readonly points: ArrayLike<number>;
}

/** A part's box in the frame: the least and the greatest projected coordinate on each of the three axes. */
export interface FrameBox {
  readonly key: number;
  readonly lo: number[];
  readonly hi: number[];
}

/** A frame: its origin and its three axes, each a vector (unit and square for the working plane's frame). */
export interface Frame3 {
  readonly origin: readonly [number, number, number];
  readonly axes: readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]];
}

/**
 * The boxes of `parts` in `frame`, one per key that has a point. One call to the module for the whole set (rust/src/frame_boxes.rs,
 * op 3001), else the TypeScript body.
 */
export function frameBoxes(frame: Frame3, parts: readonly FramePart[]): FrameBox[] {
  // the parts as the module takes them: the frame's twelve numbers, each part's key and point count, and every
  // part's points (floor(length / 3) of them, x, y, z) one after another
  const keys = new Float64Array(parts.length * 2);
  let total = 0;
  parts.forEach((p, i) => {
    const n = Math.floor(p.points.length / 3);
    keys[2 * i] = p.key;
    keys[2 * i + 1] = n;
    total += n;
  });
  const pts = new Float64Array(total * 3);
  let at = 0;
  for (const p of parts) {
    const n = Math.floor(p.points.length / 3) * 3;
    pts.set(ArrayBuffer.isView(p.points) ? (p.points as unknown as Float64Array).subarray(0, n) : Array.prototype.slice.call(p.points, 0, n), at);
    at += n;
  }
  const f = [frame.origin[0], frame.origin[1], frame.origin[2], ...frame.axes[0], ...frame.axes[1], ...frame.axes[2]];
  const out = wasm.call(3001, [Float64Array.from(f), keys, pts]);
  if (out === NO_WASM) return frameBoxesTs(frame, parts);
  const flat = out as Float64Array;
  const boxes: FrameBox[] = [];
  for (let i = 0; i < flat.length; i += 7) {
    boxes.push({ key: flat[i], lo: [flat[i + 1], flat[i + 2], flat[i + 3]], hi: [flat[i + 4], flat[i + 5], flat[i + 6]] });
  }
  return boxes;
}

/** frameBoxes' TypeScript body. */
export function frameBoxesTs(frame: Frame3, parts: readonly FramePart[]): FrameBox[] {
  const o = frame.origin;
  const ax = frame.axes;
  const boxes = new Map<number, { lo: number[]; hi: number[] }>();
  for (const part of parts) {
    const pts = part.points;
    for (let i = 0; i + 2 < pts.length; i += 3) {
      const d = [pts[i] - o[0], pts[i + 1] - o[1], pts[i + 2] - o[2]];
      let box = boxes.get(part.key);
      if (!box) boxes.set(part.key, (box = { lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] }));
      for (let k = 0; k < 3; k++) {
        const v = d[0] * ax[k][0] + d[1] * ax[k][1] + d[2] * ax[k][2];
        if (v < box.lo[k]) box.lo[k] = v;
        if (v > box.hi[k]) box.hi[k] = v;
      }
    }
  }
  return [...boxes].map(([key, box]) => ({ key, lo: box.lo, hi: box.hi }));
}
