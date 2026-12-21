// Checks the row filter of an indexed PNG (pngRows.ts filterRows, psd.wasm operation 14, rust/src/png_rows.rs) against
// filterRowsTs (the editor's indexedPng loop) to the bit: the raw scanlines of made-up palette indices, byte for byte.
// Made-up input: pictures of 0 to 40 columns and 0 to 30 rows, rows that repeat the row above (Up wins), rows of zeros
// (none wins), random rows, ties, and every byte value. A timing on a 1000 × 1000 picture, warm, best of three. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/psd/src/pngRowsWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { filterRows, filterRowsTs } from "./pngRows.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let compared = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../psd.wasm", import.meta.url)));
check(wasm.inUse(), "psd.wasm starts");

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Made-up palette indices of a w × h picture: rows that repeat, rows of zeros, random rows, runs of one value. */
function indicesOf(r: () => number, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const kind = r();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (y > 0 && kind < 0.3) out[y * w + x] = out[(y - 1) * w + x];
      else if (kind < 0.45) out[y * w + x] = 0;
      else if (kind < 0.6) out[y * w + x] = x < w / 2 ? 7 : 7 + (y % 3);
      else out[y * w + x] = r() < 0.1 ? 255 : Math.floor(r() * 256);
    }
  }
  return out;
}

const plain = (v: Uint8Array): number[] => Array.from(v);
let rounds = 0;
for (let seed = 1; seed <= 500; seed++) {
  const r = rng(seed);
  const w = Math.floor(r() * 41);
  const h = Math.floor(r() * 31);
  const indices = indicesOf(r, w, h);
  const a = filterRowsTs(indices, w, h);
  const b = wasm.call(14, { w, h, indices });
  rounds++;
  if (b === NO_WASM) {
    handed++;
    continue;
  }
  compared++;
  const d = differ(plain(a), plain(b as Uint8Array));
  if (d) check(false, `picture ${seed} (${w} × ${h}): ${d}`);
  // the routed filterRows gives the TypeScript's bytes too
  const routed = filterRows(indices, w, h);
  const dr = differ(plain(a), plain(routed));
  if (dr) check(false, `routed picture ${seed} (${w} × ${h}): ${dr}`);
}
check(failures === 0, `${rounds} made-up pictures: ${compared} compared through the module, ${handed} handed back, 0 differences`);

// timing: a 1000 × 1000 picture, warm, best of three
{
  const r = rng(77);
  const big = indicesOf(r, 1000, 1000);
  let tsBest = Infinity;
  let wasmBest = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    let t0 = performance.now();
    filterRowsTs(big, 1000, 1000);
    tsBest = Math.min(tsBest, performance.now() - t0);
    t0 = performance.now();
    filterRows(big, 1000, 1000);
    wasmBest = Math.min(wasmBest, performance.now() - t0);
  }
  console.log(`     1000 × 1000 picture: TypeScript ${tsBest.toFixed(2)} ms, module (routed) ${wasmBest.toFixed(2)} ms (warm, best of 3)`);
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all ok");
