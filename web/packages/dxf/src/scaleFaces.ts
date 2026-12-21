// The 3D surfaces of a DXF placement in the drawing's millimetres (placeDrawing in src/app/dxfImport.ts): each face's
// coordinates times the file's scale. The faces go to dxf.wasm flattened in one call (rust/src/scale.rs, operation 181),
// and come back as the same faces; the TypeScript body is the reference and the fallback.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** Each face's coordinates times `k`, in TypeScript (the reference for operation 181). */
export function scaleFacesTs(faces: readonly (readonly number[])[], k: number): number[][] {
  return faces.map((f) => f.map((v) => v * k));
}

/** Each face's coordinates times `k`: one call to dxf.wasm with the faces flattened, or the TypeScript when it hasn't started. */
export function scaleFaces(faces: readonly (readonly number[])[], k: number): number[][] {
  let n = 0;
  for (const f of faces) n += f.length;
  const flat = new Float64Array(n);
  let at = 0;
  for (const f of faces) for (const v of f) flat[at++] = v;
  const got = wasm.call(181, [flat, k]);
  if (got === NO_WASM) return scaleFacesTs(faces, k);
  const out = got as ArrayLike<number>;
  let i = 0;
  return faces.map((f) => {
    const g = new Array<number>(f.length);
    for (let j = 0; j < f.length; j++) g[j] = out[i++];
    return g;
  });
}
