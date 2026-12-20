// Checks the routed curve maths the LISP runtime uses (vla/curves.ts, which takes it from @rodeo.build/geom/lispCurves)
// against main's maths frozen in curvesMain.ref.ts, on seeded made-up curves: lines, arcs, circles, open and closed
// polylines, parameters and distances at and past the ends, points near and far, tangent and parallel pairs. The module
// is handed to the geom slot first, so the routed calls run in geom.wasm; each finite call runs strict (a trap or a
// hand-off fails). Every value must match main's to the bit. Run from web/:
//   npx tsx src/features/cadplugins/lisp/vla/curvesRoute.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "@rodeo.build/geom/wasm";
import * as main from "./curvesMain.ref.ts";
import * as routed from "./curves.ts";

let failures = 0;
let checks = 0;
function check(ok: boolean, what: string): void {
  checks++;
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

await wasm.use(readFileSync(new URL("../../../../../packages/geom/geom.wasm", import.meta.url)));
check(wasm.inUse(), "geom.wasm is in use");

const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 2000 && op <= 2010) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

type P3 = [number, number, number];
type Geo = main.Geo;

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

const rng = prng(20261220);
const between = (lo: number, hi: number): number => lo + (hi - lo) * rng();
const p3 = (x: number, y: number, z = 0): P3 => [x, y, z];
const TAU = 2 * Math.PI;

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

function curve(kind: number, scale: number): Geo {
  const c = p3(between(-1, 1) * scale, between(-1, 1) * scale, between(-1, 1) * scale);
  switch (kind % 4) {
    case 0:
      return { kind: "line", a: p3(between(-1, 1) * scale, between(-1, 1) * scale, between(-1, 1) * scale), b: p3(between(-1, 1) * scale, between(-1, 1) * scale, between(-1, 1) * scale) };
    case 1:
      return { kind: "arc", c, r: between(0, 1) * scale, t0: between(-10, 10), sweep: between(-TAU, TAU) };
    case 2:
      return { kind: "arc", c, r: between(0.001, 1) * scale, t0: 0, sweep: TAU };
    default: {
      const n = 1 + Math.floor(rng() * 6);
      const pts: P3[] = [];
      for (let i = 0; i < n; i++) pts.push(p3(between(-1, 1) * scale, between(-1, 1) * scale, rng() < 0.2 ? between(-1, 1) : 0));
      return { kind: "poly", pts, closed: rng() < 0.5 };
    }
  }
}

function paramsFor(g: Geo): number[] {
  const len = g.kind === "line" ? Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1], g.b[2] - g.a[2]) : g.kind === "arc" ? g.sweep : g.pts.length;
  const out = [0, len, -1, len + 1, 1e-12];
  for (let i = 0; i < 5; i++) out.push(between(-0.5, 1.5) * (len || 1));
  return out;
}

let curves = 0;
let points = 0;
let pairs = 0;
for (let c = 0; c < 500; c++) {
  const scale = c % 3 === 0 ? 1 : c % 3 === 1 ? 1e-6 : 1e6;
  const g = curve(c, scale);
  curves++;
  for (const p of paramsFor(g)) {
    check(same(routed.pointAt(g, p), main.pointAt(g, p)), `pointAt ${c} ${p}`);
    check(same(routed.distAtParam(g, p), main.distAtParam(g, p)), `distAtParam ${c} ${p}`);
    check(same(routed.paramAtDist(g, p), main.paramAtDist(g, p)), `paramAtDist ${c} ${p}`);
    check(same(routed.firstDeriv(g, p), main.firstDeriv(g, p)), `firstDeriv ${c} ${p}`);
    check(same(routed.secondDeriv(g, p), main.secondDeriv(g, p)), `secondDeriv ${c} ${p}`);
    points++;
  }
  const q = p3(between(-2, 2) * scale, between(-2, 2) * scale, between(-1, 1));
  for (const ext of [false, true]) check(same(routed.closestParam(g, q, ext), main.closestParam(g, q, ext)), `closestParam ${c} ${ext}`);
  check(same(routed.geoLength(g), main.geoLength(g)), `geoLength ${c}`);
  check(same(routed.geoArea(g), main.geoArea(g)), `geoArea ${c}`);
  check(same(routed.geoPlanar(g), main.geoPlanar(g)), `geoPlanar ${c}`);
  check(same(routed.endsOf(g), main.endsOf(g)), `endsOf ${c}`);
  for (const d of [0.25, -0.5, 3]) check(same(routed.offsetGeo(g, d), main.offsetGeo(g, d)), `offsetGeo ${c} ${d}`);
}
for (let c = 0; c < 600; c++) {
  const scale = c % 2 === 0 ? 1 : 1000;
  const a = curve(c, scale);
  const b = curve(c * 7 + 3, scale);
  for (const [ea, eb] of [[false, false], [true, true]] as const) {
    check(same(routed.intersections(a, b, ea, eb), main.intersections(a, b, ea, eb)), `intersections ${c} ${ea} ${eb}`);
    pairs++;
  }
}
// tangent and parallel pairs
const tangent: [Geo, Geo][] = [
  [{ kind: "arc", c: p3(0, 0), r: 1, t0: 0, sweep: TAU }, { kind: "arc", c: p3(2, 0), r: 1, t0: 0, sweep: TAU }],
  [{ kind: "line", a: p3(0, 0), b: p3(4, 0) }, { kind: "line", a: p3(0, 1), b: p3(4, 1) }],
  [{ kind: "line", a: p3(-5, 1), b: p3(5, 1) }, { kind: "arc", c: p3(0, 0), r: 1, t0: 0, sweep: TAU }],
];
for (const [a, b] of tangent) {
  check(same(routed.intersections(a, b, false, false), main.intersections(a, b, false, false)), `tangent ${a.kind} ${b.kind}`);
  pairs++;
}

console.log(`${curves} curves, ${points} parameter sets, ${pairs} pairs, ${checks} checks, ${moduleCalls} module calls, ${failures} failures`);
if (failures > 0) process.exit(1);
