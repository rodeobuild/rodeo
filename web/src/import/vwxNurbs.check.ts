// Checks the NURBS curve records (type 111, vwxNurbs.ts) and their plan shape. Run from web/:
//   npx tsx src/import/vwxNurbs.check.ts
// Built in, with no file: a record laid out at the offsets vwxNurbs.ts gives (the nurbs.curve.cubic curve's
// own control points, weights and knots) reads back, its weighted points are unweighted, a quarter circle
// as a rational quadratic lies on its circle, a count that doesn't fit the length is refused, and the plan
// shape is an open polyline whose ends are the curve's and which reaches the curve's own top and bottom.
// ROSETTA_DIR=<vwx-rosetta folder> also reads every type-111 record of the 2023 saves (their lengths must
// add up), and holds nurbs.curve.cubic's free curve against Vectorworks' own cached edges (its 114 child)
// and against the SPLINE of its visible-only DWG export.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { decodeShape } from "@rodeo.build/vwx/geometry";
import { Model } from "@rodeo.build/vwx/model";
import { bodyGeometry } from "@rodeo.build/vwx/model3d";
import type { Rec } from "@rodeo.build/vwx/records";
import { NURBS_CURVE, type NurbsCurve, nurbsCurvePoints, nurbsPlanPoints, readNurbsCurves } from "@rodeo.build/vwx/vwxNurbs";
import { parseDwg } from "@rodeo.build/dwg/read";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** A type-111 record of the curves given: the header and bounds left zero, then the count and each curve. */
function nurbsRecord(curves: { degree: number; points: number[][]; knots: number[]; kind?: number; tail?: number[] }[]): Uint8Array {
  const size = 0x90 + curves.reduce((s, c) => s + 16 + 32 * c.points.length + 8 * c.knots.length + 8 * (c.tail?.length ?? 0), 0);
  const d = new Uint8Array(size);
  const v = new DataView(d.buffer);
  v.setUint32(0x8c, curves.length, true);
  let at = 0x90;
  for (const c of curves) {
    v.setUint32(at, c.points.length, true);
    v.setUint32(at + 4, c.knots.length, true);
    v.setUint32(at + 8, c.degree, true);
    v.setUint32(at + 12, c.kind ?? 0, true);
    at += 16;
    // stored weighted: (x·w, y·w, z·w, w)
    for (const [x, y, z, w] of c.points) [x * w, y * w, z * w, w].forEach((n, i) => v.setFloat64(at + 8 * i, n, true)), (at += 32);
    for (const k of [...c.knots, ...(c.tail ?? [])]) v.setFloat64(at, k, true), (at += 8);
  }
  return d;
}

// nurbs.curve.cubic's curve, unweighted (its third point is stored as 74.25, -11.6875, 20.625, 2.75)
const CUBIC = {
  degree: 3,
  points: [
    [2.5, 1.25, 0.5, 1],
    [14.75, 9.5, 3.25, 1],
    [27, -4.25, 7.5, 2.75],
    [41.5, 12, 1.75, 1],
    [53.25, 3.5, 11, 1],
  ],
  knots: [0, 0, 0, 0, 0.5, 1, 1, 1, 1],
};

