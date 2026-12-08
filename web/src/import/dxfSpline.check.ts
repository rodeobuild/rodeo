// Checks how SPLINEs are sampled (dxf.ts: nurbsPoints, throughPoints, fitPoints) against the true curves. Run from web/:
//   npx tsx src/import/dxfSpline.check.ts
// The built-in checks need no files: each builds its splines here and compares them with a curve evaluated by a
// second, plainer method (Cox-de Boor's recursion, not de Boor's algorithm), or with what the curve must do (a
// rational circle stays on its circle, a fit spline passes through its fit points).
//
// With SPLINE_ORACLE set to the JSON that dxfSpline.oracle.py writes (ezdxf's true curves for every SPLINE of the
// public DXF folder, and the fit cases), each file's SPLINEs are read and measured against those curves, one row per
// file: the worst distance from Rodeo's points to the curve and from the curve to Rodeo's polyline, both in file units
// and as a fraction of the box diagonal. The fit cases are measured the same way. Run it on a folder of public DXF files:
//   python -I src/import/dxfSpline.oracle.py <dxf folder> <out.json>
//   SPLINE_ORACLE=<out.json> DWG_SAMPLES=<dwg folder> npx tsx src/import/dxfSpline.check.ts
// DWG_SAMPLES (with SPLINE_ORACLE, whose root is the folder of DXF twins) also compares each DWG SPLINE with its DXF twin's, by handle.

import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import type { Pt } from "@rodeo.build/vwx/types";
import { parseDxf, type DxfShape } from "@rodeo.build/dxf/read";
import { parseDwg } from "@rodeo.build/dwg/read";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// ---- the plainer evaluator and the distances the checks measure by --------------------------------------------

/** The point of a (rational) B-spline at t by Cox-de Boor's recursion on each basis function (a second method, on purpose). */
function refPoint(ctrl: readonly Pt[], knots: readonly number[], w: readonly number[], p: number, t: number): Pt {
  const n = ctrl.length;
  const N = (i: number, k: number): number => {
    if (k === 0) return (knots[i] <= t && t < knots[i + 1]) || (t === knots[n] && i === n - 1 && knots[i] < knots[i + 1]) ? 1 : 0;
    const d1 = knots[i + k] - knots[i];
    const d2 = knots[i + k + 1] - knots[i + 1];
    return (d1 === 0 ? 0 : ((t - knots[i]) / d1) * N(i, k - 1)) + (d2 === 0 ? 0 : ((knots[i + k + 1] - t) / d2) * N(i + 1, k - 1));
  };
  let x = 0;
  let y = 0;
  let ws = 0;
  for (let i = 0; i < n; i++) {
    const b = N(i, p) * w[i];
    x += b * ctrl[i].x;
    y += b * ctrl[i].y;
    ws += b;
  }
  return { x: x / ws, y: y / ws };
}

/** Samples of the reference curve at n evenly spaced parameters, the last at the end of the domain. */
function refCurve(ctrl: readonly Pt[], knots: readonly number[], w: readonly number[], p: number, n: number): Pt[] {
  const lo = knots[p];
  const hi = knots[ctrl.length];
  const out: Pt[] = [];
  for (let s = 0; s <= n; s++) out.push(refPoint(ctrl, knots, w, p, s === n ? hi : lo + ((hi - lo) * s) / n));
  return out;
}

function distPointSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const f = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + f * dx), p.y - (a.y + f * dy));
}

/** The distance from p to a polyline (closed: its last segment back to the first point too). */
function distToPolyline(p: Pt, poly: readonly Pt[], closed: boolean): number {
  let best = Infinity;
  const last = closed ? poly.length : poly.length - 1;
  for (let i = 0; i < last; i++) best = Math.min(best, distPointSegment(p, poly[i], poly[(i + 1) % poly.length]));
  return best;
}

