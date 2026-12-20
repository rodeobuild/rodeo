// Checks geom.wasm (rust/src/lisp_curves.rs, module 20, ops 2000 to 2010) against the TypeScript bodies of lispCurves.ts
// (pointAtTs, distAtParamTs, paramAtDistTs, closestParamTs, firstDerivTs, secondDerivTs, intersectionsTs, offsetGeoTs,
// geoLengthTs, geoAreaTs, geoPlanarTs) on seeded made-up curves: lines, arcs, circles, polylines (open and closed,
// repeated and zero-length segments), parameters and distances at and past the ends, tangent, coincident and parallel
// pairs, huge and tiny coordinates, and non-finite input (handed to the TypeScript, which must agree too). Every value
// must match to the bit (Object.is). Finite cases run the routed exports with wasm.strict, so a trap or a hand-off
// fails rather than falling back. It then times the TypeScript against the module (best of three, warm). Run from web/:
//   node --expose-gc --import tsx packages/geom/src/lispCurvesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  closestParam,
  closestParamTs,
  distAtParam,
  distAtParamTs,
  firstDeriv,
  firstDerivTs,
  geoArea,
  geoAreaTs,
  geoLength,
  geoLengthTs,
  geoPlanar,
  geoPlanarTs,
  intersections,
  intersectionsTs,
  offsetGeo,
  offsetGeoTs,
  paramAtDist,
  paramAtDistTs,
  pointAt,
  pointAtTs,
  secondDeriv,
  secondDerivTs,
  type Geo,
  type P3,
} from "./lispCurves.ts";

