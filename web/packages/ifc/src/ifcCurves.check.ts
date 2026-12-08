// Checks the IFC curve evaluator (ifcCurves.ts) under Node. Run from web/:
//   npx tsx packages/ifc/src/ifcCurves.check.ts
// The evaluator is run on its own, over a small STEP model written here in code (millimetres): a placement chain,
// an untrimmed circle and ellipse, a trimmed circle by parameter and by Cartesian points (both senses, the reversed one checked against IfcOpenShell), a trimmed
// ellipse, a trimmed line by parameter and by point, a polyline, indexed poly curves (segments in and out of the
// points' order, arcs through three points either way round, and with no segments read), a
// composite curve of an IfcCompositeCurve of trimmed segments, and a curve it can't read (counted, not drawn).
// Each assertion prints what it proves. Nothing is read from a public file here.

import type { IfcAPI } from "web-ifc";
import { curveReader, CHORDS, parseIndexedSegments, type Curve, type Frame, type IndexedSegment } from "./ifcCurves.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps;

// the model: lengths in millimetres (the measures below say so), angles in radians
const body = `#1=IFCCARTESIANPOINT((1000.,2000.));
#2=IFCAXIS2PLACEMENT2D(#1,$);
#3=IFCCARTESIANPOINT((0.,0.));
#4=IFCAXIS2PLACEMENT2D(#3,$);
#5=IFCCIRCLE(#4,1000.);
#6=IFCCARTESIANPOINT((500.,0.));
#7=IFCAXIS2PLACEMENT2D(#6,$);
#8=IFCELLIPSE(#7,2000.,1000.);
#9=IFCTRIMMEDCURVE(#5,(IFCPARAMETERVALUE(0.)),(IFCPARAMETERVALUE(1.5707963267949)),.T.,.PARAMETER.);
#10=IFCCARTESIANPOINT((1000.,0.));
#11=IFCCARTESIANPOINT((0.,1000.));
#12=IFCTRIMMEDCURVE(#5,(#10),(#11),.F.,.CARTESIAN.);
#13=IFCTRIMMEDCURVE(#8,(IFCPARAMETERVALUE(0.)),(IFCPARAMETERVALUE(3.1415926535898)),.T.,.PARAMETER.);
#14=IFCCARTESIANPOINT((0.,0.));
#15=IFCDIRECTION((1.,0.));
#16=IFCVECTOR(#15,1000.);
#17=IFCLINE(#14,#16);
#18=IFCTRIMMEDCURVE(#17,(IFCPARAMETERVALUE(0.)),(IFCPARAMETERVALUE(2000.)),.T.,.PARAMETER.);
#19=IFCCARTESIANPOINT((1000.,0.));
#20=IFCCARTESIANPOINT((3000.,0.));
#21=IFCTRIMMEDCURVE(#17,(#19),(#20),.T.,.CARTESIAN.);
#22=IFCCARTESIANPOINT((0.,0.));
#23=IFCCARTESIANPOINT((0.,500.));
#24=IFCCARTESIANPOINT((500.,500.));
#25=IFCPOLYLINE((#22,#23,#24));
#26=IFCCARTESIANPOINTLIST2D(((0.,0.),(1000.,0.),(1000.,1000.)));
#27=IFCINDEXEDPOLYCURVE(#26,(IFCLINEINDEX((1,2)),IFCLINEINDEX((2,3))),$);
#28=IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,.T.,#9);
#29=IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,.T.,#18);
#30=IFCCOMPOSITECURVE((#28,#29),.F.);
#31=IFCPOLYNOMIALCURVE($,$,$);
#32=IFCCARTESIANPOINTLIST2D(((0.,0.),(1000.,0.),(0.,1000.),(1000.,1000.)));
#33=IFCINDEXEDPOLYCURVE(#32,(IFCLINEINDEX((1,3)),IFCLINEINDEX((3,4)),IFCLINEINDEX((4,2)),IFCLINEINDEX((2,1))),$);
#34=IFCCARTESIANPOINTLIST2D(((1000.,0.),(0.,1000.),(-1000.,0.),(0.,-1000.)));
#35=IFCINDEXEDPOLYCURVE(#34,(IFCARCINDEX((1,2,3)),IFCLINEINDEX((3,4))),$);
#36=IFCINDEXEDPOLYCURVE(#34,(IFCARCINDEX((1,4,3))),$);
`;

