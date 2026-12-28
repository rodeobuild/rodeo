// The path tracer's BVH build as flat arrays: the positions, index and groups of a merged geometry in, the serialised
// BVH out (the same buffers three-mesh-bvh's MeshBVH.serialize gives). It takes the library's build as a callback, so
// this package imports neither three nor three-mesh-bvh. The module (../rust/src/bvh_build.rs, module 95, op 9500) gives
// those buffers byte for byte for the options three-gpu-pathtracer passes (SAH, one triangle a leaf, indirect); any
// other options, a module not in use, or a hand-off by the module take the callback.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The op: module 95 (bvh_build.rs), operation 0. */
export const BVH_BUILD_OP = 9500;

/** three-mesh-bvh's SAH strategy (Constants.js). */
export const SAH = 2;

/** The serialised BVH, as MeshBVH.serialize gives it (version 1), with the buffers it holds. */
export interface SerializedBvh {
  readonly version: number;
  readonly roots: ArrayBuffer[];
  readonly index: Uint16Array | Uint32Array | null;
  readonly indirectBuffer: Uint16Array | Uint32Array | null;
}

/**
 * The options the module builds: exactly strategy, targetLeafSize (maxLeafTris before three-mesh-bvh 0.10) and indirect
 * (onProgress is the caller's, and is ignored).
 */
export function bvhBuildRoutes(options: object): boolean {
  const o = options as Record<string, unknown>;
  const set = Object.keys(o).filter((k) => o[k] !== undefined && k !== "onProgress");
  return set.length === 3 && o.strategy === SAH && (o.targetLeafSize ?? o.maxLeafTris) === 1 && o.indirect === true;
}

/**
 * The serialised BVH of a merged geometry. `position` is its Float32Array, `index` its index (or null), `groups` its
 * groups in triangles' index units. `build` is the library's build (three-mesh-bvh's MeshBVH and serialize), used when
 * the module does not take the options, is not in use, or hands the build to the TypeScript.
 */
export function buildBvhSerialized(
  position: Float32Array,
  index: Uint16Array | Uint32Array | null,
  groups: readonly { readonly start: number; readonly count: number }[],
  options: object,
  build: () => SerializedBvh,
): SerializedBvh {
  if (!bvhBuildRoutes(options)) return build();
  const flat: number[] = [];
  for (const g of groups) flat.push(g.start, g.count);
  const out = wasm.call(BVH_BUILD_OP, [position, index, flat]);
  if (out === NO_WASM) return build();
  const [roots, indirect] = out as [Uint8Array, Uint16Array | Uint32Array];
  // a copy of the bytes, so the buffer is exactly the roots' (a view may share a larger one)
  return { version: 1, roots: [roots.slice().buffer], index, indirectBuffer: indirect };
}
