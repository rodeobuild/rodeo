// Check-only: main's pushPull.ts pure maths (ringLines, the ring slabs before the boolean, aboveLayer), frozen from
// web/src/app/tools/pushPull.ts at 8a81afc33. The slabs use solidOps' TypeScript bodies (ringSlabTs, nestedRingsTs),
// which main's ringSlab and nestedRings are. The boolean (subtractMeshes) stays in the editor and is not here.
// The check compares geom.wasm and solidTools.ts with these. Never imported by the app.

import { nestedRingsTs, ringSlabTs } from "./solidOps.ts";
import type { Vec3 } from "@rodeo.build/vwx";

/** Lines of a ring and its copy `distance` along the normal. */
export function ringLines(rings: readonly (readonly Vec3[])[], normal: Vec3, distance: number): number[] {
  const off = (p: Vec3): Vec3 => [p[0] + normal[0] * distance, p[1] + normal[1] * distance, p[2] + normal[2] * distance];
  const out: number[] = [];
  for (const ring of rings) {
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length];
      out.push(...p, ...q, ...off(p), ...off(q));
      if (ring.length <= 8 || i % Math.ceil(ring.length / 8) === 0) out.push(...p, ...off(p));
    });
  }
  return out;
}

/** Each shape's outer slab and its holes' slabs, as main's ringSlabs makes them before the boolean cuts holes out. */
export function ringSlabShapes(rings: readonly (readonly Vec3[])[], normal: Vec3, distance: number): { outer: number[] | string; holes: (number[] | string)[] }[] {
  return nestedRingsTs(rings, normal).map(({ outer, holes }) => ({
    outer: ringSlabTs(outer, normal, distance),
    holes: holes.map((h) => ringSlabTs(h, normal, distance)),
  }));
}

/** Faces in the model as heights above the layer whose elevation is `base`. */
export function aboveLayer(triangles: ArrayLike<number>, base: number): number[][] {
  const faces: number[][] = [];
  for (let i = 0; i + 8 < triangles.length; i += 9) {
    const f: number[] = [];
    for (let k = 0; k < 9; k++) f.push(triangles[i + k] - (k % 3 === 2 ? base : 0));
    faces.push(f);
  }
  return faces;
}