{
  const d = nurbsRecord([CUBIC]);
  const curves = readNurbsCurves(d);
  check(curves?.length === 1, "a one-curve record reads one curve");
  const c = curves?.[0] as NurbsCurve;
  check(c?.degree === 3 && c.points.length === 5 && c.knots.length === 9, "its degree, 5 points and 9 knots");
  check(c?.points[2].x === 27 && c.points[2].y === -4.25 && c.points[2].z === 7.5 && c.weights[2] === 2.75, "a weighted point is read unweighted (27, -4.25, 7.5) with its weight 2.75");
  const pts = c ? nurbsCurvePoints(c) : [];
  check(pts.length === 65, `two knot spans give 64 steps (${pts.length} points)`);
  check(pts.length > 0 && pts[0].x === 2.5 && pts[0].y === 1.25 && pts[pts.length - 1].x === 53.25 && pts[pts.length - 1].y === 3.5, "a clamped curve starts and ends at its end points");
  const plan = nurbsPlanPoints(d);
  // the plan keeps the 65 even samples and adds the curve's turning points in x and y
  const keeps = plan !== null && pts.every((q) => plan.some((r) => r.x === q.x && r.y === q.y));
  check(plan !== null && plan.length > 65 && keeps && plan.every((q) => !("z" in q)), `its plan is the points seen from above, with its turning points (${plan?.length} points)`);
  // the curve's highest and lowest y: the plan's are at least a dense sampling's (4000 steps, the most it takes)
  // and within its step's reach of them, where the 65 even samples fall short of the top by 0.007
  const dense = c ? nurbsCurvePoints(c, 4000) : [];
  const top = Math.max(...dense.map((q) => q.y));
  const bottom = Math.min(...dense.map((q) => q.y));
  const planTop = plan ? Math.max(...plan.map((q) => q.y)) : NaN;
  const planBottom = plan ? Math.min(...plan.map((q) => q.y)) : NaN;
  const evenTop = Math.max(...pts.map((q) => q.y));
  check(planTop >= top - 1e-12 && planTop - top < 1e-6 && planBottom <= bottom + 1e-12 && bottom - planBottom < 1e-6 && top - evenTop > 1e-3, `its plan reaches the curve's own top and bottom (top ${planTop.toFixed(6)}, even samples ${evenTop.toFixed(6)})`);
  const shape = decodeShape({ type: NURBS_CURVE, data: d, children: [], parent: undefined } as unknown as Rec);
  check(shape?.kind === "polyline" && !shape.closed && shape.points.length === plan?.length, "a free curve's plan shape is an open polyline");
  const inSolid = decodeShape({ type: NURBS_CURVE, data: d, children: [], parent: { type: 113 } } as unknown as Rec);
  check(inSolid === null, "a generic solid's curve has no plan shape of its own");
  // a quarter circle of radius 10 as a rational quadratic: the middle weight is cos 45°
  const w = Math.SQRT1_2;
  const quarter = readNurbsCurves(nurbsRecord([{ degree: 2, points: [[10, 0, 0, 1], [10, 10, 0, w], [0, 10, 0, 1]], knots: [0, 0, 0, 1, 1, 1] }]));
  const arc = quarter ? nurbsCurvePoints(quarter[0]) : [];
  check(arc.length > 0 && arc.every((q) => Math.abs(Math.hypot(q.x, q.y) - 10) < 1e-12), "a rational quarter circle's points lie on its circle");
  const two = readNurbsCurves(nurbsRecord([CUBIC, { degree: 1, points: [[0, 0, 0, 1], [1, 0, 0, 1]], knots: [0, 0, 1, 1] }]));
  check(two?.length === 2 && two[1].degree === 1, "a two-curve record reads both curves in turn");
  check(nurbsPlanPoints(nurbsRecord([CUBIC, CUBIC])) === null, "curves that don't follow one another have no plan");
  // a straight line kept as its start and its run (kind 2): the second point is the way to the end, and both come again after the knots
  const LINE = { degree: 1, points: [[10, 20, 30, 1], [40, 0, 5, 1]], knots: [0, 0, 1, 1], kind: 2, tail: [10, 20, 30, 40, 0, 5] };
  const line = readNurbsCurves(nurbsRecord([LINE, CUBIC]));
  check(line?.length === 2 && line[0].points[1].x === 50 && line[0].points[1].y === 20 && line[0].points[1].z === 35, "a line kept as its start and its run ends where the run takes it, and the curve after it reads");
  check(readNurbsCurves(nurbsRecord([{ ...LINE, tail: LINE.tail.slice(0, 5) }])) === null, "one whose tail is short is refused");
  const run = nurbsPlanPoints(nurbsRecord([LINE]));
  check(run?.[0].x === 10 && run[0].y === 20 && run[run.length - 1].x === 50 && run[run.length - 1].y === 20, "its plan runs from the one to the other");
  check(nurbsPlanPoints(nurbsRecord([{ ...LINE, points: [[10, 20, 30, 1], [0, 0, 5, 1]] }])) === null, "one straight up has no plan");
  // an outline of several curves: arcs that follow one another round a circle
  const arcs = [0, 1, 2, 3].map((q) => {
    const on = (a: number, r: number): number[] => [r * Math.cos((a * Math.PI) / 4), r * Math.sin((a * Math.PI) / 4), 0];
    return { degree: 2, points: [[...on(2 * q, 10), 1], [...on(2 * q + 1, 10 / w), w], [...on(2 * q + 2, 10), 1]], knots: [0, 0, 0, 1, 1, 1] };
  });
  const round = nurbsPlanPoints(nurbsRecord(arcs));
  check(!!round && round.length > 100 && round.every((q) => Math.abs(Math.hypot(q.x, q.y) - 10) < 1e-9) && round[0].x === round[round.length - 1].x && round[0].y === round[round.length - 1].y, `curves end to end are one outline, closed where it comes back to its start (${round?.length} points)`);
  const ring = decodeShape({ type: NURBS_CURVE, data: nurbsRecord(arcs), children: [], parent: undefined } as unknown as Rec);
  check(ring?.kind === "polyline" && ring.closed, "and its plan shape is closed");
  check(nurbsPlanPoints(nurbsRecord([arcs[0], arcs[2]])) === null, "with one missing it has none");
  const short = nurbsRecord([CUBIC]).subarray(0, 0x90 + 16 + 32 * 5 + 8 * 8);
  check(readNurbsCurves(short) === null, "a record a knot short is refused");
  const long = new Uint8Array(nurbsRecord([CUBIC]).length + 8);
  long.set(nurbsRecord([CUBIC]));
  check(readNurbsCurves(long) === null, "a record with bytes past its curves is refused");
  const bad = nurbsRecord([{ ...CUBIC, knots: CUBIC.knots.slice(0, 8) }]);
  check(readNurbsCurves(bad) === null, "a knot count that isn't points + degree + 1 is refused");
}

