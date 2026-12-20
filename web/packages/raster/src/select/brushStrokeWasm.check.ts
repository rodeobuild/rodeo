// Checks BrushStroke (select/ops.ts: the brush's mask held in raster.wasm between its dabs, mask.rs ops 813 to 816)
// against brushDabTs on the same starting mask, bit for bit, on seeded made-up strokes: sizes 1×1, one-pixel rows,
// odd sizes and 513×257, centres inside and past the edges, radii from under a pixel to larger than the picture,
// hardness 0 to 1, values 0, 255 and in between. Also: a stroke whose module goes away mid-stroke finishes on the
// TypeScript copy with the same answer; an invalid dab (NaN) replays on the TypeScript copy; end() drops the held mask
// (wasm.held() back to its count before the stroke); mask() gives a copy the caller can change. Run from web/:
//   npx tsx packages/raster/src/select/brushStrokeWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { BrushStroke, brushDabTs } from "./ops.ts";
import type { Mask } from "../types.ts";

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  cases++;
  if (!ok) {
    failures++;
    console.log(`FAIL ${what}`);
  }
}

const bytes = readFileSync(new URL("../../raster.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "raster.wasm starts");
const modeled = wasm.inUse();

let seed = 0x2545f491;
function rnd(): number {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) / 4294967296;
}
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;

function newMaskOf(w: number, h: number): Mask {
  const data = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = rnd() < 0.3 ? 0 : Math.floor(rnd() * 256);
  return { width: w, height: h, data };
}
function dabArgs(w: number, h: number): [number, number, number, number, number] {
  const cx = (rnd() * 1.4 - 0.2) * w;
  const cy = (rnd() * 1.4 - 0.2) * h;
  const radius = pick([0.3, 0.5, 1, 2.5, 7, 13.7, 40, w * 2]);
  const value = pick([0, 255, Math.floor(rnd() * 256)]);
  const hardness = pick([0, 0.6, 1, rnd()]);
  return [cx, cy, radius, value, hardness];
}

const SIZES: [number, number][] = [
  [1, 1],
  [1, 9],
  [12, 1],
  [2, 2],
  [33, 17],
  [127, 65],
  [513, 257],
];
const STROKES = 6;
for (const [w, h] of SIZES) {
  for (let s = 0; s < STROKES; s++) {
    const start = newMaskOf(w, h);
    const dabs: [number, number, number, number, number][] = [];
    const n = 1 + Math.floor(rnd() * 40);
    for (let k = 0; k < n; k++) dabs.push(dabArgs(w, h));
    // the reference: brushDabTs over a copy of the start
    const ref: Mask = { width: w, height: h, data: start.data.slice() };
    for (const d of dabs) brushDabTs(ref, d[0], d[1], d[2], d[3], d[4]);

    const before = modeled ? wasm.held() : 0;
    const stroke = new BrushStroke(start);
    for (const d of dabs) stroke.dab(d[0], d[1], d[2], d[3], d[4]);
    const got = stroke.mask();
    let same = got.data.length === ref.data.length;
    for (let i = 0; same && i < ref.data.length; i++) same = got.data[i] === ref.data[i];
    check(same, `${w}x${h} stroke ${s}: ${n} dabs match brushDabTs`);
    if (modeled) check(wasm.held() === before + 1, `${w}x${h} stroke ${s}: the held mask is counted while the stroke runs`);

    // mask() is a copy: changing it leaves the stroke alone
    got.data.fill(7);
    const again = stroke.mask();
    let still = true;
    for (let i = 0; still && i < ref.data.length; i++) still = again.data[i] === ref.data[i];
    check(still, `${w}x${h} stroke ${s}: mask() gives a copy the caller can change`);

    stroke.end();
    if (modeled) check(wasm.held() === before, `${w}x${h} stroke ${s}: end() drops the held mask`);
  }
}

// an invalid dab (NaN centre) replays on the TypeScript copy, and the answer still matches
{
  const start = newMaskOf(20, 20);
  const ref: Mask = { width: 20, height: 20, data: start.data.slice() };
  const stroke = new BrushStroke(start);
  const dabs: [number, number, number, number, number][] = [dabArgs(20, 20), dabArgs(20, 20), [NaN, 3, 2, 255, 0.6], dabArgs(20, 20)];
  for (const d of dabs) {
    brushDabTs(ref, d[0], d[1], d[2], d[3], d[4]);
    stroke.dab(d[0], d[1], d[2], d[3], d[4]);
  }
  const got = stroke.mask();
  let same = true;
  for (let i = 0; same && i < ref.data.length; i++) same = got.data[i] === ref.data[i];
  check(same, "a NaN dab: the stroke still matches brushDabTs");
  stroke.end();
}

// the module goes away mid-stroke: the stroke finishes on the TypeScript copy and gives the same answer
{
  const start = newMaskOf(64, 48);
  const ref: Mask = { width: 64, height: 48, data: start.data.slice() };
  const stroke = new BrushStroke(start);
  const first = Array.from({ length: 12 }, () => dabArgs(64, 48));
  const second = Array.from({ length: 12 }, () => dabArgs(64, 48));
  for (const d of first) {
    brushDabTs(ref, d[0], d[1], d[2], d[3], d[4]);
    stroke.dab(d[0], d[1], d[2], d[3], d[4]);
  }
  await wasm.use(null);
  for (const d of second) {
    brushDabTs(ref, d[0], d[1], d[2], d[3], d[4]);
    stroke.dab(d[0], d[1], d[2], d[3], d[4]);
  }
  const got = stroke.mask();
  let same = true;
  for (let i = 0; same && i < ref.data.length; i++) same = got.data[i] === ref.data[i];
  check(same, "the module gone mid-stroke: the stroke finishes on the TypeScript copy and matches brushDabTs");
  stroke.end();
  await wasm.use(bytes);
}

console.log(`${cases} checks, ${failures} failures`);
if (failures > 0) process.exit(1);
console.log("brushStrokeWasm.check: all checks passed");
