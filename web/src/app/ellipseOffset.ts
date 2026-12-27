// The curve a set distance from an ellipse or an elliptical arc, as a polyline of quadratic curves: each piece runs between
// two points of the true offset curve with its control point where their tangents meet, and is halved until it lies within
// a hundred-thousandth of the ellipse's size. (The offset of an ellipse is no ellipse, so no arc can hold it.)
//
// Everything is measured by the direction phi of the curve's normal. An ellipse's tangent line there lies h(phi) =
// sqrt(rx² cos² phi + ry² sin² phi) from its centre, and the offset curve's h(phi) + d.

import type { NewShape, Pt, VertexKind } from "@rodeo.build/vwx/types";

export interface EllipseArc {
  readonly center: Pt;
  readonly rx: number;
  readonly ry: number;
  /** degrees, parametric, as an arc shape keeps them */
  readonly startAngle: number;
  readonly sweepAngle: number;
}

const TOL = 1e-5;
const MAX_HALVINGS = 12;
const TURN = Math.PI * 2;
const QUARTER = Math.PI / 2;

/**
 * The offset of `e` by `d` mm (outwards when positive), or null when there is none. A whole ellipse offset inwards past its
 * tightest bend keeps the part that doesn't fold over: a lens with a corner at each end of the longer axis.
 */
export function ellipseOffset(e: EllipseArc, d: number): NewShape | null {
  const { rx, ry } = e;
  if (!(rx > 0 && ry > 0) || !Number.isFinite(d)) return null;
  const small = Math.min(rx, ry);
  const big = Math.max(rx, ry);
  if (Math.abs(e.sweepAngle) >= 360) {
    if (-d >= small) return null;
    if (-d <= (small * small) / big) return shapeOf(curve(e, d, 0, TURN), true);
    // where the inward curve meets the longer axis: the angle its normal makes with that axis
    const fold = Math.acos(Math.sqrt(((small * small) / (-d)) ** 2 - small * small) / Math.sqrt(big * big - small * small));
    const axis = rx >= ry ? 0 : QUARTER;
    const half = (side: number): Node[] => curve(e, d, axis + side + fold, axis + side + Math.PI - fold);
    // each half ends where the other begins
    return shapeOf([...half(0), ...half(Math.PI).slice(1)], true);
  }
  const from = (Math.min(e.startAngle, e.startAngle + e.sweepAngle) * Math.PI) / 180;
  const a = normalAngle(e, from);
  const b = normalAngle(e, from + (Math.abs(e.sweepAngle) * Math.PI) / 180);
  if (!(b > a) || -d >= tightest(e, a, b)) return null;
  return shapeOf(curve(e, d, a, b), false);
}

/** The nearest `p` lies to the ellipse or arc `e`, mm, by its closest point on a fine outline. */
export function distanceToEllipse(e: EllipseArc, p: Pt): number {
  const from = (Math.min(e.startAngle, e.startAngle + e.sweepAngle) * Math.PI) / 180;
  const sweep = (Math.min(360, Math.abs(e.sweepAngle)) * Math.PI) / 180;
  const at = (t: number): number => Math.hypot(e.center.x + e.rx * Math.cos(t) - p.x, e.center.y + e.ry * Math.sin(t) - p.y);
  const steps = 180;
  let best = 0;
  for (let i = 1; i <= steps; i++) if (at(from + (sweep * i) / steps) < at(from + (sweep * best) / steps)) best = i;
  // the closest lies within a step of the best one: narrowed by thirds
  // (past the start too on a whole ellipse, which has no ends)
  const whole = Math.abs(e.sweepAngle) >= 360;
  let lo = from + (sweep * (whole ? best - 1 : Math.max(0, best - 1))) / steps;
  let hi = from + (sweep * (whole ? best + 1 : Math.min(steps, best + 1))) / steps;
  for (let i = 0; i < 60; i++) {
    const [m, n] = [lo + (hi - lo) / 3, hi - (hi - lo) / 3];
    if (at(m) < at(n)) hi = n;
    else lo = m;
  }
  return at((lo + hi) / 2);
}

