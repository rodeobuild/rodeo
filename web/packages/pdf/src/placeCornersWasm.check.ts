// Checks pdf.wasm's placeCorners (rust/src/place.rs, operation 255) against placeCornersTs (convert/place.ts's flatModel
// corner transform): the same values to the bit, for made-up parts (empty, one corner, lengths that are not a whole
// number of corners, edge values: 0, -0, NaN, infinities, huge and tiny), both y-up and z-up, several millimetre scales.
// Then a part of 1,000,000 corners is timed both ways, warm, best of three. Run from web/:
//   node --expose-gc --import tsx packages/pdf/src/placeCornersWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { placeCorners, placeCornersTs } from "./placeCorners.ts";
import { wasm } from "./wasm.ts";

/** How many values differ, comparing with Object.is (so -0 and NaN count as the same only when both are). */
function differ(a: Float64Array, b: Float64Array): number {
  if (a.length !== b.length) return Math.max(a.length, b.length);
  let n = 0;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) n++;
  return n;
}

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(await WebAssembly.compile(readFileSync(new URL("../pdf.wasm", import.meta.url))));
check(wasm.inUse(), "pdf.wasm starts");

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

const edge = [0, -0, NaN, Infinity, -Infinity, 1e300, -1e300, 5e-324, 1, -1, 0.5, 1234.5678];

function part(n: number, rand: () => number): Float64Array {
  const a = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const roll = rand();
    a[i] = roll < 0.2 ? edge[Math.floor(rand() * edge.length)]! : (rand() - 0.5) * 2000;
  }
  return a;
}

const scales = [1, 25.4, 0.001, 1000 / 25.4, NaN, Infinity, 0, -1];
let compared = 0;
let differences = 0;
let cases = 0;
for (const n of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 30, 301, 3000]) {
  for (const yUp of [false, true]) {
    for (const mm of scales) {
      const rand = rng(n * 17 + (yUp ? 1 : 0) + scales.indexOf(mm) * 1000);
      const xyz = part(n, rand);
      const ts = placeCornersTs(xyz, yUp, mm);
      const raw = wasm.call(255, [xyz, Float64Array.of(yUp ? 1 : 0, mm)]);
      // operation 1255 directly: the corners in a room, placed in place, read back
      const room = wasm.room(n * 8 + 8);
      if (!room) {
        check(false, `n=${n}: no room`);
        continue;
      }
      const base = (8 - (room.at % 8)) % 8;
      new Float64Array(room.view.buffer, room.view.byteOffset + base, n).set(xyz);
      const roomed = wasm.call(1255, [room.at + base, n, yUp ? 1 : 0, mm]);
      const inRoom = new Float64Array(room.view.buffer, room.view.byteOffset + base, n).slice();
      room.free();
      cases++;
      if (raw === NO_WASM || roomed === NO_WASM) {
        check(false, `n=${n} yUp=${yUp} mm=${mm}: module handed back`);
        continue;
      }
      const got = raw as Float64Array;
      const dRoom = differ(inRoom, ts);
      differences += dRoom;
      if (dRoom > 0) check(false, `n=${n} yUp=${yUp} mm=${mm}: room ${dRoom} differences`);
      const d = differ(got, ts);
      compared += n;
      differences += d;
      if (d > 0) check(false, `n=${n} yUp=${yUp} mm=${mm}: ${d} differences`);
    }
  }
}
check(differences === 0, `${cases} cases, ${compared} corners compared, ${differences} differences`);

// the exported function answers the same through the module
{
  const xyz = part(999, rng(5));
  const got = placeCorners(xyz, true, 25.4);
  check(differ(got, placeCornersTs(xyz, true, 25.4)) === 0, "placeCorners (routed) matches its TypeScript body on 999 values");
}

function time(f: () => unknown): number {
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    f();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}
const big = part(3_000_000, rng(9));
const tsMs = time(() => placeCornersTs(big, true, 25.4));
const modMs = time(() => placeCorners(big, true, 25.4));
console.log(`time 1,000,000 corners (y up): TypeScript ${tsMs.toFixed(1)} ms, module (routed, copy in and out) ${modMs.toFixed(1)} ms (warm, best of 3)`);

if (failures > 0) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("all ok");
