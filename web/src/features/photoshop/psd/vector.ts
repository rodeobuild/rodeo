// Vector masks ('vmsk'): the subpaths of a layer's vector mask, their knots in pixels, and the
// mask's flags. Each subpath is a run of knots (a preceding control point, an anchor and a leaving
// control point), closed or open. No DOM here.

import { Reader } from "./bytes.ts";

/** One knot of a subpath: its anchor and its two control points, as [x, y] in canvas pixels. */
export interface PsdKnot {
  readonly preceding: readonly [number, number];
  readonly anchor: readonly [number, number];
  readonly leaving: readonly [number, number];
}

/**
 * One subpath of a vector mask. Its operation says how it combines with the subpaths before it (the first
 * is the base): 1 adds it (union), 2 subtracts it, 3 keeps only where it overlaps (intersection), 0 keeps
 * where exactly one of them is (exclusive or). Photoshop's path operation is stored in the record's length
 * block, as psd-tools reads it.
 */
export interface PsdSubpath {
  readonly closed: boolean;
  readonly operation: number;
  readonly knots: readonly PsdKnot[];
}

/** A layer's vector mask. */
export interface PsdVectorMask {
  /** the mask is turned off */
  readonly disabled: boolean;
  /** the mask is inverted (what is inside the shape is hidden) */
  readonly inverted: boolean;
  readonly subpaths: readonly PsdSubpath[];
}

/** An 8.24 fixed-point number, as the path records store coordinates. */
function fixed(v: number): number {
  return v / 0x01000000;
}

/**
 * A layer's 'vmsk' block: its flags and its path records (26 bytes each: a selector and 24 bytes).
 * Selectors: 0 closed length, 1 and 2 closed knots (linked, unlinked), 3 open length, 4 and 5 open
 * knots, 6 fill rule, 7 clipboard, 8 initial fill rule. Each knot stores its vertical and then its
 * horizontal value for each of its three points, as fractions of the canvas (0 to 1 across the
 * width and the height); they come out here in pixels. Unreadable data gives undefined.
 */
export function vectorMaskOf(data: Uint8Array, width: number, height: number): PsdVectorMask | undefined {
  try {
    const r = new Reader(data);
    const version = r.u32("vector mask version");
    if (version !== 3) return undefined;
    const flags = r.u32("vector mask flags");
    const subpaths: PsdSubpath[] = [];
    let closed = false;
    let operation = 1;
    // knots still to come in the current subpath, and the knots read so far
    let left = 0;
    let knots: PsdKnot[] = [];
    while (r.left() >= 26) {
      const sel = r.u16("a path record");
      if (sel === 0 || sel === 3) {
        // a subpath's length record: the number of knots that follow, its path operation, and whether it is closed
        closed = sel === 0;
        left = r.u16("a subpath length");
        operation = r.i16("a path operation");
        knots = [];
        r.skip(20, "a subpath length");
        if (left === 0) subpaths.push({ closed, operation, knots });
      } else if (sel === 1 || sel === 2 || sel === 4 || sel === 5) {
        // six 8.24 values: (vertical, horizontal) for each of the three points, as canvas fractions
        const pts: number[] = [];
        for (let i = 0; i < 6; i++) pts.push(fixed(r.i32("a knot")));
        const at = (i: number): [number, number] => [pts[i + 1] * width, pts[i] * height];
        knots.push({ preceding: at(0), anchor: at(2), leaving: at(4) });
        left--;
        if (left === 0) {
          subpaths.push({ closed, operation, knots });
          knots = [];
        }
      } else if (sel >= 6 && sel <= 8) {
        r.skip(24, "a path record");
      } else {
        return undefined;
      }
    }
    return { disabled: (flags & 4) !== 0, inverted: (flags & 1) !== 0, subpaths };
  } catch {
    return undefined;
  }
}
