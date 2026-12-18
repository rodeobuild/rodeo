// Checks raster.wasm (the Rust in ../rust, module 6: image_math.rs, ops 602 to 606) against imageMath.ts's and blend.ts's
// TypeScript bodies: the layer stack (compositeStack), placeRaster with its alpha scaling (mergeLayers' lower picture),
// solidRaster, flipRaster and pickPixels, on seeded made-up pictures of odd sizes, offsets off the edges, fills and masks.
// The check counts the module's calls and runs them with wasm.strict, so a trap fails rather than falling back. Run
// from web/:
//   npx tsx packages/raster/src/imageMathWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { newRaster, cloneRaster, type Raster, type Mask } from "./types.ts";
import { BLEND_MODES, compositeStack, compositeStackTs, type BlendMode, type StackLayer } from "./blend.ts";
import { placeRasterTs, placeScaled, solidRasterTs, solidRaster, flipRasterTs, flipRaster, pickPixelsTs, pickPixels } from "./imageMath.ts";

let failures = 0;
let cases = 0;
let moduleCalls = 0;
const counted = new Map<number, number>();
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

// count the module's calls for ops 602 to 606, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 602 && op <= 606) {
    moduleCalls++;
    counted.set(op, (counted.get(op) ?? 0) + 1);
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
const rnd = prng(7122618);
const int = (n: number): number => Math.floor(rnd() * n);
const between = (lo: number, hi: number): number => lo + int(hi - lo + 1);

/** a made-up picture with mixed alpha, extremes included */
function picture(w: number, h: number): Raster {
  const r = newRaster(w, h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    const pick = (): number => (rnd() < 0.15 ? (rnd() < 0.5 ? 0 : 255) : int(256));
    r.data[o] = pick();
    r.data[o + 1] = pick();
    r.data[o + 2] = pick();
    r.data[o + 3] = rnd() < 0.3 ? 0 : rnd() < 0.3 ? 255 : int(256);
  }
  return r;
}

function maskOf(w: number, h: number): Mask {
  const data = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = rnd() < 0.2 ? 255 : int(256);
  return { width: w, height: h, data };
}

const SIZES: [number, number][] = [
  [1, 1],
  [2, 3],
  [7, 5],
  [33, 17],
  [513, 257],
];
const BLENDS: BlendMode[] = BLEND_MODES.filter((m) => m.id !== "dissolve").map((m) => m.id as BlendMode);
const OPACITIES = [1, 0.999, 0.5, 0.25, 0];

// ---- op 602: the layer stack ----
let stackCases = 0;
for (let round = 0; round < 60; round++) {
  const [dw, dh] = SIZES[int(SIZES.length)];
  const base = picture(dw, dh);
  const layers: StackLayer[] = [];
  const n = int(5);
  for (let k = 0; k < n; k++) {
    const [sw, sh] = SIZES[int(SIZES.length)];
    layers.push({
      src: picture(sw, sh),
      mode: BLENDS[int(BLENDS.length)],
      opacity: OPACITIES[int(OPACITIES.length)],
      dx: between(-sw, dw),
      dy: between(-sh, dh),
    });
  }
  const want = cloneRaster(base);
  const got = cloneRaster(base);
  compositeStackTs(want, layers);
  const before = counted.get(602) ?? 0;
  compositeStack(got, layers);
  stackCases++;
  cases++;
  check((counted.get(602) ?? 0) === before + 1, `stack round ${round} ran in the module`);
  check(got.data.every((v, i) => v === want.data[i]), `stack round ${round} ${n} layers onto ${dw}x${dh}`);
}
// a stack with a dissolve layer is left to TypeScript (it keeps pixels at random)
{
  const before = counted.get(602) ?? 0;
  const dst = picture(4, 4);
  compositeStack(dst, [{ src: picture(3, 3), mode: "dissolve", opacity: 0.5, dx: 0, dy: 0 }]);
  check((counted.get(602) ?? 0) === before, "a stack with dissolve runs in TypeScript");
}

// ---- op 603: placeRaster, with alpha scaling for mergeLayers' lower picture ----
let placeCases = 0;
for (let round = 0; round < 300; round++) {
  const [sw, sh] = SIZES[int(SIZES.length)];
  const w = between(1, 40);
  const h = between(1, 40);
  const src = picture(sw, sh);
  const ox = between(-sw - 2, w + 2);
  const oy = between(-sh - 2, h + 2);
  const fill = rnd() < 0.5 ? null : { r: int(256), g: int(256), b: int(256), a: int(256) };
  const alpha = OPACITIES[int(OPACITIES.length)];
  const want = placeRasterTs(src, w, h, ox, oy, fill, alpha);
  const before = counted.get(603) ?? 0;
  const got = placeScaled(src, w, h, ox, oy, fill, alpha);
  placeCases++;
  cases++;
  check((counted.get(603) ?? 0) === before + 1, `place round ${round} ran in the module`);
  check(got.width === want.width && got.height === want.height && got.data.every((v, i) => v === want.data[i]), `place round ${round} ${sw}x${sh} at (${ox}, ${oy}) onto ${w}x${h} alpha ${alpha}`);
}

