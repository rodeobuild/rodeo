// Checks raster.wasm (rust/src/frame.rs, module 16, op 1601) against the TypeScript body of frameMath.ts (clipToShapeTs)
// for the ellipse, on seeded made-up pictures: sizes from 0 × 0 and 1 × 1 to 61 × 37 and odd ones, noise, gradient,
// all-opaque, all-clear and checkerboard alphas. Every alpha must match in value (Object.is). The routed export runs
// with wasm.strict, so a trap or a hand-off fails here, and every compared case must have reached the module. It then
// times both bodies on a made-up 1024 × 768 picture (best of three, warm). Run from web/:
//   npx tsx packages/raster/src/frameMathWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { newRaster, type Raster } from "./types.ts";
import { clipToShape, clipToShapeTs } from "./frameMath.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../raster.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "raster.wasm starts");
console.log(`raster.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// count the module's calls for op 1601, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 1601 && wasm.inUse()) {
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

type Kind = "noise" | "gradient" | "opaque" | "clear" | "checker";
const KINDS: Kind[] = ["noise", "gradient", "opaque", "clear", "checker"];

/** A made-up picture w × h of one kind. */
function picture(w: number, h: number, kind: Kind, rnd: () => number): Raster {
  const r = newRaster(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) r.data[i + c] = Math.floor(rnd() * 256);
      r.data[i + 3] =
        kind === "noise"
          ? Math.floor(rnd() * 256)
          : kind === "gradient"
            ? Math.floor((x / Math.max(1, w)) * 255)
            : kind === "opaque"
              ? 255
              : kind === "clear"
                ? 0
                : (x + y) % 2
                  ? 255
                  : 0;
    }
  }
  return r;
}

function same(a: Raster, b: Raster): boolean {
  if (a.width !== b.width || a.height !== b.height || a.data.length !== b.data.length) return false;
  for (let i = 0; i < a.data.length; i++) if (!Object.is(a.data[i], b.data[i])) return false;
  return true;
}

const SIZES: [number, number][] = [
  [0, 0],
  [1, 1],
  [1, 9],
  [9, 1],
  [2, 2],
  [3, 5],
  [8, 8],
  [17, 9],
  [33, 21],
  [61, 37],
  [40, 3],
];

let compared = 0;
for (const [w, h] of SIZES) {
  for (const kind of KINDS) {
    for (let seed = 1; seed <= 25; seed++) {
      const r = picture(w, h, kind, prng(seed * 41 + w * 3 + h));
      const before = moduleCalls;
      const got = clipToShape(r, "ellipse");
      const want = clipToShapeTs(r, "ellipse");
      if (moduleCalls > before) {
        compared++;
        check(same(got, want), `clipToShape ${w}x${h} ${kind} seed=${seed}`);
      }
    }
  }
}
console.log(`clipToShape (ellipse): ${compared} compared through the module`);
check(compared >= 1000, "clipToShape has at least 1,000 compared cases");

// timing: a made-up 1024 × 768 picture, best of three, warm
const big = picture(1024, 768, "opaque", prng(3));
function best(fn: () => unknown): number {
  fn();
  let b = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    fn();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
}
const tsMs = best(() => clipToShapeTs(big, "ellipse"));
const wasmMs = best(() => clipToShape(big, "ellipse"));
console.log(`clipToShape (ellipse), 1024 × 768: TS ${tsMs.toFixed(2)} ms, module ${wasmMs.toFixed(2)} ms`);

check(moduleCalls > 0, "op 1601 reached the module");
check(failures === 0, "no failures");
console.log(failures === 0 ? "frame checks: all passed" : `frame checks: ${failures} failure(s)`);
if (failures > 0) process.exit(1);
