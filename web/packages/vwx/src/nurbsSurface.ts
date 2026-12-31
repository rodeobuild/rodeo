// A NURBS surface's record (type 113): its points, the boxes it keeps of itself, and the parts that go with it when it
// moves (FORMAT.md §3D). It is its control points and knots, in the coordinates of what holds it, and Vectorworks keeps
// beside it, as children:
//   111  the curves it is trimmed by, on the surface: x and y are its u and v, so they stay as they are when it moves
//   114  its body, in the same coordinates as its points: the edges, and the Parasolid part its faces come from (xtMove.ts).
//        It holds the meshes Vectorworks saved of those faces (isSavedMesh), which go when it moves: Vectorworks draws them
//        where they were, and makes them again from the part when there are none (seen in Vectorworks 2026)
//    76  a dictionary "bcns" with its 3D box
// The Rust is rust/src/nurbs_surface.rs (vwxNurbsSurface.check.ts).

import { bodySections } from "./bodyWire.ts";
import { f64, setF64, u16, u32 } from "./bytes.ts";
import { moveXt, onlyShifts, type Map3, type XtRefusal } from "./xtMove.ts";

export type { Map3, XtRefusal } from "./xtMove.ts";

export const NURBS_SURFACE = 113;
const BODY = 114;
const AUX = 76;
const TRIM = 111;
const COUNTS = 0x98;
const POINTS = 0xb0;
const POINT_SIZE = 32;
/** the plan box: top, left, bottom, right */
const PLAN_BOX = 0x68;
/** a dictionary's kind, its count of keys and the first key's place, counted from where its keys start */
const DICT_KIND = 0x56;
const DICT_COUNT = 0x5a;
const DICT_KEYS = 0x60;
/** a body's sections: its points, and its Parasolid part */
const BODY_POINTS = 0;
const BODY_XT = 19;

/** A 3D box: x, y, z of its low corner, then of its high one. */
export type Box3 = number[];

/** True for a dictionary ("TDCT") a body holds a mesh of its faces in: a body of its own, with section 17 alone. */
export function isSavedMesh(type: number, d: Uint8Array): boolean {
  return type === AUX && d.length >= 0x54 && String.fromCharCode(...d.subarray(0x50, 0x54)) === "TDCT";
}

/** Where a surface's control points (x w, y w, z w, w) are and how many; null when its record isn't as long as its counts say. */
export function surfacePoints(d: Uint8Array): { at: number; n: number } | null {
  if (d.length < POINTS) return null;
  const [nu, nv, ku, kv] = [0, 4, 8, 12].map((k) => u32(d, COUNTS + k));
  const n = nu! * nv!;
  return n > 0 && POINTS + POINT_SIZE * n + 8 * (ku! + kv!) <= d.length ? { at: POINTS, n } : null;
}

/** Carries a surface's control points through m, as they are held (times their weights). False, d untouched, when they don't read. */
export function moveSurfacePoints(d: Uint8Array, m: Map3): boolean {
  const pts = surfacePoints(d);
  if (!pts) return false;
  for (let i = 0; i < pts.n; i++) {
    const at = pts.at + POINT_SIZE * i;
    const [x, y, z, w] = [f64(d, at), f64(d, at + 8), f64(d, at + 16), f64(d, at + 24)];
    for (let k = 0; k < 3; k++) setF64(d, at + 8 * k, m[3 * k]! * x + m[3 * k + 1]! * y + m[3 * k + 2]! * z + m[9 + k]! * w);
  }
  return true;
}

/** The box round (x, y, z) triples, or null with none, or one that isn't a number. */
function boxRound(count: number, value: (i: number, k: number) => number): Box3 | null {
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) {
      const v = value(i, k);
      if (!Number.isFinite(v)) return null;
      if (v < box[k]!) box[k] = v;
      if (v > box[3 + k]!) box[3 + k] = v;
    }
  }
  return count > 0 ? box : null;
}

/** The box of a surface's control points, or null when they don't read. */
export function surfaceBox(d: Uint8Array): Box3 | null {
  const pts = surfacePoints(d);
  return pts && boxRound(pts.n, (i, k) => f64(d, pts.at + POINT_SIZE * i + 8 * k) / f64(d, pts.at + POINT_SIZE * i + 24));
}

/** The box of the points a body's edges run through, or null when it has none. */
export function bodyBox(d: Uint8Array): Box3 | null {
  const at = bodySections(d)?.get(BODY_POINTS);
  return at ? boxRound(Math.floor((at[1] - at[0]) / 24), (i, k) => f64(d, at[0] + 24 * i + 8 * k)) : null;
}

