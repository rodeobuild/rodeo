// The quad pairing of a piece's mesh (write.ts's quadPairs, moved here so that rhino.wasm can run it: op 67, the Rust in
// rust/src/quads.rs). quadPairsTs is the TypeScript it is checked against, and the fallback when no module is in use.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** Two triangles become a quad when their normals are within 2° (its cosine)... */
const QUAD_FLAT = Math.cos(Math.PI / 90);
/** ...and every corner of the quad turns by more than 1° (its sine), so it is convex with no corner on a straight run. */
const QUAD_TURN = Math.sin(Math.PI / 180);

/**
 * quadPairsTs run in the module, one call per mesh: the vertices, normals, points and corner indices go in as they are,
 * and the pairs come back as plain arrays.
 */
export function quadPairs(
  vertexOf: Int32Array,
  normals: readonly number[],
  xyz: readonly number[],
  tris: readonly number[],
): { quads: number[][]; single: number[] } {
  const out = wasm.call(67, [vertexOf, normals, xyz, tris, QUAD_FLAT, QUAD_TURN]);
  return out === NO_WASM ? quadPairsTs(vertexOf, normals, xyz, tris) : (out as { quads: number[][]; single: number[] });
}


/**
 * Triangles joined in pairs into quads where they share an edge (the same two vertices, run opposite ways), lie
 * flat together (QUAD_FLAT) and make a convex quad turning at every corner (QUAD_TURN): rhino3dm's own
 * convertTrianglesToQuads joins a flat sliver into a quad with a corner on a straight run and then loses that
 * corner, opening the mesh. Longer shared edges are tried first, as a rectangle's diagonal is its longest. `vertexOf`
 * gives each triangle's three vertices, `normals` its area-weighted normal, `tris` its three corners in `xyz`.
 */
export function quadPairsTs(vertexOf: Int32Array, normals: readonly number[], xyz: readonly number[], tris: readonly number[]): { quads: number[][]; single: number[] } {
  const count = vertexOf.length / 3;
  const len = (f: number): number => Math.hypot(normals[3 * f], normals[3 * f + 1], normals[3 * f + 2]);
  const at = (slot: number): number[] => {
    const c = tris[slot];
    return [xyz[3 * c], xyz[3 * c + 1], xyz[3 * c + 2]];
  };
  // each edge, from vertex u to vertex v, by the triangle and slot that runs it
  const runs = new Map<string, number[]>();
  for (let f = 0; f < count; f++) {
    if (!(len(f) > 0)) continue;
    for (let k = 0; k < 3; k++) {
      const key = `${vertexOf[3 * f + k]} ${vertexOf[3 * f + ((k + 1) % 3)]}`;
      const list = runs.get(key);
      if (list) list.push(3 * f + k);
      else runs.set(key, [3 * f + k]);
    }
  }
  const pairs: { slot: number; other: number; length: number }[] = [];
  for (const [key, slots] of runs) {
    const [u, v] = key.split(" ");
    const back = runs.get(`${v} ${u}`);
    if (slots.length !== 1 || back?.length !== 1 || slots[0] > back[0]) continue;
    const [p, q] = [at(slots[0]), at(3 * ((slots[0] / 3) | 0) + ((slots[0] + 1) % 3))];
    pairs.push({ slot: slots[0], other: back[0], length: Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) });
  }
  pairs.sort((a, b) => b.length - a.length);
  const paired = new Uint8Array(count);
  const quads: number[][] = [];
  for (const { slot, other } of pairs) {
    const f = (slot / 3) | 0;
    const g = (other / 3) | 0;
    if (paired[f] || paired[g] || f === g) continue;
    const nf = normals.slice(3 * f, 3 * f + 3);
    const ng = normals.slice(3 * g, 3 * g + 3);
    if ((nf[0] * ng[0] + nf[1] * ng[1] + nf[2] * ng[2]) / (len(f) * len(g)) < QUAD_FLAT) continue;
    // f runs u→v→w, g runs v→u→x: the quad is u, x, v, w
    const k = slot % 3;
    const j = other % 3;
    const slots = [3 * f + k, 3 * g + ((j + 2) % 3), 3 * f + ((k + 1) % 3), 3 * f + ((k + 2) % 3)];
    const pts = slots.map(at);
    const n = [nf[0] + ng[0], nf[1] + ng[1], nf[2] + ng[2]];
    const convex = pts.every((p, i) => {
      const a = pts[(i + 3) % 4];
      const b = pts[(i + 1) % 4];
      const e1 = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
      const e2 = [b[0] - p[0], b[1] - p[1], b[2] - p[2]];
      const turn = (e1[1] * e2[2] - e1[2] * e2[1]) * n[0] + (e1[2] * e2[0] - e1[0] * e2[2]) * n[1] + (e1[0] * e2[1] - e1[1] * e2[0]) * n[2];
      return turn > QUAD_TURN * Math.hypot(...e1) * Math.hypot(...e2) * Math.hypot(...n);
    });
    if (!convex) continue;
    paired[f] = paired[g] = 1;
    quads.push(slots.map((sl) => vertexOf[sl]));
  }
  const single: number[] = [];
  for (let f = 0; f < count; f++) if (!paired[f]) single.push(f);
  return { quads, single };
}
