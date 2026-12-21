// Checks hasClearPixels in psd.wasm (rust/src/clear.rs, op 13) against hasClearPixelsTs (clearScan.ts). Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/psd/src/clearScanWasm.check.ts </dev/null
// Made-up pictures from seeded random numbers: lengths 0, 1, 2, 3, 4, 5, 7, 8 and bigger (some not a whole pixel), with every
// alpha solid, all clear, one clear pixel at each place, or random. A result must equal the TypeScript's, and the module must
// not hand any of them to the TypeScript. The timings at the end scan a 4096 × 4096 and a 512 × 512 opaque picture in bands
// the way compressImages.ts's hasClear does (a band of 4 million pixels at most), TypeScript against the module, median of three.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { hasClearPixels, hasClearPixelsTs } from "./clearScan.ts";

await wasm.use(readFileSync(new URL("../psd.wasm", import.meta.url)));

let handed = 0;
const realCall = wasm.call.bind(wasm);
wasm.call = (op: number, input: unknown, options?: unknown) => {
  const r = realCall(op, input, options as never);
  if (op === 13 && r === NO_WASM && wasm.inUse()) handed++;
  return r;
};

let failures = 0;
function report(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const lengths = [0, 1, 2, 3, 4, 5, 7, 8, 9, 16, 40, 4 * 33 * 21, 4 * 1000 + 3];
let inputs = 0;
let differences = 0;
const r = rng(20261223);
for (const len of lengths) {
  // solid, one clear pixel at each place (and at the partial end), all clear, random alpha
  const cases: Uint8ClampedArray[] = [];
  const solid = new Uint8ClampedArray(len).map((_, i) => (i % 4 === 3 ? 255 : Math.floor(r() * 256)));
  cases.push(solid);
  for (let at = 3; at < len; at += 4) {
    const one = new Uint8ClampedArray(solid);
    one[at] = 254;
    cases.push(one);
  }
  if (len > 0) {
    const last = new Uint8ClampedArray(solid);
    last[len - 1] = 0;
    cases.push(last);
  }
  cases.push(new Uint8ClampedArray(len).map((_, i) => (i % 4 === 3 ? 0 : 255)));
  for (let k = 0; k < 6; k++) cases.push(new Uint8ClampedArray(len).map((_, i) => (i % 4 === 3 ? Math.floor(r() * 256) : 0)));
  for (const px of cases) {
    inputs++;
    const a = hasClearPixels(px);
    const b = hasClearPixelsTs(px);
    if (a !== b) differences++;
  }
}
report(differences === 0, `${inputs} made-up pictures, ${differences} differences`);
report(handed === 0, `the module answered every one (${handed} handed to the TypeScript)`);

// ---- timings ----
function median(xs: number[]): number {
  const s = [...xs].sort((p, q) => p - q);
  return s[1];
}
function time(w: number, h: number): void {
  const picture = new Uint8ClampedArray(w * h * 4).fill(255);
  const band = Math.max(1, Math.floor(4_000_000 / Math.max(1, w)));
  const scan = (f: (px: Uint8ClampedArray) => boolean): boolean => {
    for (let y = 0; y < h; y += band) {
      const rows = Math.min(band, h - y);
      const px = picture.subarray(y * w * 4, (y + rows) * w * 4);
      if (f(px)) return true;
    }
    return false;
  };
  const run = (f: (px: Uint8ClampedArray) => boolean): number[] => {
    const out: number[] = [];
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      const got = scan(f);
      out.push(performance.now() - t0);
      if (got) throw new Error("an opaque picture has a clear pixel");
    }
    return out;
  };
  run(hasClearPixels);
  const ts = median(run(hasClearPixelsTs));
  const mod = median(run(hasClearPixels));
  console.log(`hasClear ${w} × ${h} opaque: TypeScript ${ts.toFixed(2)} ms, module ${mod.toFixed(2)} ms (${(ts / mod).toFixed(2)} times faster)`);
}
time(4096, 4096);
time(512, 512);

console.log(failures ? `clearScan wasm: ${failures} failures` : "clearScan wasm: all checks passed");
if (failures) process.exit(1);
