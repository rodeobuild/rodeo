// Checks geom.wasm (rust/src/analysis.rs, module 7, op 707 circlePoints) against circlePointsTs (analysisShapes.ts).
// Seeded made-up input: centres, radii (zero, negative, tiny, huge), axes (along each axis, oblique, zero, nearly
// vertical), step counts from 0 to 200 and the default of 72. Every point is compared to the bit (Object.is). The routed
// calls run strictly, so every case must reach the module. Non-finite input is checked to go back to the TypeScript
// (the result then comes from circlePointsTs, equal by construction). Then times both on 2,000 pointer-move circles.
// Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/geom/src/circlePointsWasm.check.ts
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { circlePoints, circlePointsTs } from "./analysisShapes.ts";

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
let handBack = false;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 707 && wasm.inUse() && !handBack) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

let a = 0x2026;
const rnd = (): number => {
  a = (a * 1103515245 + 12345) >>> 0;
  return a / 4294967296;
};
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)] as T;
const range = (lo: number, hi: number): number => lo + rnd() * (hi - lo);

const sameValue = (x: readonly (readonly number[])[], y: readonly (readonly number[])[]): boolean =>
  x.length === y.length && x.every((p, i) => p.length === y[i]!.length && p.every((v, k) => Object.is(v, y[i]![k])));

const radii = [0, -0, 1e-12, 3, 42.5, -7, 1e9, range(0, 500)];
const axes: number[][] = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [0, 1, 0], [1, 1, 1], [0, 0, 0], [0.1, 0, 0.99], [range(-1, 1), range(-1, 1), range(-1, 1)]];

let cases = 0;
for (let i = 0; i < 3000; i++) {
  const centre = [range(-100, 100), range(-100, 100), range(-100, 100)];
  const radius = pick(radii.concat([range(-50, 50)]));
  const axis = pick(axes);
  const n = pick([72, 72, int(0, 200)]);
  const want = circlePointsTs(centre as [number, number, number], radius, axis as [number, number, number], n);
  const got = circlePoints(centre as [number, number, number], radius, axis as [number, number, number], n);
  check(sameValue(got, want), `circlePoints case ${i}`);
  cases++;
}
// non-finite input: the module hands back, and the TypeScript answers the same
for (const bad of [NaN, Infinity]) {
  handBack = true;
  const want = circlePointsTs([bad, 0, 0], 5, [0, 0, 1], 8);
  const got = circlePoints([bad, 0, 0], 5, [0, 0, 1], 8);
  handBack = false;
  check(sameValue(got, want), `circlePoints non-finite ${bad}`);
}

const centre: [number, number, number] = [10, 20, 30];
const axis: [number, number, number] = [0.3, 0.4, 0.866];
let t0 = performance.now();
for (let k = 0; k < 2000; k++) circlePointsTs(centre, 12.5 + k, axis);
const tsMs = performance.now() - t0;
t0 = performance.now();
for (let k = 0; k < 2000; k++) circlePoints(centre, 12.5 + k, axis);
const modMs = performance.now() - t0;

console.log(`circlePoints: ${cases} circles compared (72 points or 0 to 200 steps); TS ${tsMs.toFixed(2)} ms, module ${modMs.toFixed(2)} ms (2,000 circles of 72)`);
check(moduleCalls >= cases, "every case reached the module");
console.log(failures ? `${failures} FAILED` : "all cases equal");
process.exit(failures ? 1 : 0);
