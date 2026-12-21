// Checks dxf.wasm's scaleNumbers (rust/src/scale.rs, operation 181) behind scaleFaces (scaleFaces.ts) against scaleFacesTs
// (placeDrawing's `faces.map((f) => f.map((v) => v * scale))`) to the bit: made-up surfaces of 0 to 9 coordinates a face
// and 0 to 300 faces, with factors of 1, 25.4, 0.001, 1e-9, 0, -0 (as -1 times 0), -2.5, NaN, Infinity and random ones,
// and coordinates of 0, -0, NaN, Infinity, huge and tiny values among random ones. Each case goes through the module
// directly (so a hand-back is counted, not hidden), then through the routed export. A timing on 200,000 coordinates,
// warm, best of three. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/dxf/src/scaleFacesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { scaleFaces, scaleFacesTs } from "./scaleFaces.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let compared = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(await WebAssembly.compile(readFileSync(new URL("../dxf.wasm", import.meta.url))));
check(wasm.inUse(), "dxf.wasm starts");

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

const FACTORS = [1, 25.4, 0.001, 1e-9, 0, -0, -2.5, NaN, Infinity];
const SPECIAL = [0, -0, NaN, Infinity, -Infinity, 1e300, -1e-300, 5e-324];

function facesOf(r: () => number, n: number): number[][] {
  const faces: number[][] = [];
  for (let i = 0; i < n; i++) {
    const len = Math.floor(r() * 10);
    const f: number[] = [];
    for (let j = 0; j < len; j++) f.push(r() < 0.1 ? SPECIAL[Math.floor(r() * SPECIAL.length)] : (r() - 0.5) * 2e4);
    faces.push(f);
  }
  return faces;
}

let rounds = 0;
for (let seed = 1; seed <= 500; seed++) {
  const r = rng(seed);
  const n = Math.floor(r() * 301);
  const faces = facesOf(r, n);
  const k = r() < 0.5 ? FACTORS[Math.floor(r() * FACTORS.length)] : (r() - 0.5) * 100;
  const want = scaleFacesTs(faces, k);
  rounds++;
  let flatLen = 0;
  for (const f of faces) flatLen += f.length;
  const flat = new Float64Array(flatLen);
  let at = 0;
  for (const f of faces) for (const v of f) flat[at++] = v;
  const got = wasm.call(181, [flat, k]);
  if (got === NO_WASM) {
    handed++;
    continue;
  }
  compared++;
  const out = got as ArrayLike<number>;
  let i = 0;
  const back = faces.map((f) => f.map(() => out[i++]));
  const d = differ(want, back);
  if (d) check(false, `surfaces ${seed} (${n} faces, factor ${k}): ${d}`);
  const dr = differ(want, scaleFaces(faces, k));
  if (dr) check(false, `routed surfaces ${seed} (${n} faces, factor ${k}): ${dr}`);
}
check(failures === 0, `${rounds} made-up surface lists: ${compared} compared through the module, ${handed} handed back, 0 differences`);
// no faces at all, and a face with no coordinates: both answer the TypeScript's
{
  const d1 = differ(scaleFacesTs([], 25.4), scaleFaces([], 25.4));
  const d2 = differ(scaleFacesTs([[]], 25.4), scaleFaces([[]], 25.4));
  check(d1 === "" && d2 === "", "no faces, and an empty face: the routed answer is the TypeScript's");
}
// timing: 200,000 coordinates in 2,000 faces of 100, factor 25.4, warm, best of three
{
  const r = rng(99);
  const faces = facesOf(r, 2000).map((f) => [...f, ...Array.from({ length: 100 - f.length }, () => (r() - 0.5) * 2e4)]);
  let tsBest = Infinity;
  let wasmBest = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    let t0 = performance.now();
    scaleFacesTs(faces, 25.4);
    tsBest = Math.min(tsBest, performance.now() - t0);
    t0 = performance.now();
    scaleFaces(faces, 25.4);
    wasmBest = Math.min(wasmBest, performance.now() - t0);
  }
  console.log(`     200,000 coordinates in 2,000 faces: TypeScript ${tsBest.toFixed(2)} ms, module (routed, flatten and rebuild included) ${wasmBest.toFixed(2)} ms (warm, best of 3)`);
}
if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all ok");
