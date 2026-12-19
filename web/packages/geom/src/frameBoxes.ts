// The box each part of a set of 3D points fills in a frame (Align and Distribute 3D's items3d): every point is projected
// onto the frame's three axes, after taking away its origin, and the least and the greatest of each axis are kept.
// Pure, so frameBoxes.check.ts covers it. A part is a flat list of x, y, z (a whole number of points: a trailing
// partial point is left out), and parts with the same key are one object: the boxes come back in the order their
// first point is met, with a key's box made at that point, as a Map would keep them.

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
  return frameBoxesTs(frame, parts);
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
