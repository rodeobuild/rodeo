// Checks site.wasm's true path (the Rust in ../rust/src/station_shapes.rs, module 23, op 2301) against the TypeScript it
// replaces (stationShapes.ts's truePathTs), the same values to the bit. Made-up inputs, seeded: open and closed polylines of
// 2 to 12 vertices, each kind (corner, bezier, cubic, arc, through), some fillet radii; the line's points are the vertices,
// with each fillet's arc ends put in (so the splice runs) and some random points. Each valid case must be answered by the
// module (wasm.strict does not hand it back) and must match the TypeScript. Non-finite numbers and unknown kinds must be
// handed back, and the normal call gives what the TypeScript gives. Then times the TypeScript against the module.
// Run from web/:  npx tsx packages/site/src/stationShapesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { filletArcs, type Pt, type Shape } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  curvesOf,
  curvesOfTs,
  pathLength,
  pathLengthTs,
  stationSpots,
  stationSpotsTs,
  stationsAlong,
  stationsAlongTs,
  truePath,
  truePathTs,
} from "./stationShapes.ts";

let failures = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../site.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `site.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// Routed calls go through wasm.strict while `strict` is on, so each answer is the module's own (a hand-off throws).
const original = wasm.call;
let strict = true;
(wasm as { call: unknown }).call = (op: number, input: unknown, options?: unknown) => {
  if (strict) {
    try {
      return wasm.strict(op, input, options as never);
    } catch (e) {
      handed++;
      throw e;
    }
  }
  return original(op, input as never, options as never);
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

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const r = prng(20261219);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const KINDS = ["corner", "bezier", "cubic", "arc", "through"] as const;

/** A made-up polyline: its vertices, and its points with each fillet's arc ends put in, as a drawn line has them. */
function polyline(span: number): Shape {
  const n = 2 + Math.floor(r() * 11);
  const closed = r() < 0.4;
  const vertices = Array.from({ length: n }, () => ({
    p: { x: (r() - 0.5) * span, y: (r() - 0.5) * span },
    kind: pick(KINDS),
    radius: r() < 0.5 ? undefined : span * r() * 0.3,
  }));
  const fillets = filletArcs(vertices, closed);
  const points: Pt[] = [];
  vertices.forEach((v, i) => {
    const f = fillets[i];
    if (f) {
      points.push({ ...f.from });
      points.push({ ...f.to });
    } else points.push({ ...v.p });
    if (r() < 0.2) points.push({ x: (r() - 0.5) * span, y: (r() - 0.5) * span });
  });
  return { kind: "polyline", vertices, points, closed } as unknown as Shape;
}

let compared = 0;
let nonEmptyArcs = 0;
const cases: Shape[] = [];
for (let i = 0; i < 2000; i++) cases.push(polyline(pick([50, 5000, 300000])));
// a plain line and a closed square with four fillets, for the splice in its usual shape
cases.push({ kind: "polyline", vertices: [{ p: { x: 0, y: 0 }, kind: "corner" }, { p: { x: 9000, y: 0 }, kind: "corner" }], points: [{ x: 0, y: 0 }, { x: 9000, y: 0 }], closed: false } as unknown as Shape);
{
  const sq = [
    { x: 0, y: 0 },
    { x: 8000, y: 0 },
    { x: 8000, y: 8000 },
    { x: 0, y: 8000 },
  ];
  const vertices = sq.map((p) => ({ p, kind: "arc" as const, radius: 900 }));
  const fillets = filletArcs(vertices, true);
  const points: Pt[] = [];
  fillets.forEach((f) => {
    if (f) {
      points.push({ ...f.from });
      points.push({ ...f.to });
    }
  });
  cases.push({ kind: "polyline", vertices, points, closed: true } as unknown as Shape);
}

for (const shape of cases) {
  compared++;
  const handedBefore = handed;
  let a: unknown;
  try {
    a = truePath(shape);
  } catch (e) {
    check(false, `truePath (case ${compared}) handed back a valid input: ${(e as Error).message.slice(0, 120)}`);
    continue;
  }
  check(handed === handedBefore, `truePath (case ${compared}) was handed back`);
  const b = truePathTs(shape);
  if ((shape as unknown as { vertices?: { kind: string }[] }).vertices?.some((v) => v.kind !== "corner")) nonEmptyArcs++;
  check(same(a, b), `truePath (case ${compared})`);
  if (!same(a, b) && failures < 20) console.log(`  module ${JSON.stringify(a)?.slice(0, 300)}\n  ts     ${JSON.stringify(b)?.slice(0, 300)}`);
}
console.log(`truePath: ${compared} valid compared (${nonEmptyArcs} with curved vertices)`);
check(compared >= 1000, "truePath has at least 1000 valid cases");

// invalid: a non-finite point and an unknown kind must be handed back; the normal call gives the TypeScript's answer
function runInvalid(label: string, shape: Shape): void {
  const handedBefore = handed;
  strict = true;
  let threw = false;
  try {
    truePath(shape);
  } catch {
    threw = true;
  }
  check(threw && handed === handedBefore + 1, `truePath invalid ${label} was not handed back`);
  strict = false;
  check(same(truePath(shape), truePathTs(shape)), `truePath invalid ${label} fallback`);
  strict = true;
}
const bad1 = { kind: "polyline", vertices: [{ p: { x: 0, y: 0 }, kind: "corner" }, { p: { x: 9000, y: 0 }, kind: "corner" }], points: [{ x: 0, y: 0 }, { x: Number.NaN, y: 0 }], closed: false } as unknown as Shape;
runInvalid("NaN point", bad1);
const bad2 = { kind: "polyline", vertices: [{ p: { x: 0, y: 0 }, kind: "wave" }, { p: { x: 9000, y: 0 }, kind: "corner" }], points: [{ x: 0, y: 0 }, { x: 9000, y: 0 }], closed: false } as unknown as Shape;
runInvalid("unknown kind", bad2);

// timing: a closed square with four fillets (the splice), normal path
function time(label: string, ts: () => unknown, routed: () => unknown, reps = 3000): void {
  strict = false;
  for (let i = 0; i < 200; i++) {
    ts();
    routed();
  }
  let t0 = performance.now();
  for (let i = 0; i < reps; i++) ts();
  const tTs = (performance.now() - t0) / reps;
  t0 = performance.now();
  for (let i = 0; i < reps; i++) routed();
  const tWasm = (performance.now() - t0) / reps;
  console.log(`time ${label}: TS ${tTs.toFixed(4)} ms, module ${tWasm.toFixed(4)} ms`);
  strict = true;
}
const timed = cases[cases.length - 1]!;
time("truePath (closed square, four fillets)", () => truePathTs(timed), () => truePath(timed));

// The station ops (2302 pathLength, 2303 stationSpots, 2304 stationsAlong, 2305 curvesOf) against their TypeScript bodies,
// on the same made-up lines, with partial stations of several sizes; each valid case must be answered by the module.
{
  let stationCases = 0;
  let curves = 0;
  const partials = [0, 0, 1000, 7620, 2500.5];
  for (const shape of cases) {
    const pts = (shape as unknown as { points: Pt[] }).points;
    const closed = !!shape.closed;
    const partial = pick(partials);
    const total = pathLengthTs(pts, closed);
    const compare = (label: string, got: unknown, want: unknown): void => {
      stationCases++;
      check(same(got, want), `${label} (case ${stationCases})`);
    };
    compare("pathLength", pathLength(pts, closed), total);
    compare("stationSpots", stationSpots(total, partial), stationSpotsTs(total, partial));
    compare("stationsAlong", stationsAlong(pts, closed, partial), stationsAlongTs(pts, closed, partial));
    const curvesModule = curvesOf(shape, truePath(shape));
    compare("curvesOf", curvesModule, curvesOfTs(shape, truePath(shape)));
    curves += curvesModule.length;
  }
  console.log(`station ops: ${stationCases} valid cases compared, ${curves} curves, failures so far ${failures}`);
  check(stationCases >= 4000, "the station ops have at least 4000 valid cases");
  const longLine: Pt[] = [
    { x: 0, y: 0 },
    { x: 300000, y: 0 },
    { x: 300000, y: 120000 },
  ];
  time("stationsAlong (420 m, 100-foot stations)", () => stationsAlongTs(longLine, false, 0), () => stationsAlong(longLine, false, 0));
  time("pathLength (3 points)", () => pathLengthTs(longLine, false), () => pathLength(longLine, false));
  time("curvesOf (timed shape)", () => curvesOfTs(timed), () => curvesOf(timed));
}

console.log(`handed back by the module: ${handed} (the invalid cases only)`);
if (failures === 0) console.log("all passed");
else {
  console.log(`${failures} failed`);
  process.exit(1);
}