/** The worst distance both ways: from each point of a to b's polyline, and from each point of b to a's. */
function worstBothWays(a: readonly Pt[], aClosed: boolean, b: readonly Pt[], bClosed: boolean): { aToB: number; bToA: number } {
  let aToB = 0;
  for (const p of a) aToB = Math.max(aToB, distToPolyline(p, b, bClosed));
  let bToA = 0;
  for (const p of b) bToA = Math.max(bToA, distToPolyline(p, a, aClosed));
  return { aToB, bToA };
}

function diagonalOf(pts: readonly Pt[]): number {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return Math.hypot(maxX - minX, maxY - minY);
}

/** The points of a polyline shape, or null when the entity drew as anything else. */
function polyOf(s: DxfShape | undefined): { points: Pt[]; closed: boolean } | null {
  return s && s.kind === "polyline" ? { points: [...s.points], closed: s.closed } : null;
}

/** A SPLINE entity's DXF text, from its flags, degree, knots, control points (with weights) and fit points. */
function splineDxf(o: {
  flags?: number;
  degree: number;
  knots?: number[];
  ctrl?: Pt[];
  weights?: number[];
  fit?: Pt[];
  tangents?: [Pt, Pt] | null;
}): string {
  const pairs: [number, string][] = [[0, "SPLINE"], [8, "0"], [70, String(o.flags ?? 0)], [71, String(o.degree)]];
  if (o.knots) pairs.push([72, String(o.knots.length)], ...o.knots.map((k): [number, string] => [40, String(k)]));
  if (o.ctrl) {
    pairs.push([73, String(o.ctrl.length)]);
    o.ctrl.forEach((c, i) => {
      pairs.push([10, String(c.x)], [20, String(c.y)]);
      if (o.weights) pairs.push([41, String(o.weights[i])]);
    });
  }
  if (o.fit) {
    pairs.push([74, String(o.fit.length)]);
    for (const f of o.fit) pairs.push([11, String(f.x)], [21, String(f.y)]);
  }
  if (o.tangents) {
    pairs.push([12, String(o.tangents[0].x)], [22, String(o.tangents[0].y)], [13, String(o.tangents[1].x)], [23, String(o.tangents[1].y)]);
  }
  const body = pairs.map(([c, v]) => `${c}\n${v}\n`).join("");
  return `0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1015\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${body}0\nENDSEC\n0\nEOF\n`;
}

/** The shape Rodeo draws for a lone SPLINE built from these pairs, which must be a polyline. */
function drawnSpline(text: string): { points: Pt[]; closed: boolean } | null {
  const d = parseDxf(text);
  const e = d.entities.find((x) => x.type === "SPLINE");
  return polyOf(e?.shape);
}

// ---- built-in: a rational circle, a cubic with a sharp bend, a closed periodic spline ----------------------------

// The tolerance the sampling must hold: 1e-4 of the control points' box diagonal (dxf.ts SPLINE_TOLERANCE).
const TOL = 1e-4;

{
  // a circle of radius 5 at (10, 20) as the rational quadratic NURBS a DXF writer makes
  const r = 5;
  const c = { x: 10, y: 20 };
  const s = Math.SQRT1_2;
  const unit: [number, number, number][] = [[1, 0, 1], [1, 1, s], [0, 1, 1], [-1, 1, s], [-1, 0, 1], [-1, -1, s], [0, -1, 1], [1, -1, s], [1, 0, 1]];
  const ctrl = unit.map(([x, y]) => ({ x: c.x + r * x, y: c.y + r * y }));
  const weights = unit.map((u) => u[2]);
  const knots = [0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 4];
  const d = parseDxf(splineDxf({ flags: 4, degree: 2, knots, ctrl, weights }));
  const e = d.entities.find((x) => x.type === "SPLINE");
  const pl = polyOf(e?.shape);
  const maxDev = pl ? Math.max(...pl.points.map((p) => Math.abs(Math.hypot(p.x - c.x, p.y - c.y) - r))) : Infinity;
  check(pl !== null && maxDev <= TOL * diagonalOf(ctrl), `a rational quadratic circle stays on its circle (${pl?.points.length} points, worst off the radius ${maxDev.toExponential(2)})`);
  check(pl !== null && pl.closed === false && Math.hypot(pl.points[0].x - pl.points[pl.points.length - 1].x, pl.points[0].y - pl.points[pl.points.length - 1].y) < 1e-9, "the circle's curve ends where it began, at its first point");
  // the tolerance needs about 130 chords for this circle; the old 8 a span gave 33 points, with a sagitta of 2 % of the radius
  check(pl !== null && pl.points.length > 100 && pl.points.length < 400, `the circle takes the points its tolerance needs (${pl?.points.length}), not the old 33`);
}

