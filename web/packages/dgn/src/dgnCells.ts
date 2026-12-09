// MicroStation V7 shared cells: a shared cell definition (type 34) holds a cell's elements once, and each
// shared cell instance (type 35) names its definition and places it. The ISFF text does not give the
// layouts ("accessed with MDL built-in functions"), so these are read from the bytes of samp7.dgn
// (Apache-2.0, DGNLib's MicroStation V8 samples): every one of its 485 instances has a placed range
// block equal to its definition's elements placed by the instance's matrix and origin, within 1.5 UOR
// (dgnCells.check.ts). The layouts, in bytes from the element's start:
//
//   definition (34): the element is 180 bytes (88 words); its elements follow it, as a cell's do, and
//     the chain ends 38 + 2 × totlength bytes into the element (totlength at 36, the same count a cell
//     header carries). Name: ASCII, up to six characters, at 164. Range of its elements at 4 to 27 (six
//     VAX integers biased by 2^31, as every element's). Range again at 52 (low) and 64 (high), plain
//     little-endian integers. Matrix at 76 (identity), origin at 148 (zero).
//   instance (35): one element of 180 bytes. Name at 164, the same six characters as the definition.
//     Placed range at 4 to 27 (biased VAX integers, in UORs of the file). Levels at 44 (the definition's
//     four level words). The definition's own range at 52 and 64, little-endian. Matrix at 76: nine VAX
//     D-floats, row by row, that map a definition point to its parent's frame (a scale, a turn, a mirror).
//     Origin at 148, 152 and 156: three little-endian integers in UORs.
//
// A 2D file keeps the origin at 148 and 152 and a 2 by 2 matrix (a, b, c, d) at 76, 84, 92 and 100, and its
// placed range block has the same layout as a 3D file's with z left at its unset values (low x, low y at 4
// and 8, high x and high y at 16 and 20). Checked on one V7 file with no recorded public source: its 70
// instances' placed ranges agree with their definitions' elements within 1 UOR on the low corner and 0.6 on
// the high one, not on the public corpus (see dgn.md).

import { byte, u16, vax32, vaxDouble, type Element } from "./dgnViews.ts";

/** The element type of a shared cell definition, and of an instance. */
export const SHARED_DEFINITION = 34;
export const SHARED_INSTANCE = 35;

/** The name a definition or an instance carries: ASCII from byte 164, NUL-padded, up to six characters. */
export function sharedName(b: Uint8Array, el: Element): string {
  let name = "";
  for (let i = 164; i < 170; i++) {
    const c = b[el.at + i];
    if (c === 0 || c === undefined) break;
    name += c >= 32 && c < 127 ? String.fromCharCode(c) : "?";
  }
  return name.trimEnd();
}

/** The byte just past a definition's elements: its total length in words counts from byte 38, as a cell's does. */
export function sharedDefinitionEnd(b: Uint8Array, el: Element): number {
  return el.at + 38 + 2 * u16(b, el.at + 36);
}

/** An instance's placement in its definition's frame: a row-major matrix (nine entries in 2D or 3D) and an origin, UORs. */
export interface SharedPlacement {
  readonly name: string;
  /** the matrix, row by row: a 2D instance has its plane's 2 by 2 in the first two rows and columns */
  readonly m: readonly number[];
  /** the origin in UORs */
  readonly o: readonly number[];
}

/** Reads an instance's name, matrix and origin. */
export function sharedPlacement(b: Uint8Array, el: Element, dimension: 2 | 3): SharedPlacement {
  const name = sharedName(b, el);
  // the origin's three little-endian words, read from b itself: a word past b's end reads as zero bytes, as the other
  // missing data of a short element does (the DataView this replaced read the whole buffer and threw past its end)
  const origin = [0, 1, 2].map((i) => {
    const o = el.at + 148 + 4 * i;
    return (byte(b, o) | (byte(b, o + 1) << 8) | (byte(b, o + 2) << 16) | (byte(b, o + 3) << 24)) | 0;
  });
  if (dimension === 3) {
    const m = Array.from({ length: 9 }, (_, i) => vaxDouble(b, el.at + 76 + 8 * i));
    return { name, m, o: origin };
  }
  const a = vaxDouble(b, el.at + 76);
  const bb = vaxDouble(b, el.at + 84);
  const c = vaxDouble(b, el.at + 92);
  const d = vaxDouble(b, el.at + 100);
  return { name, m: [a, bb, 0, c, d, 0, 0, 0, 1], o: [origin[0], origin[1], 0] };
}

