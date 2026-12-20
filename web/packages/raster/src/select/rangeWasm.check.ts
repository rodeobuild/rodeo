// Checks raster.wasm (the Rust in ../../rust, module 8: mask.rs, op 804) against colorRangeTs in select/ops.ts, the
// TypeScript body of Color Range, on seeded made-up pictures: greys, pure hues, random colours, pixels under and over
// half alpha, sizes from 1×1 to 513×257, every kind in RANGE_KINDS, fuzziness 0, a fraction, 200 and past it, negative,
// sampled colours at the corners. An unknown kind must stay in TypeScript (no module call). The check counts the
// module's calls for op 804 and runs them with wasm.strict, so a trap or a hand-off fails rather than falling back.
// Run from web/:
//   npx tsx packages/raster/src/select/rangeWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { newRaster, type Raster } from "../types.ts";
import { colorRange, colorRangeTs, RANGE_KINDS } from "./ops.ts";

let failures = 0;
let cases = 0;
let moduleCalls = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    failures++;
    console.log(`FAIL ${what}`);
  }
}

const bytes = readFileSync(new URL("../../raster.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "raster.wasm starts");
console.log(`raster.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// count the module's calls for op 804, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 804) {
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
const rnd = prng(804);
const int = (n: number): number => Math.floor(rnd() * n);

/** a made-up picture: greys, pure hues, random colours and blocks, with pixels both under and over half alpha */
function picture(w: number, h: number): Raster {
  const r = newRaster(w, h);
  const pure = [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [255, 255, 0],
    [0, 255, 255],
    [255, 0, 255],
    [128, 128, 128],
    [0, 0, 0],
    [255, 255, 255],
    [230, 170, 130],
    [200, 120, 60],
  ];
  for (let p = 0; p < w * h; p++) {
    const i = p * 4;
    const k = int(4);
    if (k === 0) {
      const c = pure[int(pure.length)];
      r.data[i] = c[0];
      r.data[i + 1] = c[1];
      r.data[i + 2] = c[2];
    } else {
      r.data[i] = int(256);
      r.data[i + 1] = int(256);
      r.data[i + 2] = int(256);
    }
    r.data[i + 3] = rnd() < 0.2 ? int(256) : 255;
  }
  return r;
}

function same(what: string, a: ArrayLike<number>, b: ArrayLike<number>): void {
  cases++;
  let i = -1;
  if (a.length !== b.length) i = 0;
  for (let p = 0; i === -1 && p < a.length; p++) if (a[p] !== b[p]) i = p;
  check(i === -1, `${what}${i === -1 ? "" : ` differs at ${i} (${a[i]} against ${b[i]})`}`);
}

const sizes: [number, number][] = [
  [1, 1],
  [3, 2],
  [7, 5],
  [33, 17],
  [127, 64],
  [513, 257],
];
const fuzzes = [0, 1, 37.5, 100, 200, 350, -5];

for (const [w, h] of sizes) {
  const src = picture(w, h);
  for (const { id } of RANGE_KINDS) {
    for (const fuzz of fuzzes) {
      const sample = { r: int(256), g: int(256), b: int(256) };
      const mod = colorRange(src, id, fuzz, sample);
      same(`colorRange ${w}×${h} ${id} fuzz ${fuzz}`, mod.data, colorRangeTs(src, id, fuzz, sample).data);
    }
  }
  // the sample at the corners of the colour cube, for the sampled kind
  for (const sample of [
    { r: 0, g: 0, b: 0 },
    { r: 255, g: 255, b: 255 },
    { r: 255, g: 0, b: 0 },
  ]) {
    same(`colorRange ${w}×${h} sampled corner (${sample.r},${sample.g},${sample.b})`, colorRange(src, "sampled", 40, sample).data, colorRangeTs(src, "sampled", 40, sample).data);
  }
}

// a picture with every pixel under half alpha is all zeros, and an unknown kind is TypeScript's (no module call)
const clear = newRaster(4, 4);
same("colorRange fully transparent picture", colorRange(clear, "reds", 50).data, colorRangeTs(clear, "reds", 50).data);
const before = moduleCalls;
const odd = picture(5, 5);
same("colorRange unknown kind", colorRange(odd, "nope", 10).data, colorRangeTs(odd, "nope", 10).data);
check(moduleCalls === before, "an unknown kind does not reach the module");

check(moduleCalls > 0, "the module ran op 804");
console.log(`module calls: ${moduleCalls}`);
console.log(`cases: ${cases}`);
console.log(failures === 0 ? `ok, ${cases} cases agree with the TypeScript body` : `${failures} failures`);
if (failures > 0) process.exitCode = 1;
