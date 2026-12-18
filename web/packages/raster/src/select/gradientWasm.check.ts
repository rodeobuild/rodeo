// Checks raster.wasm (the Rust in ../../rust, mask.rs, op 810) against gradientOfTs in select/ops.ts, the gradient
// strength the magnetic lasso reads, on seeded made-up pictures: flat colours, hard edges, noise and extremes 0 and 255,
// sizes 1×1, one-pixel rows and columns, 2×2, odd sizes and 513×257. Values are compared bit for bit as Float32 (Object.is).
// The check counts the module's calls for op 810 and runs them with wasm.strict. Run from web/:
//   npx tsx packages/raster/src/select/gradientWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { newRaster, type Raster } from "../types.ts";
import { gradientOf, gradientOfTs } from "./ops.ts";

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

// count the module's calls for op 810, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 810) {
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
const rnd = prng(810);
const int = (n: number): number => Math.floor(rnd() * n);

/** a made-up picture of the given kind: 0 noise, 1 flat, 2 hard edges, 3 extremes */
function picture(w: number, h: number, kind: number): Raster {
  const r = newRaster(w, h);
  for (let p = 0; p < w * h; p++) {
    const x = p % w;
    const y = (p - x) / w;
    const i = p * 4;
    if (kind === 0) {
      r.data[i] = int(256);
      r.data[i + 1] = int(256);
      r.data[i + 2] = int(256);
    } else if (kind === 1) {
      r.data[i] = 90;
      r.data[i + 1] = 90;
      r.data[i + 2] = 90;
    } else if (kind === 2) {
      const v = x + y < Math.floor((w + h) / 2) ? 20 : 230;
      r.data[i] = v;
      r.data[i + 1] = 255 - v;
      r.data[i + 2] = v;
    } else {
      const v = rnd() < 0.5 ? 0 : 255;
      r.data[i] = v;
      r.data[i + 1] = 255 - v;
      r.data[i + 2] = v;
    }
    r.data[i + 3] = 255;
  }
  return r;
}

function same(what: string, a: Float32Array, b: Float32Array): void {
  cases++;
  let i = -1;
  if (a.length !== b.length) i = 0;
  for (let p = 0; i === -1 && p < a.length; p++) if (!Object.is(a[p], b[p])) i = p;
  check(i === -1, `${what}${i === -1 ? "" : ` differs at ${i} (${a[i]} against ${b[i]})`}`);
}

const sizes: [number, number][] = [
  [1, 1],
  [1, 9],
  [12, 1],
  [2, 2],
  [5, 3],
  [33, 17],
  [64, 40],
  [127, 65],
  [513, 257],
];
for (const [w, h] of sizes) {
  for (let kind = 0; kind < 4; kind++) {
    const src = picture(w, h, kind);
    const mod = gradientOf(src);
    check(mod instanceof Float32Array, `gradientOf ${w}×${h} kind ${kind} returns a Float32Array`);
    same(`gradientOf ${w}×${h} kind ${kind}`, mod, gradientOfTs(src));
  }
}

check(moduleCalls > 0, "the module ran op 810");
console.log(`module calls: ${moduleCalls}`);
console.log(`cases: ${cases}`);
console.log(failures === 0 ? `ok, ${cases} cases agree with the TypeScript body` : `${failures} failures`);
if (failures > 0) process.exitCode = 1;
