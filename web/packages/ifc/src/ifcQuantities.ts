import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

// The size of an element from its triangles, for the quantity sets that need it (a slab's areas and perimeter, a
// column's and a beam's surface and volume). The triangles are 9 numbers each (three corners, mm, z up), as Mesh3D
// has them. The volume is the one the triangles enclose, taken without sign, so it is right for a closed mesh whatever
// way its faces turn; an open mesh gives a volume only as good as its closing.

/** An element's measured size: its bounding box's extents, its surface, its top face and that face's outline, and its volume (mm, mm², mm³). */
export interface Measure {
  /** the extents of its bounding box along x, y and z */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** the area of all its triangles */
  readonly area: number;
  /** the area of its top face: the horizontal triangles lying on its highest plane */
  readonly top: number;
  /** the length of the outline of its top face (edges used by one of its top triangles only) */
  readonly perimeter: number;
  /** the volume the triangles enclose */
  readonly volume: number;
}

/** The measure of the triangles of several meshes together (each a flat list of corner triples); all zero for none. */
export function measureTriangles(meshes: readonly ArrayLike<number>[]): Measure {
  const out = wasm.inUse() ? wasm.call(0, meshes) : NO_WASM;
  return out === NO_WASM ? measureTrianglesTs(meshes) : (out as Measure);
}

/** measureTriangles in TypeScript (the reference the module is checked against). */
export function measureTrianglesTs(meshes: readonly ArrayLike<number>[]): Measure {
  let lo = [Infinity, Infinity, Infinity];
  let hi = [-Infinity, -Infinity, -Infinity];
  let area = 0;
  let volume = 0;
  // the horizontal triangles, with their centroid height, and each of their edges' length and use count
  const flat: { z: number; corners: number[][] }[] = [];
  for (const t of meshes) {
    // each mesh's own enclosed volume, without sign, so two meshes facing different ways don't cancel
    let own = 0;
    for (let i = 0; i + 9 <= t.length; i += 9) {
      const p = [
        [t[i], t[i + 1], t[i + 2]],
        [t[i + 3], t[i + 4], t[i + 5]],
        [t[i + 6], t[i + 7], t[i + 8]],
      ];
      // a triangle with a NaN or infinite corner is left out of every measure, as the writer leaves it out of the file (rule 8)
      if (!p.every((c) => c.every(Number.isFinite))) continue;
      for (const c of p) for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], c[k]);
        hi[k] = Math.max(hi[k], c[k]);
      }
      const u = sub(p[1], p[0]);
      const v = sub(p[2], p[0]);
      const n = cross(u, v);
      const a = Math.hypot(n[0], n[1], n[2]) / 2;
      area += a;
      // the signed volume of the tetrahedron from the origin to this triangle; its sum is the enclosed volume
      own += dot(p[0], cross(p[1], p[2])) / 6;
      // a horizontal triangle (its normal within a whisker of z) keeps its corners for the top face
      const horizontal = a > 0 && Math.abs(n[2]) / (2 * a) > 0.999;
      flat.push({ z: (p[0][2] + p[1][2] + p[2][2]) / 3, corners: horizontal ? p : [] });
    }
    volume += Math.abs(own);
  }
  if (!flat.length) return { x: 0, y: 0, z: 0, area: 0, top: 0, perimeter: 0, volume: 0 };
  const zTop = hi[2];
  let top = 0;
  const uses = new Map<string, { length: number; count: number }>();
  for (const f of flat) {
    if (!f.corners.length || Math.abs(f.z - zTop) > 1e-3) continue;
    top += triangleArea(f.corners);
    for (const [i, j] of [[0, 1], [1, 2], [2, 0]] as const) {
      const a = f.corners[i];
      const b = f.corners[j];
      const key = [a.map(round).join(","), b.map(round).join(",")].sort().join("|");
      const e = uses.get(key) ?? { length: Math.hypot(...sub(a, b)), count: 0 };
      e.count++;
      uses.set(key, e);
    }
  }
  let perimeter = 0;
  for (const e of uses.values()) if (e.count === 1) perimeter += e.length;
  return {
    x: hi[0] - lo[0],
    y: hi[1] - lo[1],
    z: hi[2] - lo[2],
    area,
    top,
    perimeter,
    volume,
  };
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function sub(a: number[], b: number[]): number[] {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: number[], b: number[]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: number[], b: number[]): number[] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function triangleArea(c: number[][]): number {
  const n = cross(sub(c[1], c[0]), sub(c[2], c[0]));
  return Math.hypot(n[0], n[1], n[2]) / 2;
}
