// Checks the batched curve kernels (ifc.wasm ops 23, 25 and 27: runLengths, applyFrames, arcThroughs) against their
// TypeScript references, and the curve reader (ifcCurves.ts, its curves and pieces and frames) with the module off and
// on, over seeded made-up STEP models. Each batch op gets 1,200 seeded input sets (coordinates tiny, huge, odd and
// degenerate, arcs through collinear points, 2D and 3D points, open and closed runs). The reader gets 300 made-up models
// of placement chains, circles, ellipses, trimmed circles and lines (both senses, by parameter and by point), polylines,
// indexed poly curves with lines and arcs, and composite curves; every curve and frame must come out equal to the bit.
// The composite curves get 300 more made-up models (nested composites, senses both ways and left out, segments on every kind of
// base curve, a segment on a point or on nothing, an empty composite, a cycle) and the public IFC samples (their curves, each
// file's composites and placements). Each model is read with the module off and on, read ahead, half read ahead and none.
// Run from web/ with a clean stdin:
//   node --expose-gc --import tsx packages/ifc/src/ifcCurveBatchWasm.check.ts </dev/null

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { wasm } from "./wasm.ts";
import { runLengthTs } from "./ifcBoundaries.ts";
import { applyFrame, applyFrameRuns, arcThroughTs, arcThroughs, applyFrames, curveReader, type Frame } from "./ifcCurves.ts";
import type { IfcAPI } from "web-ifc";

let failures = 0;
let firstDiff = "";
function report(name: string, count: number, bad: number, detail: string): void {
  console.log(`${bad === 0 ? "ok  " : "FAIL"} ${name}: ${count.toLocaleString("en")} cases, ${bad} differ${bad ? ` (${detail})` : ""}`);
  if (bad) failures++;
}

/** A seeded generator (mulberry32), so the TypeScript and the module see the same inputs. */
function generator(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A coordinate in millimetres: mostly ordinary, sometimes tiny, huge, negative zero, and (for the wire only) NaN or infinite. */
function coord(rnd: () => number, wild: boolean): number {
  const r = rnd();
  if (wild && r < 0.01) return [Infinity, -Infinity, NaN][Math.floor(rnd() * 3)];
  if (r < 0.04) return [1e-9, -1e-7, 0, -0][Math.floor(rnd() * 4)];
  if (r < 0.07) return [1e9, -2.5e8, 3e12][Math.floor(rnd() * 3)] + rnd();
  return [0, 1, -1, 2, 1000, 2000.5, 3.333333, 500, -250][Math.floor(rnd() * 9)] + rnd() * 0.01;
}

const pt3 = (rnd: () => number, wild: boolean): number[] => [coord(rnd, wild), coord(rnd, wild), coord(rnd, wild)];

/** A rigid-looking frame: an orthonormal-ish rotation most of the time, else any nine numbers; a translation. */
function frame(rnd: () => number): Frame {
  if (rnd() < 0.2) return { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] };
  if (rnd() < 0.15) return { r: [0, 1, 0, -1, 0, 0, 0, 0, 1], t: pt3(rnd, false) };
  return { r: Array.from({ length: 9 }, () => coord(rnd, true)), t: pt3(rnd, true) };
}

/** Points of a run: 2D or 3D, 0 to 7 of them. */
function run(rnd: () => number): number[][] {
  return Array.from({ length: Math.floor(rnd() * 8) }, () => (rnd() < 0.2 ? [coord(rnd, true), coord(rnd, true)] : pt3(rnd, true)));
}

/** An arc's three points: sometimes collinear (degenerate), sometimes the same point twice. */
function arc(rnd: () => number): number[][] {
  const a = pt3(rnd, true);
  const b = pt3(rnd, true);
  const c = pt3(rnd, true);
  if (rnd() < 0.15) return [a, a.map((v) => v * 2), a.map((v) => v * 3 + 1)];
  if (rnd() < 0.1) return [a, b, a.slice()];
  return [a, b, c];
}

/** Same numbers, bit for bit (NaN equals NaN, -0 is not 0): what the reader compares. */
const same = (got: unknown, want: unknown): boolean => isDeepStrictEqual(got, want);

// ---- the three batch ops, against their references --------------------------------------------------------------

