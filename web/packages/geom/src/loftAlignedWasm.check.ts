// Checks geom.wasm (rust/src/loft.rs, module 4, op 409 aligned) against alignedTs (loftShapes.ts): the curve as the loft
// proposes it, turned and started a share along. Seeded made-up curves: open and closed, 0 to 9 points with repeats and
// near-repeats, collinear runs, and a closing point that repeats the first; reversed or not; start shares from negative
// and zero through fractions, whole numbers, exact vertex shares and a share just off one; NaN and infinite numbers go
// back to the TypeScript and must match it. Every result is compared to the bit (Object.is). The routed calls run strictly,
// so every finite case must reach the module. Then times the TypeScript and the module on a 2,000-point closed curve.
// Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/geom/src/loftAlignedWasm.check.ts
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { aligned, alignedTs, type LoftCurve } from "./loftShapes.ts";

type Point3 = [number, number, number];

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
  const empty = op === 409 && (input as [Float64Array, boolean, boolean])[0].length === 0 && (input as [Float64Array, boolean, boolean])[1] && (input as [Float64Array, boolean, boolean])[2];
  if (op === 409 && wasm.inUse() && !handBack && !empty) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

let seed = 0x409;
const rnd = (): number => {
  seed = (seed * 1103515245 + 12345) >>> 0;
  return seed / 4294967296;
};
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)] as T;
const range = (lo: number, hi: number): number => lo + rnd() * (hi - lo);

function sameDeep(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => sameDeep((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function curve(): LoftCurve {
  const n = int(0, 9);
  const kind = pick(["random", "random", "repeats", "collinear", "closing"]);
  const points: Point3[] = [];
  for (let i = 0; i < n; i++) {
    if (kind === "collinear") points.push([i * 7, 3, 0]);
    else if (kind === "repeats" && points.length && rnd() < 0.4) points.push([...(points[points.length - 1] as Point3)] as Point3);
    else points.push([range(-50, 50), range(-50, 50), range(-5, 5)]);
  }
  const closed = rnd() < 0.6;
  if (kind === "closing" && points.length > 1) points.push([...(points[0] as Point3)] as Point3);
  return { points, closed };
}

function shareOf(c: LoftCurve): number {
  const n = Math.max(1, c.points.length);
  return pick([range(-1, 2), 0, -0, 1, 2, 0.5, int(0, n) / n, int(0, n) / n + 1e-6, int(0, n) / n - 1e-6, 3]);
}

let cases = 0;
let emptyCases = 0;
for (let i = 0; i < 3000; i++) {
  const c = curve();
  if (c.points.length === 0 && c.closed) emptyCases++;
  const reverse = rnd() < 0.5;
  const start = shareOf(c);
  check(sameDeep(aligned(c, reverse, start), alignedTs(c, reverse, start)), `aligned case ${i} (${c.points.length} points, closed ${c.closed}, reverse ${reverse}, start ${start})`);
  cases++;
}
// non-finite numbers and a closed reversed curve with no points: the module hands back and the TypeScript answers the same
const cases2: [LoftCurve, boolean, number][] = [
  [{ points: [[0, 0, 0], [NaN, 1, 0], [2, 2, 0]], closed: true }, false, 0.5],
  [{ points: [[0, 0, 0], [1, 1, 1]], closed: true }, false, Infinity],
  [{ points: [], closed: true }, true, 0.5],
];
for (const [c, reverse, start] of cases2) {
  handBack = true;
  const want = alignedTs(c, reverse, start);
  const got = aligned(c, reverse, start);
  handBack = false;
  check(sameDeep(got, want), `aligned hand-back ${JSON.stringify(c.points)} ${reverse} ${start}`);
}

const big: LoftCurve = { points: Array.from({ length: 2000 }, (_, i) => [Math.cos(i / 100) * 50, Math.sin(i / 100) * 50, i * 0.01] as Point3), closed: true };
let t0 = performance.now();
for (let k = 0; k < 200; k++) alignedTs(big, true, 0.37);
const tsMs = (performance.now() - t0) / 200;
t0 = performance.now();
for (let k = 0; k < 200; k++) aligned(big, true, 0.37);
const modMs = (performance.now() - t0) / 200;
check(sameDeep(aligned(big, true, 0.37), alignedTs(big, true, 0.37)), "aligned big");

console.log(`aligned: ${cases} curves compared, ${cases2.length} hand-backs compared; TS ${tsMs.toFixed(3)} ms, module ${modMs.toFixed(3)} ms (2,000-point closed curve)`);
check(moduleCalls >= cases - emptyCases, "every finite case reached the module");
console.log(failures ? `${failures} FAILED` : "all cases equal");
process.exit(failures ? 1 : 0);
