// Checks the exact areas of IFC boundaries with arcs (ifcArcArea.ts) and the arc pieces the curve reader keeps
// (ifcCurves.ts, CurveReader.pieces) under Node. Run from web/:
//   npx tsx packages/ifc/src/ifcArcArea.check.ts
// Every shape is written here in code, in millimetres, in IFC2X3 as the Clinic file is: a full disc, a disc with a hole, a
// half disc and a quarter disc (trimmed by parameter, by point, and traversed backwards), a clockwise arc (a sense of false,
// three quarters of the turn), an arc profile extruded (alone and with a line), a degree-unit arc as the Clinic's own, and,
// as a control, an ellipse (no exact piece) and an open composite (no closed loop). Each area is set against its closed form,
// to 1e-6 mm² (absolute), which is far tighter than the 1e-6 m² the import check holds the Clinic to. The drawing points are
// checked too, so the pieces did not change what drawing callers get. What each assertion proves is printed beside it.

import type { IfcAPI } from "web-ifc";
import { curveReader, type CurvePiece } from "./ifcCurves.ts";
import { exactArea, exactLength, isClosedLoop } from "./ifcArcArea.ts";
import { surfaceArea } from "./ifcBoundaries.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const TOL = 1e-6;
const PI = Math.PI;
/** a STEP real: fixed point, so the parser never sees an exponent it can't read */
const num = (v: number): string => v.toFixed(16);

// the STEP lines, numbered as they are added
const lines: string[] = [];
let next = 1;
const add = (text: string): number => {
  const id = next++;
  lines.push(`#${id}=${text};`);
  return id;
};
const pt = (x: number, y: number): number => add(`IFCCARTESIANPOINT((${num(x)},${num(y)}))`);
/** a 2D frame at (x, y), its x axis along (1, 0) */
const frame = (x: number, y: number): number => add(`IFCAXIS2PLACEMENT2D(#${pt(x, y)},#${add("IFCDIRECTION((1.,0.))")})`);
const circle = (pl: number, r: number): number => add(`IFCCIRCLE(#${pl},${num(r)})`);
const ellipse = (pl: number, a: number, b: number): number => add(`IFCELLIPSE(#${pl},${num(a)},${num(b)})`);
/** a trimmed curve by parameter (angles in the file's unit) or by point (ids of points) */
const trimmedParam = (c: number, t1: number, t2: number, same: boolean): number =>
  add(`IFCTRIMMEDCURVE(#${c},(IFCPARAMETERVALUE(${num(t1)})),(IFCPARAMETERVALUE(${num(t2)})),.${same ? "T" : "F"}.,.PARAMETER.)`);
const trimmedPoint = (c: number, p1: number, p2: number, same: boolean): number =>
  add(`IFCTRIMMEDCURVE(#${c},(#${p1}),(#${p2}),.${same ? "T" : "F"}.,.CARTESIAN.)`);