const SETS = Number(process.env.IFC_BATCH_SETS ?? 1200);
await wasm.use(readFileSync(new URL("../ifc.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("the module is not in use");

{
  let bad = 0;
  for (let i = 0; i < SETS; i++) {
    const rnd = generator(7000 + i);
    const runs = Array.from({ length: Math.floor(rnd() * 6) }, () => run(rnd));
    const closed = runs.map(() => rnd() < 0.5);
    const want = runs.map((r, k) => runLengthTs(r, closed[k]));
    const got = wasm.strict(23, [runs, closed]) as number[];
    if (!same(got, want)) {
      bad++;
      if (!firstDiff) firstDiff = `runLengths set ${i}: ${JSON.stringify(got)} against ${JSON.stringify(want)}`;
    }
  }
  report("runLengths (op 23)", SETS, bad, firstDiff);
}

firstDiff = "";
{
  let bad = 0;
  for (let i = 0; i < SETS; i++) {
    const rnd = generator(8000 + i);
    const f = frame(rnd);
    const points = Array.from({ length: Math.floor(rnd() * 9) }, () => pt3(rnd, true));
    const want = points.map((p) => applyFrame(f, p));
    const xs = wasm.strict(25, [f, points.flat()]) as ArrayLike<number>;
    const got = points.map((_, k) => [xs[3 * k], xs[3 * k + 1], xs[3 * k + 2]]);
    if (!same(got, want)) {
      bad++;
      if (!firstDiff) firstDiff = `applyFrames set ${i}`;
    }
    // the exported batch (with the module on) answers the same as the per-point reading
    if (!same(applyFrames(f, points), want)) {
      bad++;
      if (!firstDiff) firstDiff = `applyFrames export set ${i}`;
    }
  }
  report("applyFrames (op 25)", 2 * SETS, bad, firstDiff);
}

firstDiff = "";
{
  let bad = 0;
  for (let i = 0; i < SETS; i++) {
    const rnd = generator(9000 + i);
    const arcs = Array.from({ length: Math.floor(rnd() * 5) }, () => arc(rnd));
    // the TypeScript sets out[-1] when an arc has no steps (NaN points): a property, not a point, so compared by its points
    const want = arcs.map((t) => [...arcThroughTs(t[0], t[1], t[2])]);
    const got = wasm.strict(27, arcs) as number[][][];
    if (!same(got, want)) {
      bad++;
      const k = want.findIndex((w, j) => !same(got[j], w));
      if (!firstDiff) firstDiff = `arcThroughs set ${i} arc ${k}: ${JSON.stringify(arcs[k])} got ${JSON.stringify(got[k])} want ${JSON.stringify(want[k])}`;
    }
    if (!same(arcThroughs(arcs), want)) {
      bad++;
      if (!firstDiff) firstDiff = `arcThroughs export set ${i}`;
    }
  }
  report("arcThroughs (op 27)", 2 * SETS, bad, firstDiff);
}

firstDiff = "";
{
  // op 28: several frames, each with its own run of points (a run may be empty), against applyFrame point by point
  let bad = 0;
  for (let i = 0; i < SETS; i++) {
    const rnd = generator(10000 + i);
    const frames = Array.from({ length: Math.floor(rnd() * 5) }, () => frame(rnd));
    const runs = frames.map(() => Array.from({ length: Math.floor(rnd() * 9) }, () => pt3(rnd, true)));
    const want = runs.map((r, k) => r.map((p) => applyFrame(frames[k], p)));
    const xs = wasm.strict(28, [frames, runs.map((r) => r.length), runs.flat().flat()]) as ArrayLike<number>;
    let at = 0;
    const got = runs.map((r) => {
      const o = r.map((_, j) => [xs[at + 3 * j], xs[at + 3 * j + 1], xs[at + 3 * j + 2]]);
      at += 3 * r.length;
      return o;
    });
    if (!same(got, want)) {
      bad++;
      if (!firstDiff) firstDiff = `applyFrameRuns set ${i}`;
    }
    if (!same(applyFrameRuns(frames, runs), want)) {
      bad++;
      if (!firstDiff) firstDiff = `applyFrameRuns export set ${i}`;
    }
  }
  report("applyFrameRuns (op 28)", 2 * SETS, bad, firstDiff);
}

// ---- the curve reader over made-up STEP models, module off and on ----------------------------------------------

const MODELS = Number(process.env.IFC_CURVE_MODELS ?? 300);
const lib = await import("web-ifc");
const api: IfcAPI = new lib.IfcAPI();
await api.Init();
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** A STEP real: plain for ordinary sizes, else exponent form (STEP wants a point or an exponent). */
function real(x: number): string {
  if (Number.isFinite(x) && Math.abs(x) >= 1e-3 && Math.abs(x) < 1e15) return x.toFixed(6);
  return Number.isFinite(x) ? x.toExponential(9).toUpperCase() : "1.E9";
}
const list = (xs: number[]): string => `(${xs.map(real).join(",")})`;

/** One made-up model: a STEP text and the ids of its placements and curves, in the order written. */
function makeModel(seed: number): { text: string; placements: number[]; curves: number[] } {
  const rnd = generator(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
  const out: string[] = [];
  let next = 10;
  const emit = (body: string): number => {
    const id = next++;
    out.push(`#${id}=${body};`);
    return id;
  };
  const pointAt = (p: number[]): number => emit(`IFCCARTESIANPOINT(${list(p)})`);
  const dirOf = (d: number[]): number => emit(`IFCDIRECTION(${list(d)})`);
  const placements: number[] = [];
  const curves: number[] = [];
  // placements: 2D and 3D axes, and local placements chained to earlier ones
  const locals: number[] = [];
  for (let k = 0; k < 2 + Math.floor(rnd() * 4); k++) {
    const loc = pointAt(pt3(rnd, false));
    if (rnd() < 0.5) {
      const ref = rnd() < 0.2 ? "$" : `#${dirOf(rnd() < 0.5 ? [1, 0] : [coord(rnd, false) || 1, coord(rnd, false)])}`;
      const ax2 = emit(`IFCAXIS2PLACEMENT2D(#${loc},${ref})`);
      placements.push(ax2);
      const lp = emit(`IFCLOCALPLACEMENT(${locals.length && rnd() < 0.6 ? `#${pick(locals)}` : "$"},#${ax2})`);
      locals.push(lp);
      placements.push(lp);
    } else {
      const axis = rnd() < 0.2 ? "$" : `#${dirOf(rnd() < 0.2 ? [0, 0, 0] : [coord(rnd, false), coord(rnd, false), 1])}`;
      const ref = rnd() < 0.3 ? "$" : `#${dirOf([rnd() < 0.5 ? -1 : 1, 0, 0])}`;
      const ax3 = emit(`IFCAXIS2PLACEMENT3D(#${loc},${axis},${ref})`);
      placements.push(ax3);
    }
  }
  const pl = (): number => pick(placements);
  const place2 = (): number => emit(`IFCAXIS2PLACEMENT2D(#${pointAt(pt3(rnd, false))},#${dirOf([1, 0])})`);
  // curves, each made from earlier ones
  const circle = (): number => emit(`IFCCIRCLE(#${place2()},${real(1 + rnd() * 500)})`);
  for (let k = 0; k < 4 + Math.floor(rnd() * 8); k++) {
    const kind = rnd();
    if (kind < 0.1) curves.push(emit(`IFCCIRCLE(#${pl()},${real(rnd() < 0.1 ? 0 : 1 + rnd() * 1000)})`));
    else if (kind < 0.18) curves.push(emit(`IFCELLIPSE(#${pl()},${real(1 + rnd() * 900)},${real(rnd() < 0.2 ? 1e-7 : 1 + rnd() * 900)})`));
    else if (kind < 0.3) {
      const c = circle();
      curves.push(c);
      const sense = rnd() < 0.5 ? ".T." : ".F.";
      if (rnd() < 0.5) {
        const t1 = (rnd() * 7 - 1).toFixed(6);
        const t2 = (rnd() * 7 - 1).toFixed(6);
        curves.push(emit(`IFCTRIMMEDCURVE(#${c},(IFCPARAMETERVALUE(${t1})),(IFCPARAMETERVALUE(${t2})),${sense},.PARAMETER.)`));
      } else {
        const p1 = pointAt(pt3(rnd, false));
        const p2 = pointAt(pt3(rnd, false));
        curves.push(emit(`IFCTRIMMEDCURVE(#${c},(#${p1}),(#${p2}),${sense},.CARTESIAN.)`));
      }
    } else if (kind < 0.4) {
      const p = pointAt(pt3(rnd, false));
      const v = emit(`IFCVECTOR(#${dirOf(rnd() < 0.1 ? [0, 0, 0] : [1, rnd() < 0.5 ? 0 : -1, 0])},${real(rnd() * 2000)})`);
      const line = emit(`IFCLINE(#${p},#${v})`);
      curves.push(line);
      const sense = rnd() < 0.5 ? ".T." : ".F.";
      if (rnd() < 0.5) curves.push(emit(`IFCTRIMMEDCURVE(#${line},(IFCPARAMETERVALUE(${(rnd() * 900).toFixed(3)})),(IFCPARAMETERVALUE(${(rnd() * 1500).toFixed(3)})),${sense},.PARAMETER.)`));
      else curves.push(emit(`IFCTRIMMEDCURVE(#${line},(#${pointAt(pt3(rnd, false))}),(#${pointAt(pt3(rnd, false))}),${sense},.CARTESIAN.)`));
    } else if (kind < 0.55) {
      const n = 2 + Math.floor(rnd() * 3);
      const pts = Array.from({ length: n }, () => pointAt(pt3(rnd, false)));
      curves.push(emit(`IFCPOLYLINE((${pts.map((p) => `#${p}`).join(",")}))`));
    } else if (kind < 0.75) {
      // an indexed poly curve: lines and arcs through its points (arcs through a repeated or a collinear point too)
      const n = 3 + Math.floor(rnd() * 4);
      const rows = Array.from({ length: n }, () => (rnd() < 0.15 ? [coord(rnd, false), 0] : [coord(rnd, false), coord(rnd, false)]));
      if (rnd() < 0.2) rows[1] = rows[0].slice();
      const list2 = emit(`IFCCARTESIANPOINTLIST2D((${rows.map((r) => `(${r.map(real).join(",")})`).join(",")}))`);
      const segs: string[] = [];
      for (let s = 0; s < 1 + Math.floor(rnd() * 4); s++) {
        const idx = (m: number): number[] => Array.from({ length: m }, () => 1 + Math.floor(rnd() * n));
        segs.push(rnd() < 0.5 ? `IFCLINEINDEX((${idx(2 + Math.floor(rnd() * 2)).join(",")}))` : `IFCARCINDEX((${idx(3).join(",")}))`);
      }
      curves.push(emit(`IFCINDEXEDPOLYCURVE(#${list2},(${segs.join(",")}),$)`));
    } else {
      // a composite curve of two trimmed segments (one of them reversed, sometimes)
      const c = circle();
      const seg1 = emit(`IFCTRIMMEDCURVE(#${c},(IFCPARAMETERVALUE(0.)),(IFCPARAMETERVALUE(${(1 + rnd() * 5).toFixed(4)})),.T.,.PARAMETER.)`);
      const pts = [pointAt(pt3(rnd, false)), pointAt(pt3(rnd, false))];
      const pl2 = emit(`IFCPOLYLINE((#${pts[0]},#${pts[1]}))`);
      const s1 = emit(`IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,${rnd() < 0.7 ? ".T." : ".F."},#${seg1})`);
      const s2 = emit(`IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,${rnd() < 0.5 ? ".T." : ".F."},#${pl2})`);
      curves.push(emit(`IFCCOMPOSITECURVE((#${s1},#${s2}),.F.)`));
    }
  }
  // a frame at the end: a placement under another, and the curves' own placements too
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
${out.join("\n")}
ENDSEC;
END-ISO-10303-21;
`;
  return { text, placements, curves };
}

/** Every answer the reader gives for a model's placements and curves, as plain data. */
// how the reader is read ahead: nothing (every curve read as the walk meets it), the file's circles, ellipses, trimmed and indexed
// curves (as read.ts gathers them), or only every other one of those (so the rest are read as the walk meets them)
type Gathering = "none" | "types" | "half";
const READ_AHEAD = new Set(["IFCCIRCLE", "IFCELLIPSE", "IFCTRIMMEDCURVE", "IFCINDEXEDPOLYCURVE", "IFCCOMPOSITECURVE", "IFC2DCOMPOSITECURVE"]);

function answers(bytes: Uint8Array, placements: number[], curves: number[], how: Gathering): unknown {
  const model = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
  try {
    const reader = curveReader(api, model, { mmPerLength: 1, radPerAngle: 1 });
    const ahead = curves.filter((id) => READ_AHEAD.has(api.GetNameFromTypeCode(api.GetLineType(model, id)).toUpperCase()));
    if (how === "types") reader.gather(ahead);
    if (how === "half") reader.gather(ahead.filter((_, i) => i % 2 === 0));
    const frames = placements.map((id) => reader.frame(id));
    // the first three curves are asked for twice (a curve referenced twice gives the same answer each time, and counts its skips each time)
    const asked = [...curves, ...curves.slice(0, 3)];
    const items = asked.map((id) => ({
      id,
      curves: reader.curves(id).map((c) => (c.kind === "poly" ? { kind: "poly", closed: c.closed, points: c.points } : c)),
      pieces: reader.pieces(id),
    }));
    return { frames, items, skipped: { ...reader.skipped } };
  } finally {
    api.CloseModel(model);
  }
}

/**
 * The reader's answers for one set of bytes under the four readings (the module off: the reference, then every variant; the module
 * on: each variant again). Returns the number of variants that differ from the reference, and the first one that does.
 */
async function compareReadings(
  label: string,
  bytes: Uint8Array,
  placements: number[],
  curves: number[],
): Promise<{ bad: number; first: string; want: unknown }> {
  const at = (how: Gathering): unknown => answers(bytes, placements, curves, how);
  // the reference: the module off, each curve read as the walk meets it; every other variant must equal it, to the bit
  await wasm.use(null);
  const want = at("none");
  const off = [at("types"), at("half")];
  await wasm.use(readFileSync(new URL("../ifc.wasm", import.meta.url)));
  const on = [at("none"), at("types"), at("half")];
  const bad = [...off, ...on].findIndex((v) => !same(v, want));
  return { bad: bad >= 0 ? 1 : 0, first: bad >= 0 ? `${label} variant ${bad}` : "", want };
}

let modelBad = 0;
let modelFirst = "";
let curveSets = 0;
for (let m = 0; m < MODELS; m++) {
  const made = makeModel(20000 + m);
  curveSets += made.curves.length + made.placements.length;
  const r = await compareReadings(`model ${m}`, enc(made.text), made.placements, made.curves);
  if (r.bad) {
    modelBad++;
    if (!modelFirst) modelFirst = r.first;
  }
}
report("curve reader, gathered or not, module off and on (curves, pieces, frames)", curveSets, modelBad, modelFirst);

// ---- composite curves: nested, reversed, every segment kind, and the damaged ones ---------------------------------

/** One made-up model of composite curves (see the list of kinds in its body); its curves are its composites and the curves they use. */
function makeCompositeModel(seed: number): { text: string; placements: number[]; curves: number[]; composites: number[] } {
  const rnd = generator(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
  const out: string[] = [];
  let next = 10;
  const emit = (body: string): number => {
    const id = next++;
    out.push(`#${id}=${body};`);
    return id;
  };
  const pointAt = (p: number[]): number => emit(`IFCCARTESIANPOINT(${list(p)})`);
  const dirOf = (d: number[]): number => emit(`IFCDIRECTION(${list(d)})`);
  const placements: number[] = [];
  const axes: number[] = [];
  for (let k = 0; k < 2 + Math.floor(rnd() * 3); k++) {
    const loc = pointAt(rnd() < 0.2 ? [0, 0] : [coord(rnd, false), coord(rnd, false)]);
    const ref = rnd() < 0.15 ? "$" : `#${dirOf(rnd() < 0.2 ? [0, 0] : [rnd() < 0.5 ? 1 : -1, rnd() < 0.5 ? 0 : 0.6])}`;
    axes.push(emit(`IFCAXIS2PLACEMENT2D(#${loc},${ref})`));
    placements.push(axes[axes.length - 1]);
  }
  const axis = (): number => pick(axes);
  // the base curves a composite's segments can be on: circles, ellipses, trimmed circles and lines, polylines, indexed poly curves
  const bases: number[] = [];
  const parentLine = emit(`IFCLINE(#${pointAt([coord(rnd, false), coord(rnd, false)])},#${dirOf([1, rnd() < 0.5 ? 0 : 1])})`);
  bases.push(parentLine);
  for (let k = 0; k < 6 + Math.floor(rnd() * 4); k++) {
    const kind = rnd();
    if (kind < 0.2) bases.push(emit(`IFCCIRCLE(#${axis()},${real(rnd() < 0.1 ? 0 : 1 + rnd() * 600)})`));
    else if (kind < 0.3) bases.push(emit(`IFCELLIPSE(#${axis()},${real(1 + rnd() * 400)},${real(rnd() < 0.1 ? 0 : 1 + rnd() * 400)})`));
    else if (kind < 0.5) {
      const c = emit(`IFCCIRCLE(#${axis()},${real(1 + rnd() * 600)})`);
      // a trim by parameter, both senses, and parameters past a turn or backwards
      const t1 = (rnd() * 9 - 3).toFixed(5);
      const t2 = (rnd() * 9 - 3).toFixed(5);
      bases.push(emit(`IFCTRIMMEDCURVE(#${c},(IFCPARAMETERVALUE(${t1})),(IFCPARAMETERVALUE(${t2})),${rnd() < 0.5 ? ".T." : ".F."},.PARAMETER.)`));
    } else if (kind < 0.6) {
      const line = emit(`IFCLINE(#${pointAt([coord(rnd, false), coord(rnd, false)])},#${dirOf([0.6, 0.8])})`);
      bases.push(emit(`IFCTRIMMEDCURVE(#${line},(IFCPARAMETERVALUE(${(rnd() * 500).toFixed(3)})),(IFCPARAMETERVALUE(${(rnd() * 900).toFixed(3)})),${rnd() < 0.5 ? ".T." : ".F."},.PARAMETER.)`));
    } else if (kind < 0.75) {
      const n = 2 + Math.floor(rnd() * 3);
      // a repeated point is allowed: the dedupe of a composite drops it
      const ps = Array.from({ length: n }, () => pointAt([coord(rnd, false), coord(rnd, false)]));
      if (rnd() < 0.3) ps.push(ps[0]);
      bases.push(emit(`IFCPOLYLINE((${ps.map((p) => `#${p}`).join(",")}))`));
    } else if (kind < 0.9) {
      const n = 3 + Math.floor(rnd() * 3);
      const rows = Array.from({ length: n }, () => [coord(rnd, false), coord(rnd, false)]);
      const plist = emit(`IFCCARTESIANPOINTLIST2D((${rows.map((r) => `(${r.map(real).join(",")})`).join(",")}))`);
      const segs = [`IFCLINEINDEX((1,2))`, `IFCARCINDEX((1,2,3))`];
      if (rnd() < 0.5) segs.push(`IFCARCINDEX((2,${n},1))`);
      bases.push(emit(`IFCINDEXEDPOLYCURVE(#${plist},(${segs.join(",")}),$)`));
    } else bases.push(emit(`IFCCIRCLE(#${axis()},${real(2 + rnd() * 300)})`));
  }
  // the composites, each from segments on the bases and on the composites before it (nested), in both senses
  const composites: number[] = [];
  const segmentOn = (parent: number): number => emit(`IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,${rnd() < 0.5 ? ".T." : ".F."},#${parent})`);
  for (let k = 0; k < 6 + Math.floor(rnd() * 5); k++) {
    const segs: number[] = [];
    const n = rnd() < 0.05 ? 0 : 1 + Math.floor(rnd() * 4);
    for (let s = 0; s < n; s++) {
      const r = rnd();
      if (r < 0.1 && composites.length) segs.push(segmentOn(pick(composites)));
      else if (r < 0.15) segs.push(emit(`IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,.T.,$)`)); // damaged: no parent curve
      else if (r < 0.2) segs.push(emit(`IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,.F.,#${pointAt([1, 2])})`)); // damaged: a point, not a curve
      else if (r < 0.25) segs.push(emit(`IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,$,#${pick(bases)})`)); // the sense left out: true
      else segs.push(segmentOn(pick(bases)));
    }
    // sometimes a composite refers to itself through a segment (damaged: a cycle, read to the depth limit and no further)
    if (rnd() < 0.05) {
      const seg = next; // the segment's id; the composite that follows it is seg + 1
      segs.push(emit(`IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,.T.,#${seg + 1})`));
      composites.push(emit(`IFCCOMPOSITECURVE((${segs.map((s) => `#${s}`).join(",")}),.F.)`));
    } else composites.push(emit(`IFCCOMPOSITECURVE((${segs.map((s) => `#${s}`).join(",")}),${rnd() < 0.5 ? ".T." : ".F."})`));
  }
  // a composite of two composites, one of them reversed: nested through IFCCOMPOSITECURVESEGMENT and back
  if (composites.length >= 2) {
    const a = segmentOn(composites[0]);
    const b = segmentOn(composites[1]);
    composites.push(emit(`IFCCOMPOSITECURVE((#${a},#${b}),.F.)`));
  }
  const text = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');
FILE_NAME('composites.ifc','',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#100=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#101=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);
#102=IFCUNITASSIGNMENT((#100,#101));
${out.join("\n")}
ENDSEC;
END-ISO-10303-21;
`;
  return { text, placements, curves: [...bases, ...composites], composites };
}

// the composite models: the reader's reading of each one (module off and on, read ahead, half read ahead and none) must equal to the bit
const COMPOSITE_MODELS = Number(process.env.IFC_COMPOSITE_MODELS ?? 300);
let compositeBad = 0;
let compositeFirst = "";
let compositeCurves = 0;
let compositeWithPoints = 0;
let compositeNone = 0;
for (let m = 0; m < COMPOSITE_MODELS; m++) {
  const made = makeCompositeModel(40000 + m);
  compositeCurves += made.composites.length;
  const r = await compareReadings(`composite model ${m}`, enc(made.text), made.placements, made.curves);
  if (r.bad) {
    compositeBad++;
    if (!compositeFirst) compositeFirst = r.first;
  }
  // what the reference reading gives for the composites: how many have points, and how many were counted as none
  const ref = r.want as { items: { id: number; curves: { points?: number[][] }[] }[]; skipped: Record<string, number> };
  for (const it of ref.items) if (made.composites.includes(it.id) && it.curves.length) compositeWithPoints++;
  compositeNone += ref.skipped["composite curve with no polyline segments"] ?? 0;
}
console.log(`     (${compositeWithPoints} composite curve answers with points, ${compositeNone} counted as none, in the reference readings)`);
report("composite curves (made-up, nested, reversed, damaged), gathered or not, module off and on", compositeCurves, compositeBad, compositeFirst);

// ---- the public IFC samples: every composite and curve in each file, read the same ways -----------------------------

const SAMPLE_FILES = Number(process.env.IFC_CURVE_SAMPLE_FILES ?? 40);
const SAMPLES = process.env.IFC_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/ifc");
const sampleList: string[] = [];
const walk = (dir: string): void => {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.ifc$/i.test(name) && statSync(p).size <= 2_000_000) sampleList.push(p);
  }
};
walk(SAMPLES);
sampleList.sort();
let sampleBad = 0;
let sampleFirst = "";
let sampleCurves = 0;
const CURVE_TYPES = ["IFCCOMPOSITECURVE", "IFC2DCOMPOSITECURVE", "IFCTRIMMEDCURVE", "IFCCIRCLE", "IFCELLIPSE", "IFCPOLYLINE", "IFCINDEXEDPOLYCURVE", "IFCLINE"] as const;
for (const file of sampleList.slice(0, SAMPLE_FILES)) {
  const bytes = new Uint8Array(readFileSync(file));
  const model = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
  const idsOf = (type: number): number[] => {
    const v = api.GetLineIDsWithType(model, type, false);
    const outIds: number[] = [];
    for (let i = 0; i < v.size(); i++) outIds.push(v.get(i));
    return outIds;
  };
  const curveIds: number[] = [];
  for (const name of CURVE_TYPES) {
    const type = (lib as unknown as Record<string, number | undefined>)[name];
    if (typeof type === "number") curveIds.push(...idsOf(type));
  }
  const placementIds: number[] = [];
  for (const name of ["IFCLOCALPLACEMENT", "IFCAXIS2PLACEMENT2D", "IFCAXIS2PLACEMENT3D"]) {
    const type = (lib as unknown as Record<string, number | undefined>)[name];
    if (typeof type === "number") placementIds.push(...idsOf(type));
  }
  api.CloseModel(model);
  const pick2 = curveIds.slice(0, 400);
  if (!pick2.length) continue;
  sampleCurves += pick2.length;
  const r = await compareReadings(file.slice(SAMPLES.length + 1), bytes, placementIds.slice(0, 200), pick2);
  if (r.bad) {
    sampleBad++;
    if (!sampleFirst) sampleFirst = r.first;
  }
}
report(`public IFC samples (${Math.min(sampleList.length, SAMPLE_FILES)} of ${sampleList.length} files under 2 MB), curves read the same ways`, sampleCurves, sampleBad, sampleFirst);

console.log(failures ? `${failures} check(s) failed` : "all checks passed");
if (failures) process.exitCode = 1;