/** Where the 3D box in a "bcns" dictionary is, or -1 when the record isn't one that holds it. */
export function boxAt(d: Uint8Array): number {
  if (d.length < DICT_KEYS + 6 || String.fromCharCode(...d.subarray(0x50, 0x54)) !== "TDMD" || String.fromCharCode(...d.subarray(DICT_KIND, DICT_KIND + 4)) !== "sncb") return -1;
  // its one key, 1: six numbers (type 6)
  if (u16(d, DICT_COUNT) !== 1 || u16(d, DICT_KEYS) !== 1) return -1;
  const at = DICT_KEYS + u32(d, DICT_KEYS + 2);
  return at + 54 <= d.length && u16(d, at) === 6 && u32(d, at + 2) === 6 ? at + 6 : -1;
}

/**
 * Carries a surface's body through m: the points of its edges, and its Parasolid part. Null when it has gone, else why it
 * can't, d untouched.
 */
export function moveSurfaceBody(d: Uint8Array, m: Map3): XtRefusal | null {
  const secs = bodySections(d);
  const xt = secs?.get(BODY_XT);
  if (xt) {
    const why = moveXt(d.subarray(xt[0], xt[1]), m);
    if (why) return why;
  }
  const at = secs?.get(BODY_POINTS);
  if (at) {
    for (let o = at[0]; o + 24 <= at[1]; o += 24) {
      const [x, y, z] = [f64(d, o), f64(d, o + 8), f64(d, o + 16)];
      for (let k = 0; k < 3; k++) setF64(d, o + 8 * k, m[3 * k]! * x + m[3 * k + 1]! * y + m[3 * k + 2]! * z + m[9 + k]!);
    }
  }
  return null;
}

/**
 * The box Vectorworks keeps of a surface: its body's where it is trimmed, else its control points'. `parts` are its
 * children, type and data.
 */
export function keptBox(d: Uint8Array, parts: readonly SurfacePart[]): Box3 | null {
  const body = parts.some((c) => c.type === TRIM) ? parts.find((c) => c.type === BODY) : undefined;
  return (body && bodyBox(body.data)) ?? surfaceBox(d);
}

/** Writes a surface's plan box from its 3D one. */
export function writePlanBox(d: Uint8Array, box: Box3): void {
  setF64(d, PLAN_BOX, box[4]!);
  setF64(d, PLAN_BOX + 8, box[0]!);
  setF64(d, PLAN_BOX + 16, box[1]!);
  setF64(d, PLAN_BOX + 24, box[3]!);
}

/** Writes the 3D box in a "bcns" dictionary; any other record stays as it is. */
export function writeKeptBox(d: Uint8Array, box: Box3): void {
  const at = boxAt(d);
  if (at >= 0) for (let k = 0; k < 6; k++) setF64(d, at + 8 * k, box[k]!);
}

/** One of a surface's children: its record's type and data. */
export interface SurfacePart {
  readonly type: number;
  readonly data: Uint8Array;
}

/** Shifts one child of a surface that moves by (dx, dy, dz): its body, or its 3D box. Why it can't, else null. */
export function shiftSurfacePart(d: Uint8Array, type: number, by: readonly [number, number, number]): XtRefusal | null {
  if (type === BODY) return moveSurfaceBody(d, [1, 0, 0, 0, 1, 0, 0, 0, 1, ...by]);
  const at = type === AUX ? boxAt(d) : -1;
  if (at >= 0) for (let k = 0; k < 6; k++) setF64(d, at + 8 * k, f64(d, at + 8 * k) + by[k % 3]!);
  return null;
}

/**
 * Takes a surface's children through m after its own record has gone (moveSurfacePoints, or shifted with its plan box):
 * its body, then the boxes. A shift keeps the boxes as they are, shifted; anything else fits them again. Why it can't,
 * else null: the caller then throws away what was changed.
 */
export function carrySurface(d: Uint8Array, parts: readonly SurfacePart[], m: Map3): XtRefusal | null {
  if (!surfacePoints(d)) return "unread";
  if (onlyShifts(m)) {
    for (const c of parts) {
      const why = shiftSurfacePart(c.data, c.type, [m[9]!, m[10]!, m[11]!]);
      if (why) return why;
    }
    return null;
  }
  for (const c of parts) {
    const why = c.type === BODY ? moveSurfaceBody(c.data, m) : null;
    if (why) return why;
  }
  const box = keptBox(d, parts);
  if (!box) return null;
  writePlanBox(d, box);
  for (const c of parts) if (c.type === AUX) writeKeptBox(c.data, box);
  return null;
}
