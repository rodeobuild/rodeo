// Checks geom.wasm (rust/src/anim_path.rs, module 23, op 2316 spinSetup) against spinSetupTs (animationPath.ts): where a
// Spin's camera stands for a box and a camera (movie.ts's spinOf set-up). Seeded made-up input: boxes of every size from
// a point to huge, flat ones, inverted corners; camera positions above the centre, level with it, on it, and below it;
// fields of view from 0 to 180 degrees; aspects from tiny to wide; margins 1.15 and others. Every number is compared to
// the bit (Object.is). The routed calls run strictly, so every case must reach the module. Then times both on 20,000 cases.
// Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/geom/src/spinSetupWasm.check.ts
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { spinSetup, spinSetupTs } from "./animationPath.ts";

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
  if (op === 2316 && wasm.inUse()) {
    moduleCalls++;
    return wasm.strict(op, input);
  }
  return realCall(op, input);
};
// the fast lane (2316): counted, and run strictly
const fastWasm = wasm as unknown as { fast: (op: number, input: unknown, strict?: boolean) => unknown };
const realFast = fastWasm.fast;
fastWasm.fast = (op: number, input: unknown, strict?: boolean): unknown => {
  if (op === 2316 && wasm.inUse()) {
    moduleCalls++;
    return realFast.call(wasm, op, input, true);
  }
  return realFast.call(wasm, op, input, strict);
};

let seed = 0x2316;
const rnd = (): number => {
  seed = (seed * 1103515245 + 12345) >>> 0;
  return seed / 4294967296;
};
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)] as T;
const range = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
const coord = (): number => pick([range(-1e4, 1e4), range(-10, 10), 0, -0, 1e-7, range(-1, 1)]);

function same(a: { centre: { x: number; y: number; z: number }; distance: number; from: number; rise: number }, b: typeof a): boolean {
  return Object.is(a.centre.x, b.centre.x) && Object.is(a.centre.y, b.centre.y) && Object.is(a.centre.z, b.centre.z) && Object.is(a.distance, b.distance) && Object.is(a.from, b.from) && Object.is(a.rise, b.rise);
}

let cases = 0;
for (let i = 0; i < 4000; i++) {
  const min = [coord(), coord(), coord()];
  const size = pick([range(0, 5), range(0, 1e4), 0, range(-5, 5)]);
  const max = [min[0]! + size * rnd(), min[1]! + size * rnd(), min[2]! + size * rnd()];
  const position = pick([
    [min[0]! + 5, min[1]!, max[2]! + range(0, 50)],
    [range(-1e3, 1e3), range(-1e3, 1e3), range(-1e3, 1e3)],
    [(min[0]! + max[0]!) / 2, (min[1]! + max[1]!) / 2, (min[2]! + max[2]!) / 2],
    [range(-30, 30), range(-30, 30), -range(0, 30)],
  ]);
  const fov = pick([range(0, 180), 0, 45, 60, 180]);
  const aspect = pick([range(0.05, 4), 1, 16 / 9, 1e-9]);
  const margin = pick([1.15, range(0.5, 3), 1]);
  const want = spinSetupTs(min, max, position, fov, aspect, margin);
  const got = spinSetup(min, max, position, fov, aspect, margin);
  check(same(got, want), `spinSetup case ${i}`);
  cases++;
}

const t = (f: () => unknown): number => {
  const t0 = performance.now();
  for (let k = 0; k < 20000; k++) f();
  return performance.now() - t0;
};
const box = { min: [-5, -5, 0], max: [5, 5, 10], position: [20, 30, 9], fov: 45, aspect: 1.5, margin: 1.15 };
const tsMs = t(() => spinSetupTs(box.min, box.max, box.position, box.fov, box.aspect, box.margin));
const modMs = t(() => spinSetup(box.min, box.max, box.position, box.fov, box.aspect, box.margin));

console.log(`spinSetup: ${cases} cases compared; TS ${tsMs.toFixed(2)} ms, module ${modMs.toFixed(2)} ms (20,000 calls)`);
check(moduleCalls >= cases, "every case reached the module");
console.log(failures ? `${failures} FAILED` : "all cases equal");
process.exit(failures ? 1 : 0);
