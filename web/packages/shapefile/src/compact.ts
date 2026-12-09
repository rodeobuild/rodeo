// The flat feature form shapefile.wasm sends (geo.rs features_flat): k holds each feature's kind (0 point, 1 line,
// 2 polygon, -1 no geometry), c every vertex's x, y and z in order (NaN where a vertex has no height), and n the counts
// in order. Expanding it here gives read.ts's ShapeGeometry to the bit; the module building an object per vertex, or a
// typed array per feature, cost it its speed on a big set.

import type { Pt3, ShapeGeometry, Shapefile, ShpRead } from "./read.ts";

/** A set's features as the module sends them: see the file's head. */
export interface FlatFeatures {
  k: ArrayLike<number>;
  c: ArrayLike<number>;
  n: ArrayLike<number>;
}

/** Every feature's geometry as read.ts builds it, in the order the module sent them (null where there is none). */
export function expandFeatures(f: FlatFeatures): (ShapeGeometry | null)[] {
  const { k, c, n } = f;
  let v = 0;
  let j = 0;
  const run = (count: number): Pt3[] => {
    const out: Pt3[] = new Array(count);
    for (let i = 0; i < count; i++, v++) {
      const at = v * 3;
      const p: Pt3 = { x: c[at], y: c[at + 1] };
      const z = c[at + 2];
      if (!Number.isNaN(z)) p.z = z;
      out[i] = p;
    }
    return out;
  };
  const out: (ShapeGeometry | null)[] = new Array(k.length);
  for (let i = 0; i < k.length; i++) {
    const kind = k[i];
    if (kind === -1) out[i] = null;
    else if (kind === 0) out[i] = { kind: "point", points: run(n[j++]) };
    else if (kind === 1) {
      const count = n[j++];
      const parts: Pt3[][] = [];
      for (let p = 0; p < count; p++) parts.push(run(n[j++]));
      out[i] = { kind: "line", parts };
    } else {
      const count = n[j++];
      const polygons: { outer: Pt3[]; holes: Pt3[][] }[] = [];
      for (let p = 0; p < count; p++) {
        const outer = run(n[j++]);
        const holeCount = n[j++];
        const holes: Pt3[][] = [];
        for (let h = 0; h < holeCount; h++) holes.push(run(n[j++]));
        polygons.push({ outer, holes });
      }
      out[i] = { kind: "polygon", polygons };
    }
  }
  return out;
}

/** The module's sets with their features expanded in place (as readShapefiles returns them). */
export function expandSets(sets: unknown): Shapefile[] {
  const out = sets as Shapefile[];
  for (const s of out) s.features = expandFeatures(s.features as unknown as FlatFeatures);
  return out;
}

/** parseShp's result with its features expanded in place. */
export function expandShpRead(r: unknown): ShpRead {
  const read = r as ShpRead;
  read.features = expandFeatures(read.features as unknown as FlatFeatures);
  return read;
}
