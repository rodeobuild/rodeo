// Checks raster.wasm (rust/src/trace.rs, module 10) against the TypeScript bodies of trace.ts (traceOutlinesTs and
// traceCentrelinesTs) on seeded made-up masks: empty, full, random, checkerboards, diagonals, strokes, blobs and raw
// bytes (0, 1, 2, 255), of sizes from 0 × 0 and 1 × 1 up to odd and larger ones, with tolerances from 0 to Infinity
// and NaN. The routed exports run with wasm.strict, so a trap or a hand-off fails here rather than falling back. A
// mask whose ink is the wrong length is left to the TypeScript and must agree with it too. It then times both bodies
// on a made-up 1024 × 768 scan (best of three, warm). Run from web/:
//   npx tsx packages/raster/src/traceWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { traceCentrelines, traceCentrelinesTs, traceOutlines, traceOutlinesTs, type Mask, type Patch } from "./trace.ts";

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

// count the module's calls for ops 1001 and 1002, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
const counted = new Map<number, number>();
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 1001 || op === 1002) {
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

type Kind = "empty" | "full" | "random" | "checker" | "diagonal" | "strokes" | "blobs" | "raw";
const KINDS: Kind[] = ["empty", "full", "random", "checker", "diagonal", "strokes", "blobs", "raw"];

/** A made-up mask of one kind: ink 1, paper 0, except the raw kind, whose bytes are 0, 1, 2 and 255. */
function mask(w: number, h: number, kind: Kind, seed: number): Mask {
  const rnd = prng(seed);
  const ink = new Uint8Array(w * h);
  const set = (x: number, y: number, v = 1): void => {
    if (x >= 0 && y >= 0 && x < w && y < h) ink[y * w + x] = v;
  };
  switch (kind) {
    case "empty":
      break;
    case "full":
      ink.fill(1);
      break;
    case "random": {
      const p = 0.1 + rnd() * 0.8;
      for (let i = 0; i < ink.length; i++) ink[i] = rnd() < p ? 1 : 0;
      break;
    }
    case "checker": {
      const s = 1 + Math.floor(rnd() * 3);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) ink[y * w + x] = (Math.floor(x / s) + Math.floor(y / s)) % 2;
      break;
    }
    case "diagonal":
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) ink[y * w + x] = (x * 7 + y * 3) % 5 < 2 ? 1 : 0;
      break;
    case "strokes": {
      const n = 2 + Math.floor(rnd() * 8);
      for (let k = 0; k < n; k++) {
        const x0 = rnd() * w;
        const y0 = rnd() * h;
        const x1 = rnd() * w;
        const y1 = rnd() * h;
        const thick = 1 + Math.floor(rnd() * 2);
        const steps = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))) + 1;
        for (let s = 0; s <= steps; s++) {
          const x = Math.round(x0 + ((x1 - x0) * s) / steps);
          const y = Math.round(y0 + ((y1 - y0) * s) / steps);
          for (let dy = 0; dy < thick; dy++) for (let dx = 0; dx < thick; dx++) set(x + dx, y + dy);
        }
      }
      break;
    }
    case "blobs": {
      const n = 1 + Math.floor(rnd() * 6);
      for (let k = 0; k < n; k++) {
        const cx = rnd() * w;
        const cy = rnd() * h;
        const r = 1 + rnd() * Math.max(w, h) * 0.3;
        for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++)
          for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) set(x, y);
      }
      break;
    }
    case "raw":
      for (let i = 0; i < ink.length; i++) {
        const r = rnd();
        ink[i] = r < 0.5 ? 0 : r < 0.8 ? 1 : r < 0.9 ? 2 : 255;
      }
      break;
  }
  return { width: w, height: h, ink };
}

function samePts(a: readonly Pt[], b: readonly Pt[]): boolean {
  if (a.length !== b.length) return false;
  for (let k = 0; k < a.length; k++) if (!Object.is(a[k]!.x, b[k]!.x) || !Object.is(a[k]!.y, b[k]!.y)) return false;
  return true;
}

function samePatches(a: Patch[], b: Patch[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const p = a[i]!;
    const q = b[i]!;
    if (!samePts(p.outer, q.outer) || p.holes.length !== q.holes.length) return false;
    for (let j = 0; j < p.holes.length; j++) if (!samePts(p.holes[j]!, q.holes[j]!)) return false;
  }
  return true;
}

function sameLines(a: { points: Pt[]; closed: boolean }[], b: { points: Pt[]; closed: boolean }[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i]!.closed !== b[i]!.closed || !samePts(a[i]!.points, b[i]!.points)) return false;
  return true;
}

const SIZES: [number, number][] = [
  [0, 0], [0, 4], [4, 0], [1, 1], [1, 6], [6, 1], [2, 2], [3, 3], [5, 7], [7, 5], [9, 9],
  [16, 16], [17, 9], [33, 21], [48, 40], [64, 64], [100, 3], [3, 100], [120, 80],
];
const TOLS = [0, 0.5, 1.5, 3, NaN, Infinity];
const MINS = [0, 2, 30];

