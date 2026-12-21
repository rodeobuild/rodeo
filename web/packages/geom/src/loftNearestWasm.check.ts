// Checks geom.wasm (rust/src/loft.rs, module 4, op 408: nearestSegment) against the TypeScript body of the Loft tool's
// curve pick (loftShapes.ts: nearestSegmentTs) on made-up curves and a made-up view. Each case: a few open and closed
// polylines (one point, two points, repeated points, collinear points, NaN and infinite coordinates), a projection that
// sends some points off the view (null) and others to screen points (in front, behind, on top of each other, NaN), and a
// pointer at random and at the exact spot of a segment. The routed call runs strictly, so a trap or a hand-off throws;
// every case must reach the module. The answer must match to the bit: the same curve, the same point, or the same null.
// Then times the TypeScript against the module. Run from web/:
//   npx tsx packages/geom/src/loftNearestWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { nearestSegment, nearestSegmentTs, type LoftCurve, type Point3, type ScreenPoint } from "./loftShapes.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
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
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 408 && wasm.inUse()) {
    moduleCalls++;
    return wasm.strict(op, input);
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
const rnd = prng(20261224);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];
const SPECIAL = [0, -0, 1, -1, 0.5, 1e-12, 1e6, NaN, Infinity, -Infinity];
const coord = (): number => (rnd() < 0.9 ? rnd() * 400 - 200 : pick(SPECIAL));

function curveCase(): LoftCurve {
  const n = pick([0, 1, 2, 2, 3, 5, 12, 40]);
  const points: Point3[] = [];
  const degenerate = rnd() < 0.15;
  for (let i = 0; i < n; i++) {
    if (degenerate && i > 0) points.push(points[0]);
    else points.push([coord(), coord(), coord()]);
  }
  return { points, closed: rnd() < 0.5 };
}

function viewCase(curves: readonly LoftCurve[]): (p: Point3) => ScreenPoint | null {
  const offMask = rnd() < 0.3 ? 0.2 : 0;
  const table = new Map<string, ScreenPoint | null>();
  return (p: Point3): ScreenPoint | null => {
    const key = `${p[0]},${p[1]},${p[2]}`;
    if (!table.has(key)) {
      const roll = rnd();
      let s: ScreenPoint | null;
      if (roll < offMask) s = null;
      else if (roll < offMask + 0.02) s = { x: NaN, y: 3 };
      else s = { x: p[0] * 0.7 + p[2] * 0.1 + rnd() * 0.01, y: p[1] * 0.6 - p[2] * 0.2 };
      table.set(key, s);
    }
    void curves;
    return table.get(key) ?? null;
  };
}

function pointerCase(curves: readonly LoftCurve[], screenOf: (p: Point3) => ScreenPoint | null): ScreenPoint {
  const kind = int(0, 3);
  if (kind === 0 || curves.length === 0) return { x: coord(), y: coord() };
  // on a segment's screen midpoint, the nearest possible case
  const c = pick(curves);
  if (c.points.length === 0) return { x: coord(), y: coord() };
  const a = screenOf(c.points[0]);
  return a ? { x: a.x + rnd() * 3 - 1.5, y: a.y + rnd() * 3 - 1.5 } : { x: coord(), y: coord() };
}

const same = (a: number, b: number): boolean => Object.is(a, b);

let cases = 0;
let hits = 0;
let misses = 0;
for (let i = 0; i < 6000; i++) {
  const curves: LoftCurve[] = [];
  const count = int(0, 4);
  for (let k = 0; k < count; k++) curves.push(curveCase());
  const screenOf = viewCase(curves);
  const pointer = pointerCase(curves, screenOf);
  const limit = pick([14, 14, 0, 1e9, NaN]);
  const routed = nearestSegment(curves, screenOf, pointer, limit);
  // the TypeScript body over the same screen points
  const screen = curves.map((c) => c.points.map((p) => screenOf(p) ?? null));
  const ts = nearestSegmentTs(curves, screen, pointer, limit);
  const agree =
    routed === null || ts === null
      ? routed === ts
      : routed.curve === ts.curve && same(routed.point[0], ts.point[0]) && same(routed.point[1], ts.point[1]) && same(routed.point[2], ts.point[2]);
  check(agree, `case ${i}: module and TypeScript differ for ${JSON.stringify({ curves, pointer, limit })}`);
  if (ts) hits++;
  else misses++;
  cases++;
}
check(moduleCalls === cases, `the module answered every case (${moduleCalls} of ${cases})`);
check(hits > 0 && misses > 0, "the made-up cases include picks and misses");
console.log(`${cases.toLocaleString("en")} cases compared: ${hits} picks, ${misses} misses`);

function time(label: string, fn: () => void, reps: number): number {
  fn();
  const t0 = performance.now();
  for (let r = 0; r < reps; r++) fn();
  const ms = performance.now() - t0;
  console.log(`${label}: ${ms.toFixed(1)} ms for ${reps.toLocaleString("en")} calls`);
  return ms;
}
const big: LoftCurve[] = Array.from({ length: 6 }, () => ({ points: Array.from({ length: 400 }, () => [coord(), coord(), coord()] as Point3), closed: true }));
const bigView = (p: Point3): ScreenPoint => ({ x: p[0] * 0.7, y: p[1] * 0.6 });
const bigPointer: ScreenPoint = { x: 10, y: -20 };
const bigScreen = big.map((c) => c.points.map((p) => bigView(p)));
const tsTime = time("nearestSegment TypeScript (2,400 points)", () => nearestSegmentTs(big, bigScreen, bigPointer, 14), 500);
const modTime = time("nearestSegment module (2,400 points)", () => nearestSegment(big, bigView, bigPointer, 14), 500);
console.log(`ratio: ${(modTime / tsTime).toFixed(2)}x (module over TypeScript)`);

if (failures > 0) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("loft curve pick matches the TypeScript on every case");
