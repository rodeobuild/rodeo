// Checks the export's scale (scale.ts scaleXy, shapefile.wasm operation 13) against scaleXyTs to the bit: every coordinate
// of made-up point lists divided by the unit's millimetres (1, 10, 1000, 304.8, 0.001, 1e-9, 1e9, -2.5), with NaN, infinite,
// -0 and subnormal coordinates, and empty lists. Then a timing on 1,000,000 points, warm, best of three. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/shapefile/src/scaleWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { scaleXy, scaleXyTs } from "./scale.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../shapefile.wasm", import.meta.url)));
check(wasm.inUse(), "shapefile.wasm starts");

/** operation 1013 called directly, the coordinates in a room (scale.ts's protocol), answered as a new array or NO_WASM. */
function scaleInRoom(xy: Float64Array, mm: number): Float64Array | typeof NO_WASM {
  const room = wasm.room(xy.length * 8 + 8);
  if (!room) return NO_WASM;
  const base = (8 - (room.at % 8)) % 8;
  new Float64Array(room.view.buffer, room.view.byteOffset + base, xy.length).set(xy);
  const got = wasm.call(1013, [room.at + base, xy.length, mm]);
  const out = new Float64Array(room.view.buffer, room.view.byteOffset + base, xy.length).slice();
  room.free();
  return got === NO_WASM ? NO_WASM : out;
}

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

const MM = [1, 10, 1000, 304.8, 0.001, 1e-9, 1e9, -2.5];
const EDGE = [0, -0, 1, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 5e-324, 1.7976931348623157e308];
let compared = 0;
for (let seed = 1; seed <= 400; seed++) {
  const r = rng(seed);
  const n = Math.floor(r() * 80);
  const xy = new Float64Array(n);
  for (let i = 0; i < n; i++) xy[i] = r() < 0.1 ? EDGE[Math.floor(r() * EDGE.length)] : (r() - 0.5) * 2e6;
  const mm = MM[seed % MM.length];
  const a = scaleXyTs(xy, mm);
  const b = scaleInRoom(xy, mm);
  if (b === NO_WASM) {
    check(false, `list ${seed}: the module handed back a plain list of numbers`);
    continue;
  }
  compared++;
  const d = differ(Array.from(a), Array.from(b as Float64Array));
  if (d) check(false, `list ${seed} (${n} coordinates, mm ${mm}): ${d}`);
  const dr = differ(Array.from(a), Array.from(scaleXy(xy, mm)));
  if (dr) check(false, `routed list ${seed}: ${dr}`);
}
check(failures === 0, `${compared} made-up lists through the module, 0 differences`);

{
  const r = rng(5);
  const big = new Float64Array(1_000_000).map(() => (r() - 0.5) * 2e6);
  let tsBest = Infinity;
  let wasmBest = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    let t0 = performance.now();
    scaleXyTs(big, 304.8);
    tsBest = Math.min(tsBest, performance.now() - t0);
    t0 = performance.now();
    scaleXy(big, 304.8);
    wasmBest = Math.min(wasmBest, performance.now() - t0);
  }
  console.log(`     1,000,000 coordinates: TypeScript ${tsBest.toFixed(2)} ms, module (routed) ${wasmBest.toFixed(2)} ms (warm, best of 3)`);
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all ok");
