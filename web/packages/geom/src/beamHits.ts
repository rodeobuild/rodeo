// Beam hits: how far along each ray the first of a set of triangles lies (the Möller–Trumbore test, with each ray's box shrinking
// to its nearest hit so far and an AABB rejection per triangle). The editor's beams (Beams in haze, Modify > Lights) end each
// beam where its axis first meets the model. Pure, so beamHitsWasm.check.ts covers it.
//
// One call to the module per beam set (rust/src/beamHits.rs, module 16, op 1600): the rays and the meshes in, the hits out. A
// hit is the distance along the ray (the same units as the ray's direction, which is unit length in the editor); a ray with no
// hit within its `far` gives null.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A ray: its origin, its unit direction, and how far it may go (no hit past `far` counts). */
export interface HitRay {
  readonly at: readonly number[];
  readonly aim: readonly number[];
  readonly far: number;
}

/**
 * A mesh's triangles: its vertex positions (x, y, z per vertex), its index (three vertices per triangle, or none when the
 * positions are the triangles in order), and how many of its indices or positions are drawn (a whole number of triangles).
 */
export interface HitMesh {
  readonly pos: ArrayLike<number>;
  readonly index: ArrayLike<number> | null;
  readonly count: number;
}

/** Nearer than this a hit does not count: a ray's own start, and the faces it leaves. */
const NEAR_MISS = 300;

/**
 * The hits of `rays` on `meshes`: for each ray, the distance along it to the nearest triangle, or null when none is nearer
 * than its `far`. Calls the module (op 1600) when it is in use, else the TypeScript body.
 */
export function firstHits(rays: readonly HitRay[], meshes: readonly HitMesh[]): (number | null)[] {
  // the module's input: [ray count, mesh count, then per mesh its drawn count and whether it has an index], the rays (seven
  // numbers each: origin, direction, far), then per mesh its positions and its index (an empty list when none)
  const head = [rays.length, meshes.length];
  for (const m of meshes) head.push(m.count, m.index ? 1 : 0);
  const flat = new Float64Array(rays.length * 7);
  rays.forEach((r, i) => {
    flat.set([r.at[0], r.at[1], r.at[2], r.aim[0], r.aim[1], r.aim[2], r.far], i * 7);
  });
  const args: unknown[] = [Float64Array.from(head), flat];
  for (const m of meshes) {
    args.push(ArrayBuffer.isView(m.pos) ? m.pos : Float64Array.from(m.pos as ArrayLike<number>));
    args.push(m.index ? (ArrayBuffer.isView(m.index) ? m.index : Float64Array.from(m.index as ArrayLike<number>)) : new Float64Array(0));
  }
  const out = wasm.call(1600, args);
  if (out === NO_WASM) return firstHitsTs(rays, meshes);
  const flatOut = out as Float64Array;
  return Array.from(flatOut, (v) => (v === v ? v : null));
}

/** The TypeScript body of firstHits: the same loops, the same arithmetic in the same order. */
export function firstHitsTs(rays: readonly HitRay[], meshes: readonly HitMesh[]): (number | null)[] {
  const n = rays.length;
  const best = new Float64Array(n);
  const lo = new Float64Array(n * 3);
  const hi = new Float64Array(n * 3);
  const box = (r: number): void => {
    const { at, aim } = rays[r];
    for (let k = 0; k < 3; k++) {
      const a = at[k] + aim[k] * NEAR_MISS;
      const b = at[k] + aim[k] * best[r];
      lo[r * 3 + k] = Math.min(a, b);
      hi[r * 3 + k] = Math.max(a, b);
    }
  };
  for (let r = 0; r < n; r++) {
    best[r] = rays[r].far;
    box(r);
  }
  meshes.forEach((g) => {
    const pos = g.pos;
    const index = g.index ?? undefined;
    const count = g.count;
    for (let k = 0; k < count; k += 3) {
      const a = (index ? index[k] : k) * 3;
      const b = (index ? index[k + 1] : k + 1) * 3;
      const c = (index ? index[k + 2] : k + 2) * 3;
      const ax = pos[a], ay = pos[a + 1], az = pos[a + 2];
      const bx = pos[b], by = pos[b + 1], bz = pos[b + 2];
      const cx = pos[c], cy = pos[c + 1], cz = pos[c + 2];
      const x0 = Math.min(ax, bx, cx), x1 = Math.max(ax, bx, cx);
      const y0 = Math.min(ay, by, cy), y1 = Math.max(ay, by, cy);
      const z0 = Math.min(az, bz, cz), z1 = Math.max(az, bz, cz);
      for (let r = 0; r < n; r++) {
        const o = r * 3;
        if (x1 < lo[o] || x0 > hi[o] || y1 < lo[o + 1] || y0 > hi[o + 1] || z1 < lo[o + 2] || z0 > hi[o + 2]) continue;
        // Möller–Trumbore
        const { at, aim } = rays[r];
        const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
        const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
        const px = aim[1] * e2z - aim[2] * e2y, py = aim[2] * e2x - aim[0] * e2z, pz = aim[0] * e2y - aim[1] * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-12) continue;
        const inv = 1 / det;
        const tx = at[0] - ax, ty = at[1] - ay, tz = at[2] - az;
        const u = (tx * px + ty * py + tz * pz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
        const v = (aim[0] * qx + aim[1] * qy + aim[2] * qz) * inv;
        if (v < 0 || u + v > 1) continue;
        const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (t > NEAR_MISS && t < best[r]) {
          best[r] = t;
          box(r);
        }
      }
    }
  });
  return rays.map((ray, r) => (best[r] < ray.far ? best[r] : null));
}
