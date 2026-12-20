// The per-triangle and per-edge loops of the 3D model build (view3d.ts), in pure form: the picking boxes of a face group's
// runs, the flat normals for shadows, the box projection of texture coordinates, and the distance along each edge for
// Dashed lines. Plain typed arrays in and out, with no THREE, DOM or editor imports; the editor wraps the results in
// THREE's BufferAttribute. Each *Ts body is the same arithmetic step for step as the editor had it, so its values are
// the same to the bit (the routed versions in ../rust/src/model_build.rs answer the same).

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A run of a face group as the picking boxes take it: its first and one-past-last triangle, and the object it belongs to. */
export interface PickRun {
  readonly start: number;
  readonly end: number;
  readonly obj: number;
}

/** The picking boxes of a face group: per chunk its first and one-past-last triangle, object and box, and per run its whole box. */
export interface PickChunks {
  readonly start: Uint32Array;
  readonly end: Uint32Array;
  readonly obj: Uint32Array;
  /** each chunk's box: its least x, y, z, then its greatest */
  readonly box: Float32Array;
  /** each run's whole box over its chunks (least x, y, z, then greatest), six a run in run order */
  readonly whole: Float64Array;
}

/**
 * The chunk boxes of every run (in chunks of `chunk` triangles) and each run's box. `xyz` is the group's corners, nine
 * numbers a triangle; a corner past its end reads as undefined, so it never moves a box.
 */
export function pickChunksTs(xyz: ArrayLike<number>, runs: readonly PickRun[], chunk: number): PickChunks {
  let count = 0;
  for (const run of runs) count += Math.ceil((run.end - run.start) / chunk);
  const start = new Uint32Array(count);
  const end = new Uint32Array(count);
  const obj = new Uint32Array(count);
  const box = new Float32Array(count * 6);
  const whole = new Float64Array(runs.length * 6);
  let k = 0;
  runs.forEach((run, r) => {
    const w = r * 6;
    whole[w] = Infinity;
    whole[w + 1] = Infinity;
    whole[w + 2] = Infinity;
    whole[w + 3] = -Infinity;
    whole[w + 4] = -Infinity;
    whole[w + 5] = -Infinity;
    for (let t = run.start; t < run.end; t += chunk, k++) {
      const stop = Math.min(run.end, t + chunk);
      let x0 = Infinity;
      let y0 = Infinity;
      let z0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      let z1 = -Infinity;
      for (let i = t * 9; i < stop * 9; i += 3) {
        const x = xyz[i];
        const y = xyz[i + 1];
        const z = xyz[i + 2];
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        if (z < z0) z0 = z;
        if (z > z1) z1 = z;
      }
      start[k] = t;
      end[k] = stop;
      obj[k] = run.obj;
      box.set([x0, y0, z0, x1, y1, z1], k * 6);
      whole[w] = Math.min(whole[w], x0);
      whole[w + 1] = Math.min(whole[w + 1], y0);
      whole[w + 2] = Math.min(whole[w + 2], z0);
      whole[w + 3] = Math.max(whole[w + 3], x1);
      whole[w + 4] = Math.max(whole[w + 4], y1);
      whole[w + 5] = Math.max(whole[w + 5], z1);
    }
  });
  return { start, end, obj, box, whole };
}

/**
 * Flat normals for shadows, nine numbers a triangle (the same normal at its three corners), as signed bytes of 127 times
 * the unit normal. A sliver gets straight up rather than nothing.
 */
