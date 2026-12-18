// Checks raster.wasm (the Rust in ../rust, module 7: flood.rs) against the TypeScript bodies of flood.ts (floodMask,
// softenEdge), selection.ts (sampleGrid, the grid maskFor samples), adjust/color.ts (histogramOf) and select/ops.ts
// (referenceColours, similar, grow), on seeded made-up pictures of blocks and noise, masks of 0, 128 and 255, seed
// points inside, on the edge and off the picture, and tolerances from 0 to past 255. The check counts the module's calls
// and runs them with wasm.strict, so a trap fails rather than falling back. Run from web/:
//   npx tsx packages/raster/src/floodWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { BBox } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { newMask, newRaster, type Mask, type Raster } from "./types.ts";
import { floodMask, floodMaskTs, softenEdge, softenEdgeTs } from "./flood.ts";
import { sampleGrid, sampleGridTs } from "./selection.ts";
import { histogramOf, histogramOfTs } from "./adjust/color.ts";
import { referenceColours, referenceColoursTs, similar, similarTs, grow, growTs } from "./select/ops.ts";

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

// count the module's calls for ops 701 to 707, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op >= 701 && op <= 707) {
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
const rnd = prng(1307);
const int = (n: number): number => Math.floor(rnd() * n);

/** a made-up picture of a few flat blocks in a handful of colours, with some noise, and a few transparent pixels */
function blocks(w: number, h: number, palette: number): Raster {
  const r = newRaster(w, h);
  const cols: number[][] = [];
  for (let k = 0; k < palette; k++) cols.push([int(256), int(256), int(256), rnd() < 0.2 ? int(256) : 255]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = cols[(Math.floor(x / 3) + Math.floor(y / 2)) % palette];
      const o = (y * w + x) * 4;
      const noise = rnd() < 0.3 ? int(7) - 3 : 0;
      r.data[o] = Math.min(255, Math.max(0, c[0] + noise));
      r.data[o + 1] = c[1];
      r.data[o + 2] = c[2];
      r.data[o + 3] = rnd() < 0.05 ? 0 : c[3];
    }
  }
  return r;
}

function maskOf(w: number, h: number): Mask {
  const m = newMask(w, h);
  for (let i = 0; i < m.data.length; i++) {
    const v = rnd();
    m.data[i] = v < 0.5 ? 0 : v < 0.75 ? 128 : 255;
  }
  return m;
}

const SIZES: [number, number][] = [
  [1, 1],
  [5, 3],
  [33, 17],
  [257, 129],
];
const TOLERANCES = [0, 3, 20, 255, 300];

// ---- op 701: floodMask (both kinds, with and without the soft edge) ----
let floodCases = 0;
for (const [w, h] of SIZES) {
  const r = blocks(w, h, 2 + int(4));
  const points: [number, number][] = [
    [0, 0],
    [w - 1, h - 1],
    [int(w), int(h)],
    [-1, 0],
    [w, 0],
    [0.7 * int(w) + 0.5, int(h) + 0.25],
  ];
  for (const [x, y] of points) {
    for (const tol of TOLERANCES) {
      for (const contiguous of [true, false]) {
        for (const anti of [false, true]) {
          const want = floodMaskTs(r, x, y, tol, contiguous, anti);
          const before = counted.get(701) ?? 0;
          const got = floodMask(r, x, y, tol, contiguous, anti);
          cases++;
          floodCases++;
          const inside = x >= 0 && y >= 0 && x < w && y < h;
          check(!inside || (counted.get(701) ?? 0) === before + 1, `flood ${w}x${h} at (${x}, ${y}) ran in the module`);
          check(got.data.length === want.data.length && got.data.every((v, i) => v === want.data[i]), `flood ${w}x${h} at (${x}, ${y}) tolerance ${tol} ${contiguous ? "contiguous" : "all"}${anti ? " anti-aliased" : ""}`);
        }
      }
    }
  }
}

// ---- op 702: softenEdge ----
let softenCases = 0;
for (const [w, h] of SIZES) {
  for (let round = 0; round < 20; round++) {
    const m = maskOf(w, h);
    const want = { width: w, height: h, data: new Uint8Array(m.data) };
    const got = { width: w, height: h, data: new Uint8Array(m.data) };
    softenEdgeTs(want);
    const before = counted.get(702) ?? 0;
    softenEdge(got);
    cases++;
    softenCases++;
    check((counted.get(702) ?? 0) === before + 1, `soften ${w}x${h} ran in the module`);
    check(got.data.every((v, i) => v === want.data[i]), `soften ${w}x${h} round ${round}`);
  }
}