// the scene is a STEP file of the lines above, with a unit block: millimetres and radians
const text = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');
FILE_NAME('curves.ifc','',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#100=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#101=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);
#102=IFCUNITASSIGNMENT((#100,#101));
${body}ENDSEC;
END-ISO-10303-21;
`;

// web-ifc under Node, initialised as its module does by default (ifcReader() fetches its WebAssembly in a page)
const lib = await import("web-ifc");
const api: IfcAPI = new lib.IfcAPI();
await api.Init();
const model = api.OpenModel(enc(text), { COORDINATE_TO_ORIGIN: false });
// an indexed curve's segments from the text, as the IFC reader reads them (web-ifc gives them as nulls)
const segmentsOf = (id: number): IndexedSegment[] | null => {
  const l = new RegExp(`(?:^|\\n)#${id}=IFCINDEXEDPOLYCURVE\\(([^;]*);`).exec(body);
  return l ? parseIndexedSegments(l[1]) : null;
};
const curves = curveReader(api, model, { mmPerLength: 1, radPerAngle: 1, segmentsOf });
/** a reader given no segments: its indexed curves are drawn in their points' order */
const bare = curveReader(api, model, { mmPerLength: 1, radPerAngle: 1 });

const poly = (cs: Curve[]): number[][] => {
  const c = cs[0];
  return c && c.kind === "poly" ? c.points : [];
};
const close = (p: number[] | undefined, x: number, y: number): boolean => !!p && near(p[0], x, 1e-3) && near(p[1], y, 1e-3);

