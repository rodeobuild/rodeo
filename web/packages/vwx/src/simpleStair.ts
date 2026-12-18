// The Vectorworks Simple Stair plug-in object (plug-in name "Simple Stair"), straight configuration:
// its parameters read from the object's own parameter record (type 48, format "Simple Stair", see
// params.ts), and the solid those parameters make, as Vectorworks' STEP, STL and OBJ exports have it.
//
// What drives what, from the case building.stair.simple (2023 save; the exports agree with it):
//   Config "Straight"          the run is one straight flight (other configurations are not drawn here)
//   NumTreads "16_"            the risers: 16 of them, each Flr Flr Height / 16 high (2800 / 16 = 175)
//   Flr Flr Height 2800        the floor to floor height the risers divide
//   Tread 280                  each step's run along the stair's length
//   Width 900                  the flight's width, out from the stair's line (the exports have it at -y)
//   Max Riser 180              a limit only (175 is under it); not a size
// The top riser is the upper floor itself, so the flight has one tread fewer than risers: 15 steps,
// each block k (1 to 15) standing k risers high under its tread. The solid is closed with its bottom
// on z = 0, and its faces are wound counter-clockwise seen from outside (Mesh3D's convention).
// Thickness, Nosing, the stringers, rails and finishes are not in this solid: the case's STEP
// volume is the stepped block alone (5.292e9 mm3 = 280 x 175 x 120 x 900).
//
// The object's own origin is its placement: the solid is in the object's frame, x along the run.

import { NO_WASM } from "@rodeo.build/format";
import type { RecordField } from "./types.ts";
import { wasm } from "./wasm.ts";

export interface SimpleStairParams {
  /** the flight's width (Width), mm */
  width: number;
  /** floor to floor height (Flr Flr Height), mm */
  floorHeight: number;
  /** the tread's run (Tread), mm */
  tread: number;
  /** the number of risers, the count in NumTreads less its "_" mark (16 in the sample) */
  risers: number;
  /** the riser limit (Max Riser), mm */
  maxRiser: number;
  /** the configuration (Config); only "Straight" gives a solid here */
  config: string;
}

/** The parameter names of a Simple Stair record, as the file names them. */
export const SIMPLE_STAIR = "Simple Stair";

/** Reads a Simple Stair's parameters from its record's fields; null when one is missing or not a number. */
export function simpleStairParams(fields: readonly RecordField[]): SimpleStairParams | null {
  const out = wasm.call(1401, [fields]);
  return out === NO_WASM ? simpleStairParamsTs(fields) : (out as SimpleStairParams | null);
}

export function simpleStairParamsTs(fields: readonly RecordField[]): SimpleStairParams | null {
  const get = (name: string): number | string | boolean | undefined => fields.find((f) => f.name === name)?.value;
  const num = (name: string): number | null => {
    const v = get(name);
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  };
  const width = num("Width");
  const floorHeight = num("Flr Flr Height");
  const tread = num("Tread");
  const maxRiser = num("Max Riser");
  const config = get("Config");
  // NumTreads is written as text: the riser count and a "_" mark (16 risers in the sample, "16_")
  const numTreads = get("NumTreads");
  const risers = typeof numTreads === "string" ? Number.parseInt(numTreads, 10) : Number.NaN;
  if (width === null || floorHeight === null || tread === null || maxRiser === null || typeof config !== "string") return null;
  if (!Number.isFinite(risers) || risers < 1) return null;
  return { width, floorHeight, tread, risers, maxRiser, config };
}

/**
 * The straight flight's solid: a stepped block, closed, in the object's frame. Its triangles are nine
 * floats each (three corners, counter-clockwise from outside). Null for a configuration this does not
 * draw, or for sizes that do not make a flight.
 */
export function simpleStairSolid(p: SimpleStairParams): Float32Array | null {
  const out = wasm.call(1402, [p]);
  return out === NO_WASM ? simpleStairSolidTs(p) : (out as Float32Array | null);
}

export function simpleStairSolidTs(p: SimpleStairParams): Float32Array | null {
  if (p.config !== "Straight" || p.width <= 0 || p.tread <= 0 || p.floorHeight <= 0 || p.risers < 2) return null;
  const rise = p.floorHeight / p.risers;
  const steps = p.risers - 1;
  const W = p.width;
  const tris: number[] = [];
  // a quad as two triangles, corners given counter-clockwise seen from the outside
  const quad = (a: number[], b: number[], c: number[], d: number[]): void => {
    tris.push(...a, ...b, ...c, ...a, ...c, ...d);
  };
  // y runs from -width (the far side) to 0 (the line the stair is drawn from)
  const y0 = -W;
  const y1 = 0;
  // the top of each step: step k (1-based) runs from x=(k-1)*tread to k*tread at height k*rise
  for (let k = 1; k <= steps; k++) {
    const x0 = (k - 1) * p.tread;
    const x1 = k * p.tread;
    const z = k * rise;
    quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]);
  }
  // risers: the vertical face at each step's front (k = 1 is the flight's first, at x = 0), from the step below to its own height
  for (let k = 1; k <= steps; k++) {
    const x = (k - 1) * p.tread;
    const zLo = (k - 1) * rise;
    const zHi = k * rise;
    // seen from the front (-x), counter-clockwise: normal -x
    quad([x, y0, zLo], [x, y0, zHi], [x, y1, zHi], [x, y1, zLo]);
  }
  // the top riser's face at the end of the flight, from the bottom to the last step
  const xEnd = steps * p.tread;
  quad([xEnd, y0, 0], [xEnd, y1, 0], [xEnd, y1, steps * rise], [xEnd, y0, steps * rise]);
  // sides: the stepped profile, at y = y1 (outward +y) and y = y0 (outward -y)
  const profile = (y: number, outward: number): void => {
    for (let k = 1; k <= steps; k++) {
      const x0 = (k - 1) * p.tread;
      const x1 = k * p.tread;
      const z = k * rise;
      // the profile face from the floor (z = 0) up to the step, traced so the normal points along outward
      const a = [x0, y, 0];
      const b = [x1, y, 0];
      const c = [x1, y, z];
      const d = [x0, y, z];
      if (outward > 0) quad(a, d, c, b);
      else quad(a, b, c, d);
    }
  };
  profile(y1, 1);
  profile(y0, -1);
  // the floor under the flight
  quad([0, y0, 0], [0, y1, 0], [xEnd, y1, 0], [xEnd, y0, 0]);
  return Float32Array.from(tris);
}

/** Signed volume of a solid in the form simpleStairSolid gives: positive for outward winding. */
export function solidVolume(tris: ArrayLike<number>): number {
  let v = 0;
  for (let i = 0; i + 8 < tris.length; i += 9) {
    const ax = tris[i], ay = tris[i + 1], az = tris[i + 2];
    const bx = tris[i + 3], by = tris[i + 4], bz = tris[i + 5];
    const cx = tris[i + 6], cy = tris[i + 7], cz = tris[i + 8];
    v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return v;
}
