// CURVE GEOMETRY of the vla family: the vlax-curve-* functions, and the geometry that IntersectWith and
// Offset use. Everything here works in AutoLISP units (the drawing's unit, see host.ts): the drawing's
// millimetre geometry is divided by unit(it) when it is read, and the callers multiply back on the way in.
//
// Curves: a line (parameter = distance from its start, 0 to its length), a polyline (parameter = index of
// the segment plus the fraction along it: 0 to the number of segments, which is the vertex count minus one
// when open and the vertex count when closed), a circle or arc (parameter = angle in radians: an arc runs
// from its start angle to start plus sweep; a circle from 0 to 2 pi). A 3D polyline's z comes along;
// circles and arcs lie flat at their centre's height.
//
// Assumptions with no AutoCAD source here (listed in the report): vlax-curve-getArea is 0 for an open curve;
// getClosestPointToProjection works on the plan (x, y) and keeps the curve's own height; the extend flag is
// honoured for lines only (a polyline's first and last segment for IntersectWith).

import type { Ent } from "../../guestDoc.ts";
import type { Interp } from "../eval.ts";
import { needDoc, unit } from "../host.ts";
import { prin1 } from "../printer.ts";
import { Ename, LispError, T, VlaObject, checkArgs, num, pointVal, point as toPoint, type Val } from "../types.ts";
import {
  closestParam,
  distAtParam,
  endsOf,
  firstDeriv,
  geoArea,
  geoClosed,
  geoPeriodic,
  geoPlanar,
  paramAtDist,
  paramRange,
  pointAt,
  secondDeriv,
  type Geo,
  type P3,
} from "@rodeo.build/geom/lispCurves";

// The maths lives in the geom package (@rodeo.build/geom/lispCurves: routed to its module, with the TypeScript
// behind it); this file keeps the reading of drawing objects and the AutoLISP functions.
export type { Geo, P3 } from "@rodeo.build/geom/lispCurves";
export {
  closestParam,
  distAtParam,
  endsOf,
  firstDeriv,
  geoArea,
  geoClosed,
  geoLength,
  geoPeriodic,
  geoPlanar,
  intersections,
  offsetGeo,
  paramAtDist,
  pointAt,
  polySegments,
  secondDeriv,
} from "@rodeo.build/geom/lispCurves";

const TAU = 2 * Math.PI;

/** Each curve's geometry from a drawing object, in AutoLISP units; null for kinds with no curve (text, points, inserts, ellipses). */
export function geoOfEnt(ent: Ent, k: number): Geo | null {
  const u = (p: readonly number[] | undefined): P3 => [(p?.[0] ?? 0) / k, (p?.[1] ?? 0) / k, (p?.[2] ?? 0) / k];
  switch (ent.kind) {
    case "line":
      return ent.a && ent.b ? { kind: "line", a: u(ent.a), b: u(ent.b) } : null;
    case "circle":
      return ent.center ? { kind: "arc", c: u(ent.center), r: (ent.radius ?? 0) / k, t0: 0, sweep: TAU } : null;
    case "arc": {
      if (!ent.center) return null;
      let t0 = ((ent.start ?? 0) * Math.PI) / 180;
      let sweep = ((ent.sweep ?? 360) * Math.PI) / 180;
      if (sweep < 0) {
        t0 += sweep;
        sweep = -sweep;
      }
      return { kind: "arc", c: u(ent.center), r: (ent.radius ?? 0) / k, t0, sweep };
    }
    case "polyline":
    case "poly3d":
      return { kind: "poly", pts: (ent.points ?? []).map((p) => u(p)), closed: ent.closed ?? false };
    default:
      return null;
  }
}

/** The curve of an Ename or a VLA object, as the drawing gives it now. */
export function curveOf(it: Interp, v: Val, fn: string): Geo {
  let id: string | null = null;
  if (v instanceof Ename) id = v.id;
  else if (v instanceof VlaObject && typeof (v.ref as { id?: unknown }).id === "string") id = (v.ref as { id: string }).id;
  if (id === null) throw new LispError(`bad argument type: curve: ${prin1(v)}`);
  const ent = needDoc(it).get(id);
  const g = ent ? geoOfEnt(ent, unit(it)) : null;
  if (g === null) throw new LispError(`${fn}: not a curve`);
  return g;
}