try {
  // a placement chain: a circle centred at (1000, 2000) through the placement of a 2D axis
  const f: Frame | null = curves.frame(2);
  check(f !== null && near(f.t[0], 1000) && near(f.t[1], 2000) && near(f.r[0], 1) && near(f.r[4], 1), "a 2D axis placement gives its translation and an identity rotation");

  // an untrimmed circle of radius 1000 round its origin (closed, so the first and last points agree)
  const circle = poly(curves.curves(5));
  check(circle.length > 90 && close(circle[0], 1000, 0) && close(circle[circle.length - 1], 1000, 0), `an untrimmed circle is a closed loop of ${circle.length} points from (1000, 0)`);
  // the untrimmed ellipse has semi-axes 2000 along x and 1000 along y, centred at (500, 0)
  const ell = poly(curves.curves(8));
  const xs = ell.map((p) => p[0]);
  const ys = ell.map((p) => p[1]);
  check(near(Math.max(...xs), 2500, 1) && near(Math.min(...xs), -1500, 1) && near(Math.max(...ys), 1000, 1), `an ellipse runs 2000 along x and 1000 along y about (500, 0) (x ${Math.min(...xs).toFixed(1)}..${Math.max(...xs).toFixed(1)}, y max ${Math.max(...ys).toFixed(1)})`);

  // a quarter of the circle by parameter, from (1000, 0) to (0, 1000)
  const quarter = poly(curves.curves(9));
  check(close(quarter[0], 1000, 0) && close(quarter[quarter.length - 1], 0, 1000), "a trimmed circle by parameter runs from its start angle to its end (a quarter, (1000, 0) to (0, 1000))");

  // the same trims by Cartesian points, with the sense reversed: from the first point clockwise round to the second, three
  // quarters through (0, -1000) and (-1000, 0), as IfcOpenShell 0.8 draws it
  const cartesian = poly(curves.curves(12));
  const below = cartesian.some((p) => close(p, 0, -1000)) && cartesian.some((p) => close(p, -1000, 0));
  check(close(cartesian[0], 1000, 0) && close(cartesian[cartesian.length - 1], 0, 1000) && below, "a trimmed circle by points, with the sense reversed, runs clockwise from the first point round to the second (three quarters)");

  // a trimmed ellipse: a half of its parameter range, from (2500, 0) to (-1500, 0) through (500, 1000)
  const half = poly(curves.curves(13));
  check(close(half[0], 2500, 0) && close(half[half.length - 1], -1500, 0) && Math.max(...half.map((p) => p[1])) > 999 && Math.max(...half.map((p) => p[1])) < 1000.001, "a trimmed ellipse runs its half from its semi-axis end (2500, 0) to (-1500, 0), and its top reaches y = 1000");

  // a trimmed line by parameter, from 0 to 2000 along x; then by points from (1000, 0) to (3000, 0)
  const lineP = poly(curves.curves(18));
  check(lineP.length === 2 && close(lineP[0], 0, 0) && close(lineP[1], 2000, 0), "a line trimmed by parameter runs 2000 mm along its direction");
  const lineC = poly(curves.curves(21));
  check(lineC.length === 2 && close(lineC[0], 1000, 0) && close(lineC[1], 3000, 0), "a line trimmed by two points runs between their projections");

  // a polyline and an indexed poly curve keep their points in order
  const pl = poly(curves.curves(25));
  check(pl.length === 3 && close(pl[1], 0, 500) && close(pl[2], 500, 500), "a polyline keeps its three points in order");
  const idx = poly(curves.curves(27));
  check(idx.length === 3 && close(idx[1], 1000, 0) && close(idx[2], 1000, 1000), "an indexed poly curve with its segments in order reads its coordinate list (3 points, the second at (1000, 0))");

  // segments that take the points out of order: a rectangle by its segments, not the zigzag its point list makes
  const rect = poly(curves.curves(33));
  const want = [[0, 0], [0, 1000], [1000, 1000], [1000, 0], [0, 0]];
  check(rect.length === 5 && want.every((w, i) => close(rect[i], w[0], w[1])), `an indexed curve's line segments are followed in their order, not the point list's (${rect.map((p) => p.slice(0, 2).join(",")).join(" ")})`);
  // an arc segment through three points: the upper half of a circle of 1000, then a line on to (0, -1000)
  const arc = poly(curves.curves(35));
  const onArc = arc.slice(0, -1).every((p) => near(Math.hypot(p[0], p[1]), 1000, 1e-6));
  check(arc.length > 10 && close(arc[0], 1000, 0) && onArc && Math.max(...arc.map((p) => p[1])) > 999.9 && close(arc[arc.length - 2], -1000, 0) && close(arc[arc.length - 1], 0, -1000), `an arc segment is drawn as the arc through its three points, then the line segment after it (${arc.length} points)`);
  const lower = poly(curves.curves(36));
  check(lower.length > 10 && Math.min(...lower.map((p) => p[1])) < -999.9 && Math.max(...lower.map((p) => p[1])) < 1e-6 && close(lower[lower.length - 1], -1000, 0), "an arc whose middle point is below runs the lower half, clockwise");
  // with no segments to read, the points are drawn in their list's order and the chords are said
  const zig = poly(bare.curves(33));
  check(zig.length === 4 && close(zig[1], 1000, 0) && bare.skipped[CHORDS] === 1, "with no segments read, an indexed curve's points are drawn in list order and counted as chords");

  // a composite curve: two trimmed segments joined end to end, the second starts where the first ends
  const comp = poly(curves.curves(30));
  check(comp.length > 2 && close(comp[0], 1000, 0) && comp.some((p) => close(p, 0, 1000)) && close(comp[comp.length - 1], 2000, 0), `a composite curve runs its segments one after another: the quarter circle, then the line to (2000, 0) (${comp.length} points)`);

  // a curve Rodeo doesn't read is counted, not drawn
  const none = curves.curves(31);
  check(none.length === 0 && Object.values(curves.skipped).reduce((a, b) => a + b, 0) >= 1, `a polynomial curve with no coefficients gives nothing and is counted (${JSON.stringify(curves.skipped)})`);
} finally {
  api.CloseModel(model);
}

console.log(failures ? `${failures} check(s) failed` : "all checks passed");
if (failures) process.exit(1);
