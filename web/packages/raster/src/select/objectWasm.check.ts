// Checks raster.wasm (the Rust in ../../rust, object.rs, module 8 op 805) against objectMaskTs in select/ops.ts, the
// TypeScript body of Object Selection, on seeded made-up pictures: a background with one or more objects (blocks and
// discs in other colours), noise, transparent pixels, one flat colour, and pictures of 1, 2 and 3 colours; regions
// null (the whole picture), a made-up region mask, a region that is empty, full, or cuts an object in two. Sizes from
// 1×1 to 257×129. The check counts the module's calls for op 805 and runs them with wasm.strict, so a trap or a
// hand-off fails rather than falling back. Run from web/:
//   npx tsx packages/raster/src/select/objectWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { newMask, newRaster, type Mask, type Raster } from "../types.ts";
import { objectMask, objectMaskTs } from "./ops.ts";

let failures = 0;
let cases = 0;
let moduleCalls = 0;
let nonEmpty = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    failures++;
    console.log(`FAIL ${what}`);
  }
}

const bytes = readFileSync(new URL("../../raster.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "raster.wasm starts");
console.log(`raster.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// count the module's calls for op 805, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 805) {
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
const rnd = prng(805);
const int = (n: number): number => Math.floor(rnd() * n);

/** a made-up picture: a background colour, objects (blocks and discs) in others, noise, and transparent pixels */
function picture(w: number, h: number, kind: number): Raster {
  const r = newRaster(w, h);
  const bg = [int(256), int(256), int(256)];
  const fill = (p: number, c: number[]): void => {
    r.data[p * 4] = c[0];
    r.data[p * 4 + 1] = c[1];
    r.data[p * 4 + 2] = c[2];
    r.data[p * 4 + 3] = 255;
  };
  for (let p = 0; p < w * h; p++) fill(p, bg);
  if (kind === 0) return r; // one flat colour
  const objects = 1 + int(3);
  for (let o = 0; o < objects; o++) {
    const oc = [int(256), int(256), int(256)];
    const cx = int(w);
    const cy = int(h);
    const rad = 1 + int(Math.max(2, Math.min(w, h) / 2));
    const disc = rnd() < 0.5;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x - cx;
        const dy = y - cy;
        const inside = disc ? dx * dx + dy * dy <= rad * rad : Math.abs(dx) <= rad && Math.abs(dy) <= rad;
        if (inside) fill(y * w + x, oc);
      }
    }
  }
  for (let p = 0; p < w * h; p++) {
    if (rnd() < 0.08) for (let k = 0; k < 3; k++) r.data[p * 4 + k] = int(256);
    if (rnd() < 0.04) r.data[p * 4 + 3] = 0;
  }
  return r;
}

/** a made-up region: a blob, the whole picture, or nothing */
function regionOf(w: number, h: number, kind: number): Mask | null {
  if (kind === 0) return null;
  const m = newMask(w, h);
  if (kind === 1) {
    m.data.fill(255);
    return m;
  }
  if (kind === 2) return m; // nothing
  const cx = int(w);
  const cy = int(h);
  const rad = 1 + int(Math.max(2, Math.min(w, h)));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) m.data[y * w + x] = Math.abs(x - cx) + Math.abs(y - cy) <= rad ? (rnd() < 0.9 ? 255 : 40) : 0;
  }
  return m;
}

function same(what: string, a: ArrayLike<number>, b: ArrayLike<number>): void {
  cases++;
  let i = -1;
  if (a.length !== b.length) i = 0;
  for (let p = 0; i === -1 && p < a.length; p++) if (a[p] !== b[p]) i = p;
  check(i === -1, `${what}${i === -1 ? "" : ` differs at ${i} (${a[i]} against ${b[i]})`}`);
}

const sizes: [number, number][] = [
  [1, 1],
  [2, 2],
  [3, 7],
  [16, 9],
  [33, 31],
  [64, 40],
  [127, 65],
  [257, 129],
];

for (const [w, h] of sizes) {
  for (let pk = 0; pk < 5; pk++) {
    for (let rk = 0; rk < 4; rk++) {
      const src = picture(w, h, pk);
      const region = regionOf(w, h, rk);
      const ts = objectMaskTs(src, region).data;
      if (ts.some((v) => v !== 0)) nonEmpty++;
      same(`objectMask ${w}×${h} picture ${pk} region ${rk}`, objectMask(src, region).data, ts);
    }
  }
}

check(moduleCalls > 0, "the module ran op 805");
console.log(`module calls: ${moduleCalls}`);
console.log(`cases: ${cases} (${nonEmpty} with a selection)`);
console.log(failures === 0 ? `ok, ${cases} cases agree with the TypeScript body` : `${failures} failures`);
if (failures > 0) process.exitCode = 1;