// ---- op 703: sampleGrid (the selection on a grid, and maskFor's loop) ----
let gridCases = 0;
for (let round = 0; round < 300; round++) {
  const [mw, mh] = SIZES[int(SIZES.length)];
  const m = maskOf(mw, mh);
  const x0 = rnd() * 20 - 10;
  const y0 = rnd() * 20 - 10;
  const s: BBox = { x0, y0, x1: x0 + 1 + rnd() * 60, y1: y0 + 1 + rnd() * 60 } as BBox;
  const [w, h] = SIZES[int(SIZES.length)];
  const bx0 = rnd() * 30 - 15;
  const by0 = rnd() * 30 - 15;
  const box: BBox = rnd() < 0.2 ? s : ({ x0: bx0, y0: by0, x1: bx0 + 1 + rnd() * 60, y1: by0 + 1 + rnd() * 60 } as BBox);
  const want = sampleGridTs(m, s, box, w, h);
  const before = counted.get(703) ?? 0;
  const got = sampleGrid(m, s, box, w, h);
  cases++;
  gridCases++;
  check((counted.get(703) ?? 0) === before + 1, `grid round ${round} ran in the module`);
  check(got.width === want.width && got.height === want.height && got.data.every((v, i) => v === want.data[i]), `grid round ${round} ${mw}x${mh} onto ${w}x${h}`);
}

// ---- op 704: histogramOf, every channel ----
let histCases = 0;
for (const [w, h] of SIZES) {
  const r = blocks(w, h, 3);
  for (const channel of [0, 1, 2, 3] as const) {
    const want = histogramOfTs(r, channel);
    const before = counted.get(704) ?? 0;
    const got = histogramOf(r, channel);
    cases++;
    histCases++;
    check((counted.get(704) ?? 0) === before + 1, `histogram ${w}x${h} channel ${channel} ran in the module`);
    check(got.length === 256 && got.every((v, i) => v === want[i]), `histogram ${w}x${h} channel ${channel}`);
  }
}

// ---- op 705: referenceColours; 706: similar; 707: grow ----
let refCases = 0;
let similarCases = 0;
let growCases = 0;
for (const [w, h] of SIZES) {
  for (let round = 0; round < 12; round++) {
    const r = blocks(w, h, 2 + int(5));
    const m = maskOf(w, h);
    for (const max of [1, 5, 24]) {
      const want = referenceColoursTs(r, m, max);
      const before = counted.get(705) ?? 0;
      const got = referenceColours(r, m, max);
      cases++;
      refCases++;
      check((counted.get(705) ?? 0) === before + 1, `references ${w}x${h} ran in the module`);
      check(got.length === want.length && got.every((v, i) => v === want[i]), `references ${w}x${h} max ${max}`);
    }
    for (const tol of TOLERANCES) {
      const wantS = similarTs(r, m, tol);
      const beforeS = counted.get(706) ?? 0;
      const gotS = similar(r, m, tol);
      cases++;
      similarCases++;
      check((counted.get(706) ?? 0) === beforeS + 1, `similar ${w}x${h} ran in the module`);
      check(gotS.data.every((v, i) => v === wantS.data[i]), `similar ${w}x${h} tolerance ${tol}`);

      const wantG = growTs(r, m, tol);
      const beforeG = counted.get(707) ?? 0;
      const gotG = grow(r, m, tol);
      cases++;
      growCases++;
      check((counted.get(707) ?? 0) === beforeG + 1, `grow ${w}x${h} ran in the module`);
      check(gotG.data.every((v, i) => v === wantG.data[i]), `grow ${w}x${h} tolerance ${tol}`);
    }
  }
}

// timings: 2048 × 2048 blocks, TypeScript against the module (median of three, warm)
{
  const n = 2048;
  const r = blocks(n, n, 4);
  const m = maskOf(n, n);
  const median = (f: () => void): number => {
    const ts: number[] = [];
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      f();
      ts.push(performance.now() - t0);
    }
    return ts.sort((a, b) => a - b)[1];
  };
  const rows: [string, () => void, () => void][] = [
    ["floodMask contiguous, tolerance 20", () => floodMaskTs(r, 1000, 1000, 20, true, false), () => floodMask(r, 1000, 1000, 20, true, false)],
    ["floodMask all, tolerance 20", () => floodMaskTs(r, 1000, 1000, 20, false, false), () => floodMask(r, 1000, 1000, 20, false, false)],
    ["histogramOf luminosity", () => histogramOfTs(r, 3), () => histogramOf(r, 3)],
    ["referenceColours", () => referenceColoursTs(r, m), () => referenceColours(r, m)],
    ["grow, tolerance 20", () => growTs(r, m, 20), () => grow(r, m, 20)],
  ];
  for (const [name, ts, mod] of rows) {
    console.log(`${name} 2048×2048 (median of 3): TypeScript ${median(ts).toFixed(1)} ms, module ${median(mod).toFixed(1)} ms`);
  }
}

console.log(`${cases} cases compared, ${moduleCalls} module calls (flood ${floodCases}, soften ${softenCases}, grid ${gridCases}, histogram ${histCases}, references ${refCases}, similar ${similarCases}, grow ${growCases})`);
callWasm.call = realCall;
if (failures > 0) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all flood and selection checks passed");
