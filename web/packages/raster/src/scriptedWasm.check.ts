// Checks raster.wasm (rust/src/scripted.rs, module 38, ops 3801 to 3803) against the TypeScript bodies in scripted.ts
// (clearRasterTs, alphaMaskTs, countSelectedTs). Made-up pictures of sizes 1 × 1, 1 × 9, 9 × 1, 2 × 2, 3 × 5, 17 × 9,
// 33 × 21 and 64 × 48, three pictures each, plus 512 × 512 once: the alpha cut with no selection, a selection of all
// zeros, all 255s, patchy, and of every value (so the rounding is checked), and the alpha taken as a mask; the number of
// selected pixels of each mask. Every routed call runs with wasm.strict and must reach the module; every byte and
// number is compared with Object.is. Then it times each on a made-up 2048 × 2048 picture, the TypeScript against the
// module (best of two, warm). Run from web/:
//   npx tsx packages/raster/src/scriptedWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { newMask, type Mask, type Raster } from "./types.ts";
import { alphaMask, alphaMaskTs, clearRaster, clearRasterTs, countSelected, countSelectedTs } from "./scripted.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../raster.wasm", import.meta.url));
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 3801 && op <= 3803 && wasm.inUse()) {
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
const rnd = prng(20261223);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));

function picture(w: number, h: number): Raster {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h * 4; i++) data[i] = int(0, 255);
  return { width: w, height: h, data };
}

function selection(w: number, h: number, mood: number): Mask {
  const m = newMask(w, h);
  for (let p = 0; p < w * h; p++) {
    if (mood === 0) m.data[p] = 0;
    else if (mood === 1) m.data[p] = 255;
    else if (mood === 2) m.data[p] = rnd() < 0.5 ? 0 : 255;
    else m.data[p] = int(0, 255);
  }
  return m;
}

function sameBytes(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

const SIZES: [number, number][] = [
  [1, 1],
  [1, 9],
  [9, 1],
  [2, 2],
  [3, 5],
  [17, 9],
  [33, 21],
  [64, 48],
];

await wasm.use(bytes);
check(wasm.inUse(), "raster.wasm starts");
console.log(`raster.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

let compared = 0;
let differences = 0;
function compare(name: string, same: boolean): void {
  compared++;
  if (!same) {
    differences++;
    check(false, name);
  }
}

function cases(w: number, h: number, src: Raster): void {
  // the alpha cut: no selection, and selections of every mood
  const before = moduleCalls;
  const noMask = clearRaster(src, null);
  const noMaskTs = clearRasterTs(src, null);
  compare(`clear ${w}×${h} no selection`, sameBytes(noMask.data, noMaskTs.data));
  check(moduleCalls === before + 1, `clear ${w}×${h} no selection reached the module`);
  for (let mood = 0; mood < 4; mood++) {
    const m = selection(w, h, mood);
    const b = moduleCalls;
    const got = clearRaster(src, m);
    const want = clearRasterTs(src, m);
    compare(`clear ${w}×${h} selection mood ${mood}`, sameBytes(got.data, want.data));
    check(moduleCalls === b + 1, `clear ${w}×${h} selection ${mood} reached the module`);
    // the count and the alpha mask
    const cGot = countSelected(m);
    const cWant = countSelectedTs(m);
    compare(`count ${w}×${h} mood ${mood}: ${cGot} against ${cWant}`, Object.is(cGot, cWant));
    const aGot = alphaMask(src);
    const aWant = alphaMaskTs(src);
    compare(`alpha mask ${w}×${h}`, sameBytes(aGot.data, aWant.data) && aGot.width === aWant.width && aGot.height === aWant.height);
  }
}

for (const [w, h] of SIZES) {
  for (let k = 0; k < 3; k++) cases(w, h, picture(w, h));
}
cases(512, 512, picture(512, 512));

console.log(`scripted: ${compared} compared, ${differences} differences, module calls ${moduleCalls}`);
check(compared >= 300, "scripted has at least 300 compared cases");

// ---- timing, 2048 × 2048, the TypeScript against the module, best of two warm --------------------------------------
const big = picture(2048, 2048);
const bigMask = selection(2048, 2048, 3);
async function timeIt(useModule: boolean, run: () => void): Promise<number> {
  await wasm.use(useModule ? bytes : null);
  let best = Infinity;
  for (let r = 0; r < 2; r++) {
    const t0 = performance.now();
    run();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}
const timed: [string, () => void][] = [
  ["clearRaster with a selection", () => clearRaster(big, bigMask)],
  ["alphaMask", () => alphaMask(big)],
  ["countSelected", () => countSelected(bigMask)],
];
const tsOf: Record<string, () => void> = {
  "clearRaster with a selection": () => clearRasterTs(big, bigMask),
  alphaMask: () => alphaMaskTs(big),
  countSelected: () => countSelectedTs(bigMask),
};
for (const [name, run] of timed) {
  const ts = await timeIt(false, tsOf[name]);
  const mod = await timeIt(true, run);
  console.log(`2048 × 2048 ${name}: TypeScript ${ts.toFixed(1)} ms, module ${mod.toFixed(1)} ms`);
}

if (failures === 0) console.log("scriptedWasm: all checks pass");
else console.log(`scriptedWasm: ${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
