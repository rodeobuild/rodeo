// Polygons made triangles, for readers whose files hold faces of any number of corners.

import earcut from "earcut";

/** A point in 3D: x, y, z. */
export type Point3 = readonly [number, number, number];
/** a triangle as indices into the polygon's corners */
export type Tri = [number, number, number];

/** The triangles of a polygon's corners, as indices into `pts`: a fan when convex, earcut when not. None when flat. */
export function triangulate(pts: readonly Point3[]): Tri[] {
  const n = pts.length;
  if (n < 3) return [];
  if (n === 3) return isFlat(pts) ? [] : [[0, 1, 2]];
  // Newell's normal of the whole polygon
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const len2 = nx * nx + ny * ny + nz * nz;
  if (len2 < 1e-30) return [];
  let convex = true;
  for (let i = 0; i < n && convex; i++) {
    const p = pts[(i + n - 1) % n]!;
    const q = pts[i]!;
    const r = pts[(i + 1) % n]!;
    const ax = q[0] - p[0];
    const ay = q[1] - p[1];
    const az = q[2] - p[2];
    const bx = r[0] - q[0];
    const by = r[1] - q[1];
    const bz = r[2] - q[2];
    const cx = ay * bz - az * by;
    const cy = az * bx - ax * bz;
    const cz = ax * by - ay * bx;
    if (cx * nx + cy * ny + cz * nz < -1e-12 * len2) convex = false;
  }
  if (convex) {
    const out: Tri[] = [];
    for (let i = 1; i + 1 < n; i++) out.push([0, i, i + 1]);
    return out;
  }
  // concave: project onto the plane that loses the normal's largest axis, then earcut
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  const pick: [number, number] = ax >= ay && ax >= az ? [1, 2] : ay >= az ? [0, 2] : [0, 1];
  const flat: number[] = [];
  for (const p of pts) flat.push(p[pick[0]]!, p[pick[1]]!);
  const idx = earcut(flat, undefined, 2);
  const out: Tri[] = [];
  for (let i = 0; i + 2 < idx.length; i += 3) out.push([idx[i]!, idx[i + 1]!, idx[i + 2]!]);
  return out;
}

function isFlat(pts: readonly Point3[]): boolean {
  const [a, b, c] = pts as [Point3, Point3, Point3];
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const cx = uy * vz - uz * vy;
  const cy = uz * vx - ux * vz;
  const cz = ux * vy - uy * vx;
  return cx * cx + cy * cy + cz * cz < 1e-30;
}

/**
 * Flat triangles (nine numbers each) as one number[] of nine per triangle, the faces a MeshPart holds; with `tail`, a
 * last row shorter than nine is kept as it is (as `Array.from(flat.subarray(i, i + 9))` in a loop over every ninth
 * index gave). Building each row as a literal is about forty times as fast as `Array.from` of a subarray: 2.4 million
 * triangles of a public Navisworks file split in 34 ms against 1,354.
 */
export function triangleRows(flat: ArrayLike<number>, tail = false): number[][] {
  const out: number[][] = [];
  const n = flat.length;
  let i = 0;
  for (; i + 9 <= n; i += 9) out.push([flat[i]!, flat[i + 1]!, flat[i + 2]!, flat[i + 3]!, flat[i + 4]!, flat[i + 5]!, flat[i + 6]!, flat[i + 7]!, flat[i + 8]!]);
  if (tail && i < n) out.push(Array.from({ length: n - i }, (_, k) => flat[i + k]!));
  return out;
}

/**
 * The triangles of a face with holes: `rings[0]` is the outline and each later ring a hole in it. The indices are into the
 * rings' corners taken in order (the outline's first). Earcut on the plane that loses the outline's normal's largest axis,
 * as triangulate does; none when the outline is flat.
 */
export function triangulateHoles(rings: readonly (readonly Point3[])[]): Tri[] {
  const outer = rings[0];
  if (!outer || outer.length < 3) return [];
  const pts = rings.flat();
  // Newell's normal of the outline
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < outer.length; i++) {
    const a = outer[i]!;
    const b = outer[(i + 1) % outer.length]!;
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  if (nx * nx + ny * ny + nz * nz < 1e-30) return [];
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  const pick: [number, number] = ax >= ay && ax >= az ? [1, 2] : ay >= az ? [0, 2] : [0, 1];
  const flat: number[] = [];
  for (const p of pts) flat.push(p[pick[0]]!, p[pick[1]]!);
  const holes: number[] = [];
  let at = 0;
  for (let r = 0; r < rings.length - 1; r++) {
    at += rings[r]!.length;
    holes.push(at);
  }
  const idx = earcut(flat, holes, 2);
  const out: Tri[] = [];
  for (let i = 0; i + 2 < idx.length; i += 3) out.push([idx[i]!, idx[i + 1]!, idx[i + 2]!]);
  return out;
}
