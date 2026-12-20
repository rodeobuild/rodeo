// The triangles of a render face re-indexed to the vertices they use (render export's packFace): each vertex a triangle
// uses gets the next number the first time it is met, so `ids` (the vertices in that order) gives each new vertex's old
// number. Pure, so packFacesWasm.check.ts covers it. The vertices' positions and texture coordinates are read by the caller.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A face's triangles (new vertex numbers, one per corner) and the old vertex each new one is. */
export interface RemappedFace {
  readonly triangles: Uint32Array;
  readonly ids: Uint32Array;
}

/** The first `count` corners of `vertexOf` (each corner's vertex), or of 0 … count − 1 when `vertexOf` is null, re-indexed. */
export function remapFaces(vertexOf: ArrayLike<number> | null, count: number): RemappedFace {
  // typed indexes (a Uint16Array or Uint32Array, as THREE keeps them) go to the module in one call: rust/src/pack_faces.rs, op 3101
  if (count >= 0 && (vertexOf === null || (vertexOf.length >= count && (vertexOf instanceof Uint16Array || vertexOf instanceof Uint32Array)))) {
    const out = wasm.call(3101, [vertexOf ?? new Uint32Array(0), vertexOf === null ? 0 : 1, count]);
    if (out !== NO_WASM) {
      const [triangles, ids] = out as [Uint32Array, Uint32Array];
      return { triangles, ids };
    }
  }
  return remapFacesTs(vertexOf, count);
}

/** remapFaces' TypeScript body. */
export function remapFacesTs(vertexOf: ArrayLike<number> | null, count: number): RemappedFace {
  const remap = new Map<number, number>();
  const triangles = new Uint32Array(count);
  for (let k = 0; k < count; k++) {
    const v = vertexOf ? vertexOf[k] : k;
    let to = remap.get(v);
    if (to === undefined) {
      to = remap.size;
      remap.set(v, to);
    }
    triangles[k] = to;
  }
  return { triangles, ids: Uint32Array.from(remap.keys()) };
}
