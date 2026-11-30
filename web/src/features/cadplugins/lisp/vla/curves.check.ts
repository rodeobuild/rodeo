// Checks of the vlax-curve-* functions (vla/curves.ts) on a line, a circle, an arc, a three-segment
// open polyline and a closed square. Every expected value is worked out by hand in the comments.
// Run from web/: npx tsx src/features/cadplugins/lisp/vla/curves.check.ts

import { done, kit, ok, same } from "../checkKit.ts";
import { T, toArray, type Val } from "../types.ts";

const TOL = 1e-7;
const PI = Math.PI;
const COS45 = 10 * Math.cos(PI / 4);
const SIN45 = 10 * Math.sin(PI / 4);

function near(got: number, want: number, what: string): void {
  if (!(Math.abs(got - want) <= TOL)) throw new Error(`FAILED: ${what}\n  got:  ${got}\n  want: ${want}`);
}

async function main(): Promise<void> {
  const k = kit();
  const ev = (code: string): Promise<Val> => k.it.evalText(code);

  /** A program whose value is a number near `want`. */
  const num = async (code: string, want: number, what: string): Promise<void> => {
    const v = await ev(code);
    const got = typeof v === "bigint" || typeof v === "number" ? Number(v) : NaN;
    near(got, want, what);
    ok(true, what);
  };

  /** A program whose value is a point with coordinates near `want` (a missing z counts as 0). */
  const pt = async (code: string, want: readonly number[], what: string): Promise<void> => {
    const v = toArray(await ev(code)).map((x) => Number(x));
    for (let i = 0; i < 3; i++) near(v[i] ?? NaN, want[i] ?? 0, `${what} (coordinate ${i})`);
    ok(true, what);
  };

  const isNil = async (code: string, what: string): Promise<void> => same(await ev(code), null, what);
  const isT = async (code: string, what: string): Promise<void> => same(await ev(code), T, what);

  // The drawing: the model space and four curves, made with the VLA Add methods.
  await ev("(setq ms (vla-get-modelspace (vla-get-activedocument (vlax-get-acad-object))))");
  // line from (0 0 0) to (30 40 0): length 50
  await ev("(setq ln (vla-addline ms (vlax-3d-point 0 0 0) (vlax-3d-point 30 40 0)))");
  // circle, centre (0 0 0), radius 10
  await ev("(setq ci (vla-addcircle ms (vlax-3d-point 0 0 0) 10))");
  // arc, centre (0 0 0), radius 10, from angle 0 to pi/2: from (10 0) to (0 10)
  await ev("(setq ar (vla-addarc ms (vlax-3d-point 0 0 0) 10 0 (atan 1 0)))");
  // open polyline (0 0) (10 0) (10 10) (20 10): three segments of length 10, total 30
  await ev("(setq pl (vla-addlightweightpolyline ms (list 0 0 10 0 10 10 20 10)))");
  // closed square of side 10: (0 0) (10 0) (10 10) (0 10)
  await ev("(setq sq (vla-addlightweightpolyline ms (list 0 0 10 0 10 10 0 10)))");
  await ev("(vla-put-closed sq :vlax-true)");

  // ---- the line: (0 0 0) to (30 40 0), length 50 ----
  await pt("(vlax-curve-getstartpoint ln)", [0, 0, 0], "line: start point");
  await pt("(vlax-curve-getendpoint ln)", [30, 40, 0], "line: end point");
  await num("(vlax-curve-getstartparam ln)", 0, "line: start parameter is 0");
  await num("(vlax-curve-getendparam ln)", 50, "line: end parameter is the length 50");
  await pt("(vlax-curve-getpointatparam ln 25)", [15, 20, 0], "line: point at parameter 25 is the middle");
  await num("(vlax-curve-getparamatpoint ln (list 15 20 0))", 25, "line: parameter of the middle point is 25");
  await num("(vlax-curve-getdistatparam ln 25)", 25, "line: distance at parameter 25 is 25");
  await num("(vlax-curve-getparamatdist ln 10)", 10, "line: parameter at distance 10 is 10");
  await pt("(vlax-curve-getpointatdist ln 10)", [6, 8, 0], "line: point at distance 10 is (6 8 0)");
  await num("(vlax-curve-getdistatpoint ln (list 15 20 0))", 25, "line: distance to the middle point is 25");
  // foot of (10 10) on the line, direction (0.6 0.8): t = 6 + 8 = 14, point (8.4 11.2)
  await pt("(vlax-curve-getclosestpointto ln (list 10 10 0))", [8.4, 11.2, 0], "line: closest point to (10 10) is its foot (8.4 11.2)");
  await pt("(vlax-curve-getclosestpointto ln (list -100 0 0))", [0, 0, 0], "line: closest point to a point before the start is the start");
  // extended backwards, t = -60, point (-36 -48)
  await pt("(vlax-curve-getclosestpointto ln (list -100 0 0) T)", [-36, -48, 0], "line: extended, closest point to (-100 0) is (-36 -48)");
  await pt("(vlax-curve-getclosestpointtoprojection ln (list 10 10 7))", [8.4, 11.2, 0], "line: plan closest point ignores the height of the point");
  await pt("(vlax-curve-getfirstderiv ln 12)", [0.6, 0.8, 0], "line: first derivative is the unit direction");
  await pt("(vlax-curve-getsecondderiv ln 12)", [0, 0, 0], "line: second derivative is zero");
  await num("(vlax-curve-getarea ln)", 0, "line: area is 0 (open)");
  await isNil("(vlax-curve-isclosed ln)", "line: not closed");
  await isNil("(vlax-curve-isperiodic ln)", "line: not periodic");
  await isT("(vlax-curve-isplanar ln)", "line: planar");
  await pt("(vlax-curve-getpointatparam ln 0)", [0, 0, 0], "line: point at parameter 0 is the start");
  await pt("(vlax-curve-getpointatparam ln 50)", [30, 40, 0], "line: point at parameter 50 is the end");
  await num("(vlax-curve-getdistatparam ln 50)", 50, "line: distance at the end is 50");
  await pt("(vlax-curve-getpointatdist ln 50)", [30, 40, 0], "line: point at distance 50 is the end");

  // ---- the circle: centre (0 0 0), radius 10 ----
  await pt("(vlax-curve-getstartpoint ci)", [10, 0, 0], "circle: start point is (10 0)");
  await pt("(vlax-curve-getendpoint ci)", [10, 0, 0], "circle: end point, after a whole turn, is (10 0)");
  await num("(vlax-curve-getstartparam ci)", 0, "circle: start parameter is 0");
  await num("(vlax-curve-getendparam ci)", 2 * PI, "circle: end parameter is 2 pi");
  await pt("(vlax-curve-getpointatparam ci (atan 1 0))", [0, 10, 0], "circle: point at pi/2 is (0 10)");
  await num("(vlax-curve-getparamatpoint ci (list 0 10 0))", PI / 2, "circle: parameter of (0 10) is pi/2");
  await num("(vlax-curve-getdistatparam ci (atan 1 0))", 5 * PI, "circle: distance at pi/2 is 10 * pi/2 = 5 pi");
  await num("(vlax-curve-getparamatdist ci (* 5 pi))", PI / 2, "circle: parameter at distance 5 pi is pi/2");
  await pt("(vlax-curve-getpointatdist ci (* 5 pi))", [0, 10, 0], "circle: point at distance 5 pi is (0 10)");
  await num("(vlax-curve-getdistatpoint ci (list 0 10 0))", 5 * PI, "circle: distance to (0 10) is 5 pi");
  await pt("(vlax-curve-getclosestpointto ci (list 3 4 0))", [6, 8, 0], "circle: closest point to (3 4) is (6 8)");
  await pt("(vlax-curve-getclosestpointtoprojection ci (list 3 4 99))", [6, 8, 0], "circle: plan closest point to (3 4 99) is (6 8)");
  await pt("(vlax-curve-getfirstderiv ci (atan 1 0))", [-10, 0, 0], "circle: first derivative at pi/2 is (-10 0)");
  await pt("(vlax-curve-getsecondderiv ci 0)", [-10, 0, 0], "circle: second derivative at 0 is (-10 0)");
  await num("(vlax-curve-getarea ci)", 100 * PI, "circle: area is pi r^2 = 100 pi");
  await isT("(vlax-curve-isclosed ci)", "circle: closed");
  await isT("(vlax-curve-isperiodic ci)", "circle: periodic");
  await isT("(vlax-curve-isplanar ci)", "circle: planar");
  await pt("(vlax-curve-getpointatparam ci 0)", [10, 0, 0], "circle: point at parameter 0 is (10 0)");

  // ---- the arc: centre (0 0 0), radius 10, from angle 0 to pi/2 ----
  await pt("(vlax-curve-getstartpoint ar)", [10, 0, 0], "arc: start point is (10 0)");
  await pt("(vlax-curve-getendpoint ar)", [0, 10, 0], "arc: end point is (0 10)");
  await num("(vlax-curve-getstartparam ar)", 0, "arc: start parameter is the start angle 0");
  await num("(vlax-curve-getendparam ar)", PI / 2, "arc: end parameter is the end angle pi/2");
  await pt("(vlax-curve-getpointatparam ar (/ (atan 1 0) 2))", [COS45, SIN45, 0], "arc: point at pi/4 is the 45 degree point");
  await num("(vlax-curve-getparamatpoint ar (list 7.0710678118654755 7.0710678118654755 0))", PI / 4, "arc: parameter of the 45 degree point is pi/4");
  await num("(vlax-curve-getdistatparam ar (/ (atan 1 0) 2))", (10 * PI) / 4, "arc: distance at pi/4 is 10 pi/4");
  await num("(vlax-curve-getparamatdist ar (* 10 (/ PI 4)))", PI / 4, "arc: parameter at distance 10 pi/4 is pi/4");
  await pt("(vlax-curve-getpointatdist ar (* 10 (/ PI 4)))", [COS45, SIN45, 0], "arc: point at distance 10 pi/4 is the 45 degree point");
  await num("(vlax-curve-getdistatpoint ar (list 7.0710678118654755 7.0710678118654755 0))", (10 * PI) / 4, "arc: distance to the 45 degree point");
  await pt("(vlax-curve-getclosestpointto ar (list 10 10 0))", [COS45, SIN45, 0], "arc: closest point to (10 10) is the 45 degree point");
  // the nearest point to (-10 0) is the end (0 10): distance squared is 200 + 200 cos t, least at t = pi/2
  await pt("(vlax-curve-getclosestpointto ar (list -10 0 0))", [0, 10, 0], "arc: closest point to (-10 0) is its nearer end (0 10)");
  // plan closest point to (3 4) is the arc's point in direction (0.6 0.8): (6 8)
  await pt("(vlax-curve-getclosestpointtoprojection ar (list 3 4 0))", [6, 8, 0], "arc: plan closest point to (3 4) is (6 8)");
  await pt("(vlax-curve-getfirstderiv ar 0)", [0, 10, 0], "arc: first derivative at 0 is (0 10)");
  await pt("(vlax-curve-getsecondderiv ar 0)", [-10, 0, 0], "arc: second derivative at 0 is (-10 0)");
  await num("(vlax-curve-getarea ar)", 0, "arc: area of an open arc is 0");
  await isNil("(vlax-curve-isclosed ar)", "arc: not closed");
  await isNil("(vlax-curve-isperiodic ar)", "arc: not periodic");
  await isT("(vlax-curve-isplanar ar)", "arc: planar");
  await pt("(vlax-curve-getpointatparam ar (atan 1 0))", [0, 10, 0], "arc: point at the end parameter is the end point");

  // ---- the open polyline: (0 0) (10 0) (10 10) (20 10): three segments of 10 ----
  await pt("(vlax-curve-getstartpoint pl)", [0, 0, 0], "polyline: start point is the first vertex");
  await pt("(vlax-curve-getendpoint pl)", [20, 10, 0], "polyline: end point is the last vertex");
  await num("(vlax-curve-getstartparam pl)", 0, "polyline: start parameter is 0");
  await num("(vlax-curve-getendparam pl)", 3, "polyline: end parameter is the segment count, 3");
  await pt("(vlax-curve-getpointatparam pl 1.5)", [10, 5, 0], "polyline: parameter 1.5 is halfway up the second segment");
  await pt("(vlax-curve-getpointatparam pl 2.25)", [12.5, 10, 0], "polyline: parameter 2.25 is a quarter along the third segment");
  await num("(vlax-curve-getparamatpoint pl (list 10 5 0))", 1.5, "polyline: parameter of (10 5) is 1.5");
  await num("(vlax-curve-getdistatparam pl 1.5)", 15, "polyline: distance at parameter 1.5 is 10 + 5 = 15");
  await num("(vlax-curve-getdistatparam pl 2.25)", 22.5, "polyline: distance at parameter 2.25 is 20 + 2.5 = 22.5");
  await num("(vlax-curve-getparamatdist pl 15)", 1.5, "polyline: parameter at distance 15 is 1.5");
  await pt("(vlax-curve-getpointatdist pl 22.5)", [12.5, 10, 0], "polyline: point at distance 22.5 is (12.5 10)");
  await num("(vlax-curve-getdistatpoint pl (list 10 5 0))", 15, "polyline: distance to (10 5) is 15");
  await pt("(vlax-curve-getclosestpointto pl (list 5 -3 0))", [5, 0, 0], "polyline: closest point to (5 -3) is (5 0) on the first segment");
  await pt("(vlax-curve-getclosestpointto pl (list 25 5 0))", [20, 10, 0], "polyline: closest point to (25 5) is the last vertex (20 10)");
  await pt("(vlax-curve-getclosestpointtoprojection pl (list 25 5 0))", [20, 10, 0], "polyline: plan closest point to (25 5) is (20 10)");
  await pt("(vlax-curve-getfirstderiv pl 1.5)", [0, 10, 0], "polyline: first derivative on the second segment is (0 10)");
  await pt("(vlax-curve-getsecondderiv pl 1.5)", [0, 0, 0], "polyline: second derivative is zero");
  await num("(vlax-curve-getarea pl)", 0, "polyline: area of an open polyline is 0");
  await isNil("(vlax-curve-isclosed pl)", "polyline: not closed");
  await isNil("(vlax-curve-isperiodic pl)", "polyline: not periodic");
  await isT("(vlax-curve-isplanar pl)", "polyline: planar");
  await pt("(vlax-curve-getpointatparam pl 3)", [20, 10, 0], "polyline: parameter 3 is the last vertex");

  // ---- the closed square: side 10, four segments ----
  await num("(vlax-curve-getendparam sq)", 4, "closed polyline: end parameter is its segment count, 4");
  await num("(vlax-curve-getarea sq)", 100, "closed polyline: area is 10 x 10 = 100");
  await isT("(vlax-curve-isclosed sq)", "closed polyline: closed");
  await isT("(vlax-curve-isperiodic sq)", "closed polyline: periodic");
  await pt("(vlax-curve-getpointatparam sq 3.5)", [0, 5, 0], "closed polyline: parameter 3.5 is halfway down the closing side");
  await pt("(vlax-curve-getendpoint sq)", [0, 0, 0], "closed polyline: end point is the start");
  await num("(vlax-curve-getdistatparam sq 4)", 40, "closed polyline: distance at the end is the perimeter, 40");

  // ---- an entity name works where an object does ----
  await pt("(vlax-curve-getstartpoint (vlax-vla-object->ename ln))", [0, 0, 0], "an Ename works where an object does");
  await num("(vlax-curve-getendparam (vlax-vla-object->ename ci))", 2 * PI, "an Ename of a circle gives its end parameter");
  await pt("(vlax-curve-getpointatparam (vlax-vla-object->ename pl) 0.5)", [5, 0, 0], "an Ename of a polyline gives points too");

  // ---- a feet drawing: the curve works in the drawing's own units ----
  {
    const f = kit({ units: "ftin" });
    await f.it.evalText("(setq ms (vla-get-modelspace (vla-get-activedocument (vlax-get-acad-object))))");
    await f.it.evalText("(setq ln (vla-addline ms (vlax-3d-point 0 0 0) (vlax-3d-point 3 4 0)))");
    const len = Number(await f.it.evalText("(vlax-curve-getendparam ln)"));
    near(len, 5, "a line in a feet drawing: its end parameter is 5 in drawing units");
    ok(true, "a line in a feet drawing: its end parameter is 5 in drawing units");
    const p = toArray(await f.it.evalText("(vlax-curve-getpointatdist ln 2.5)")).map(Number);
    near(p[0] ?? NaN, 1.5, "a feet drawing: point at 2.5, x");
    near(p[1] ?? NaN, 2, "a feet drawing: point at 2.5, y");
    ok(true, "a feet drawing: point at 2.5 along the line");
  }

  // ---- a plain list is not a curve ----
  const err = await k.run("(vlax-curve-getstartpoint (list 1 2))");
  ok(err.startsWith("ERROR:"), "a plain list is not a curve");

  done("lisp vla curves");
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
