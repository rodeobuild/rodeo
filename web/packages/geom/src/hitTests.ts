// The editor's pointer hit tests that run per object or per selection drag, in geom.wasm (module 43, ops 4301 to 4303,
// rust/src/hit_tests.rs) once the program hands the module over, and in TypeScript (...Ts) until then. The values, and
// every hit, are the same to the bit. planLinesHit is one object's Top/Plan lines under a click; boxesInPolygon takes
// many bounds boxes against a closed polygon (a Selection polygon or lasso) in one call.

import { NO_WASM } from "@rodeo.build/format";
import type { Affine, BBox, Pt } from "@rodeo.build/vwx";
import { pointInPolygonTs, segmentTouchesBBoxTs } from "./geom.ts";
import { wasm } from "./wasm.ts";

const PLAN_LINES_OP = 4301;
const WINDOW_OP = 4302;
const CROSSING_OP = 4303;

/**
 * Whether p is within `tol` of the lines (pairs of points: x0, y0, x1, y1 per piece) drawn under the placing matrix `m`
 * (the symbol's, or none). The lines are the mesh's Top/Plan lines in their own frame.
 */
// An object's plan lines are held in the module (ops 4304 to 4306, hit_tests.rs) once asked twice: a click then sends the point
// and the placing only, not the object's lines. The lines' arrays are built once per object and never written in place, so
// the array is the key; a key is never reused, and a module that does not hold it answers -1 (held again, asked once more).
const PLAN_HOLD_OP = 4304;
const PLAN_HELD_OP = 4305;
const PLAN_DROP_OP = 4306;
let nextPlanKey = 1;
const planKeyOf = new WeakMap<Float64Array, number>();
const planAskedOnce = new WeakSet<Float64Array>();
const planRegistry = new FinalizationRegistry<number>((key) => {
  wasm.call(PLAN_DROP_OP, Float64Array.of(key));
});
const PLAN_IN = new Float64Array(11);

/** planLinesHit on the lines the module holds under `key`: the answer, or null where the module cannot answer. */
function heldPlanHit(p: Pt, lines: Float64Array, key: number, m: Affine | undefined, tol: number): boolean | null {
  PLAN_IN[0] = key;
  PLAN_IN[1] = p.x;
  PLAN_IN[2] = p.y;
  PLAN_IN[3] = tol;
  PLAN_IN[4] = m ? 1 : 0;
  PLAN_IN[5] = m ? m.a : 0;
  PLAN_IN[6] = m ? m.b : 0;
  PLAN_IN[7] = m ? m.c : 0;
  PLAN_IN[8] = m ? m.d : 0;
  PLAN_IN[9] = m ? m.e : 0;
  PLAN_IN[10] = m ? m.f : 0;
  let r = wasm.fastNumber(PLAN_HELD_OP, PLAN_IN);
  if (r === -1) {
    // not held (yet): hold the lines from their own numbers, and ask once more
    const packed = new Float64Array(lines.length + 1);
    packed[0] = key;
    packed.set(lines, 1);
    if (wasm.call(PLAN_HOLD_OP, packed) === NO_WASM) return null;
    r = wasm.fastNumber(PLAN_HELD_OP, PLAN_IN);
  }
  return r === NO_WASM || r < 0 ? null : r === 1;
}

export function planLinesHit(p: Pt, lines: Float64Array, m: Affine | undefined, tol: number): boolean {
  let key = planKeyOf.get(lines);
  if (key === undefined && planAskedOnce.has(lines)) {
    // the second ask of these lines: from now on the module keeps them
    key = nextPlanKey++;
    planKeyOf.set(lines, key);
    planRegistry.register(lines, key);
  }
  if (key !== undefined) {
    const hit = heldPlanHit(p, lines, key, m, tol);
    if (hit !== null) return hit;
  } else planAskedOnce.add(lines);
  const input = new Float64Array(10 + lines.length);
  input.set([p.x, p.y, tol, m ? 1 : 0, m ? m.a : 0, m ? m.b : 0, m ? m.c : 0, m ? m.d : 0, m ? m.e : 0, m ? m.f : 0]);
  input.set(lines, 10);
  const out = wasm.call(PLAN_LINES_OP, input);
  return out !== NO_WASM ? (out as boolean) : planLinesHitTs(p, lines, m, tol);
}

export function planLinesHitTs(p: Pt, lines: Float64Array, m: Affine | undefined, tol: number): boolean {
  // a symbol's mesh's lines are its own, placed by the instance (the matrix m)
  const x = (i: number): number => (m ? m.a * lines[i] + m.c * lines[i + 1] + m.e : lines[i]);
  const y = (i: number): number => (m ? m.b * lines[i - 1] + m.d * lines[i] + m.f : lines[i]);
  for (let i = 0; i + 3 < lines.length; i += 4) {
    const [ax, ay] = [x(i), y(i + 1)];
    const [dx, dy] = [x(i + 2) - ax, y(i + 3) - ay];
    const t = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(ax + t * dx - p.x, ay + t * dy - p.y) <= tol) return true;
  }
  return false;
}

/**
 * For each box (its bounds), whether it lies wholly inside the closed polygon `poly` (crossing false: every corner is in
 * and no edge cuts in) or touches it (crossing true: an edge touches the box, or the polygon holds its first corner).
 * One 1 or 0 per box, in order.
 */
export function boxesInPolygon(poly: readonly Pt[], boxes: readonly BBox[], crossing: boolean): Float64Array {
  const input = new Float64Array(1 + 2 * poly.length + 4 * boxes.length);
  input[0] = poly.length;
  poly.forEach((p, k) => {
    input[1 + 2 * k] = p.x;
    input[2 + 2 * k] = p.y;
  });
  const at = 1 + 2 * poly.length;
  boxes.forEach((b, k) => input.set([b.x0, b.y0, b.x1, b.y1], at + 4 * k));
  const out = wasm.call(crossing ? CROSSING_OP : WINDOW_OP, input);
  return out !== NO_WASM ? (out as Float64Array) : boxesInPolygonTs(poly, boxes, crossing);
}

export function boxesInPolygonTs(poly: readonly Pt[], boxes: readonly BBox[], crossing: boolean): Float64Array {
  const out = new Float64Array(boxes.length);
  boxes.forEach((b, k) => {
    const corners = [
      { x: b.x0, y: b.y0 },
      { x: b.x1, y: b.y0 },
      { x: b.x1, y: b.y1 },
      { x: b.x0, y: b.y1 },
    ];
    const edgeTouches = (): boolean => {
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        if (segmentTouchesBBoxTs(poly[j], poly[i], b)) return true;
      }
      return false;
    };
    const hit = crossing
      ? edgeTouches() || pointInPolygonTs({ x: b.x0, y: b.y0 }, poly)
      : corners.every((c) => pointInPolygonTs(c, poly)) && !edgeTouches();
    out[k] = hit ? 1 : 0;
  });
  return out;
}
