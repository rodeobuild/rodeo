// Extrude along a path: the frames a path's runs are set out by (pathFrames), the square of each corner (mitreOf) and the
// faces of a profile swept along it (sweepFaces), moved out of edit.ts. The frames (op 870) and the faces (op 872) run in
// vwx/rust/src/edit_sweep.rs; mitreOf stays TypeScript (a few sums, asked once per point). The vector helpers are shared
// with edit.ts.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export const sub3 = (a: number[], b: number[]): number[] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot3 = (a: number[], b: number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross3 = (a: number[], b: number[]): number[] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit3 = (a: number[]): number[] => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};
/** `v` turned about unit `axis` by the angle whose cosine and sine are c and s (Rodrigues). */
export const turn3 = (v: number[], axis: number[], c: number, s: number): number[] => {
  const k = cross3(axis, v);
  const d = dot3(axis, v) * (1 - c);
  return [0, 1, 2].map((i) => v[i] * c + k[i] * s + axis[i] * d);
};

/** One run of a path: its direction, and the right and up a profile or coil square to it is set out by. */
export interface PathFrames {
  /** how many runs: the points', less one unless the path closes */
  segs: number;
  dirs: number[][];
  frames: { right: number[]; up: number[] }[];
  /** how far along the path each point lies */
  lengths: number[];
  total: number;
}

/**
 * Each run of `path`, looking along it: its right, level (square to the run and the z axis; the
 * run before's when it is upright), and its up. With `lockPlane` every run is set out so; otherwise
 * the first is, and each after it is carried round the bend from the one before, so it may twist.
 */
export function pathFramesTs(path: number[][], closed: boolean, lockPlane: boolean): PathFrames {
  const m = path.length;
  const segs = closed ? m : m - 1;
  const dirs = Array.from({ length: segs }, (_, j) => unit3(sub3(path[(j + 1) % m], path[j])));
  const frames: { right: number[]; up: number[] }[] = [];
  for (let j = 0; j < segs; j++) {
    const t = dirs[j];
    if (lockPlane || j === 0) {
      const flat = cross3(t, [0, 0, 1]);
      const right = Math.hypot(...flat) > 1e-9 ? unit3(flat) : (frames[j - 1]?.right ?? [1, 0, 0]);
      frames.push({ right, up: cross3(right, t) });
      continue;
    }
    // carried round the bend from the segment before
    const prev = frames[j - 1];
    const axis = cross3(dirs[j - 1], t);
    const s = Math.hypot(...axis);
    const c = dot3(dirs[j - 1], t);
    frames.push(s > 1e-12 ? { right: turn3(prev.right, unit3(axis), c, s), up: turn3(prev.up, unit3(axis), c, s) } : prev);
  }
  const lengths = [0];
  for (let i = 1; i < m; i++) lengths.push(lengths[i - 1] + Math.hypot(...sub3(path[i], path[i - 1])));
  const total = lengths[m - 1] + (closed ? Math.hypot(...sub3(path[0], path[m - 1])) : 0);
  return { segs, dirs, frames, lengths, total };
}

/** The normal of the plane that mitres point `i` of a path with runs `dirs`: square to it at an open path's ends. */
export function mitreOf(dirs: number[][], closed: boolean, i: number): number[] {
  const segs = dirs.length;
  const inn = closed ? (i + segs - 1) % segs : Math.max(0, i - 1);
  const out = closed ? i % segs : Math.min(segs - 1, i);
  return unit3([dirs[inn][0] + dirs[out][0], dirs[inn][1] + dirs[out][1], dirs[inn][2] + dirs[out][2]]);
}

/**
 * The faces of `ring` (a counter-clockwise profile, flat xy) swept along `path`: centred on the
 * path, seen looking along it from its start with the profile's x to the right and its y up, cut
 * square at an open path's ends and mitred at each corner, `scale` times as large at the end as
 * at the start (linearly along its length). With `lockPlane` its y stays in the upright plane
 * through the path; otherwise it is carried round each bend, so it may twist. A message when the
 * path folds back on itself.
 */