let failures = 0;
let checks = 0;
function check(ok: boolean, what: string): void {
  checks++;
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "geom.wasm starts");
console.log(`geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
let handOffs = 0;
let strictOn = true;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 2000 && op <= 2010) {
    moduleCalls++;
    if (strictOn) return wasm.strict(op, input);
    const r = realCall(op, input);
    if (r === NO_WASM) handOffs++;
    return r;
  }
  return realCall(op, input);
};

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TAU = 2 * Math.PI;
const rng = prng(20261220);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rng();
const p3 = (x: number, y: number, z = 0): P3 => [x, y, z];

/** What a call gives: its value, or the error it throws (a non-finite input makes the TypeScript throw, and the module must agree). */
function outcome(f: () => unknown): unknown {
  try {
    return f();
  } catch (e) {
    return { threw: (e as Error).name, message: (e as Error).message };
  }
}

/** Two results agree to the bit: numbers by Object.is (so -0 and NaN count), arrays and curves element by element. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => same(v, b[i]));
  if (a !== null && b !== null && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

/** A made-up curve of one of the kinds, from the seeded generator. */
function curve(kind: number, scale: number): Geo {
  const c = p3(between(-1, 1) * scale, between(-1, 1) * scale, between(-1, 1) * scale);
  switch (kind % 6) {
    case 0:
      return { kind: "line", a: p3(between(-1, 1) * scale, between(-1, 1) * scale, between(-1, 1) * scale), b: p3(between(-1, 1) * scale, between(-1, 1) * scale, between(-1, 1) * scale) };
    case 1:
      return { kind: "arc", c, r: between(0, 1) * scale, t0: between(-10, 10), sweep: between(-TAU, TAU) };
    case 2:
      return { kind: "arc", c, r: between(0.001, 1) * scale, t0: 0, sweep: TAU };
    case 3: {
      const n = 1 + Math.floor(rng() * 7);
      const pts: P3[] = [];
      for (let i = 0; i < n; i++) pts.push(p3(between(-1, 1) * scale, between(-1, 1) * scale, rng() < 0.2 ? between(-1, 1) : 0));
      if (rng() < 0.2 && pts.length > 1) pts.push([...(pts[0] as P3)] as P3);
      return { kind: "poly", pts, closed: rng() < 0.5 };
    }
    case 4: {
      // a square, a repeated point or two (zero-length segments), axis-aligned
      const s = scale;
      return { kind: "poly", pts: [p3(0, 0), p3(s, 0), p3(s, s), p3(s, s), p3(0, s)], closed: true };
    }
    default:
      return { kind: "line", a: p3(0, 0), b: p3(0, 0) };
  }
}

/** Parameters for a curve: its range from before the start to past the end, plus the exact ends and a few made-up values. */
function paramsFor(g: Geo): number[] {
  const len = g.kind === "line" ? Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1], g.b[2] - g.a[2]) : g.kind === "arc" ? g.sweep : g.pts.length;
  const out = [0, -0, len, -1, len + 1, 1e-12, -1e-12, 1e6, -1e6];
  for (let i = 0; i < 6; i++) out.push(between(-0.5, 1.5) * (len || 1));
  if (g.kind === "arc") out.push(g.t0, g.t0 + g.sweep, TAU, -TAU);
  if (g.kind === "poly") for (let i = 0; i <= g.pts.length; i++) out.push(i, i + 0.5);
  return out;
}

let cases = 0;
let pointCases = 0;
let pairCases = 0;
let nonFinite = 0;

// the single functions against their TypeScript bodies, on seeded curves and parameters
for (let c = 0; c < 900; c++) {
  const scale = c % 3 === 0 ? 1 : c % 3 === 1 ? 1e-9 : 1e9;
  const g = curve(c, scale);
  for (const p of paramsFor(g)) {
    check(same(pointAt(g, p), pointAtTs(g, p)), `pointAt ${c} ${p} ${g.kind}`);
    check(same(distAtParam(g, p), distAtParamTs(g, p)), `distAtParam ${c} ${p} ${g.kind}`);
    check(same(paramAtDist(g, p), paramAtDistTs(g, p)), `paramAtDist ${c} ${p} ${g.kind}`);
    check(same(firstDeriv(g, p), firstDerivTs(g, p)), `firstDeriv ${c} ${p} ${g.kind}`);
    check(same(secondDeriv(g, p), secondDerivTs(g, p)), `secondDeriv ${c} ${p} ${g.kind}`);
    pointCases++;
  }
  const q = p3(between(-2, 2) * scale, between(-2, 2) * scale, between(-1, 1));
  for (const ext of [false, true]) {
    check(same(closestParam(g, q, ext), closestParamTs(g, q, ext)), `closestParam ${c} ${ext} ${g.kind}`);
  }
  check(same(geoLength(g), geoLengthTs(g)), `geoLength ${c} ${g.kind}`);
  check(same(geoArea(g), geoAreaTs(g)), `geoArea ${c} ${g.kind}`);
  check(same(geoPlanar(g), geoPlanarTs(g)), `geoPlanar ${c} ${g.kind}`);
  for (const d of [0, 1e-3, -0.5, 2.5, 1e9, -1e-9]) {
    check(same(offsetGeo(g, d), offsetGeoTs(g, d)), `offsetGeo ${c} ${d} ${g.kind}`);
  }
  cases++;
}

// pairs: random, and built to meet tangentially, coincidentally, in parallel and at the ends
for (let c = 0; c < 1500; c++) {
  const scale = c % 2 === 0 ? 1 : 1e6;
  const a = curve(c, scale);
  const b = curve(Math.floor(rng() * 1000), scale);
  for (const [ea, eb] of [[false, false], [true, false], [false, true], [true, true]] as const) {
    check(same(intersections(a, b, ea, eb), intersectionsTs(a, b, ea, eb)), `intersections ${c} ${a.kind} ${b.kind} ${ea} ${eb}`);
    pairCases++;
  }
}
const pairs: [Geo, Geo][] = [
  // parallel and collinear lines
  [{ kind: "line", a: p3(0, 0), b: p3(10, 0) }, { kind: "line", a: p3(0, 1), b: p3(10, 1) }],
  [{ kind: "line", a: p3(0, 0), b: p3(10, 0) }, { kind: "line", a: p3(5, 0), b: p3(20, 0) }],
  [{ kind: "line", a: p3(0, 0), b: p3(10, 0) }, { kind: "line", a: p3(10, 0), b: p3(20, 5) }],
  // an extended line meeting a circle beyond its end, and a tangent one
  [{ kind: "line", a: p3(0, 0), b: p3(1, 0) }, { kind: "arc", c: p3(5, 0), r: 2, t0: 0, sweep: TAU }],
  [{ kind: "line", a: p3(-10, 2), b: p3(10, 2) }, { kind: "arc", c: p3(0, 0), r: 2, t0: 0, sweep: TAU }],
  // circles tangent outside and inside, coincident, concentric and apart
  [{ kind: "arc", c: p3(0, 0), r: 1, t0: 0, sweep: TAU }, { kind: "arc", c: p3(2, 0), r: 1, t0: 0, sweep: TAU }],
  [{ kind: "arc", c: p3(0, 0), r: 2, t0: 0, sweep: TAU }, { kind: "arc", c: p3(1, 0), r: 1, t0: 0, sweep: TAU }],
  [{ kind: "arc", c: p3(0, 0), r: 1, t0: 0, sweep: TAU }, { kind: "arc", c: p3(0, 0), r: 1, t0: 0, sweep: TAU }],
  [{ kind: "arc", c: p3(0, 0), r: 1, t0: 0, sweep: TAU }, { kind: "arc", c: p3(0, 0), r: 2, t0: 0, sweep: TAU }],
  [{ kind: "arc", c: p3(0, 0), r: 1, t0: 0, sweep: TAU }, { kind: "arc", c: p3(5, 0), r: 1, t0: 0, sweep: TAU }],
  // arcs that meet at an end of their sweep
  [{ kind: "arc", c: p3(0, 0), r: 1, t0: 0, sweep: Math.PI / 2 }, { kind: "arc", c: p3(0, 0), r: 1, t0: Math.PI / 2, sweep: Math.PI / 2 }],
  // a polyline crossing itself, and two polylines sharing a vertex
  [{ kind: "poly", pts: [p3(0, 0), p3(2, 2), p3(2, 0), p3(0, 2)], closed: false }, { kind: "poly", pts: [p3(0, 1), p3(3, 1)], closed: true }],
  [{ kind: "poly", pts: [p3(0, 0), p3(1, 1)], closed: false }, { kind: "poly", pts: [p3(1, 1), p3(2, 0)], closed: false }],
  // zero length and degenerate
  [{ kind: "line", a: p3(1, 1), b: p3(1, 1) }, { kind: "line", a: p3(0, 0), b: p3(2, 2) }],
  [{ kind: "poly", pts: [], closed: false }, { kind: "line", a: p3(0, 0), b: p3(2, 2) }],
];
for (const [a, b] of pairs) {
  for (const [ea, eb] of [[false, false], [true, true]] as const) {
    check(same(intersections(a, b, ea, eb), intersectionsTs(a, b, ea, eb)), `intersections built ${a.kind} ${b.kind} ${ea} ${eb}`);
    pairCases++;
  }
}

// huge, tiny and non-finite input: the module hands these to the TypeScript (no trap), and the answers still agree
strictOn = false;
const odd: Geo[] = [
  { kind: "line", a: p3(1e300, 1e300), b: p3(-1e300, 1e300) },
  { kind: "line", a: p3(1e-300, 0), b: p3(0, 1e-300) },
  { kind: "arc", c: p3(0, 0), r: 1e-300, t0: 0, sweep: TAU },
  { kind: "poly", pts: [p3(1e308, 1e308), p3(-1e308, 1e308), p3(0, 0)], closed: true },
  { kind: "line", a: p3(NaN, 0), b: p3(1, 1) },
  { kind: "arc", c: p3(0, 0), r: Infinity, t0: 0, sweep: 1 },
  { kind: "poly", pts: [p3(0, 0), p3(-Infinity, 2)], closed: false },
];
for (const g of odd) {
  for (const p of [0, 1, -1, 1e300, NaN, Infinity, -Infinity, 1e-300]) {
    check(same(outcome(() => pointAt(g, p)), outcome(() => pointAtTs(g, p))), `pointAt odd ${g.kind} ${p}`);
    check(same(outcome(() => distAtParam(g, p)), outcome(() => distAtParamTs(g, p))), `distAtParam odd ${g.kind} ${p}`);
    check(same(outcome(() => paramAtDist(g, p)), outcome(() => paramAtDistTs(g, p))), `paramAtDist odd ${g.kind} ${p}`);
    check(same(outcome(() => firstDeriv(g, p)), outcome(() => firstDerivTs(g, p))), `firstDeriv odd ${g.kind} ${p}`);
    check(same(outcome(() => secondDeriv(g, p)), outcome(() => secondDerivTs(g, p))), `secondDeriv odd ${g.kind} ${p}`);
    nonFinite++;
  }
  check(same(outcome(() => closestParam(g, p3(NaN, 0, 0), false)), outcome(() => closestParamTs(g, p3(NaN, 0, 0), false))), `closestParam odd NaN ${g.kind}`);
  check(same(outcome(() => geoLength(g)), outcome(() => geoLengthTs(g))), `geoLength odd ${g.kind}`);
  check(same(outcome(() => geoArea(g)), outcome(() => geoAreaTs(g))), `geoArea odd ${g.kind}`);
  check(same(outcome(() => geoPlanar(g)), outcome(() => geoPlanarTs(g))), `geoPlanar odd ${g.kind}`);
  check(same(outcome(() => offsetGeo(g, 0.5)), outcome(() => offsetGeoTs(g, 0.5))), `offsetGeo odd ${g.kind}`);
  check(same(outcome(() => offsetGeo(g, NaN)), outcome(() => offsetGeoTs(g, NaN))), `offsetGeo odd NaN ${g.kind}`);
  for (const h of odd) check(same(outcome(() => intersections(g, h, true, true)), outcome(() => intersectionsTs(g, h, true, true))), `intersections odd ${g.kind} ${h.kind}`);
  nonFinite++;
}
strictOn = true;

// the geometry of a whole run of polylines with lots of vertices (the batch forms are checked on their own above)
const big: Geo = { kind: "poly", pts: Array.from({ length: 300 }, (_, i) => p3(Math.cos(i * 0.37) * (1 + i % 5), Math.sin(i * 0.37) * 3, i % 7 === 0 ? 0.5 : 0)), closed: false };
const bigParams = Array.from({ length: 200 }, (_, i) => (i * 1.49) % 300);
check(same(bigParams.map((p) => pointAt(big, p)), bigParams.map((p) => pointAtTs(big, p))), "pointAt big polyline");
check(same(bigParams.map((p) => closestParam(big, p3(Math.cos(p), Math.sin(p) * 3, 0), false)), bigParams.map((p) => closestParamTs(big, p3(Math.cos(p), Math.sin(p) * 3, 0), false))), "closestParam big polyline");

// timing: best of three, warm, the module against the TypeScript
function best(f: () => unknown): number {
  let b = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    f();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
}
const many = Array.from({ length: 2000 }, (_, i) => (i * 0.7491) % 301);
const tsPoints = best(() => many.map((p) => pointAtTs(big, p)));
const wasmPoints = best(() => many.map((p) => pointAt(big, p)));
const tsClose = best(() => many.map((p) => closestParamTs(big, p3(Math.cos(p), Math.sin(p) * 3, 0), false)));
const wasmClose = best(() => many.map((p) => closestParam(big, p3(Math.cos(p), Math.sin(p) * 3, 0), false)));
const small: Geo = { kind: "line", a: p3(0, 0), b: p3(10, 0) };
const tsSmall = best(() => pointAtTs(small, 3));
const wasmSmall = best(() => pointAt(small, 3));
console.log(`pointAt x2000 on a 300-vertex polyline: TypeScript ${tsPoints.toFixed(3)} ms, module ${wasmPoints.toFixed(3)} ms`);
console.log(`closestParam x2000 on a 300-vertex polyline: TypeScript ${tsClose.toFixed(3)} ms, module ${wasmClose.toFixed(3)} ms`);
console.log(`pointAt one call on a line: TypeScript ${(tsSmall * 1000).toFixed(2)} us, module ${(wasmSmall * 1000).toFixed(2)} us`);

console.log(
  `${cases} curves (${pointCases} parameters), ${pairCases} intersection pairs, ${nonFinite} non-finite calls, ${checks} checks, ${moduleCalls} module calls, ${handOffs} hand-offs, ${failures} failures`,
);
if (failures > 0) process.exit(1);