let outlinesCompared = 0;
let outlinesNonEmpty = 0;
let outlinesMismatch = 0;
let linesCompared = 0;
let linesNonEmpty = 0;
let linesMismatch = 0;
for (const [w, h] of SIZES) {
  for (const kind of KINDS) {
    for (const seed of [1, 2]) {
      const m = mask(w, h, kind, seed * 1000 + w * 31 + h);
      for (const tol of TOLS) {
        for (const min of MINS) {
          const a = traceOutlines(m, tol, min);
          const b = traceOutlinesTs(m, tol, min);
          outlinesCompared++;
          if (a.length) outlinesNonEmpty++;
          if (!samePatches(a, b)) {
            outlinesMismatch++;
            if (outlinesMismatch <= 5) console.log(`outlines differ: ${w}x${h} ${kind} seed ${seed} tol ${tol} min ${min}`);
          }
          const c = traceCentrelines(m, tol, min);
          const d = traceCentrelinesTs(m, tol, min);
          linesCompared++;
          if (c.length) linesNonEmpty++;
          if (!sameLines(c, d)) {
            linesMismatch++;
            if (linesMismatch <= 5) console.log(`centrelines differ: ${w}x${h} ${kind} seed ${seed} tol ${tol} min ${min}`);
          }
        }
      }
    }
  }
}
check(outlinesMismatch === 0, `traceOutlines matches traceOutlinesTs (${outlinesMismatch} differ)`);
check(linesMismatch === 0, `traceCentrelines matches traceCentrelinesTs (${linesMismatch} differ)`);
check(outlinesCompared >= 1000 && linesCompared >= 1000, "at least 1,000 valid cases per function");
check(counted.get(1001) === outlinesCompared && counted.get(1002) === linesCompared, "every routed call reached the module (no hand-off)");
console.log(`traceOutlines: ${outlinesCompared} compared (${outlinesNonEmpty} with patches), ${outlinesMismatch} mismatches; module calls ${counted.get(1001) ?? 0}`);
console.log(`traceCentrelines: ${linesCompared} compared (${linesNonEmpty} with paths), ${linesMismatch} mismatches; module calls ${counted.get(1002) ?? 0}`);

// a mask whose ink is the wrong length never reaches the module: the TypeScript answers, as it always has
{
  const bad: Mask = { width: 3, height: 3, ink: new Uint8Array(4).fill(1) };
  const before = counted.get(1001) ?? 0;
  check(samePatches(traceOutlines(bad, 0.5, 0), traceOutlinesTs(bad, 0.5, 0)), "a mask of the wrong size agrees with the TypeScript");
  check((counted.get(1001) ?? 0) === before, "a mask of the wrong size is not sent to the module");
}

// timing: a made-up 1024 × 768 scan of grid lines, rings, glyph-like blobs and speckle, best of three warm
function scan(w: number, h: number, seed: number): Mask {
  const rnd = prng(seed);
  const ink = new Uint8Array(w * h);
  const set = (x: number, y: number): void => {
    if (x >= 0 && y >= 0 && x < w && y < h) ink[y * w + x] = 1;
  };
  for (let x = 0; x < w; x += 96) for (let y = 0; y < h; y++) for (let d = 0; d < 2; d++) set(x + d, y);
  for (let y = 0; y < h; y += 96) for (let x = 0; x < w; x++) for (let d = 0; d < 2; d++) set(x, y + d);
  for (let k = 0; k < 12; k++) {
    const cx = rnd() * w;
    const cy = rnd() * h;
    const r = 20 + rnd() * 80;
    for (let y = Math.floor(cy - r - 2); y <= Math.ceil(cy + r + 2); y++)
      for (let x = Math.floor(cx - r - 2); x <= Math.ceil(cx + r + 2); x++) {
        const d = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
        if (Math.abs(d - r) <= 1) set(x, y);
      }
  }
  for (let k = 0; k < 300; k++) {
    const x0 = Math.floor(rnd() * (w - 8));
    const y0 = Math.floor(rnd() * (h - 10));
    for (let y = 0; y < 9; y++) for (let x = 0; x < 6; x++) if (rnd() < 0.5) set(x0 + x, y0 + y);
  }
  for (let i = 0; i < ink.length; i++) if (rnd() < 0.003) ink[i] = 1;
  return { width: w, height: h, ink };
}

function best(run: () => unknown): number {
  let t = Infinity;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    run();
    t = Math.min(t, performance.now() - t0);
  }
  return t;
}

const s = scan(1024, 768, 77);
const tTs = best(() => traceOutlinesTs(s, 0.6, 4));
const tWasm = best(() => traceOutlines(s, 0.6, 4));
check(samePatches(traceOutlines(s, 0.6, 4), traceOutlinesTs(s, 0.6, 4)), "the scan's outlines agree");
console.log(`timing, 1024 x 768 scan, outlines (best of 3 warm): TS ${tTs.toFixed(1)} ms, module ${tWasm.toFixed(1)} ms`);
const cTs = best(() => traceCentrelinesTs(s, 0.6, 5));
const cWasm = best(() => traceCentrelines(s, 0.6, 5));
check(sameLines(traceCentrelines(s, 0.6, 5), traceCentrelinesTs(s, 0.6, 5)), "the scan's centrelines agree");
console.log(`timing, 1024 x 768 scan, centrelines (best of 3 warm): TS ${cTs.toFixed(1)} ms, module ${cWasm.toFixed(1)} ms`);

console.log(failures ? `${failures} failure(s)` : "trace checks: all passed");
if (failures) process.exit(1);
