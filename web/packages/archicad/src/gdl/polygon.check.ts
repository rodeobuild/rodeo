// Checks the GDL polygon lists (./polygon.ts): a square outline comes out counter-clockwise and a
// clockwise square becomes counter-clockwise, a -1 row opens a hole that comes out clockwise, a
// square with a square hole triangulates to the area of the frame with every triangle
// counter-clockwise, a full circle (900 centre and 4000 with r, 360) is a 36-gon of the circle's
// area, an arc by centre and angle (4000) and a tangential arc (1000) keep their radius, the status
// codes (relative, polar, tangent-length, radius-arc) move the way they say, and a status code the
// reader does not know is reported, not thrown.
//   npx tsx packages/archicad/src/gdl/polygon.check.ts        (from web/)

import { contours, signedArea, triangulate, type PolyPoint } from "./polygon.ts";
import { defaultState, type Vec2 } from "./runtime.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;
const row = (x: number, y: number, status: number): PolyPoint => ({ x, y, status });
const state = defaultState();

// ---- orientation and holes -----------------------------------------------------------------------

const square = [row(0, 0, 15), row(2, 0, 15), row(2, 2, 15), row(0, 2, 15), row(0, 0, -1)];
{
  const cs = contours(square, state);
  check(cs.length === 1 && cs[0].pts.length === 4, `a closed square is one contour of 4 points (got ${cs.map((c) => c.pts.length).join(",")})`);
  check(signedArea(cs[0].pts) > 0, "the outline comes out counter-clockwise");
  check(cs[0].edgeStatus.every((s) => s === 15), "each edge keeps the bits of the point it starts from");
}
{
  const cw = [row(0, 0, 15), row(0, 2, 15), row(2, 2, 15), row(2, 0, 15), row(0, 0, -1)];
  const cs = contours(cw, state);
  check(signedArea(cs[0].pts) > 0, "a clockwise outline is turned to counter-clockwise");
}
const framed = [
  row(0, 0, 15), row(4, 0, 15), row(4, 4, 15), row(0, 4, 15), row(0, 0, -1),
  row(1, 1, 15), row(1, 3, 15), row(3, 3, 15), row(3, 1, 15), row(1, 1, -1),
];
{
  const cs = contours(framed, state);
  check(cs.length === 2, `a -1 row opens a hole (got ${cs.length} contours)`);
  check(signedArea(cs[1].pts) < 0, "the hole comes out clockwise");
  const tris = triangulate(cs.map((c) => c.pts));
  const all = cs.flatMap((c) => c.pts);
  const area = tris.reduce((s, [a, b, c]) => s + signedArea([all[a], all[b], all[c]]), 0);
  check(near(area, 16 - 4, 1e-9), `a square with a square hole triangulates to 12 (got ${area.toFixed(6)})`);
  check(tris.every(([a, b, c]) => signedArea([all[a], all[b], all[c]]) > 0), "every triangle is counter-clockwise");
  check(tris.length === 8, `a frame of 8 corners makes 8 triangles (got ${tris.length})`);
}

// ---- collinear and repeated points ---------------------------------------------------------------

{
  const pts: Vec2[] = [[0, 0], [1, 0], [2, 0], [2, 0], [2, 2], [0, 2], [0, 1]];
  const tris = triangulate([pts]);
  const area = tris.reduce((s, [a, b, c]) => s + signedArea([pts[a], pts[b], pts[c]]), 0);
  check(near(area, 4, 1e-9), `collinear and repeated points still triangulate to the area 4 (got ${area.toFixed(6)})`);
}

// ---- arcs ----------------------------------------------------------------------------------------

