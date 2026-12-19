// Checks raster.wasm (rust/src/perspective.rs, module 11, op 1101) against the TypeScript body of perspectiveMath.ts
// (warpRasterTs) on seeded made-up pictures: noise with random alpha, gradients, checkerboards and clear pictures, of
// sizes from 1 × 1 to 33 × 21 and odd ones, warped to outputs of 1 × 1, 7 × 5 and 40 × 30 through identity, translation,
// scale, rotation, shear, a homography, a singular matrix (no output) and a NaN matrix. The routed export runs with
// wasm.strict, so a trap or a hand-off fails here rather than falling back. It then times both bodies on a made-up
// 1024 × 768 picture (best of three, warm). Run from web/:
//   npx tsx packages/raster/src/perspectiveWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { newRaster, type Raster } from "./types.ts";
import { homographyFrom4, IDENTITY, rectCorners, warpRaster, warpRasterTs, type Mat3, type Pt } from "./perspectiveMath.ts";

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

// count the module's calls for op 1101, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 1101) {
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

type Kind = "noise" | "gradient" | "checker" | "clear";
const KINDS: Kind[] = ["noise", "gradient", "checker", "clear"];

/** A made-up picture of one kind, w × h. */
function picture(w: number, h: number, kind: Kind, seed: number): Raster {
  const rnd = prng(seed);
  const r = newRaster(w, h);
  const d = r.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (kind === "noise") {
        d[i] = Math.floor(rnd() * 256);
        d[i + 1] = Math.floor(rnd() * 256);
        d[i + 2] = Math.floor(rnd() * 256);
        d[i + 3] = rnd() < 0.2 ? 0 : Math.floor(rnd() * 256);
      } else if (kind === "gradient") {
        d[i] = Math.floor((255 * x) / Math.max(1, w - 1));
        d[i + 1] = Math.floor((255 * y) / Math.max(1, h - 1));
        d[i + 2] = 128;
        d[i + 3] = 255;
      } else if (kind === "checker") {
        const on = (Math.floor(x / 2) + Math.floor(y / 2)) % 2 === 0;
        d[i] = on ? 255 : 0;
        d[i + 1] = on ? 0 : 255;
        d[i + 2] = 0;
        d[i + 3] = on ? 255 : 128;
      } else {
        d[i + 3] = 0;
      }
    }
  }
  return r;
}

/** Matrices for a picture of w × h: identity, translation, scale, rotation, shear, a homography, singular, NaN. */
function matrices(w: number, h: number, seed: number): Mat3[] {
  const rnd = prng(seed);
  const quad: Pt[] = rectCorners(w, h).map((p) => ({ x: p.x + (rnd() - 0.5) * w * 0.4, y: p.y + (rnd() - 0.5) * h * 0.4 }));
  const hom = homographyFrom4(rectCorners(w, h), quad) ?? IDENTITY;
  const t = (rnd() - 0.5) * 4;
  const s = 0.3 + rnd() * 2.7;
  const th = rnd() * Math.PI * 2;
  return [
    IDENTITY,
    [1, 0, t * w * 0.1, 0, 1, t * h * 0.1, 0, 0, 1],
    [s, 0, 0, 0, 1 / s, 0, 0, 0, 1],
    [Math.cos(th), -Math.sin(th), w * 0.2, Math.sin(th), Math.cos(th), h * 0.1, 0, 0, 1],
    [1, 0.4, 0, 0.2, 1, 0, 0, 0, 1],
    [...hom],
    [0, 0, 0, 0, 0, 0, 0, 0, 0],
    [NaN, 0, 0, 0, 1, 0, 0, 0, 1],
  ];
}

function same(a: Raster, b: Raster): boolean {
  if (a.width !== b.width || a.height !== b.height || a.data.length !== b.data.length) return false;
  for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) return false;
  return true;
}

const PICS: [number, number][] = [[1, 1], [1, 9], [13, 1], [2, 3], [5, 7], [8, 8], [16, 9], [33, 21]];
const OUTS: [number, number][] = [[1, 1], [7, 5], [40, 30]];

let compared = 0;
let nonClear = 0;
let mismatch = 0;
for (const [pw, ph] of PICS) {
  for (const kind of KINDS) {
    for (const seed of [1, 2]) {
      const src = picture(pw, ph, kind, seed * 977 + pw * 13 + ph);
      const ms = matrices(pw, ph, seed * 31 + pw);
      for (const m of ms) {
        for (const [ow, oh] of OUTS) {
          const a = warpRaster(src, ow, oh, m);
          const b = warpRasterTs(src, ow, oh, m);
          compared++;
          if (a.data.some((v) => v !== 0)) nonClear++;
          if (!same(a, b)) {
            mismatch++;
            if (mismatch <= 5) console.log(`warp differs: ${pw}x${ph} ${kind} seed ${seed} out ${ow}x${oh} matrix [${m.join(", ")}]`);
          }
        }
      }
    }
  }
}
check(mismatch === 0, `warpRaster matches warpRasterTs (${mismatch} differ)`);
check(compared >= 1000, "at least 1,000 valid cases");
check(moduleCalls === compared, "every routed call reached the module (no hand-off)");
console.log(`warpRaster: ${compared} compared (${nonClear} with ink), ${mismatch} mismatches; module calls ${moduleCalls}`);

// a picture with no pixels, or a matrix of the wrong length, is left to the TypeScript and agrees with it
{
  const empty: Raster = { width: 0, height: 0, data: new Uint8ClampedArray(0) };
  const before = moduleCalls;
  check(same(warpRaster(empty, 4, 4, IDENTITY), warpRasterTs(empty, 4, 4, IDENTITY)), "an empty picture agrees with the TypeScript");
  check(moduleCalls === before, "an empty picture is not sent to the module");
  const pic = picture(4, 4, "noise", 9);
  check(same(warpRaster(pic, 4, 4, [1, 0, 0, 0, 1]), warpRasterTs(pic, 4, 4, [1, 0, 0, 0, 1])), "a short matrix agrees with the TypeScript");
}

// timing: a made-up 1024 × 768 picture, rotated about 30 degrees with a slight perspective, best of three warm
const big = picture(1024, 768, "noise", 4242);
const th = Math.PI / 6;
const rot: Mat3 = [Math.cos(th), -Math.sin(th), 300, Math.sin(th), Math.cos(th), 60, 0.00003, 0.00002, 1];
function best(run: () => unknown): number {
  let t = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    run();
    t = Math.min(t, performance.now() - t0);
  }
  return t;
}
check(same(warpRaster(big, 1024, 768, rot), warpRasterTs(big, 1024, 768, rot)), "the big picture's warp agrees");
const tTs = best(() => warpRasterTs(big, 1024, 768, rot));
const tWasm = best(() => warpRaster(big, 1024, 768, rot));
console.log(`timing, 1024 x 768 warp (best of 3 warm): TS ${tTs.toFixed(1)} ms, module ${tWasm.toFixed(1)} ms`);

console.log(failures ? `${failures} failure(s)` : "perspective checks: all passed");
if (failures) process.exit(1);
