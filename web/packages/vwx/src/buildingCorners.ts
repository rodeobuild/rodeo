// cornersOf (buildingWrite's way of comparing elements by their corners): each body's unique corners in the frame, sorted,
// from the corner of the element's box. Moved here from buildingWrite.ts unchanged (cornersOfTs), with the module's
// version of the same numbers (op 1094, rust/src/building_corners.rs): cornersOfBatch hands a batch of elements to the
// module when it is in use, and otherwise (or where the module hands a batch over) runs cornersOfTs on each.
//
// A whole import's own-frame corners come in a few calls, not one per element: cornersInBatches takes the elements in
// order and calls the module for a run of them at a time (CORNER_BATCH_POINTS points each), so memory stays at one run.

import { NO_WASM } from "@rodeo.build/format";
import type { Body, Placement } from "./building.ts";
import { wasm } from "./wasm.ts";

/** A frame an element is read in: its origin and turn, and whether its own x runs backwards (a flipped door). */
export type CornerFrame = Placement & { mirror: boolean };

/** One element to read: its bodies, and the frame to read them in. */
export interface CornerJob {
  bodies: readonly Body[];
  frame: CornerFrame;
}

/** The corners of one element's bodies, body by body, in the frame the box's corner gives (origin and turn). */
export interface CornerOut {
  frame: CornerFrame;
  /** each body's corners, x, y, z, unique and sorted. The module's answers are views on its buffers. */
  corners: ArrayLike<number>[];
}

/** op 1094 of vwx.wasm: cornersBatch on flat input (rust/src/building_corners.rs). */
const CORNERS_BATCH = 1094;

/** Points one module call takes at most (a run of elements past it goes in the next call): 24 MB of input at most. */
export const CORNER_BATCH_POINTS = 1 << 20;

/**
 * Each body's corners in `frame`, unrepeated and in order, from the corner of the element's box,
 * and the frame moved there: what elements alike share however their faces are cut.
 */
export function cornersOfTs(bodies: readonly Body[], frame: CornerFrame): CornerOut {
  const { at, turn, mirror } = frame;
  const [c, n, m] = [Math.cos(turn), Math.sin(turn), mirror ? -1 : 1];
  // the box's least corner, each axis by Math.min over every point (as it was, a number per axis)
  let [lo0, lo1, lo2] = [Infinity, Infinity, Infinity];
  const own: number[][] = [];
  for (const b of bodies) {
    const out: number[] = [];
    // the body's faces flat: face i is xyz[starts[i]] .. xyz[starts[i + 1]]
    for (let i = 0; i + 1 < b.starts.length; i++)
      for (let k = b.starts[i], end = b.starts[i + 1]; k + 2 < end; k += 3) {
        const dx = b.xyz[k] - at.x;
        const dy = b.xyz[k + 1] - at.y;
        const x = m * (dx * c + dy * n);
        const y = dy * c - dx * n;
        const z = b.xyz[k + 2] - at.z;
        lo0 = Math.min(lo0, x);
        lo1 = Math.min(lo1, y);
        lo2 = Math.min(lo2, z);
        out.push(x, y, z);
      }
    own.push(out);
  }
  const corners: number[][] = [];
  for (const pts of own) {
    // unique by the rounded corner (a later point with the same rounding replaces the value, the first keeps its place)
    const slot = new Map<number | string, number>();
    const vals: number[] = [];
    for (let k = 0; k < pts.length; k += 3) {
      const x = pts[k] - lo0;
      const y = pts[k + 1] - lo1;
      const z = pts[k + 2] - lo2;
      const key = roundedKey(Math.round(x), Math.round(y), Math.round(z));
      const i = slot.get(key);
      if (i === undefined) {
        slot.set(key, vals.length);
        vals.push(x, y, z);
      } else {
        vals[i] = x;
        vals[i + 1] = y;
        vals[i + 2] = z;
      }
    }
    // the sort's keys, each rounded once (the comparisons are the ones Math.round gave on every call)
    const rounded = new Float64Array(vals.length);
    for (let i = 0; i < vals.length; i++) rounded[i] = Math.round(vals[i]);
    const order: number[] = [];
    for (let i = 0; i < vals.length; i += 3) order.push(i);
    order.sort((p, q) => rounded[p] - rounded[q] || rounded[p + 1] - rounded[q + 1] || rounded[p + 2] - rounded[q + 2]);
    const flat: number[] = [];
    for (const i of order) flat.push(vals[i], vals[i + 1], vals[i + 2]);
    corners.push(flat);
  }
  // the box's corner, back in the world: the element's own x (backwards when mirrored) and y turned
  const origin = { x: at.x + m * lo0 * c - lo1 * n, y: at.y + m * lo0 * n + lo1 * c, z: at.z + lo2 };
  return { frame: { at: origin, turn, mirror }, corners };
}