{
  // a cubic with a sharp bend: its curve turns back on itself between its ends (a Cox-de-Boor reference, 200 000 steps)
  const ctrl = [{ x: 0, y: 0 }, { x: 30, y: 100 }, { x: 60, y: 0 }, { x: 90, y: 100 }, { x: 100, y: 0 }];
  const knots = [0, 0, 0, 0, 0.5, 1, 1, 1, 1];
  const w = ctrl.map(() => 1);
  const d = parseDxf(splineDxf({ degree: 3, knots, ctrl }));
  const pl = polyOf(d.entities.find((x) => x.type === "SPLINE")?.shape);
  const ref = refCurve(ctrl, knots, w, 3, 200000);
  const tol = TOL * diagonalOf(ctrl);
  const dev = pl ? worstBothWays(pl.points, false, ref, false) : { aToB: Infinity, bToA: Infinity };
  check(pl !== null && Math.max(dev.aToB, dev.bToA) <= tol, `a cubic with a sharp bend is within ${TOL} of its box diagonal of the true curve (${pl?.points.length} points; Rodeo to curve ${dev.aToB.toExponential(2)}, curve to Rodeo ${dev.bToA.toExponential(2)}, tolerance ${tol.toExponential(2)})`);
  check(pl !== null && pl.points.length > 40 && pl.points.length < 4000, `the bend takes many points where it turns (${pl?.points.length}), within the cap`);
}

{
  // a closed periodic-looking spline as AutoCAD writes it: clamped knots, its last control point its first
  const ctrl = [{ x: 14, y: 2 }, { x: 13.53, y: 2.47 }, { x: 13.49, y: 4.51 }, { x: 16.5, y: 4.5 }, { x: 16.51, y: 1.49 }, { x: 14.47, y: 1.53 }, { x: 14, y: 2 }];
  const knots = [0, 0, 0, 0, 2, 4, 6, 8, 8, 8, 8];
  const w = ctrl.map(() => 1);
  const d = parseDxf(splineDxf({ flags: 1, degree: 3, knots, ctrl }));
  const pl = polyOf(d.entities.find((x) => x.type === "SPLINE")?.shape);
  const ref = refCurve(ctrl, knots, w, 3, 200000);
  const dev = pl ? worstBothWays(pl.points, true, ref, false) : { aToB: Infinity, bToA: Infinity };
  check(pl !== null && pl.closed && Math.max(dev.aToB, dev.bToA) <= TOL * diagonalOf(ctrl), `a closed spline is drawn closed, within tolerance of its curve (${pl?.points.length} points; ${dev.aToB.toExponential(2)} and ${dev.bToA.toExponential(2)})`);
  check(pl !== null && !(Math.hypot(pl.points[0].x - pl.points[pl.points.length - 1].x, pl.points[0].y - pl.points[pl.points.length - 1].y) < 1e-9), "the closed spline's repeated end point is dropped");
}

// ---- built-in: the cap, and fit-point splines through their points --------------------------------------------

