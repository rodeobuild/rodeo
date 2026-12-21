// Checks geom.wasm (rust/src/cloud.rs, module 35, op 3501) against the TypeScript body of the revision cloud outline
// (cloudOutline.ts: cloudOutlineTs), and both against main's frozen copy (cloudOutlineMain.ref.ts). Seeded made-up outlines:
// rectangles, polygons of three to twelve corners, both windings, repeated corners, collinear corners, zero area, and NaN
// corners (no infinite corner: an edge of infinite length would cut into endless chords, in TypeScript as well); arcs from
// half a unit to hundreds, and zero, negative, NaN and infinite arcs. Each case is answered the same way: the same points,
// in the same order, with the same -0 and NaN, or the same null. The routed call runs strictly, so a trap
// or a hand-off throws; every case must reach the module. Then times the TypeScript against the module. Run from web/:
//   npx tsx packages/geom/src/cloudOutlineWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { cloudOutline, cloudOutlineTs } from "./cloudOutline.ts";
import * as main from "./cloudOutlineMain.ref.ts";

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
  if (op === 3501 && wasm.inUse()) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

// the cloud answers on the fast lane (wasm.fastInto, 2026-12-21): counted here; a null outline is handed to the TypeScript
// body (the fast lane's -1), so this wrapper does not run strictly
const intoWasm = wasm as unknown as { fastInto: (op: number, input: unknown, out: Float64Array, strict?: boolean) => number };
const realFastInto = intoWasm.fastInto;
intoWasm.fastInto = (op: number, input: unknown, out: Float64Array, strict?: boolean): number => {
  if ((op === 3502 || op === 3503) && wasm.inUse()) {
    moduleCalls++;
    return realFastInto.call(wasm, op, input, out, false);
  }
  return realFastInto.call(wasm, op, input, out, strict);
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
const rnd = prng(20261221);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];

/** Points equal in the same order, with -0 and NaN compared as the engine does (Object.is), or both null. */
function same(a: Pt[] | null, b: Pt[] | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.length !== b.length) return false;
  return a.every((p, i) => Object.is(p.x, b[i].x) && Object.is(p.y, b[i].y));
}

const COORD = [0, -0, 1, -1, 0.5, 250, -499.75, 500, NaN];
function coord(): number {
  return rnd() < 0.85 ? (rnd() * 1000 - 500) : pick(COORD);
}
function outlineCase(): Pt[] {
  const kind = int(0, 9);
  if (kind === 0) {
    // a rectangle, two corners spanning it, either winding
    const x0 = coord();
    const y0 = coord();
    const x1 = x0 + rnd() * 200 - 100;
    const y1 = y0 + rnd() * 200 - 100;
    const pts = [
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 },
    ];
    return rnd() < 0.5 ? pts.reverse() : pts;
  }
  if (kind === 1) {
    // collinear or repeated corners: a degenerate outline
    const x = coord();
    const y = coord();
    return [
      { x, y },
      { x: x + 10, y },
      { x: x + 20, y },
      { x, y },
    ];
  }
  const n = int(3, 12);
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) pts.push({ x: coord(), y: coord() });
  if (rnd() < 0.3) pts.push({ ...pts[0] });
  return pts;
}
function arcCase(): number {
  const kind = int(0, 9);
  if (kind === 0) return pick([0, -0, -1, NaN, Infinity]);
  return 0.5 + rnd() * 300;
}

const flatten = (outline: Pt[]): number[] => outline.flatMap((p) => [p.x, p.y]);

let cases = 0;
let withCloud = 0;
for (let i = 0; i < 4000; i++) {
  const outline = outlineCase();
  const arc = arcCase();
  const routed = cloudOutline(outline, arc);
  const ts = cloudOutlineTs(outline, arc);
  const frozen = main.cloudOutline(outline, arc);
  check(same(routed, ts), `case ${i}: module and TypeScript differ for ${JSON.stringify(flatten(outline))} at arc ${arc}`);
  check(same(ts, frozen), `case ${i}: TypeScript and main differ for ${JSON.stringify(flatten(outline))} at arc ${arc}`);
  cases++;
  if (routed !== null) withCloud++;
}
// every case is asked of the module (a null outline is a fast-lane -1, handed to the TypeScript body, so an attempt that falls back
// counts too); a few cases make two attempts
check(moduleCalls >= cases, `the module was asked for every case (${moduleCalls} attempts for ${cases} cases)`);
console.log(`cloudOutline: ${cases} cases (${withCloud} with a cloud), ${moduleCalls} answered by the module`);

// Timing: a twenty-corner outline, as the tool redraws it on each pointer move.
const big: Pt[] = [];
for (let i = 0; i < 20; i++) {
  const a = (i / 20) * Math.PI * 2;
  big.push({ x: Math.cos(a) * 300 + 400, y: Math.sin(a) * 200 + 250 });
}
function time(fn: () => unknown): number {
  let best = Infinity;
  for (let rep = 0; rep < 5; rep++) {
    const t0 = performance.now();
    for (let i = 0; i < 2000; i++) fn();
    best = Math.min(best, (performance.now() - t0) / 2000);
  }
  return best * 1e6;
}
const tsNs = time(() => cloudOutlineTs(big, 6));
const wasmNs = time(() => cloudOutline(big, 6));
console.log(`cloudOutline (20 corners, arc 6): TypeScript ${tsNs.toFixed(1)} ns, module ${wasmNs.toFixed(1)} ns`);

console.log(failures === 0 ? "checks: all pass" : `checks: ${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
