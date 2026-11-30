// Where the Light tool puts a new light when its preferences give no elevation: a ceiling's height,
// or above the top of what the layer holds when that is taller, so a first light lights something
// rather than sitting inside a tall solid.

import type { Mesh3D } from "../core/index.ts";

/** a ceiling's height, mm */
export const CEILING = 2400;
/** how far above the model's top the light goes, mm */
const CLEARANCE = 500;
/** layers with more objects than this are not measured: the tool stays at the ceiling's height */
export const MEASURE_LIMIT = 5000;

/** The highest z, mm, of the faces of `meshes` on layer `layerId`; null when it has none. */
export function layerTop(meshes: readonly Pick<Mesh3D, "layerId" | "triangles">[], layerId: string): number | null {
  let top: number | null = null;
  for (const m of meshes) {
    if (m.layerId !== layerId) continue;
    for (let i = 2; i < m.triangles.length; i += 3) if (top === null || m.triangles[i] > top) top = m.triangles[i];
  }
  return top;
}

/** A new light's elevation above its layer, mm, for a layer whose solids rise `top` mm above the layer (null: none). */
export function defaultLightElevation(top: number | null): number {
  if (top === null || !(top > 0)) return CEILING;
  return Math.max(CEILING, Math.ceil((top + CLEARANCE) / 100) * 100);
}