{
  // 3000 cubic spans would be more than 4000 points at the tolerance: the cap samples it evenly at 4001 instead
  const n = 3003;
  const ctrl: Pt[] = Array.from({ length: n }, (_, i) => ({ x: i, y: Math.sin(i * 0.7) * 50 }));
  const knots = [0, 0, 0, ...Array.from({ length: n - 2 }, (_, i) => i), n - 3, n - 3, n - 3];
  const p = parseDxf(splineDxf({ degree: 3, knots, ctrl }));
  const pl = polyOf(p.entities.find((x) => x.type === "SPLINE")?.shape);
  check(pl !== null && pl.points.length <= 4001 && pl.points.length > 3000, `a spline past the cap is sampled at the cap (${pl?.points.length} points, at most 4001)`);
}

{
  // fit-point splines: each fit point is on the drawn curve, for each case the fit rule covers
  const wave = [{ x: 0, y: 0 }, { x: 10, y: 4 }, { x: 20, y: 0 }, { x: 30, y: -6 }, { x: 40, y: 2 }];
  const bend = [{ x: 0, y: 0 }, { x: 1, y: 0.01 }, { x: 2, y: 0 }, { x: 3, y: 8 }, { x: 4, y: 0 }, { x: 5, y: 0.01 }, { x: 6, y: 0 }];
  const ring = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 0, y: 0 }];
  const cases: [string, Pt[], number, number, [Pt, Pt] | null][] = [
    ["fit.deg3.open.tangents", wave, 3, 0, [{ x: 1, y: 0.5 }, { x: 1, y: -0.2 }]],
    ["fit.deg3.open.no-tangents", wave, 3, 0, null],
    ["fit.deg3.open.sharp-bend", bend, 3, 0, null],
    ["fit.deg2.open", wave, 2, 0, null],
    ["fit.deg3.closed", ring, 3, 1, null],
    ["fit.deg2.closed", ring, 2, 1, null],
  ];
  for (const [name, pts, degree, flags, tangents] of cases) {
    const pl = drawnSpline(splineDxf({ flags, degree, fit: pts, tangents }));
    const through = pl ? Math.max(...pts.map((f) => distToPolyline(f, pl.points, pl.closed))) : Infinity;
    check(pl !== null && through <= TOL * diagonalOf(pts), `${name}: each fit point is on the drawn curve (${pl?.points.length} points, worst ${through.toExponential(2)})`);
  }
}

// ---- SPLINE_ORACLE: ezdxf's true curves, file by file, and the fit cases -------------------------------------------

type OracleSpline = { handle: string; degree: number; closed: boolean; control: number; knots: number; fit: number; spans: number; box: number; source: string; curve: [number, number][] | null; error: string | null };
type Oracle = {
  root: string;
  files: Record<string, { error: string | null; splines: OracleSpline[] }>;
  fit_cases: { name: string; degree: number; closed: boolean; points: [number, number][]; tangents: [number, number][] | null; cubic_curve: [number, number][]; cubic_box: number; reference: string | null }[];
};

// The DWG's SPLINE 894 in each of the eight example files holds fit points (and an end tangent), not control points,
// so Rodeo draws the cubic through its fit points (they lie on the drawn curve to 0.0004 mm). The DXF twin's control
// curve, AutoCAD's own cache, passes through the two end fit points but 0.2 to 0.4 mm off the middle three, and the
// two curves differ by up to 0.55 mm, about three times the tolerance. Listed here rather than hidden: the check
// prints them as known and does not count them as failures. dxf.md and dwg.md's Open questions say which one is stale is not known.
const KNOWN_DWG_FIT_ONLY = new Set(["AC1012/example_r13 894", "AC1014/example_r14 894", "AC1015/example_2000 894", "AC1018/example_2004 894", "AC1021/example_2007 894", "AC1024/example_2010 894", "AC1027/example_2013 894", "AC1032/example_2018 894"]);