const rosetta = process.env.ROSETTA_DIR;
if (rosetta) {
  const files = `${rosetta}/files`;
  let records = 0;
  let read = 0;
  const kinds = new Map<string, number>();
  for (const c of readdirSync(files)) {
    const f = `${files}/${c}/${c}.v2023.vwx`;
    if (!existsSync(f)) continue;
    let model: Model;
    try {
      model = new Model(new Uint8Array(readFileSync(f)), c);
    } catch {
      continue;
    }
    for (const r of model.recs) {
      if (r.type !== NURBS_CURVE) continue;
      records++;
      const curves = readNurbsCurves(r.data);
      if (curves) read++;
      const key = `${r.parent?.type === 31 ? "layer (31)" : r.parent?.type}: ${curves?.map((k) => `${k.points.length}/${k.degree}`).join(" ") ?? "unread"}`;
      kinds.set(key, (kinds.get(key) ?? 0) + 1);
    }
  }
  for (const [k, n] of kinds) console.log(`     parent ${k}  x${n}`);
  check(records > 0 && read === records, `every type-111 record of the corpus reads, lengths adding up (${read} of ${records})`);

  const c = "nurbs.curve.cubic";
  const model = new Model(new Uint8Array(readFileSync(`${files}/${c}/${c}.v2023.vwx`)), c);
  const rec = model.recs.find((r) => r.type === NURBS_CURVE && r.parent?.type !== 113);
  const curve = rec && readNurbsCurves(rec.data)?.[0];
  check(!!curve, `${c}: its free curve reads`);
  if (rec && curve) {
    const dense = nurbsCurvePoints(curve, 4000);
    // the distance from q to the densely sampled curve, segment by segment (in plan when q has no z): 4000 chords,
    // whose own sagitta here is about 5e-6 mm, so a point on the curve between two samples measures up to that
    const nearest = (q: { x: number; y: number; z?: number }): number => {
      let best = Infinity;
      for (let i = 1; i < dense.length; i++) {
        const a = dense[i - 1];
        const b = dense[i];
        const az = q.z === undefined ? 0 : a.z;
        const bz = q.z === undefined ? 0 : b.z;
        const [ux, uy, uz] = [b.x - a.x, b.y - a.y, bz - az];
        const len2 = ux * ux + uy * uy + uz * uz;
        const t = len2 > 0 ? Math.max(0, Math.min(1, ((q.x - a.x) * ux + (q.y - a.y) * uy + ((q.z ?? 0) - az) * uz) / len2)) : 0;
        best = Math.min(best, Math.hypot(a.x + t * ux - q.x, a.y + t * uy - q.y, az + t * uz - (q.z ?? 0)));
      }
      return best;
    };
    const body = rec.children.find((k) => k.type === 114);
    const edges = body ? bodyGeometry(body, model)?.edges : undefined;
    let worst = 0;
    if (edges) for (let i = 0; i < edges.length; i += 3) worst = Math.max(worst, nearest({ x: edges[i], y: edges[i + 1], z: edges[i + 2] }));
    check(!!edges && edges.length > 0 && worst < 1e-4, `${c}: Vectorworks' cached edges lie on the curve (${edges ? edges.length / 3 : 0} points, worst ${worst.toExponential(2)} mm)`);
    const dwg = parseDwg(new Uint8Array(readFileSync(`${files}/${c}/${c}.visible-only.dwg`)));
    const spline = (dwg.entities as unknown as { type: string; shape: { points?: { x: number; y: number }[] } }[]).find((e) => e.type === "SPLINE");
    const sp = spline?.shape.points ?? [];
    const worstDwg = Math.max(...sp.map((q) => nearest(q)));
    check(sp.length > 0 && worstDwg < 1e-5, `${c}: the DWG export's SPLINE lies on it in plan (${sp.length} points, worst ${worstDwg.toExponential(2)} mm)`);
    const shape = model.layers().flatMap((l) => model.objects(l.id)).find((o) => o.type === NURBS_CURVE)?.shape;
    // 65 even samples and its turning points in x and y
    check(shape?.kind === "polyline" && shape.points.length > 65, `${c}: the curve is drawn in plan (${shape?.points.length ?? 0} points)`);
  }
}

if (failures) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nall vwxNurbs checks passed");
