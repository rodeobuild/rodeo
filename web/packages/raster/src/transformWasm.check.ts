// Checks raster.wasm (rust/src/transform.rs, module 5: op 501 transformSample and op 502 turnSample) against the TypeScript
// loops they replace: transformRaster (transform.ts) and turnRaster (imageMath.ts) run with the module in use and with it
// taken away (wasm.use(null)), on made-up pictures of several sizes, with flips, scales, turns, fits, moves and every
// resampling method. The check also counts the module's calls, so a fallback that silently ran the TypeScript cannot pass.
// Run from web/:
//   npx tsx packages/raster/src/transformWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { newRaster, type Raster } from "./types.ts";
import { transformRaster, type CanvasRect, type TransformSpec } from "./transform.ts";
import { gridOf, turnBox, turnRaster, type Grid } from "./imageMath.ts";
import type { ResampleMethod } from "./resample.ts";

let failures = 0;
let cases = 0;
let moduleCalls = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../raster.wasm", import.meta.url));

// count the module's calls for the two operations this file checks
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 501 || op === 502) moduleCalls++;
  return realCall(op, input);
};

async function withModule<T>(on: boolean, f: () => T): Promise<T> {
  if (on) await wasm.use(bytes);
  else await wasm.use(null);
  return f();
}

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
const rnd = prng(9090);
const int = (n: number): number => Math.floor(rnd() * n);

function picture(w: number, h: number): Raster {
  const r = newRaster(w, h);
  for (let i = 0; i < r.data.length; i += 4) {
    r.data[i] = int(256);
    r.data[i + 1] = rnd() < 0.2 ? 0 : int(256);
    r.data[i + 2] = int(256);
    r.data[i + 3] = rnd() < 0.3 ? int(256) : 255;
  }
  return r;
}

function firstDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return i;
  return -1;
}

const METHODS: ResampleMethod[] = ["automatic", "preserve", "bicubic-smoother", "bicubic-sharper", "bicubic", "nearest", "bilinear"];
const SIZES: [number, number][] = [[1, 1], [5, 3], [17, 9], [33, 21]];

// transformRaster: the layer is the picture laid on the canvas, at a scale of the layer's own size.
for (const [w, h] of SIZES) {
  const src = picture(w, h);
  const layer: CanvasRect = { x0: 10.5, y0: 4, x1: 10.5 + w * 1.25, y1: 4 + h * 0.75 };
  const specs: TransformSpec[] = [
    { rotate: 37 },
    { rotate: 90 },
    { rotate: -20, scale: [1.5, 0.7] },
    { flip: "horizontal", rotate: 15 },
    { flip: "vertical", scale: [0.5, 2] },
    { move: { x: 3.25, y: -2 } },
    { to: { x: 0, y: 0 }, rotate: 45 },
    { fit: { x0: 0, y0: 0, x1: 20, y1: 10 }, rotate: 30 },
    { fit: { x0: 2, y0: 2, x1: 30, y1: 12 }, stretch: true },
  ];
  for (const spec of specs) {
    for (const method of METHODS) {
      const s: TransformSpec = { ...spec, method };
      const label = `transformRaster ${w}×${h} ${JSON.stringify(s)}`;
      let withMod: { raster: Raster; x: number; y: number } | null = null;
      let withoutMod: { raster: Raster; x: number; y: number } | null = null;
      try {
        const before = moduleCalls;
        withMod = await withModule(true, () => transformRaster(src, layer, s));
        check(moduleCalls > before, `${label}: the module was called`);
        withoutMod = await withModule(false, () => transformRaster(src, layer, s));
      } catch (e) {
        // an impossible or oversized transform throws in both paths alike
        const msg = e instanceof Error ? e.message : String(e);
        cases++;
        check(withMod === null && /fully clear|cannot be undone|over the limit/.test(msg), `${label}: threw ${msg}`);
        continue;
      }
      cases++;
      check(withMod.x === withoutMod.x && withMod.y === withoutMod.y, `${label}: same place`);
      const d = firstDiff(withMod.raster.data, withoutMod.raster.data);
      check(d === -1 && withMod.raster.width === withoutMod.raster.width && withMod.raster.height === withoutMod.raster.height, `${label}: the module's pixels match the TypeScript (first difference ${d})`);
    }
  }
}

// turnRaster: the picture turned about its centre, on a grid of its turned box.
for (const [w, h] of SIZES) {
  const src = picture(w, h);
  const old: Grid = gridOf({ x0: 0, y0: 0, x1: w * 2, y1: h * 2 }, w, h);
  const c = { x: w, y: h };
  for (const deg of [0, 90, 180, 37, -20.5]) {
    for (const method of METHODS) {
      const box = turnBox(old.box, c, deg);
      const to = gridOf(box, Math.max(1, Math.round(w * 1.2)), Math.max(1, Math.round(h * 0.9)));
      const label = `turnRaster ${w}×${h} ${deg}° ${method}`;
      const before = moduleCalls;
      const withMod = await withModule(true, () => turnRaster(src, old, c, deg, to, method));
      check(moduleCalls > before, `${label}: the module was called`);
      const withoutMod = await withModule(false, () => turnRaster(src, old, c, deg, to, method));
      cases++;
      const d = firstDiff(withMod.data, withoutMod.data);
      check(d === -1, `${label}: the module's pixels match the TypeScript (first difference ${d})`);
    }
  }
}

await wasm.use(bytes);
console.log(`${cases} cases compared, ${moduleCalls} module calls`);
console.log(failures === 0 ? "transformWasm.check: all checks passed" : `transformWasm.check: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
