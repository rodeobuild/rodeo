// Checks raster.wasm (rust/src/slice.rs, module 13, op 1301) against the TypeScript body of sliceMath.ts (autoSlicesTs)
// on seeded made-up canvases and user slices: canvases from 0 × 0 and 1 × 1 to 300 × 200, user slices from none to a
// dozen, whole and fractional, inside and past the canvas, reversed, degenerate, nested, touching, identical and
// stacked in columns and rows. Each rebuilt piece must match in value (Object.is) and key order. The routed export
// runs with wasm.strict, so a trap or a hand-off fails here rather than falling back, and every compared case must
// have reached the module. It then times both bodies on a made-up 1024 × 768 canvas with twelve user slices (best of
// three, warm). Run from web/:
//   npx tsx packages/raster/src/sliceWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { autoSlices, autoSlicesTs, type PxRect } from "./sliceMath.ts";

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

// count the module's calls for op 1301, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
let moduleCalls = 0;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 1301) {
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

/** Made-up user slices on a w × h canvas, of one of several shapes. */
function users(w: number, h: number, n: number, rnd: () => number, whole: boolean): PxRect[] {
  const out: PxRect[] = [];
  const num = (lo: number, hi: number): number => {
    const v = lo + rnd() * (hi - lo);
    return whole ? Math.round(v) : v;
  };
  for (let i = 0; i < n; i++) {
    const shape = Math.floor(rnd() * 6);
    if (shape === 0 && out.length > 0) {
      // identical to an earlier one
      out.push({ ...out[Math.floor(rnd() * out.length)] });
    } else if (shape === 1 && out.length > 0) {
      // nested in an earlier one (or touching its edge)
      const o = out[Math.floor(rnd() * out.length)];
      out.push({ x0: o.x0, y0: o.y0, x1: o.x1, y1: o.y1 - (o.y1 - o.y0) / 2 });
    } else if (shape === 2) {
      // a column over the full height
      const x0 = num(-2, w);
      out.push({ x0, y0: -1, x1: x0 + num(1, w / 3 + 1), y1: h + 1 });
    } else if (shape === 3) {
      // a row over the full width
      const y0 = num(-2, h);
      out.push({ x0: -1, y0, x1: w + 1, y1: y0 + num(1, h / 3 + 1) });
    } else if (shape === 4) {
      // reversed corners
      out.push({ x0: num(0, w), y0: num(0, h), x1: num(0, w), y1: num(0, h) });
    } else {
      const x0 = num(-3, w + 3);
      const y0 = num(-3, h + 3);
      out.push({ x0, y0, x1: x0 + num(0, w / 2), y1: y0 + num(0, h / 2) });
    }
  }
  return out;
}

function same(a: PxRect[], b: PxRect[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (Object.keys(a[i]).join() !== Object.keys(b[i]).join()) return false;
    const pa = a[i] as unknown as Record<string, number>;
    const pb = b[i] as unknown as Record<string, number>;
    for (const k of Object.keys(pa)) if (!Object.is(pa[k], pb[k])) return false;
  }
  return true;
}

const CANVASES: [number, number][] = [
  [0, 0],
  [0, 5],
  [5, 0],
  [1, 1],
  [2, 3],
  [10, 10],
  [37, 23],
  [64, 1],
  [1, 64],
  [100, 80],
  [211, 97],
  [300, 200],
];

let compared = 0;
for (const [w, h] of CANVASES) {
  for (let seed = 1; seed <= 110; seed++) {
    const rnd = prng(seed * 1000 + w * 7 + h);
    const n = Math.floor(rnd() * 13);
    const set = users(w, h, n, rnd, seed % 3 !== 0);
    const before = moduleCalls;
    const got = autoSlices(w, h, set);
    const want = autoSlicesTs(w, h, set);
    if (moduleCalls > before) {
      compared++;
      check(same(got, want), `autoSlices ${w}x${h} seed=${seed} users=${n}`);
    }
  }
}
console.log(`autoSlices: ${compared} compared through the module`);
check(compared >= 1000, "autoSlices has at least 1,000 compared cases");

// the refused and unrouted inputs still answer in TypeScript: fractional canvas sizes and an infinite edge
check(autoSlices(10.5, 10, []).length === autoSlicesTs(10.5, 10, []).length, "a fractional canvas takes the TypeScript body");
check(autoSlices(10, 10, [{ x0: 0, y0: 0, x1: Infinity, y1: 3 }]).length === autoSlicesTs(10, 10, [{ x0: 0, y0: 0, x1: Infinity, y1: 3 }]).length, "an infinite edge takes the TypeScript body");

// timing: a made-up 1024 × 768 canvas with twelve user slices, best of three, warm
const W = 1024;
const H = 768;
const big = users(W, H, 12, prng(99), true);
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
const tsMs = best(() => autoSlicesTs(W, H, big));
const wasmMs = best(() => autoSlices(W, H, big));
console.log(`autoSlices, 1024 × 768 with 12 user slices: TS ${tsMs.toFixed(3)} ms, module ${wasmMs.toFixed(3)} ms`);

check(moduleCalls > 0, "op 1301 reached the module");
check(failures === 0, "no failures");
console.log(failures === 0 ? "slice checks: all passed" : `slice checks: ${failures} failure(s)`);
if (failures > 0) process.exit(1);