const poly = (...ids: number[]): number => add(`IFCPOLYLINE((${ids.map((i) => `#${i}`).join(",")}))`);
/** a composite of segments, each (parent curve, same sense) */
const composite = (...segs: [number, boolean][]): number =>
  add(`IFCCOMPOSITECURVE((${segs.map(([p, same]) => `#${add(`IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,.${same ? "T" : "F"}.,#${p})`)}`).join(",")}),.F.)`);
/** a curve-bounded plane on the z-plane at the origin, with its outer boundary and inner ones */
const plane = (outer: number, inners: number[] = []): number => {
  const pl = add(`IFCPLANE(#${add("IFCAXIS2PLACEMENT3D(#1,$,$)")})`);
  return add(`IFCCURVEBOUNDEDPLANE(#${pl},#${outer},(${inners.map((i) => `#${i}`).join(",")}))`);
};
/** an extruded arc profile: the swept curve, its depth (file units), on the z axis from the origin */
const extrusion = (curve: number, depth: number): number => {
  const axis = add("IFCAXIS2PLACEMENT3D(#1,$,$)");
  const dir = add("IFCDIRECTION((0.,0.,1.))");
  const profile = add(`IFCARBITRARYOPENPROFILEDEF(.CURVE.,$,#${curve})`);
  return add(`IFCSURFACEOFLINEAREXTRUSION(#${profile},#${axis},#${dir},${num(depth)})`);
};

// the origin point is #1, so the first line of the file is the origin
add("IFCCARTESIANPOINT((0.,0.))");

const R = 1000;
const D = 2000;
const at = frame(0, 0);
const disc = circle(at, R);
const hole = circle(at, 500);
const diskArea = plane(disc);
const holed = plane(disc, [hole]);

// half disc: the upper arc from (R, 0) to (-R, 0), then the diameter back
const halfArc = trimmedParam(disc, 0, PI, true);
const halfDisc = plane(composite([halfArc, true], [poly(pt(-R, 0), pt(R, 0)), true]));

// quarter disc by parameter and by point, the same arc, with a radius each way
const quarterParam = trimmedParam(disc, 0, PI / 2, true);
const qp1 = pt(R, 0);
const qp2 = pt(0, R);
const quarterPoint = trimmedPoint(disc, qp1, qp2, true);
const quarterLoop = (arc: number): number => composite([arc, true], [poly(qp2, pt(0, 0)), true], [poly(pt(0, 0), qp1), true]);
const quarterByParam = plane(quarterLoop(quarterParam));
const quarterByPoint = plane(quarterLoop(quarterPoint));

// the same quarter disc traversed the other way: its three segments reversed, the arc with a sense of false
const backPoly = poly(pt(0, 0), qp1);
const backRadius = poly(pt(0, 0), qp2);
const backArc = trimmedPoint(disc, qp1, qp2, true);
const reversed = plane(composite([backPoly, false], [backRadius, true], [backArc, false]));

// a clockwise arc: the sense false trims 0 to π/2 run clockwise, round the three quarters the long way, closed by the chord
const cwArc = trimmedParam(disc, 0, PI / 2, false);
const cwLoop = plane(composite([cwArc, true], [poly(qp2, qp1), true]));

// the same disc, centred away from the origin: the segment terms do not depend on the origin
const offset = frame(5000, -3000);
const offDisc = circle(offset, R);
const offQuarter = trimmedParam(offDisc, 0, PI / 2, true);
const offQ1 = pt(5000 + R, -3000);
const offQ2 = pt(5000, -3000 + R);
const offLoop = plane(composite([offQuarter, true], [poly(offQ2, pt(5000, -3000)), true], [poly(pt(5000, -3000), offQ1), true]));

// an arc profile extruded: a quarter arc of radius R, depth D: R·π/2·D (the whole disc's area, πR², as the quarter's sweep is π/2)
const arcProfile = extrusion(quarterParam, D);
// an arc profile with a line after it: (R·π/2 + 500) run length, times D
const lineAfter = extrusion(composite([quarterParam, true], [poly(qp2, pt(0, R + 500)), true]), D);

// an ellipse and an open composite, the controls with no exact piece
const ell = ellipse(at, R, 500);
const ellipsePlane = plane(ell);
const openComp = composite([quarterParam, true], [poly(pt(0, R - 1), pt(0, 0)), true]);

// the Clinic's own arc: a degree-unit trimmed circle (the trims in degrees, the file's conversion factor)
const clinicPl = frame(-23.80309203144374, 31.72943162025945);
const clinicCircle = circle(clinicPl, 4932);
const clinicTrim = trimmedParam(clinicCircle, 323.1396300815342, 36.8603699184677, true);
const clinicSurface = extrusion(clinicTrim, 4680);

const text = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');
FILE_NAME('arcs.ifc','',(''),(''),'','','');
FILE_SCHEMA(('IFC2X3'));
ENDSEC;
DATA;
${lines.join("\n")}
ENDSEC;
END-ISO-10303-21;
`;

const lib = await import("web-ifc");
const api: IfcAPI = new lib.IfcAPI();
await api.Init();
const model = api.OpenModel(enc(text), { COORDINATE_TO_ORIGIN: false });
const line = (id: number): Record<string, unknown> => api.GetLine(model, id) as Record<string, unknown>;
const className = (id: number): string => api.GetNameFromTypeCode(api.GetLineType(model, id)).toUpperCase();
const curves = curveReader(api, model, { mmPerLength: 1, radPerAngle: 1 });
const degrees = curveReader(api, model, { mmPerLength: 1, radPerAngle: 0.01745329251994328 });

/** a boundary's area in mm², or NaN when it is not measured */
const areaOf = (surface: number, reader = curves): number => {
  const r = surfaceArea(surface, line, className, reader, 1);
  return "mm2" in r ? r.mm2 : NaN;
};
const exp = (x: number, want: number): boolean => Math.abs(x - want) <= TOL;

try {
  // the drawing points are the same as before: a quarter arc's points run from (R, 0) to (0, R) and there are several
  const drawn = curves.curves(quarterParam);
  const dp = drawn[0]?.kind === "poly" ? drawn[0].points : [];
  check(dp.length > 8 && exp(dp[0][0], R) && exp(dp[0][1], 0) && exp(dp[dp.length - 1][0], 0) && exp(dp[dp.length - 1][1], R), `a quarter arc still gives drawing points (${dp.length} points from (${dp[0]?.[0]}, ${dp[0]?.[1]}) to (${dp[dp.length - 1]?.[0]}, ${dp[dp.length - 1]?.[1]}))`);

  check(exp(areaOf(diskArea), PI * R * R), `a whole circle as an outer boundary has the area πR² = ${(PI * R * R).toFixed(6)} mm² (got ${areaOf(diskArea).toFixed(9)}; a chord-sampled circle is off by about 0.1%)`);
  check(exp(areaOf(holed), PI * (R * R - 500 * 500)), `a disc of 1000 mm less its 500 mm hole is π(R² − r²) = ${(PI * (R * R - 250000)).toFixed(6)} mm² (got ${areaOf(holed).toFixed(9)})`);
  check(exp(areaOf(halfDisc), PI * R * R / 2), `a half disc, its arc from (R, 0) to (-R, 0) by parameter 0 to π, closed by the diameter: πR²/2 = ${(PI * R * R / 2).toFixed(6)} mm² (got ${areaOf(halfDisc).toFixed(9)})`);
  check(exp(areaOf(quarterByParam), PI * R * R / 4), `a quarter disc with its two radii: πR²/4 = ${(PI * R * R / 4).toFixed(6)} mm² (got ${areaOf(quarterByParam).toFixed(9)}); its chord triangle R²/2 and the segment ½R²(π/2 − 1) add to it`);
  check(exp(areaOf(quarterByPoint), PI * R * R / 4), `the same quarter trimmed by its two Cartesian points gives the same area as by parameter (${areaOf(quarterByPoint).toFixed(9)} mm²)`);
  check(exp(areaOf(reversed), PI * R * R / 4), `the quarter disc traversed the other way (its segments reversed, the arc with a sense of false) has the same area, so the sign is read (${areaOf(reversed).toFixed(9)} mm²)`);
  check(exp(areaOf(cwLoop), 3 * PI * R * R / 4 + R * R / 2), `a clockwise arc (sense false, three quarters of the turn) closed by the chord encloses 3πR²/4 + R²/2 = ${(3 * PI * R * R / 4 + R * R / 2).toFixed(6)} mm² (got ${areaOf(cwLoop).toFixed(9)}); the arc's sense is read as IfcOpenShell 0.8 draws it`);
  check(exp(areaOf(offLoop), PI * R * R / 4), `the quarter disc centred at (5000, -3000) mm has the same area: the segment terms do not depend on the origin (${areaOf(offLoop).toFixed(9)} mm²)`);

  // the same shapes as an IFC4 file, whose flags web-ifc gives wrapped ({ value }): the clockwise arc reads the same way
  const model4 = api.OpenModel(enc(text.replace("FILE_SCHEMA(('IFC2X3'))", "FILE_SCHEMA(('IFC4'))")), { COORDINATE_TO_ORIGIN: false });
  const cw4 = curveReader(api, model4, { mmPerLength: 1, radPerAngle: 1 }).pieces(cwArc);
  check(cw4 !== null && cw4[0].kind === "arc" && exp(cw4[0].sweep, -3 * PI / 2), `the same clockwise arc in an IFC4 file (flags wrapped) has sweep −3π/2 too (${cw4?.[0] && cw4[0].kind === "arc" ? cw4[0].sweep.toFixed(12) : "none"} rad)`);

  const arcPieces = curves.pieces(quarterParam);
  check(arcPieces !== null && arcPieces.length === 1 && arcPieces[0].kind === "arc" && exp(arcPieces[0].radius, R) && exp(arcPieces[0].sweep, PI / 2), `a trimmed circle keeps its arc: radius ${R} mm and sweep π/2 (${arcPieces?.[0] && arcPieces[0].kind === "arc" ? arcPieces[0].sweep.toFixed(12) : "none"} rad)`);
  check(arcPieces !== null && arcPieces[0].kind === "arc" && exp(arcPieces[0].centre[0], 0) && exp(arcPieces[0].normal[2], 1), "its centre is the placement's origin and its normal is +z");
  check(areaOf(arcProfile) === PI * R * R, `an arc profile of radius ${R} mm, a quarter turn long, extruded ${D} mm, has the area R·π/2·D = πR² = ${(PI * R * R).toFixed(6)} mm² (got ${areaOf(arcProfile).toFixed(9)})`);
  check(exp(areaOf(lineAfter), (R * PI / 2 + 500) * D), `an arc profile with a 500 mm line after it has length (Rπ/2 + 500) × D = ${((R * PI / 2 + 500) * D).toFixed(6)} mm² (got ${areaOf(lineAfter).toFixed(9)})`);

  // the Clinic's arc: its trims in degrees with the file's conversion factor, as Clinic_A_20110906's boundary 21424 has them
  const span = ((36.8603699184677 - 323.1396300815342 + 360) % 360) * 0.01745329251994328;
  const clinicWant = 4932 * span * 4680;
  const clinicGot = areaOf(clinicSurface, degrees);
  check(exp(clinicGot, clinicWant), `the Clinic's arc (R 4932 mm, trims 323.14° to 36.86° in degrees, depth 4680 mm) has the closed form R·θ·D = ${clinicWant.toFixed(6)} mm² (got ${clinicGot.toFixed(9)}; its span is ${(span * 180 / PI).toFixed(6)}°)`);

  const pieceLength = exactLength(arcPieces ?? []);
  check(exp(pieceLength, R * PI / 2), `exactLength of the quarter arc is R·π/2 = ${(R * PI / 2).toFixed(6)} mm (got ${pieceLength.toFixed(9)})`);

  const ellipseArea = areaOf(ellipsePlane);
  check(curves.pieces(ell) === null && Math.abs(ellipseArea - PI * R * 500) / (PI * R * 500) < 1e-3, `an ellipse has no exact piece (pieces null), so it is measured as before, by its points, within 0.1% of πab = ${(PI * R * 500).toFixed(3)} mm² (got ${ellipseArea.toFixed(3)})`);
  check(curves.pieces(openComp) === null, "an open composite (a joint 1 mm short of its end) gives no pieces, so it is not measured exactly");

  // the closed-loop test and the area of a loop given as pieces, built by hand
  const sq: CurvePiece[] = [
    { kind: "line", from: [0, 0, 0], to: [10, 0, 0] },
    { kind: "line", from: [10, 0, 0], to: [10, 10, 0] },
    { kind: "line", from: [10, 10, 0], to: [0, 10, 0] },
    { kind: "line", from: [0, 10, 0], to: [0, 0, 0] },
  ];
  check(isClosedLoop(sq) && exp(exactArea(sq) ?? NaN, 100), "a square of straight pieces is one closed loop of 100 mm²");
  check(exactArea(sq.slice(0, 3)) === null, "three of its sides are not a closed loop, so no exact area is given");
} catch (err) {
  console.log(`FAIL the check threw: ${String(err)}`);
  failures++;
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
