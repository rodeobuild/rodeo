// The walls and caps of a DXF entity with a thickness (group 39), as 3D faces. AutoCAD draws a thickened
// entity as its plane shape pushed along its extrusion by the thickness: each segment of its outline
// becomes a wall, and a closed outline's two ends are filled. dxf.ts calls this for the entities that
// carry a thickness, and hands the faces to its mesh walk, so the flat shape in plan stays as it was.

import type { Pt } from "@rodeo.build/vwx/types";

/** A point in 3D, in the entity's frame (before its inserts' transform). */
export interface Pt3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Most corners an outline may have and still be triangulated for its caps; a longer one gets walls only. */
const MAX_CAP_CORNERS = 500;

/**
 * Triangles of a simple planar outline by ear clipping, as index triples into pts. The outline may wind
 * either way. Empty when it has fewer than three corners, is too long to clip, or is not simple (no ear
 * is left to clip), in which case the caller draws its walls without caps.
 */
export function earClip(pts: readonly Pt[]): [number, number, number][] {
  const n = pts.length;
  if (n < 3 || n > MAX_CAP_CORNERS) return [];
  // the outline's turning sense, so a convex corner is one that turns the same way
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    area += a.x * b.y - b.x * a.y;
  }
  const sense = area >= 0 ? 1 : -1;
  const cross = (o: Pt, a: Pt, b: Pt): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const left: number[] = [];
  for (let i = 0; i < n; i++) left.push(i);
  const out: [number, number, number][] = [];
  while (left.length > 3) {
    let clipped = false;
    for (let k = 0; k < left.length; k++) {
      const ia = left[(k + left.length - 1) % left.length];
      const ib = left[k];
      const ic = left[(k + 1) % left.length];
      const a = pts[ia];
      const b = pts[ib];
      const c = pts[ic];
      if (sense * cross(a, b, c) <= 0) continue; // a reflex or flat corner is not an ear
      let inside = false;
      for (const j of left) {
        if (j === ia || j === ib || j === ic) continue;
        const p = pts[j];
        // a point on or inside the candidate triangle blocks the ear
        if (sense * cross(a, b, p) >= 0 && sense * cross(b, c, p) >= 0 && sense * cross(c, a, p) >= 0) {
          inside = true;
          break;
        }
      }
      if (inside) continue;
      out.push([ia, ib, ic]);
      left.splice(k, 1);
      clipped = true;
      break;
    }
    if (!clipped) return [];
  }
  out.push([left[0], left[1], left[2]]);
  return out;
}

/**
 * The faces of an entity thickened along up (its thickness times its extrusion): one quad per wall, and,
 * when plan is given for a closed outline, its bottom (the base) and its top (the base moved by up)
 * triangulated from plan, the same outline in the entity's plane. Each face is a flat x, y, z list of its
 * corners. A zero-length segment makes no wall.
 */
export function thickenedFaces(base: readonly Pt3[], closed: boolean, up: Pt3, plan: readonly Pt[] | null): number[][] {
  const faces: number[][] = [];
  const n = base.length;
  const segments = closed ? n : n - 1;
  const top = (p: Pt3): Pt3 => ({ x: p.x + up.x, y: p.y + up.y, z: p.z + up.z });
  for (let i = 0; i < segments; i++) {
    const a = base[i];
    const b = base[(i + 1) % n];
    if (a.x === b.x && a.y === b.y && a.z === b.z) continue;
    const at = top(a);
    const bt = top(b);
    faces.push([a.x, a.y, a.z, b.x, b.y, b.z, bt.x, bt.y, bt.z, at.x, at.y, at.z]);
  }
  if (closed && plan && plan.length === n) {
    for (const [i, j, k] of earClip(plan)) {
      const a = base[i];
      const b = base[j];
      const c = base[k];
      faces.push([a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z]);
      const at = top(a);
      const bt = top(b);
      const ct = top(c);
      faces.push([at.x, at.y, at.z, bt.x, bt.y, bt.z, ct.x, ct.y, ct.z]);
    }
  }
  return faces;
}