/**
 * A corner's rounded position as a Map key. Whole numbers in [-RANGE, RANGE) on each axis become one number (distinct triples
 * give distinct numbers, and the number is exact below 2^53); anything else keeps the text key it always had. The two never
 * collide, and a triple always takes the same form, so the Map groups corners exactly as the text keys did.
 */
const KEY_RANGE = 65536;
function roundedKey(x: number, y: number, z: number): number | string {
  if (x >= -KEY_RANGE && x < KEY_RANGE && y >= -KEY_RANGE && y < KEY_RANGE && z >= -KEY_RANGE && z < KEY_RANGE) return ((x + KEY_RANGE) * 131072 + (y + KEY_RANGE)) * 131072 + (z + KEY_RANGE);
  return `${x},${y},${z}`;
}

/** The module's answer to a batch (op 1094), or NO_WASM when it hands the batch over; `strict` throws instead (the check). */
export function cornersOfModule(jobs: readonly CornerJob[], strict: boolean): CornerOut[] | typeof NO_WASM {
  let points = 0;
  let bodies = 0;
  for (const j of jobs)
    for (const b of j.bodies) {
      bodies++;
      for (let i = 0; i + 1 < b.starts.length; i++) points += Math.floor((b.starts[i + 1] - b.starts[i]) / 3);
    }
  const pts = new Float64Array(3 * points);
  const counts = new Uint32Array(jobs.length + bodies);
  const frames = new Float64Array(5 * jobs.length);
  let p = 0;
  let ci = 0;
  jobs.forEach((j, k) => {
    counts[ci++] = j.bodies.length;
    for (const b of j.bodies) {
      let cnt = 0;
      for (let i = 0; i + 1 < b.starts.length; i++) {
        const at = b.starts[i];
        const n = Math.floor((b.starts[i + 1] - at) / 3);
        for (let q = 0; q < 3 * n; q++) pts[p++] = b.xyz[at + q];
        cnt += n;
      }
      counts[ci++] = cnt;
    }
    const { at, turn, mirror } = j.frame;
    frames.set([at.x, at.y, at.z, turn, mirror ? 1 : 0], 5 * k);
  });
  const input = [pts, counts, frames];
  const answer = strict ? wasm.strict(CORNERS_BATCH, input) : wasm.call(CORNERS_BATCH, input);
  if (answer === NO_WASM) return NO_WASM;
  const [origins, cornerCounts, all] = answer as [Float64Array, Uint32Array, Float64Array];
  let body = 0;
  let at = 0;
  return jobs.map((j, k) => {
    const corners = j.bodies.map(() => {
      const size = 3 * cornerCounts[body++];
      const view = all.subarray(at, at + size);
      at += size;
      return view;
    });
    const { turn, mirror } = j.frame;
    return { frame: { at: { x: origins[3 * k], y: origins[3 * k + 1], z: origins[3 * k + 2] }, turn, mirror }, corners };
  });
}

/** cornersOfTs for each job, the module's batch when it is in use (one call for the batch). */
export function cornersOfBatch(jobs: readonly CornerJob[]): CornerOut[] {
  if (wasm.inUse()) {
    const out = cornersOfModule(jobs, false);
    if (out !== NO_WASM) return out;
  }
  return jobs.map((j) => cornersOfTs(j.bodies, j.frame));
}

/** The points a job's bodies hold, for cutting a list of jobs into runs of about CORNER_BATCH_POINTS. */
function pointsOf(bodies: readonly Body[]): number {
  let n = 0;
  for (const b of bodies) for (let i = 0; i + 1 < b.starts.length; i++) n += Math.floor((b.starts[i + 1] - b.starts[i]) / 3);
  return n;
}

/**
 * Each job's corners, one job at a time in order, the jobs cut into runs for the module (cornersOfBatch): a run is
 * computed when its first job is asked for, so the answers wait for their turn and memory is one run at a time.
 */
export function* cornersInBatches(jobs: readonly CornerJob[]): Generator<CornerOut> {
  let i = 0;
  while (i < jobs.length) {
    let end = i;
    let points = 0;
    while (end < jobs.length && (end === i || points < CORNER_BATCH_POINTS)) points += pointsOf(jobs[end++].bodies);
    for (const out of cornersOfBatch(jobs.slice(i, end))) yield out;
    i = end;
  }
}