const oraclePath = process.env.SPLINE_ORACLE;
const oracle: Oracle | null = oraclePath ? (JSON.parse(readFileSync(oraclePath, "utf8")) as Oracle) : null;
if (oracle) {
  const toPts = (a: [number, number][]): Pt[] => a.map(([x, y]) => ({ x, y }));
  let total = 0;
  let beforeTotal = 0;
  let afterTotal = 0;
  let worstAll = 0;
  const bad: string[] = [];
  const noKnots: string[] = [];
  for (const [rel, file] of Object.entries(oracle.files)) {
    if (file.error || file.splines.length === 0) continue;
    const abs = join(oracle.root, rel);
    if (!existsSync(abs)) continue;
    const drawing = parseDxf(new Uint8Array(readFileSync(abs)));
    const byHandle = new Map<string, DxfShape>();
    for (const e of drawing.entities) if (e.type === "SPLINE" && e.handle) byHandle.set(e.handle, e.shape);
    let worstFile = 0;
    let worstFileCurveToRodeo = 0;
    let points = 0;
    let before = 0;
    let matched = 0;
    for (const s of file.splines) {
      if (!s.curve) continue;
      const pl = polyOf(byHandle.get(s.handle));
      if (!pl) continue;
      matched++;
      const truth = toPts(s.curve);
      // the curve is an open polyline; a closed spline is drawn closed, with its repeated end point dropped
      const dev = worstBothWays(pl.points, pl.closed, truth, false);
      worstFile = Math.max(worstFile, dev.aToB);
      worstFileCurveToRodeo = Math.max(worstFileCurveToRodeo, dev.bToA);
      points += pl.points.length;
      before += Math.min(4000, Math.max(16, s.spans * 8)) + 1;
      total++;
      if (s.knots === 0) {
        // no knots: ezdxf makes uniform clamped ones, which AutoCAD may not; Rodeo draws the fit points instead
        noKnots.push(`${rel} ${s.handle} (${Math.max(dev.aToB, dev.bToA).toExponential(2)})`);
        continue;
      }
      if (Math.max(dev.aToB, dev.bToA) > TOL * s.box) bad.push(`${rel} ${s.handle}`);
    }
    afterTotal += points;
    beforeTotal += before;
    worstAll = Math.max(worstAll, worstFile, worstFileCurveToRodeo);
    if (matched > 0) console.log(`info  ${rel}: ${matched} SPLINEs, ${points} points (8 a span: ~${before}), Rodeo to curve ${worstFile.toExponential(2)}, curve to Rodeo ${worstFileCurveToRodeo.toExponential(2)}`);
  }
  check(total > 0 && bad.length === 0, `SPLINE_ORACLE: ${total - noKnots.length} SPLINEs with knots are within ${TOL} of their control points' box diagonal of ezdxf's curve, both ways${bad.length ? ` (outside: ${bad.slice(0, 4).join("; ")})` : ""}`);
  console.log(`info  ${noKnots.length} SPLINE without knots (control points only), not compared to a knot rule: ${noKnots.join("; ")}`);
  console.log(`info  points over the public SPLINEs: ${afterTotal} now, ${beforeTotal} at 8 a span (the old rule, from the knot spans)`);

  // the fit cases: Rodeo's fit rule against ezdxf's fit_points_to_cad_cv (degree 3, open) or the cubic it gives (others)
  for (const c of oracle.fit_cases) {
    const pts = c.points.map(([x, y]) => ({ x, y }));
    const tangents = c.tangents ? ([{ x: c.tangents[0][0], y: c.tangents[0][1] }, { x: c.tangents[1][0], y: c.tangents[1][1] }] as [Pt, Pt]) : null;
    const pl = drawnSpline(splineDxf({ flags: c.closed ? 1 : 0, degree: c.degree, fit: pts, tangents }));
    if (!pl) {
      check(false, `${c.name}: Rodeo draws the fit spline`);
      continue;
    }
    const cubic = toPts(c.cubic_curve);
    const dev = worstBothWays(pl.points, pl.closed, cubic, false);
    const worst = Math.max(dev.aToB, dev.bToA);
    if (c.reference) {
      check(worst <= TOL * c.cubic_box, `${c.name}: Rodeo's fit curve is within ${TOL} of its control box of ezdxf's fit_points_to_cad_cv (${pl.points.length} points; ${dev.aToB.toExponential(2)} and ${dev.bToA.toExponential(2)})`);
    } else {
      console.log(`info  ${c.name}: no reference (ezdxf's fit rule is cubic and open only); Rodeo's ${pl.points.length} points against ezdxf's cubic: ${dev.aToB.toExponential(2)} and ${dev.bToA.toExponential(2)} (${((worst / c.cubic_box) * 100).toFixed(1)}% of the control box diagonal)`);
    }
  }
  console.log(`info  worst SPLINE distance over the public files: ${worstAll.toExponential(2)}`);
}

