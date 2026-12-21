// Checks geom.wasm (rust/src/triangle_box.rs, module 66, op 6601) against triangleBoxTs (triangleBox.ts): the box of several
// triangle lists, as rhinoLayouts.ts's boxOf takes it. Seeded made-up input: 0 to 5 lists of 0 to 60 numbers (partial
// triangles too), Float32 and Float64 sources, NaN, infinities, -0, and lists that give no whole triangle. Every corner
// is compared to the bit (Object.is), and a null against a null. The routed calls run strictly, so every case must reach
// the module. Then times both on 1,000,000 triangles in 10 lists.
// Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/geom/src/triangleBoxWasm.check.ts
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { triangleBoxOf, triangleBoxTs, type TriangleBox } from "./triangleBox.ts";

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
  if (op === 6601 && wasm.inUse()) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};

let seed = 0x6601;
const rnd = (): number => {
  seed = (seed * 1103515245 + 12345) >>> 0;
  return seed / 4294967296;
};
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)] as T;
const range = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
const value = (): number => (rnd() < 0.004 ? pick([NaN, Infinity, -Infinity]) : pick([range(-1e4, 1e4), range(-1, 1), 0, -0, 1e38, range(0, 50)]));

function same(a: TriangleBox | null, b: TriangleBox | null): boolean {
  if (a === null || b === null) return a === b;
  return [0, 1, 2].every((k) => Object.is(a.lo[k], b.lo[k]) && Object.is(a.hi[k], b.hi[k]));
}

let cases = 0;
let nulls = 0;
for (let i = 0; i < 4000; i++) {
  const lists: ArrayLike<number>[] = [];
  const count = int(0, 5);
  for (let l = 0; l < count; l++) {
    const source = pick([Float32Array, Float64Array, Array]) as new (n: number) => ArrayLike<number> & { [k: number]: number };
    const n = int(0, 60);
    const list = new source(n) as unknown as number[];
    for (let k = 0; k < n; k++) list[k] = value();
    lists.push(list);
  }
  const want = triangleBoxTs(lists);
  const got = triangleBoxOf(lists);
  if (want === null) nulls++;
  check(same(got, want), `triangleBox case ${i} (${lists.length} lists)`);
  cases++;
}

const big: Float64Array[] = Array.from({ length: 10 }, (_, l) => Float64Array.from({ length: 300000 }, (_, k) => Math.sin(k + l) * 1000));
let t0 = performance.now();
const want = triangleBoxTs(big);
const tsMs = performance.now() - t0;
t0 = performance.now();
const got = triangleBoxOf(big);
const modMs = performance.now() - t0;
check(same(got, want), "triangleBox big");

console.log(`triangleBox: ${cases} cases compared (${nulls} gave null); TS ${tsMs.toFixed(2)} ms, module ${modMs.toFixed(2)} ms (1,000,000 triangles in 10 lists)`);
check(moduleCalls >= cases, "every case reached the module");
console.log(failures ? `${failures} FAILED` : "all cases equal");
process.exit(failures ? 1 : 0);