export function faceNormalsTs(positions: Float32Array): Int8Array {
  const out = new Int8Array(positions.length);
  for (let i = 0; i < positions.length; i += 9) {
    const ux = positions[i + 3] - positions[i], uy = positions[i + 4] - positions[i + 1], uz = positions[i + 5] - positions[i + 2];
    const vx = positions[i + 6] - positions[i], vy = positions[i + 7] - positions[i + 1], vz = positions[i + 8] - positions[i + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    // a sliver gets straight up rather than nothing
    const [x, y, z] = len > 0 ? [nx / len, ny / len, nz / len] : [0, 0, 1];
    for (let k = 0; k < 9; k += 3) {
      out[i + k] = Math.round(x * 127);
      out[i + k + 1] = Math.round(y * 127);
      out[i + k + 2] = Math.round(z * 127);
    }
  }
  return out;
}

/**
 * Texture coordinates by box projection: each triangle is projected along its dominant normal axis, and u/v are the
 * other two world coordinates over the image size. `tris` holds 9 floats per triangle, `out` gets 6 a triangle.
 */
export function boxUvsTs(tris: Float32Array, out: Float32Array, size: number): void {
  for (let t = 0, o = 0; t < tris.length; t += 9, o += 6) {
    const ux = tris[t + 3] - tris[t];
    const uy = tris[t + 4] - tris[t + 1];
    const uz = tris[t + 5] - tris[t + 2];
    const vx = tris[t + 6] - tris[t];
    const vy = tris[t + 7] - tris[t + 1];
    const vz = tris[t + 8] - tris[t + 2];
    const nx = Math.abs(uy * vz - uz * vy);
    const ny = Math.abs(uz * vx - ux * vz);
    const nz = Math.abs(ux * vy - uy * vx);
    let iu = 0; // dominant z: x and y
    let iv = 1;
    if (nx >= ny && nx >= nz) {
      iu = 1; // dominant x: y and z
      iv = 2;
    } else if (ny >= nz) {
      iu = 0; // dominant y: x and z
      iv = 2;
    }
    for (let k = 0; k < 3; k++) {
      out[o + 2 * k] = tris[t + 3 * k + iu] / size;
      out[o + 2 * k + 1] = tris[t + 3 * k + iv] / size;
    }
  }
}

/**
 * The distance along each line segment's run of points: `p` holds two points (six numbers) a segment, and a point that
 * starts where the one before ended carries its distance on. One value a point, the first point's distance 0.
 */
export function lineDistancesTs(p: ArrayLike<number>): Float32Array {
  const n = Math.floor(p.length / 6) * 2;
  const d = new Float32Array(p.length / 3);
  for (let v = 0; v < n; v += 2) {
    const a = v * 3;
    const joined = v > 0 && p[a] === p[a - 3] && p[a + 1] === p[a - 2] && p[a + 2] === p[a - 1];
    d[v] = joined ? d[v - 1] : 0;
    d[v + 1] = d[v] + Math.hypot(p[a + 3] - p[a], p[a + 4] - p[a + 1], p[a + 5] - p[a + 2]);
  }
  return d;
}

// The routed versions (geom.wasm, module 85, ../rust/src/model_build.rs): one call per whole job, the *Ts bodies above
// when the module is not in use, hands its input back, or the input is not the typed array it takes.

/** pickChunksTs, in the module (8501): the same five arrays, in one call for the whole group. */
export function pickChunks(xyz: ArrayLike<number>, runs: readonly PickRun[], chunk: number): PickChunks {
  if (!(xyz instanceof Float32Array)) return pickChunksTs(xyz, runs, chunk);
  const flat = new Float64Array(runs.length * 3);
  runs.forEach((r, i) => {
    flat[3 * i] = r.start;
    flat[3 * i + 1] = r.end;
    flat[3 * i + 2] = r.obj;
  });
  const out = wasm.call(8501, [xyz, flat, chunk]);
  if (out === NO_WASM) return pickChunksTs(xyz, runs, chunk);
  const [start, end, obj, box, whole] = out as [Uint32Array, Uint32Array, Uint32Array, Float32Array, Float64Array];
  return { start, end, obj, box, whole };
}

/** faceNormalsTs, in the module (8502). */
export function flatNormals(positions: Float32Array): Int8Array {
  if (!(positions instanceof Float32Array)) return faceNormalsTs(positions);
  const out = wasm.call(8502, [positions]);
  if (out === NO_WASM) return faceNormalsTs(positions);
  const b = out as Uint8Array;
  return new Int8Array(b.buffer, b.byteOffset, b.length);
}

/** boxUvsTs, in the module (8503): the answer is written into `out` as the TypeScript writes it (past its end, dropped). */
export function boxUvsInto(tris: Float32Array, out: Float32Array, size: number): void {
  if (!(tris instanceof Float32Array)) return boxUvsTs(tris, out, size);
  const res = wasm.call(8503, [tris, size]);
  if (res === NO_WASM) return boxUvsTs(tris, out, size);
  const f = res as Float32Array;
  out.set(f.subarray(0, Math.min(out.length, f.length)));
}

/** lineDistancesTs, in the module (8504). */
export function lineDistancesOf(p: ArrayLike<number>): Float32Array {
  if (!(p instanceof Float32Array)) return lineDistancesTs(p);
  const out = wasm.call(8504, [p]);
  if (out === NO_WASM) return lineDistancesTs(p);
  return out as Float32Array;
}
