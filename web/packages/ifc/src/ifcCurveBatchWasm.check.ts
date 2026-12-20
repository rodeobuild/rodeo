// Checks the batched curve kernels (ifc.wasm ops 23, 25 and 27: runLengths, applyFrames, arcThroughs) against their
// TypeScript references, and the curve reader (ifcCurves.ts, its curves and pieces and frames) with the module off and
// on, over seeded made-up STEP models. Each batch op gets 1,200 seeded input sets (coordinates tiny, huge, odd and
// degenerate, arcs through collinear points, 2D and 3D points, open and closed runs). The reader gets 300 made-up models
// of placement chains, circles, ellipses, trimmed circles and lines (both senses, by parameter and by point), polylines,
// indexed poly curves with lines and arcs, and composite curves; every curve and frame must come out equal to the bit.
// Run from web/ with a clean stdin:
//   node --expose-gc --import tsx packages/ifc/src/ifcCurveBatchWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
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
const READ_AHEAD = new Set(["IFCCIRCLE", "IFCELLIPSE", "IFCTRIMMEDCURVE", "IFCINDEXEDPOLYCURVE"]);

function answers(text: string, placements: number[], curves: number[], how: Gathering): unknown {
  const model = api.OpenModel(enc(text), { COORDINATE_TO_ORIGIN: false });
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

let modelBad = 0;
let modelFirst = "";
let curveSets = 0;
for (let m = 0; m < MODELS; m++) {
  const made = makeModel(20000 + m);
  const at = (how: Gathering): unknown => answers(made.text, made.placements, made.curves, how);
  // the reference: the module off, each curve read as the walk meets it; every other variant must equal it, to the bit
  await wasm.use(null);
  const want = at("none");
  const off = [at("types"), at("half")];
  await wasm.use(readFileSync(new URL("../ifc.wasm", import.meta.url)));
  const on = [at("none"), at("types"), at("half")];
  curveSets += made.curves.length + made.placements.length;
  const bad = [...off, ...on].findIndex((v) => !same(v, want));
  if (bad >= 0) {
    modelBad++;
    if (!modelFirst) modelFirst = `model ${m} variant ${bad}`;
  }
}
report("curve reader, gathered or not, module off and on (curves, pieces, frames)", curveSets, modelBad, modelFirst);

console.log(failures ? `${failures} check(s) failed` : "all checks passed");
if (failures) process.exitCode = 1;
