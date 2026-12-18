// Checks raster.wasm (the Rust in ../../rust, content.rs, module 8 op 809) against contentAwareTs in select/ops.ts, the
// TypeScript body of Content-Aware fill, on seeded made-up pictures and selections: flat blocks and noise with
// transparent pixels, selections that are empty, full, a block, a disc, scattered specks, a ring, and values at the
// 127/128 threshold, sizes from 1×1 to 513×257. A missing selection returns the picture as it is (no module call). The
// check counts the module's calls for op 809 and runs them with wasm.strict, so a trap or a hand-off fails rather than
// falling back. Run from web/:
//   npx tsx packages/raster/src/select/contentWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure raster.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "../wasm.ts";
import { newMask, newRaster, type Mask, type Raster } from "../types.ts";
import { contentAware, contentAwareTs } from "./ops.ts";

let failures = 0;
let cases = 0;
let moduleCalls = 0;
let changed = 0;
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

// count the module's calls for op 809, and run them strictly: a trap or a hand-off throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown };
const realCall = callWasm.call;
callWasm.call = (op: number, input: unknown): unknown => {
  if (op === 809) {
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
const rnd = prng(809);
const int = (n: number): number => Math.floor(rnd() * n);

/** a made-up picture: flat blocks and noise, with some transparent pixels */
function picture(w: number, h: number): Raster {
  const r = newRaster(w, h);
  for (let p = 0; p < w * h; p++) {
    const i = p * 4;
    const block = int(3);
    r.data[i] = block === 0 ? 200 : int(256);
    r.data[i + 1] = block === 1 ? 60 : int(256);
    r.data[i + 2] = int(256);
    r.data[i + 3] = rnd() < 0.05 ? 0 : 255;
  }
  return r;
}

/** a made-up selection of the given kind */
function selection(w: number, h: number, kind: number): Mask {
  const m = newMask(w, h);
  const cx = int(w);
  const cy = int(h);
  const rad = 1 + int(Math.max(2, Math.min(w, h) / 2));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy);
      let v = 0;
      if (kind === 0) v = 0;
      else if (kind === 1) v = 255;
      else if (kind === 2) v = Math.abs(x - cx) <= rad && Math.abs(y - cy) <= rad ? 255 : 0;
      else if (kind === 3) v = d2 <= rad * rad ? 255 : 0;
      else if (kind === 4) v = rnd() < 0.1 ? 255 : 0;
      else if (kind === 5) v = d2 <= rad * rad && d2 >= (rad - 2) * (rad - 2) ? 200 : 0;
      else v = d2 <= rad * rad ? [127, 128, 255][int(3)] : 0; // the threshold
      m.data[y * w + x] = v;
    }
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
  [2, 5],
  [7, 3],
  [16, 16],
  [33, 21],
  [64, 40],
  [127, 65],
  [513, 257],
];

for (const [w, h] of sizes) {
  for (let kind = 0; kind < 7; kind++) {
    for (let rep = 0; rep < 2; rep++) {
      const src = picture(w, h);
      const m = selection(w, h, kind);
      const mod = contentAware(src, m).data;
      const ts = contentAwareTs(src, m).data;
      same(`contentAware ${w}×${h} selection ${kind} rep ${rep}`, mod, ts);
      if (ts.some((v, p) => v !== src.data[p])) changed++;
    }
  }
}

// no selection: the picture as it is, and TypeScript's (no module call)
const src = picture(9, 4);
const before = moduleCalls;
same("contentAware with no selection", contentAware(src, null).data, contentAwareTs(src, null).data);
check(moduleCalls === before, "a missing selection does not reach the module");

check(moduleCalls > 0, "the module ran op 809");
console.log(`module calls: ${moduleCalls}`);
console.log(`cases: ${cases} (${changed} changed the picture)`);
console.log(failures === 0 ? `ok, ${cases} cases agree with the TypeScript body` : `${failures} failures`);
if (failures > 0) process.exitCode = 1;