/**
 * The points of a definition's element in its own frame, in UORs, for the placed-range check: lines,
 * line strings, shapes, point strings and B-spline poles give their points, and an arc or an ellipse is
 * sampled at 72 steps a turn (its planar turn only; a tilted one returns null). Anything else (text,
 * a complex header) returns null, so the check says so.
 */
export function sharedGeometry(b: Uint8Array, el: Element, dimension: 2 | 3): number[][] | null {
  const size = dimension * 4;
  if (el.type === 3) {
    return [0, 1].map((i) => readPoint(b, el.at + 36 + i * size, dimension));
  }
  if ([4, 6, 11, 21, 22].includes(el.type)) {
    const count = u16(b, el.at + 36);
    const out: number[][] = [];
    for (let i = 0; i < count; i++) {
      const o = el.at + 38 + i * size;
      if (o + size > el.end) break;
      out.push(readPoint(b, o, dimension));
    }
    return out;
  }
  if (el.type === 15 || el.type === 16) {
    return curvePoints(b, el, dimension);
  }
  return null;
}

/** An ellipse (15) or an arc (16) sampled at 72 steps a turn. A tilted 3D one is carried through its quaternion. */
function curvePoints(b: Uint8Array, el: Element, dimension: 2 | 3): number[][] | null {
  const isArc = el.type === 16;
  let start = 0;
  let sweep = 360;
  if (isArc) {
    start = vax32(b, el.at + 36) / 360000;
    const negative = (b[el.at + 41] & 0x80) !== 0;
    const mag = (b[el.at + 40] << 16) | ((b[el.at + 41] & 0x7f) << 24) | b[el.at + 42] | (b[el.at + 43] << 8);
    const raw = negative ? -mag : mag;
    sweep = raw === 0 ? 360 : raw / 360000;
  }
  const primary = vaxDouble(b, el.at + (isArc ? 44 : 36));
  const secondary = vaxDouble(b, el.at + (isArc ? 52 : 44));
  let planar = 0;
  let tilt: number[] | null = null;
  let cx: number, cy: number, cz: number;
  if (dimension === 2) {
    planar = vax32(b, el.at + (isArc ? 60 : 52)) / 360000;
    cx = vaxDouble(b, el.at + (isArc ? 64 : 56));
    cy = vaxDouble(b, el.at + (isArc ? 72 : 64));
    cz = 0;
  } else {
    const q = quaternion(b, el.at + (isArc ? 60 : 52));
    const turn = planarTurn(q);
    if (turn === null) tilt = quaternionMatrix(q);
    else planar = turn;
    const at = el.at + (isArc ? 76 : 68);
    cx = vaxDouble(b, at);
    cy = vaxDouble(b, at + 8);
    cz = vaxDouble(b, at + 16);
  }
  const rot = (planar * Math.PI) / 180;
  const steps = Math.max(8, Math.ceil((Math.abs(sweep) / 360) * 72));
  const out: number[][] = [];
  for (let s = 0; s <= steps; s++) {
    const t = ((start + (sweep * s) / steps) * Math.PI) / 180;
    const ex = primary * Math.cos(t);
    const ey = secondary * Math.sin(t);
    if (tilt) {
      out.push([cx + tilt[0] * ex + tilt[1] * ey, cy + tilt[3] * ex + tilt[4] * ey, cz + tilt[6] * ex + tilt[7] * ey]);
    } else {
      out.push([cx + ex * Math.cos(rot) - ey * Math.sin(rot), cy + ex * Math.sin(rot) + ey * Math.cos(rot), cz]);
    }
  }
  if (!isArc) out.pop();
  return out;
}

/** A stored quaternion (w, x, y, z), each a VAX integer over 2^31, normalised. */
function quaternion(b: Uint8Array, o: number): number[] {
  const q = [0, 1, 2, 3].map((i) => vax32(b, o + 4 * i) / 2147483648);
  const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return q.map((v) => v / n);
}

/** The matrix a quaternion makes, row by row: the transpose of its rotation (see dgn.ts quatMatrix). */
function quaternionMatrix(q: number[]): number[] {
  const [w, x, y, z] = q;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y),
    2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x),
    2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y),
  ];
}

/** The counter-clockwise turn in degrees when a quaternion only turns about z, else null (as dgn.ts planarTurn). */
function planarTurn(q: number[]): number | null {
  if (Math.abs(q[1]) > 1e-6 || Math.abs(q[2]) > 1e-6) return null;
  const degrees = (-2 * Math.atan2(q[3], q[0]) * 180) / Math.PI;
  return ((degrees % 360) + 360) % 360;
}

function readPoint(b: Uint8Array, o: number, dimension: 2 | 3): number[] {
  return [vax32(b, o), vax32(b, o + 4), dimension === 3 ? vax32(b, o + 8) : 0];
}