export function sweepFacesTs(ring: number[], path: number[][], closed: boolean, scale: number, lockPlane: boolean): number[][] | string {
  // no points, or one point of an open path, has no run to sweep along (it threw on starts[0] and on the empty frame list)
  if (path.length === 0 || (!closed && path.length < 2)) return "a path needs at least two points to sweep along";
  const m = path.length;
  const { segs, dirs, frames, lengths, total } = pathFrames(path, closed, lockPlane);
  const n = ring.length / 2;
  // the profile's centre: the middle of its box
  const xs = ring.filter((_, i) => i % 2 === 0);
  const ys = ring.filter((_, i) => i % 2 === 1);
  const [cx, cy] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  // vertex i's ring, cut by its mitre plane (square to an open path's ends), in segment j's frame
  const ringAt = (i: number, j: number): number[][] | null => {
    const plane = mitreOf(dirs, closed, i);
    const { right, up } = frames[j];
    const lean = dot3(dirs[j], plane);
    if (!(lean > 0.05)) return null;
    const f = 1 + (scale - 1) * (lengths[i] / total);
    return Array.from({ length: n }, (_, k) => {
      const [u, v] = [(ring[2 * k] - cx) * f, (ring[2 * k + 1] - cy) * f];
      const w = [0, 1, 2].map((q) => u * right[q] + v * up[q]);
      const t = -dot3(w, plane) / lean;
      return [0, 1, 2].map((q) => path[i][q] + w[q] + t * dirs[j][q]);
    });
  };
  const faces: number[][] = [];
  const starts: number[][][] = [];
  const ends: number[][][] = [];
  for (let j = 0; j < segs; j++) {
    const [a, b] = [ringAt(j, j), ringAt((j + 1) % m, j)];
    if (!a || !b) return "the path turns back on itself too sharply to sweep along";
    starts.push(a);
    ends.push(b);
    // each segment keeps its frame along it, so its sides are flat
    for (let k = 0; k < n; k++) faces.push([a[k], b[k], b[(k + 1) % n], a[(k + 1) % n]].flat());
  }
  // where the frames either side of a corner differ (the profile kept upright on a slope, or carried
  // round a closed path back to its start), a band in the mitre plane joins the two rings
  for (let j = closed ? 0 : 1; j < segs; j++) {
    const [a, b] = [ends[(j + segs - 1) % segs], starts[j]];
    if (a.every((p, k) => Math.hypot(...sub3(p, b[k])) <= 1e-6)) continue;
    // in triangles: the rings turned against each other can make a quad cross itself
    for (let k = 0; k < n; k++) faces.push([a[k], b[k], b[(k + 1) % n]].flat(), [a[k], b[(k + 1) % n], a[(k + 1) % n]].flat());
  }
  // an open path's ends: the profile's own winding faces back along the path
  if (!closed) faces.push(starts[0].flat(), [...ends[segs - 1]].reverse().flat());
  // wound to face outward: a negative volume turns every face round
  let volume = 0;
  for (const f of faces) {
    for (let i = 3; i + 5 < f.length; i += 3) {
      const [a, b, c] = [f.slice(0, 3), f.slice(i, i + 3), f.slice(i + 3, i + 6)];
      volume += dot3(a, cross3(b, c));
    }
  }
  if (volume < 0) {
    return faces.map((f) => {
      const out: number[] = [];
      for (let i = f.length - 3; i >= 0; i -= 3) out.push(f[i], f[i + 1], f[i + 2]);
      return out;
    });
  }
  return faces;
}

/** pathFrames: the frames of a path, one call (op 870); pathFramesTs when the module is not in use. */
export function pathFrames(path: number[][], closed: boolean, lockPlane: boolean): PathFrames {
  // an empty path's segs is -1 in TypeScript (m - 1) and the module's is 0: no path has no points, so it stays TypeScript
  if (path.length === 0) return pathFramesTs(path, closed, lockPlane);
  const out = wasm.call(870, [path, closed, lockPlane]);
  return out === NO_WASM ? pathFramesTs(path, closed, lockPlane) : (out as PathFrames);
}

/**
 * The faces of `ring` swept along `path` (sweepFacesTs), one call (op 872): the faces, or the message they give a path that
 * folds back on itself; sweepFacesTs when the module is not in use.
 */
export function sweepFaces(ring: number[], path: number[][], closed: boolean, scale: number, lockPlane: boolean): number[][] | string {
  const out = wasm.call(872, [ring, path, closed, scale, lockPlane]);
  return out === NO_WASM ? sweepFacesTs(ring, path, closed, scale, lockPlane) : (out as number[][] | string);
}