// ---- op 604: solidRaster, with colours that are not whole (the module takes them as a clamped array does) ----
let solidCases = 0;
for (let round = 0; round < 100; round++) {
  const w = between(0, 37);
  const h = between(0, 19);
  const c = rnd() < 0.5
    ? { r: int(256), g: int(256), b: int(256), a: int(256) }
    : { r: rnd() * 300 - 20, g: rnd() * 300 - 20, b: 127.5, a: 254.5 };
  const want = solidRasterTs(w, h, c);
  const before = counted.get(604) ?? 0;
  const got = solidRaster(w, h, c);
  solidCases++;
  cases++;
  check((counted.get(604) ?? 0) === before + 1, `solid round ${round} ran in the module`);
  check(got.data.length === want.data.length && got.data.every((v, i) => v === want.data[i]), `solid round ${round} ${w}x${h}`);
}

// ---- op 605: flipRaster, both axes ----
let flipCases = 0;
for (let round = 0; round < 120; round++) {
  const [w, h] = SIZES[int(SIZES.length)];
  const src = picture(w, h);
  for (const axis of ["horizontal", "vertical"] as const) {
    const want = flipRasterTs(src, axis);
    const before = counted.get(605) ?? 0;
    const got = flipRaster(src, axis);
    flipCases++;
    cases++;
    check((counted.get(605) ?? 0) === before + 1, `flip ${axis} round ${round} ran in the module`);
    check(got.data.every((v, i) => v === want.data[i]), `flip ${axis} ${w}x${h}`);
  }
}

// ---- op 606: pickPixels, with and without a mask ----
let pickCases = 0;
for (let round = 0; round < 120; round++) {
  const [w, h] = SIZES[int(SIZES.length)];
  const src = picture(w, h);
  for (const mask of [null, maskOf(w, h)]) {
    const want = pickPixelsTs(src, mask);
    const before = counted.get(606) ?? 0;
    const got = pickPixels(src, mask);
    pickCases++;
    cases++;
    check((counted.get(606) ?? 0) === before + 1, `pick round ${round} ran in the module`);
    check(got.picked.data.every((v, i) => v === want.picked.data[i]) && got.rest.data.every((v, i) => v === want.rest.data[i]), `pick ${w}x${h}${mask ? " masked" : ""}`);
  }
}

// ---- timings: 2048 × 2048, TypeScript against the module (median of three, warm) ----
{
  const n = 2048;
  const a = picture(n, n);
  const b = picture(n, n);
  const median = (f: () => void): number => {
    const ts: number[] = [];
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      f();
      ts.push(performance.now() - t0);
    }
    return ts.sort((x, y) => x - y)[1];
  };
  const rows: [string, () => void, () => void][] = [
    ["stack of three layers", () => compositeStackTs(cloneRaster(a), [{ src: b, mode: "multiply", opacity: 1, dx: 0, dy: 0 }, { src: b, mode: "screen", opacity: 0.5, dx: 3, dy: -2 }, { src: b, mode: "normal", opacity: 1, dx: 0, dy: 0 }]), () => compositeStack(cloneRaster(a), [{ src: b, mode: "multiply", opacity: 1, dx: 0, dy: 0 }, { src: b, mode: "screen", opacity: 0.5, dx: 3, dy: -2 }, { src: b, mode: "normal", opacity: 1, dx: 0, dy: 0 }])],
    ["placeRaster", () => placeRasterTs(b, n, n, 10, 10, null, 0.5), () => placeScaled(b, n, n, 10, 10, null, 0.5)],
    ["solidRaster", () => solidRasterTs(n, n, { r: 255, g: 255, b: 255, a: 255 }), () => solidRaster(n, n, { r: 255, g: 255, b: 255, a: 255 })],
    ["flipRaster", () => flipRasterTs(a, "horizontal"), () => flipRaster(a, "horizontal")],
    ["pickPixels with a mask", () => pickPixelsTs(a, maskOf(n, n)), () => pickPixels(a, maskOf(n, n))],
  ];
  for (const [name, ts, mod] of rows) {
    const tsMs = median(ts);
    const modMs = median(mod);
    console.log(`${name} 2048×2048 (median of 3): TypeScript ${tsMs.toFixed(1)} ms, module ${modMs.toFixed(1)} ms`);
  }
}

console.log(`${cases} cases compared, ${moduleCalls} module calls (stack ${stackCases}, place ${placeCases}, solid ${solidCases}, flip ${flipCases}, pick ${pickCases})`);
callWasm.call = realCall;
if (failures > 0) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all image maths checks passed");
