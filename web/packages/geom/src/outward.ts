// outward: the triangles turned to face outward (vwx's csg outward, which stays there with its own wasm route).
// This is a geom copy of the same maths, so the solids' welding (solidOps) needs no csg module. Its Rust is
// rust/src/solid.rs outward (op 502); outwardTs is the TypeScript the Rust must match to the bit, copied from csg.ts.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/**
 * `tris` turned to face outward: the 3D view draws both sides, so meshes come wound either way.
 * Triangles sharing a side are made to run along it in opposite directions, and each connected
 * piece then turned round if it encloses a negative volume. Points within `weld` are one.
 */
export function outward(tris: ArrayLike<number>, weld: number): Float64Array {
  const out = wasm.call(502, [Float64Array.from(tris), weld]);
  if (out === NO_WASM) return outwardTs(tris, weld);
  return Float64Array.from(out as ArrayLike<number>);
}

/** outward in TypeScript alone: the body of vwx csg.ts's outward, without its own wasm route. */
export function outwardTs(tris: ArrayLike<number>, weld: number): Float64Array {
  const out = Float64Array.from(tris);
  const count = Math.floor(out.length / 9);
  const ids = new Map<string, number>();
  const point = (i: number): number => {
    const k = `${Math.round(out[i] / weld)},${Math.round(out[i + 1] / weld)},${Math.round(out[i + 2] / weld)}`;
    let n = ids.get(k);
    if (n === undefined) ids.set(k, (n = ids.size));
    return n;
  };
  const corners = new Int32Array(3 * count);
  for (let t = 0; t < count; t++) for (let k = 0; k < 3; k++) corners[3 * t + k] = point(9 * t + 3 * k);
  const sideKey = (a: number, b: number): string => (a < b ? `${a},${b}` : `${b},${a}`);
  const bySide = new Map<string, number[]>();
  for (let t = 0; t < count; t++) {
    for (let k = 0; k < 3; k++) {
      const key = sideKey(corners[3 * t + k], corners[3 * t + ((k + 1) % 3)]);
      const list = bySide.get(key);
      if (list) list.push(t);
      else bySide.set(key, [t]);
    }
  }
  const turned = new Uint8Array(count);
  const seen = new Uint8Array(count);
  // whether triangle t, as it now runs, goes from a to b
  const runs = (t: number, a: number, b: number): boolean => {
    const c = turned[t] ? [corners[3 * t], corners[3 * t + 2], corners[3 * t + 1]] : [corners[3 * t], corners[3 * t + 1], corners[3 * t + 2]];
    return (c[0] === a && c[1] === b) || (c[1] === a && c[2] === b) || (c[2] === a && c[0] === b);
  };
  for (let start = 0; start < count; start++) {
    if (seen[start]) continue;
    const piece: number[] = [];
    const queue = [start];
    seen[start] = 1;
    while (queue.length) {
      const t = queue.pop()!;
      piece.push(t);
      for (let k = 0; k < 3; k++) {
        const [a, b] = [corners[3 * t + k], corners[3 * t + ((k + 1) % 3)]];
        const [from, to] = runs(t, a, b) ? [a, b] : [b, a];
        for (const u of bySide.get(sideKey(a, b)) ?? []) {
          if (seen[u]) continue;
          seen[u] = 1;
          if (runs(u, from, to)) turned[u] = 1;
          queue.push(u);
        }
      }
    }
    // measured from one of its points, where the numbers are small
    let volume = 0;
    const o = 9 * start;
    for (const t of piece) {
      const i = 9 * t;
      const [j, k] = turned[t] ? [i + 6, i + 3] : [i + 3, i + 6];
      const [ax, ay, az] = [out[i] - out[o], out[i + 1] - out[o + 1], out[i + 2] - out[o + 2]];
      const [bx, by, bz] = [out[j] - out[o], out[j + 1] - out[o + 1], out[j + 2] - out[o + 2]];
      const [cx, cy, cz] = [out[k] - out[o], out[k + 1] - out[o + 1], out[k + 2] - out[o + 2]];
      volume += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    }
    if (volume < 0) for (const t of piece) turned[t] ^= 1;
  }
  for (let t = 0; t < count; t++) {
    if (!turned[t]) continue;
    const i = 9 * t;
    for (let k = 0; k < 3; k++) [out[i + 3 + k], out[i + 6 + k]] = [out[i + 6 + k], out[i + 3 + k]];
  }
  return out;
}
