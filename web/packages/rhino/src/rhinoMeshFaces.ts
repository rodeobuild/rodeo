// A Rhino mesh's faces, held flat: the vertices and faces rhino3dm gives, read into typed arrays by read.ts, and the
// numbers made from them (each corner looked up, a triangle told from a quad, the faces left out counted, a mirror
// turning each face over, the texture places through the texture's transform) in one call to rhino.wasm (op 80,
// rust/src/mesh.rs). meshFacesTs is the TypeScript it is checked against, and the fallback when no module is in use.
// No rhino3dm here, so it can be checked under Node.

import { type FlatFaces, NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A mesh's faces held flat: corners as x, y, z triples, and where each face starts (FlatFaces), and the corners' (u, v) when the part shows an image. */
export interface MeshFaces {
  readonly faces: FlatFaces;
  /** (u, v) at each corner, in the corners' order, or null when no places are made */
  readonly uvs: Float64Array | null;
  /** the faces left out (an index out of range, or fewer than three different corners) */
  readonly bad: number;
}

/**
 * The faces of a mesh. `pos` holds each vertex's x, y, z; `idx` four indices a face (a triangle repeats its third
 * corner as its fourth); `uv` each vertex's (u, v), or null when the places are not the mesh's to use; `uvw` the texture's
 * transform (a 4 x 4, its first eight numbers used), or null. Mirrored faces have their corners turned over.
 */
export function meshFacesFlat(pos: Float32Array | Float64Array, idx: Int32Array, mirror: boolean, uv: Float32Array | Float64Array | null, uvw: readonly number[] | null): MeshFaces {
  const out = wasm.call(80, [pos, idx, mirror, uv, uvw ? Float64Array.from(uvw) : null]);
  if (out === NO_WASM) return meshFacesTs(pos, idx, mirror, uv, uvw);
  const r = out as { xyz: Float64Array; starts: Uint32Array; uvs: Float64Array | null; bad: number };
  return { faces: { xyz: r.xyz, starts: r.starts }, uvs: r.uvs, bad: r.bad };
}

/** meshFacesFlat in TypeScript (the same numbers, in the same order). */
export function meshFacesTs(pos: ArrayLike<number>, idx: ArrayLike<number>, mirror: boolean, uv: ArrayLike<number> | null, uvw: readonly number[] | null): MeshFaces {
  const n = pos.length / 3;
  // the places are made only when the mesh has one (u, v) a vertex and the texture has its transform (a 4 x 4, of which eight are used)
  const places = uv && uvw && uvw.length >= 8 && uv.length >= 2 * n ? uvw : null;
  const xyz: number[] = [];
  const uvs: number[] = [];
  const starts: number[] = [];
  let bad = 0;
  for (let f = 0; f + 3 < idx.length; f += 4) {
    // a triangle is a quad whose last two corners are the same
    const k = idx[f + 2] === idx[f + 3] ? 3 : 4;
    const c = [idx[f]!, idx[f + 1]!, idx[f + 2]!, idx[f + 3]!].slice(0, k);
    if (c.some((i) => !(i >= 0 && i < n)) || new Set(c).size < 3) {
      bad++;
      continue;
    }
    starts.push(xyz.length);
    for (let j = 0; j < k; j++) {
      const i = c[mirror ? k - 1 - j : j]!;
      xyz.push(pos[3 * i]!, pos[3 * i + 1]!, pos[3 * i + 2]!);
      if (places) {
        const s = uv![2 * i]!;
        const t = uv![2 * i + 1]!;
        uvs.push(places[0]! * s + places[1]! * t + places[3]!, places[4]! * s + places[5]! * t + places[7]!);
      }
    }
  }
  starts.push(xyz.length);
  return {
    faces: { xyz: Float64Array.from(xyz), starts: Uint32Array.from(starts) },
    uvs: places ? Float64Array.from(uvs) : null,
    bad,
  };
}