{
  // A circle of radius 0.5: a centre row, then the full-circle row (x = radius, y = 360).
  const circle = [row(0.5, 0, 15), row(0, 0, 900), row(0.5, 360, 4000)];
  const cs = contours(circle, state);
  const area = Math.abs(signedArea(cs[0].pts));
  const ideal = Math.PI * 0.25;
  check(cs.length === 1 && cs[0].pts.length === 36, `a full circle is 36 points (got ${cs.map((c) => c.pts.length).join(",")})`);
  check(Math.abs(area - ideal) / ideal < 0.01, `a full circle's area is within 1% of pi r^2 (got ${area.toFixed(6)} vs ${ideal.toFixed(6)})`);
}
{
  // The 4001 example from the corpus: a quarter arc about the centre B, ending at D.
  const r = 0.03;
  const A: PolyPoint = row(0.009969, 0.370031, 79);
  const B = row(0.009969, 0.340031, 900);
  const C = row(0, 90, 4001);
  const D = row(-0.020031, 0.340031, 79);
  const E = row(-0.020031, 0.009969, 79);
  const cs = contours([A, B, C, D, E, row(0.009969, 0.009969, 900), row(0, 0, -1)], state);
  const c0 = cs[0].pts;
  const centre: Vec2 = [0.009969, 0.340031];
  const onArc = c0.slice(0, c0.length).filter((p) => Math.abs(Math.hypot(p[0] - centre[0], p[1] - centre[1]) - r) < 1e-9);
  check(onArc.length >= 3, `the quarter arc by centre and angle keeps its radius (${onArc.length} points on it)`);
  check(c0.some((p) => near(p[0], A.x, 1e-9) && near(p[1], A.y, 1e-9)), "the arc starts at the point before the 4001 row");
  check(c0.some((p) => near(p[0], D.x, 1e-9) && near(p[1], D.y, 1e-9)), "the arc ends at the next point, D");
}
{
  // 3000: Basin 27's bowl, from (0.0911,-0.168) about (0,0) to the radius through (-0.0911,-0.168). The arc
  // goes the shorter way round (down under the centre), never back up over the rim at y = 0.
  const cs = contours([row(-0.0911, 0, 1), row(0.0911, 0, 1), row(0.0911, -0.168, 1), row(0, 0, 900), row(-0.0911, -0.168, 3000)], state);
  const pts = cs[0].pts;
  const r = Math.hypot(0.0911, 0.168);
  check(Math.min(...pts.map((p) => p[1])) < -r + 0.01, "a 3000 arc swings the short way, down through the bowl's bottom");
  check(Math.max(...pts.map((p) => p[1])) <= 1e-9, "a 3000 arc does not swing the long way round over the rim");
  // A point off the circle only gives the final radius: the arc ends on its circle along that radius.
  const off = contours([row(1, 0, 1), row(0, 0, 900), row(0, 2, 3000)], state)[0].pts;
  check(off.some((p) => near(p[0], 0, 1e-9) && near(p[1], 1, 1e-9)), "a 3000 arc ends on its circle, on the radius through its point");
  check(!off.some((p) => near(p[1], 2, 1e-9)), "a 3000 arc's point off the circle is not drawn");
}
{
  // A tangential arc from (1,0) along +x to (2,1): the circle is centred (1,1) with radius 1.
  const cs = contours([row(0, 0, 15), row(1, 0, 15), row(2, 1, 1000)], state);
  const pts = cs[0].pts;
  const from = pts.findIndex((p) => near(p[0], 1, 1e-9) && near(p[1], 0, 1e-9));
  const onCircle = pts.slice(from).every((p) => Math.abs(Math.hypot(p[0] - 1, p[1] - 1) - 1) < 1e-9);
  check(onCircle, "a tangential arc to (2,1) lies on the circle tangent to the previous segment");
  check(pts.some((p) => near(p[0], 2, 1e-9) && near(p[1], 1, 1e-9)), "a tangential arc ends at its endpoint");
  const mid = pts.find((p) => p[0] > 1.01 && p[1] > 0.01 && p[1] < 0.99);
  check(mid !== undefined, "a tangential arc is divided into segments");
}
{
  // 2000: radius 1 and 90 degrees to the left from (0,0) travelling along +x ends at (1,1).
  const cs = contours([row(0, 0, 15), row(1, 0, 15), row(1, 90, 2000)], state);
  const end = cs[0].pts[cs[0].pts.length - 1];
  check(near(end[0], 2, 1e-6) && near(end[1], 1, 1e-6), `a radius arc of 90 degrees from (1,0) along +x ends at (2,1) (got ${end.map((v) => v.toFixed(4)).join(",")})`);
}

// ---- relative, polar and tangent-length moves ----------------------------------------------------

{
  const cs = contours([row(0, 0, 15), row(1, 0, 100 + 15), row(1, 90, 200 + 15), row(1, 0, 300 + 15), row(0, 0, -1)], state);
  const pts = cs[0].pts;
  check(pts.length === 4, `relative, polar and tangent-length rows make 4 points (got ${pts.length})`);
  check(near(pts[1][0], 1) && near(pts[1][1], 0), "a relative row moves by its dx, dy");
  check(near(pts[2][0], 1) && near(pts[2][1], 1), "a polar row goes its length at its angle");
  check(near(pts[3][0], 1) && near(pts[3][1], 2), "a tangent-length row goes on along the last direction");
}

// ---- edge bits and unknown codes -----------------------------------------------------------------

{
  const cs = contours([row(0, 0, 15), row(1, 0, 0), row(1, 1, 8), row(0, 1, 15), row(0, 0, -1)], state);
  check(cs[0].edgeStatus.join(",") === "15,0,8,15", `each edge takes its start point's bits (got ${cs[0].edgeStatus.join(",")})`);
}
{
  const warned: string[] = [];
  const cs = contours([row(0, 0, 15), row(1, 0, 450), row(1, 1, 15), row(0, 0, -1)], state, (w) => warned.push(w));
  check(warned.length === 1, `an unknown status is reported once (got ${warned.length})`);
  check(cs[0].pts.length === 3, "an unknown status is drawn as a plain vertex");
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
