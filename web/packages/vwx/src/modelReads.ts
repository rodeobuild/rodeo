// The Model's 3D reads of one object or one symbol definition, run whole in the module on its held copy of the drawing
// (model_reads.rs's ops 1180 and 1181): heightsOf and symbolPlan in model.ts, which call here and keep their TypeScript for
// a drawing the module does not hold in step, or a body whose Parasolid faces are not decoded yet (the TypeScript queues it).
// vwxModelReadsWasm.check.ts compares both with the TypeScript on every public sample and on made-up drawings.

import { isBareSurface } from "./nurbsMesh.ts";
import type { Rec } from "./records.ts";
import type { Pt, Shape } from "./types.ts";

/** model_reads.rs: heightsOf(id) of a record, [min, max] or null. */
export const HEIGHTS_OP = 1180;
/** model_reads.rs: symbolPlan(index) of a definition's record, {tris} or {hull} or null. */
export const SYMBOL_PLAN_OP = 1181;
/** model3dTree whole: [id, max, steps, answers?] -> ModelTree, or { a, q } while bodies wait (as op 1180) */
export const TREE_OP = 1182;

/** heightsOf's answer from op 1180's. */
export function heightsOfAnswer(a: unknown): { min: number; max: number } | null {
  if (a === null) return null;
  const n = a as ArrayLike<number>;
  return { min: n[0]!, max: n[1]! };
}

/** symbolPlan's shapes from op 1181's answer: the faces as closed triangles, or the one convex outline. */
export function planOfAnswer(a: unknown): Shape[] {
  if (a === null) return [];
  const { tris, hull } = a as { tris?: Float64Array; hull?: Float64Array };
  if (tris) {
    const out: Shape[] = [];
    for (let i = 0; i + 5 < tris.length; i += 6) {
      const p: Pt = { x: tris[i]!, y: tris[i + 1]! };
      const q: Pt = { x: tris[i + 2]!, y: tris[i + 3]! };
      const r: Pt = { x: tris[i + 4]!, y: tris[i + 5]! };
      out.push({ kind: "polygon", points: [p, q, r], closed: true, bbox: { x0: Math.min(p.x, q.x, r.x), y0: Math.min(p.y, q.y, r.y), x1: Math.max(p.x, q.x, r.x), y1: Math.max(p.y, q.y, r.y) } });
    }
    return out;
  }
  const h = hull!;
  const points: Pt[] = [];
  for (let i = 0; i + 1 < h.length; i += 2) points.push({ x: h[i]!, y: h[i + 1]! });
  const bbox = points.reduce((b, p) => ({ x0: Math.min(b.x0, p.x), y0: Math.min(b.y0, p.y), x1: Math.max(b.x1, p.x), y1: Math.max(b.y1, p.y) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
  return [{ kind: "polygon", points, closed: true, bbox }];
}

/** The walk's skipped types (model3d.ts's NOT_GEOMETRY and PLAN_ONLY) and a body, which the walk reads through its owner. */
const SKIPPED: ReadonlySet<number> = new Set([0, 48, 76, 91, 93, 101, 119, 121, 124, 125, 63, 122, 114]);
/** The types the walk does something of their own with (model_reads.rs's ACTIVE); any other is walked through its children. */
const ACTIVE: ReadonlySet<number> = new Set([86, 34, 84, 24, 38, 9, 25, 40, 15, 68, 71]);
const BODY = 114;
const NOTHING_DEPTH = 32;

/**
 * Whether the 3D walk of `r` (objectTriangles) surely finds no faces, without walking it: model_reads.rs's shows_nothing,
 * the same test. heightsOf answers null for such a record at once (a group of aux records alone, a line, a polygon), on
 * either side, so it costs no call.
 */
export function showsNothing(r: Rec, depth = 0): boolean {
  if (SKIPPED.has(r.type)) return true;
  if (ACTIVE.has(r.type) || depth >= NOTHING_DEPTH) return false;
  // (a NURBS surface with no body is drawn from its points)
  if (isBareSurface(r.type, r.children)) return false;
  for (const c of r.children) if (c.type === BODY) return false;
  for (const c of r.children) if (!showsNothing(c, depth + 1)) return false;
  return true;
}
