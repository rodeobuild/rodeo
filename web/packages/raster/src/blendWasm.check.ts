// Checks raster.wasm (the Rust in ../rust, module 6: blend.rs) against blend.ts's TypeScript body (compositeRasterTs):
// one call to op 601 lays a picture over another in every blending mode, at several opacities, with and without a
// mask, at odd sizes, offsets and edges, on seeded made-up pictures that are transparent, opaque, half-alpha or mixed.
// Dissolve is not checked here: it draws at random, so it stays in TypeScript. The check counts the module's calls and
// runs them with wasm.strict, so a trap fails rather than falling back. Run from web/:
//   npx tsx packages/raster/src/blendWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { newRaster, cloneRaster, type Raster } from "./types.ts";
import { BLEND_MODES, compositeRaster, compositeRasterTs, type BlendMode } from "./blend.ts";

let failures = 0;
let cases = 0;
let moduleCalls = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../raster.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `raster.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// count the module's calls for op 601, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 601) {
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
const rnd = prng(20261218);
const int = (n: number): number => Math.floor(rnd() * n);

/** a made-up picture: kind picks its alpha (transparent, opaque, half, or mixed) */
function picture(w: number, h: number, kind: "transparent" | "opaque" | "half" | "mixed"): Raster {
  const r = newRaster(w, h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    // extremes (0, 255) and everything between
    const pick = (): number => (rnd() < 0.15 ? (rnd() < 0.5 ? 0 : 255) : int(256));
    r.data[o] = pick();
    r.data[o + 1] = pick();
    r.data[o + 2] = pick();
    if (kind === "transparent") r.data[o + 3] = 0;
    else if (kind === "opaque") r.data[o + 3] = 255;
    else if (kind === "half") r.data[o + 3] = 128;
    else r.data[o + 3] = rnd() < 0.3 ? 0 : rnd() < 0.3 ? 255 : int(256);
  }
  return r;
}

function maskOf(w: number, h: number): Uint8ClampedArray {
  const m = new Uint8ClampedArray(w * h);
  for (let i = 0; i < m.length; i++) m[i] = rnd() < 0.2 ? 255 : int(256);
  return m;
}

const sizes: [number, number][] = [
  [1, 1],
  [2, 3],
  [7, 5],
  [33, 17],
];
const big: [number, number] = [513, 257];
const kinds = ["transparent", "opaque", "half", "mixed"] as const;
const opacities = [1, 0.999, 0.5, 0.25, 0];

let dissolveSkipped = 0;
let routable = 0;

function compareOne(dst: Raster, src: Raster, mode: BlendMode, opacity: number, dx: number, dy: number, mask: Uint8ClampedArray | undefined): void {
  const want = cloneRaster(dst);
  const got = cloneRaster(dst);
  compositeRasterTs(want, src, mode, opacity, dx, dy, mask);
  const before = moduleCalls;
  compositeRaster(got, src, mode, opacity, dx, dy, mask);
  cases++;
  routable++;
  const same = moduleCalls === before + 1 && got.data.length === want.data.length && got.data.every((v, i) => v === want.data[i]);
  if (!same) {
    check(false, `${mode} opacity ${opacity} at (${dx}, ${dy}) ${src.width}x${src.height} onto ${dst.width}x${dst.height}${mask ? " masked" : ""}`);
  }
}

for (const mode of BLEND_MODES) {
  if (mode.id === "dissolve") {
    dissolveSkipped++;
    continue;
  }
  for (const opacity of opacities) {
    for (const withMask of [false, true]) {
      for (const [dw, dh] of sizes) {
        for (const [sw, sh] of sizes) {
          for (const kindS of kinds) {
            const kindD = kinds[int(kinds.length)];
            const dst = picture(dw, dh, kindD);
            const src = picture(sw, sh, kindS);
            const mask = withMask ? maskOf(sw, sh) : undefined;
            // offsets that land inside, straddle the edges, and miss the picture
            const offs: [number, number][] = [
              [0, 0],
              [-1, int(3) - 1],
              [dw - 1, dh - 1],
              [-sw, -sh],
            ];
            for (const [dx, dy] of offs) compareOne(dst, src, mode.id as BlendMode, opacity, dx, dy, mask);
          }
        }
      }
    }
  }
}

// the big pictures, once per mode with a mask on and off at a half opacity
for (const mode of BLEND_MODES) {
  if (mode.id === "dissolve") continue;
  const [bw, bh] = big;
  const dst = picture(bw, bh, "mixed");
  const src = picture(bw, bh, "mixed");
  compareOne(dst, src, mode.id as BlendMode, 0.5, 0, 0, undefined);
  compareOne(dst, src, mode.id as BlendMode, 0.5, 0, 0, maskOf(bw, bh));
  compareOne(dst, src, mode.id as BlendMode, 0.8, -100, 40, undefined);
}

check(cases > 0 && moduleCalls === routable, `every non-dissolve case ran in the module (${moduleCalls} module calls for ${routable} cases)`);
check(dissolveSkipped === 1, "dissolve is left out of the module's modes");

// a dissolve call stays in TypeScript: nothing reaches the module
{
  const before = moduleCalls;
  const dst = picture(4, 4, "mixed");
  const src = picture(4, 4, "mixed");
  compositeRaster(dst, src, "dissolve", 0.5);
  check(moduleCalls === before, "dissolve runs in TypeScript, not the module");
}

// a non-integer offset or a non-finite opacity hands the call to TypeScript
{
  const before = moduleCalls;
  const dst = picture(5, 5, "mixed");
  const src = picture(3, 3, "mixed");
  compositeRaster(dst, src, "multiply", 0.5, 0.5, 1);
  compositeRaster(dst, src, "multiply", NaN, 1, 1);
  check(moduleCalls === before, "a fractional offset or a NaN opacity runs in TypeScript");
}

// timings: a 2048 × 2048 picture laid over another, TypeScript against the module (median of three, warm)
{
  const n = 2048;
  const dst = picture(n, n, "opaque");
  const src = picture(n, n, "mixed");
  const mask = maskOf(n, n);
  const median = (f: () => void): number => {
    const ts: number[] = [];
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      f();
      ts.push(performance.now() - t0);
    }
    return ts.sort((a, b) => a - b)[1];
  };
  for (const [mode, m] of [["normal", undefined], ["multiply", undefined], ["overlay", mask]] as const) {
    const tsMs = median(() => compositeRasterTs(cloneRaster(dst), src, mode, 0.5, 0, 0, m));
    const wasmMs = median(() => compositeRaster(cloneRaster(dst), src, mode, 0.5, 0, 0, m));
    console.log(`composite ${mode}${m ? " with a mask" : ""} 2048×2048 at 0.5 (median of 3): TypeScript ${tsMs.toFixed(1)} ms, module ${wasmMs.toFixed(1)} ms`);
  }
}

console.log(`${cases} cases compared, ${moduleCalls} module calls`);
callWasm.call = realCall;
if (failures > 0) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all blend checks passed");
