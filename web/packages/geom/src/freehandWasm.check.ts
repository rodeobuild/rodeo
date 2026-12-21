// Checks geom.wasm (rust/src/freehand.rs, module 36, op 3601) against the TypeScript body of the freehand simplification
// (freehand.ts: simplifyPathTs), and both against main's frozen copy (freehandMain.ref.ts), which also covers strokeShape: the
// shape a finished stroke makes, through the routed simplifyPath. Seeded made-up strokes: random walks of none to sixty points,
// strokes that come back to their start, repeated points, a few NaN coordinates; tolerances from zero and negative to NaN and
// infinite, and the editor's own (the smoothing's pixels over the scale). Each case is answered the same way: the same points in
// the same order, the same shape with the same keys, or the same null. The routed call runs strictly, so a trap or a hand-off
// throws; every case must reach the module. Then times the TypeScript against the module. Run from web/:
//   npx tsx packages/geom/src/freehandWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { simplifyPath, simplifyPathTs, strokeShape, SIMPLIFY_PX, type Smoothing } from "./freehand.ts";
import * as main from "./freehandMain.ref.ts";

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
  if (op === 3601 && wasm.inUse()) {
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
const rnd = prng(20261222);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];

/** Numbers equal the way the engine compares them (Object.is: -0 and NaN). */
function sameNum(a: unknown, b: unknown): boolean {
  return Object.is(a, b);
}
/** Points equal in the same order, or both null. */
function samePts(a: readonly Pt[] | null, b: readonly Pt[] | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.length !== b.length) return false;
  return a.every((p, i) => sameNum(p.x, b[i].x) && sameNum(p.y, b[i].y));
}
/** A stroke shape equal in its keys (kind, points, closed, and smooth when present) and its points. */
function sameShape(a: unknown, b: unknown): boolean {
  if (a === null || b === null) return a === b;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const kx = Object.keys(x).sort();
  const ky = Object.keys(y).sort();
  if (kx.join() !== ky.join()) return false;
  return kx.every((k) => (k === "points" ? samePts(x[k] as Pt[], y[k] as Pt[]) : sameNum(x[k], y[k])));
}

const SPECIAL = [0, -0, NaN, 1e-9, 1e9];
function coord(at: number): number {
  return rnd() < 0.01 ? pick(SPECIAL) : at;
}
function strokeCase(): Pt[] {
  const n = int(0, 60);
  const pts: Pt[] = [];
  let x = rnd() * 400 - 200;
  let y = rnd() * 400 - 200;
  for (let i = 0; i < n; i++) {
    x += rnd() * 30 - 15;
    y += rnd() * 30 - 15;
    pts.push({ x: coord(x), y: coord(y) });
    if (rnd() < 0.03 && pts.length > 0) pts.push({ ...pts[pts.length - 1] });
  }
  if (rnd() < 0.3 && pts.length > 0) {
    // a stroke that comes back near its start
    const first = pts[0];
    pts.push({ x: first.x + rnd() * 2 - 1, y: first.y + rnd() * 2 - 1 });
  }
  return pts;
}
function toleranceCase(scale: number, smoothing: Smoothing): number {
  if (rnd() < 0.2) return pick([0, -1, NaN, Infinity, 0.5, 3]);
  return SIMPLIFY_PX[smoothing] / scale;
}

const flat = (pts: readonly Pt[]): number[] => pts.flatMap((p) => [p.x, p.y]);
const SMOOTHINGS: Smoothing[] = ["none", "low", "medium", "high"];

let cases = 0;
let kept = 0;
for (let i = 0; i < 4000; i++) {
  const pts = strokeCase();
  const smoothing = pick(SMOOTHINGS);
  const scale = pick([0.05, 0.5, 1, 3, 20, 1000]);
  const tolerance = toleranceCase(scale, smoothing);
  const routed = simplifyPath(pts, tolerance);
  const ts = simplifyPathTs(pts, tolerance);
  const frozen = main.simplifyPath(pts, tolerance);
  check(samePts(routed, ts), `case ${i}: module and TypeScript differ for ${JSON.stringify(flat(pts))} at tolerance ${tolerance}`);
  check(samePts(ts, frozen), `case ${i}: TypeScript and main differ for ${JSON.stringify(flat(pts))} at tolerance ${tolerance}`);
  check(
    sameShape(strokeShape(pts, scale, smoothing), main.strokeShape(pts, scale, smoothing)),
    `case ${i}: strokeShape differs from main for ${JSON.stringify(flat(pts))} at scale ${scale}, ${smoothing}`,
  );
  cases++;
  kept += routed.length;
}
check(moduleCalls >= cases, `the module answered every case (${moduleCalls} calls for ${cases} cases)`);
console.log(`simplifyPath and strokeShape: ${cases} cases, ${moduleCalls} calls answered by the module, ${kept} points kept`);

// Timing: a 300-point stroke, as the tool simplifies it on release.
const stroke: Pt[] = [];
let sx = 0;
let sy = 0;
for (let i = 0; i < 300; i++) {
  sx += 2 + Math.sin(i / 7) * 3;
  sy += Math.cos(i / 11) * 4;
  stroke.push({ x: sx, y: sy });
}
function time(fn: () => unknown): number {
  let best = Infinity;
  for (let rep = 0; rep < 5; rep++) {
    const t0 = performance.now();
    for (let i = 0; i < 500; i++) fn();
    best = Math.min(best, (performance.now() - t0) / 500);
  }
  return best * 1e6;
}
const tsNs = time(() => simplifyPathTs(stroke, 6));
const wasmNs = time(() => simplifyPath(stroke, 6));
console.log(`simplifyPath (300 points, tolerance 6): TypeScript ${tsNs.toFixed(1)} ns, module ${wasmNs.toFixed(1)} ns`);

console.log(failures === 0 ? "checks: all pass" : `checks: ${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
