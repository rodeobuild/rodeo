// Which objects a box drawn over the 3D view takes, as the 2D Rectangle selection takes them: an
// object is taken when all of it lies inside the box (a window), or when any part of it touches the
// box (a crossing, a box drawn leftwards). The objects are tested as they are on screen, by their
// triangles and segments, so a face or a line counts whether or not another object hides it, as in
// Vectorworks' box select. Pure: view3d.ts projects the model and passes the screen points here.

/** A box on screen, in CSS pixels, x0 <= x1 and y0 <= y1. */
export interface ScreenBox {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/**
 * One object on screen: its triangles (6 numbers each: the x and y of its 3 corners) and its segments (4 numbers
 * each). A corner behind the eye is NaN, and then it lies in no box.
 */
export interface ObjectOnScreen {
  readonly id: number;
  readonly tris: ArrayLike<number>;
  readonly segs: ArrayLike<number>;
}

/** Whether the object lies (window) or touches (crossing) the box. An object with no points on screen is taken by neither. */
export function boxTakes(box: ScreenBox, crossing: boolean, obj: ObjectOnScreen): boolean {
  const { tris, segs } = obj;
  if (tris.length + segs.length === 0) return false;
  if (!crossing) {
    // a window: every corner inside, and none behind the eye
    for (let i = 0; i < tris.length; i += 2) if (!inside(box, tris[i]!, tris[i + 1]!)) return false;
    for (let i = 0; i < segs.length; i += 2) if (!inside(box, segs[i]!, segs[i + 1]!)) return false;
    return true;
  }
  for (let i = 0; i < segs.length; i += 4) if (segTouches(box, segs[i]!, segs[i + 1]!, segs[i + 2]!, segs[i + 3]!)) return true;
  for (let i = 0; i < tris.length; i += 6) if (triTouches(box, tris, i)) return true;
  return false;
}

/** The ids of the objects the box takes, in the order given. */
export function objectsInBox(box: ScreenBox, crossing: boolean, objs: Iterable<ObjectOnScreen>): number[] {
  const out: number[] = [];
  for (const o of objs) if (boxTakes(box, crossing, o)) out.push(o.id);
  return out;
}

function inside(b: ScreenBox, x: number, y: number): boolean {
  return x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
}

/** A triangle touches the box when a corner is in it, a box corner is in the triangle, or an edge crosses a box edge. */
function triTouches(b: ScreenBox, t: ArrayLike<number>, i: number): boolean {
  const ax = t[i]!, ay = t[i + 1]!, bx = t[i + 2]!, by = t[i + 3]!, cx = t[i + 4]!, cy = t[i + 5]!;
  if (Number.isNaN(ax + ay + bx + by + cx + cy)) return false;
  if (inside(b, ax, ay) || inside(b, bx, by) || inside(b, cx, cy)) return true;
  for (const [px, py] of [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]] as const) {
    if (inTriangle(px, py, ax, ay, bx, by, cx, cy)) return true;
  }
  return (
    segTouches(b, ax, ay, bx, by) || segTouches(b, bx, by, cx, cy) || segTouches(b, cx, cy, ax, ay)
  );
}

/** A segment touches the box when an end is in it or it crosses one of the box's four edges. */
function segTouches(b: ScreenBox, x0: number, y0: number, x1: number, y1: number): boolean {
  if (Number.isNaN(x0 + y0 + x1 + y1)) return false;
  if (inside(b, x0, y0) || inside(b, x1, y1)) return true;
  // quick reject: both ends beyond the same side of the box
  if ((x0 < b.x0 && x1 < b.x0) || (x0 > b.x1 && x1 > b.x1) || (y0 < b.y0 && y1 < b.y0) || (y0 > b.y1 && y1 > b.y1)) return false;
  return (
    crosses(x0, y0, x1, y1, b.x0, b.y0, b.x1, b.y0) ||
    crosses(x0, y0, x1, y1, b.x1, b.y0, b.x1, b.y1) ||
    crosses(x0, y0, x1, y1, b.x1, b.y1, b.x0, b.y1) ||
    crosses(x0, y0, x1, y1, b.x0, b.y1, b.x0, b.y0)
  );
}

/** Whether segments p-q and r-s cross or touch (an end lying on the other segment counts). */
function crosses(px: number, py: number, qx: number, qy: number, rx: number, ry: number, sx: number, sy: number): boolean {
  const d1 = orient(rx, ry, sx, sy, px, py);
  const d2 = orient(rx, ry, sx, sy, qx, qy);
  const d3 = orient(px, py, qx, qy, rx, ry);
  const d4 = orient(px, py, qx, qy, sx, sy);
  if (d1 * d2 < 0 && d3 * d4 < 0) return true;
  // a collinear end lying on the other segment
  return (d1 === 0 && onSeg(px, py, rx, ry, sx, sy)) || (d2 === 0 && onSeg(qx, qy, rx, ry, sx, sy)) || (d3 === 0 && onSeg(rx, ry, px, py, qx, qy)) || (d4 === 0 && onSeg(sx, sy, px, py, qx, qy));
}

/** Whether (x, y), known to lie on the line through a and b, is within the segment a-b. */
function onSeg(x: number, y: number, ax: number, ay: number, bx: number, by: number): boolean {
  return x >= Math.min(ax, bx) && x <= Math.max(ax, bx) && y >= Math.min(ay, by) && y <= Math.max(ay, by);
}

function orient(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

/** Whether (x, y) lies in the triangle (either winding, edges included). */
function inTriangle(x: number, y: number, ax: number, ay: number, bx: number, by: number, cx: number, cy: number): boolean {
  const d1 = orient(ax, ay, bx, by, x, y);
  const d2 = orient(bx, by, cx, cy, x, y);
  const d3 = orient(cx, cy, ax, ay, x, y);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}