/** A point in AutoLISP units from the program (2 or 3 numbers). */
function lispPoint(v: Val | undefined): P3 {
  const p = toPoint(v ?? null);
  return [p[0], p[1], p[2]];
}

/** The returned point, as AutoLISP gets it. */
function out(p: P3): Val {
  return pointVal(p);
}

export function installCurves(it: Interp): void {
  const def = (name: string, n: number, f: (g: Geo, a: Val[], it: Interp) => Val): void => {
    it.def(name, (a, me) => {
      checkArgs(a, n);
      return f(curveOf(me, a[0] ?? null, name), a, me);
    });
  };
  def("VLAX-CURVE-GETSTARTPOINT", 1, (g) => out(endsOf(g)[0]));
  def("VLAX-CURVE-GETENDPOINT", 1, (g) => out(endsOf(g)[1]));
  def("VLAX-CURVE-GETSTARTPARAM", 1, (g) => paramRange(g)[0]);
  def("VLAX-CURVE-GETENDPARAM", 1, (g) => paramRange(g)[1]);
  def("VLAX-CURVE-ISCLOSED", 1, (g) => (geoClosed(g) ? T : null));
  def("VLAX-CURVE-ISPERIODIC", 1, (g) => (geoPeriodic(g) ? T : null));
  def("VLAX-CURVE-ISPLANAR", 1, (g) => (geoPlanar(g) ? T : null));
  def("VLAX-CURVE-GETAREA", 1, (g) => geoArea(g));
  def("VLAX-CURVE-GETPOINTATPARAM", 2, (g, a) => out(pointAt(g, num(a[1] ?? null))));
  def("VLAX-CURVE-GETPARAMATPOINT", 2, (g, a) => closestParam(g, lispPoint(a[1]), false));
  def("VLAX-CURVE-GETDISTATPARAM", 2, (g, a) => distAtParam(g, num(a[1] ?? null)));
  def("VLAX-CURVE-GETPARAMATDIST", 2, (g, a) => paramAtDist(g, num(a[1] ?? null)));
  def("VLAX-CURVE-GETPOINTATDIST", 2, (g, a) => out(pointAt(g, paramAtDist(g, num(a[1] ?? null)))));
  def("VLAX-CURVE-GETDISTATPOINT", 2, (g, a) => distAtParam(g, closestParam(g, lispPoint(a[1]), false)));
  def("VLAX-CURVE-GETFIRSTDERIV", 2, (g, a) => out(firstDeriv(g, num(a[1] ?? null))));
  def("VLAX-CURVE-GETSECONDDERIV", 2, (g, a) => out(secondDeriv(g, num(a[1] ?? null))));
  it.def("VLAX-CURVE-GETCLOSESTPOINTTO", (a, me) => {
    checkArgs(a, 2, 3);
    const g = curveOf(me, a[0] ?? null, "vlax-curve-getClosestPointTo");
    const ext = a.length === 3 && a[2] !== null;
    return out(pointAt(g, closestParam(g, lispPoint(a[1]), ext)));
  });
  it.def("VLAX-CURVE-GETCLOSESTPOINTTOPROJECTION", (a, me) => {
    checkArgs(a, 2, 4);
    const g = curveOf(me, a[0] ?? null, "vlax-curve-getClosestPointToProjection");
    const q = lispPoint(a[1]);
    const ext = a.length >= 3 && a[2] !== null;
    // the plan (x, y) of the point; the curve keeps its own height
    const flat: P3 = [q[0], q[1], 0];
    const p = pointAt(g, closestParam(g, flat, ext));
    return out(p);
  });
}

/** The geometry of a drawing object by id, in AutoLISP units; null for a kind with no curve. */
export function geoOfId(it: Interp, id: string): Geo | null {
  const ent = needDoc(it).get(id);
  return ent ? geoOfEnt(ent, unit(it)) : null;
}