/** A point of the offset curve, and the control point of the piece that leads to it (none for the first). */
interface Node {
  readonly p: Pt;
  readonly control?: Pt;
}

/** The direction of the ellipse's normal at the parametric angle `t`, counted on past a whole turn as `t` is. */
function normalAngle(e: EllipseArc, t: number): number {
  const phi = Math.atan2(e.rx * Math.sin(t), e.ry * Math.cos(t));
  const off = phi - t;
  return t + off - TURN * Math.round(off / TURN);
}

const support = (e: EllipseArc, phi: number): number => Math.hypot(e.rx * Math.cos(phi), e.ry * Math.sin(phi));

/** The tightest radius of curvature between two normal directions: at an end, or at the longer axis where it lies between. */
function tightest(e: EllipseArc, a: number, b: number): number {
  const axis = e.rx >= e.ry ? 0 : QUARTER;
  const across = axis + Math.ceil((a - axis) / Math.PI) * Math.PI;
  const at = [a, b, ...(across <= b ? [across] : [])];
  return Math.min(...at.map((phi) => (e.rx * e.ry) ** 2 / support(e, phi) ** 3));
}

function curve(e: EllipseArc, d: number, from: number, to: number): Node[] {
  const { center, rx, ry } = e;
  const point = (phi: number): Pt => {
    const h = support(e, phi);
    const [c, s] = [Math.cos(phi), Math.sin(phi)];
    return { x: center.x + c * ((rx * rx) / h + d), y: center.y + s * ((ry * ry) / h + d) };
  };
  const control = (a: number, b: number): Pt => {
    const [ha, hb] = [support(e, a) + d, support(e, b) + d];
    const k = Math.sin(b - a);
    return { x: center.x + (ha * Math.sin(b) - hb * Math.sin(a)) / k, y: center.y + (hb * Math.cos(a) - ha * Math.cos(b)) / k };
  };
  /** the farthest the piece from a to b strays: at places along it, how far its tangent lies from the true curve's */
  const strays = (a: number, b: number): number => {
    const [p, q, r] = [point(a), control(a, b), point(b)];
    let worst = 0;
    for (const u of [0.25, 0.5, 0.75]) {
      const [i, j, k] = [(1 - u) ** 2, 2 * u * (1 - u), u * u];
      const at = { x: i * p.x + j * q.x + k * r.x, y: i * p.y + j * q.y + k * r.y };
      const along = { x: (1 - u) * (q.x - p.x) + u * (r.x - q.x), y: (1 - u) * (q.y - p.y) + u * (r.y - q.y) };
      const phi = Math.atan2(-along.x, along.y);
      worst = Math.max(worst, Math.abs((at.x - center.x) * Math.cos(phi) + (at.y - center.y) * Math.sin(phi) - support(e, phi) - d));
    }
    return worst;
  };
  const tol = Math.max(rx, ry) * TOL;
  const out: Node[] = [{ p: point(from) }];
  const add = (a: number, b: number, halvings: number): void => {
    if (halvings < MAX_HALVINGS && strays(a, b) > tol) {
      const m = (a + b) / 2;
      add(a, m, halvings + 1);
      add(m, b, halvings + 1);
    } else out.push({ p: point(b), control: control(a, b) });
  };
  const parts = Math.max(1, Math.ceil((to - from) / (QUARTER / 2) - 1e-9));
  for (let i = 0; i < parts; i++) add(from + ((to - from) * i) / parts, from + ((to - from) * (i + 1)) / parts, 0);
  return out;
}

/** The nodes as a polyline: corners on the curve with a control point between each two. A closed one leaves out its last node, which is its first. */
function shapeOf(nodes: readonly Node[], closed: boolean): NewShape {
  const points: Pt[] = [];
  const vertices: VertexKind[] = [];
  nodes.forEach((n, i) => {
    if (n.control) {
      points.push(n.control);
      vertices.push("bezier");
    }
    if (closed && i === nodes.length - 1) return;
    points.push(n.p);
    vertices.push("corner");
  });
  return { kind: "polyline", points, closed, vertices };
}
