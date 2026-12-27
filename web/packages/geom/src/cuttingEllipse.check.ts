// Checks Trim, Split and Connect on elliptical arcs (cutting.ts): the ellipse path reads its shape's radii and
// parametric angles; a line that only touches an ellipse (the corner of an isometric circle) is one contact, a
// line that crosses it two; circles and ellipses cross where they should and nowhere else; a cut piece is an arc
// of the same ellipse (radiusY kept). Run from web/:
//   node_modules/.bin/tsx --expose-gc packages/geom/src/cuttingEllipse.check.ts </dev/null

import type { NewShape, Pt, Shape } from "@rodeo.build/vwx";
import { cutPieces, distanceToPath, intersections, pathOf, pointAt, splitAtAll, type CutPath } from "./cutting.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}
const near = (a: Pt, b: Pt, tol = 1e-6): boolean => Math.hypot(a.x - b.x, a.y - b.y) < tol;

function arc(cx: number, cy: number, rx: number, ry: number, start = 0, sweep = 360): Shape {
  return { kind: "arc", points: [], closed: sweep >= 360, bbox: null, center: { x: cx, y: cy }, rx, ry, startAngle: start, sweepAngle: sweep } as Shape;
}
function line(a: Pt, b: Pt): Shape {
  return { kind: "line", points: [a, b], closed: false, bbox: null } as Shape;
}
const path = (s: Shape): CutPath => {
  const p = pathOf(s);
  if (!p) throw new Error("no path");
  return p;
};

// an isometric-style ellipse: x radius 10, y radius 10 / sqrt(3), centred on the origin; its top is (0, 5.7735)
const RY = 10 / Math.sqrt(3);
const ell = path(arc(0, 0, 10, RY));
check(ell.kind === "arc" && ell.ry === RY, "an ellipse reads as an arc path with its y radius");

// a line that only touches the top: one contact at the top
const touch = path(line({ x: -20, y: RY }, { x: 20, y: RY }));
const t1 = intersections(ell, [touch]);
check(t1.length === 1, `a touching line is one contact (got ${t1.length})`);
if (t1.length === 1) check(near(pointAt(ell, t1[0]!), { x: 0, y: RY }), "the contact is the top of the ellipse");

// a line through the middle: two crossings, at x = +-10
const cross = path(line({ x: -20, y: 0 }, { x: 20, y: 0 }));
const t2 = intersections(ell, [cross]);
check(t2.length === 2, `a crossing line is two contacts (got ${t2.length})`);
if (t2.length === 2) {
  const ps = t2.map((t) => pointAt(ell, t));
  check(ps.some((p) => near(p, { x: 10, y: 0 })) && ps.some((p) => near(p, { x: -10, y: 0 })), "the crossings are at x = +-10");
}

// a line that stops short of the ellipse: no contact
check(intersections(ell, [path(line({ x: -20, y: RY + 1 }, { x: 20, y: RY + 1 }))]).length === 0, "a line clear of the ellipse has none");

// a circle of radius 8 crosses the ellipse at x = +-6.7823 (y = +-4.2426); a circle of radius 5 does not meet it
const c8 = path(arc(0, 0, 8, 8));
const pts8 = intersections(ell, [c8]).map((t) => pointAt(ell, t));
check(pts8.length === 4, `a circle crossing the ellipse meets it four times (got ${pts8.length})`);
const x8 = Math.sqrt(46);
check(pts8.every((p) => Math.abs(Math.abs(p.x) - x8) < 1e-3 && Math.abs(Math.abs(p.y) - Math.sqrt(64 - 46)) < 1e-3), "the circle's meetings are where they should be");
check(intersections(ell, [path(arc(0, 0, 5, 5))]).length === 0, "a circle inside the ellipse does not meet it");

// an ellipse crossing an ellipse of the same centre, turned by swapping radii: four meetings
const other = path(arc(0, 0, RY, 10));
const pe = intersections(ell, [other]).map((t) => pointAt(ell, t));
check(pe.length === 4, `two crossing ellipses meet four times (got ${pe.length})`);

// trimming: cutting the ellipse between the two crossings keeps an arc of the same ellipse (radiusY kept)
const pieces: NewShape[] = cutPieces(ell, t2[0]!, t2[1]!);
check(pieces.length === 1 && pieces[0]!.kind === "arc", "a cut ellipse makes one arc");
if (pieces.length === 1 && pieces[0]!.kind === "arc") {
  const a = pieces[0]!;
  check(a.radius === 10 && (a as { radiusY?: number }).radiusY === RY, "the piece keeps both radii of the ellipse");
  // the arc's ends lie on the ellipse
  const endA = { x: a.center.x + a.radius * Math.cos((a.startAngle * Math.PI) / 180), y: a.center.y + RY * Math.sin((a.startAngle * Math.PI) / 180) };
  check(Math.abs(endA.x) / 10 - 0 >= 0 && Math.abs((endA.x / 10) ** 2 + (endA.y / RY) ** 2 - 1) < 1e-9, "the piece starts on the ellipse");
}

// splitting at the top (a contact) gives two arcs that meet there
const split = splitAtAll(ell, [t1[0]!]);
check(split.length >= 1 && split.every((s) => s.kind === "arc"), "a split ellipse makes arcs");

// the nearest point: from (0, 20) the nearest point is the top
check(Math.abs(distanceToPath(ell, { x: 0, y: 20 }) - (20 - RY)) < 1e-6, "distance to an ellipse from above is to its top");
check(Math.abs(distanceToPath(ell, { x: 30, y: 0 }) - 20) < 1e-3, "distance to an ellipse from the right is to its right end");

// two coincident ellipses share every point: they are not crossed (as two coincident circles are not)
const same1 = path(arc(0, 0, 10, RY));
const same2 = path(arc(0, 0, 10, RY));
check(intersections(same1, [same2]).length === 0, "coincident ellipses have no crossings");
check(intersections(ell, [path(arc(0, 0, 10, RY, 0, 180))]).length === 0, "an ellipse and a half of itself have no crossings");

console.log(failures ? `${failures} failures` : "all checks passed");
process.exit(failures ? 1 : 0);