// ---- DWG_SAMPLES: each DWG SPLINE against its DXF twin's, by handle ------------------------------------------------

const dwgRoot = process.env.DWG_SAMPLES;
if (dwgRoot && oracle) {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
  let pairs = 0;
  let splines = 0;
  let worst = 0;
  let worstAt = "";
  const bad: string[] = [];
  const known: string[] = [];
  for (const file of walk(dwgRoot).filter((f) => f.toLowerCase().endsWith(".dwg"))) {
    const relDwg = relative(dwgRoot, file);
    const relTwin = join(dirname(relDwg), basename(relDwg).replace(/\.dwg$/i, ".dxf"));
    const twinAbs = join(oracle.root, relTwin);
    if (!existsSync(twinAbs)) continue;
    let dwg;
    let dxf;
    try {
      dwg = parseDwg(new Uint8Array(readFileSync(file)));
      dxf = parseDxf(new Uint8Array(readFileSync(twinAbs)));
    } catch {
      continue;
    }
    const twinByHandle = new Map<string, DxfShape>();
    for (const e of dxf.entities) if (e.type === "SPLINE" && e.handle) twinByHandle.set(e.handle, e.shape);
    const twinBox = new Map((oracle.files[relTwin.split("\\").join("/")]?.splines ?? []).map((s) => [s.handle, s.box]));
    let fileSplines = 0;
    let fileWorst = 0;
    for (const e of dwg.entities) {
      if (e.type !== "SPLINE" || !e.handle) continue;
      const a = polyOf(e.shape);
      const b = polyOf(twinByHandle.get(e.handle));
      if (!a || !b) continue;
      fileSplines++;
      const dev = worstBothWays(a.points, a.closed, b.points, b.closed);
      const d = Math.max(dev.aToB, dev.bToA);
      fileWorst = Math.max(fileWorst, d);
      if (d > worst) {
        worst = d;
        worstAt = `${relDwg} ${e.handle}`;
      }
      const key = `${relDwg.replace(/\.dwg$/i, "")} ${e.handle}`;
      const box = twinBox.get(e.handle) ?? diagonalOf(b.points);
      if (d > TOL * box) (KNOWN_DWG_FIT_ONLY.has(key) ? known : bad).push(`${relDwg} ${e.handle} (${d.toExponential(2)})`);
    }
    if (fileSplines > 0) {
      pairs++;
      splines += fileSplines;
      console.log(`info  DWG ${relDwg} against its DXF twin: ${fileSplines} SPLINEs, worst ${fileWorst.toExponential(2)}`);
    }
  }
  console.log(`info  known DWG-to-twin differences (DWG fit points only; not counted): ${known.join("; ") || "none"}`);
  check(pairs > 0 && bad.length === 0, `DWG_SAMPLES: ${splines} SPLINEs of ${pairs} DWG files with a DXF twin: ${splines - known.length - bad.length} within ${TOL} of their control box of the twin's curve, ${known.length} known differences (listed above), ${bad.length} outside${bad.length ? ` (${bad.slice(0, 4).join("; ")})` : ""}; worst ${worst.toExponential(2)} at ${worstAt}`);
}

console.log(failures === 0 ? "all passed" : `${failures} failed`);
if (failures > 0) process.exit(1);
