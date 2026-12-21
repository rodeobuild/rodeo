// Checks shapefile.wasm's mergeRings (rust/src/merge.rs, operation 12) against mergeRingsTs (the editor's mergedPolygons
// ring maths): the same outline and hole indexes, to the bit, or the same answer for every made-up group. Run from web/:
//   node --expose-gc --import tsx packages/shapefile/src/mergeRingsWasm.check.ts </dev/null
// Made-up rings (seeded): squares nested to several levels, rings that touch, share corners or are identical, empty
// rings, one-corner and two-corner rings, rings with NaN and infinite corners, rings drawn both ways, and random
// scatters of quads and triangles. Then a big group of nested and scattered rings is timed both ways (warm, best of 3).

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { mergeRingsTs } from "./mergeRings.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const mod = await WebAssembly.compile(readFileSync(new URL("../shapefile.wasm", import.meta.url)));
await wasm.use(mod);
check(wasm.inUse(), "shapefile.wasm starts");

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

/** The merge through the module: mergeRingsTs's answer, or NO_WASM when the module hands the group back. */
function viaWasm(rings: Pt[][]): unknown {
  const xy = new Float64Array(2 * rings.reduce((a, r) => a + r.length, 0));
  const counts = new Uint32Array(rings.length);
  let k = 0;
  rings.forEach((r, i) => {
    counts[i] = r.length;
    for (const p of r) {
      xy[k++] = p.x;
      xy[k++] = p.y;
    }
  });
  return wasm.call(12, [xy, counts]);
}

const square = (x: number, y: number, s: number): Pt[] => [
  { x, y },
  { x: x + s, y },
  { x: x + s, y: y + s },
  { x, y: y + s },
];

const cases: [string, Pt[][]][] = [
  ["no rings", []],
  ["one ring", [square(0, 0, 10)]],
  ["two disjoint", [square(0, 0, 10), square(20, 0, 10)]],
  ["one hole", [square(0, 0, 10), square(2, 2, 4)]],
  ["two holes", [square(0, 0, 10), square(1, 1, 2), square(6, 6, 2)]],
  ["island in a hole", [square(0, 0, 10), square(1, 1, 8), square(3, 3, 2)]],
  ["three levels", [square(0, 0, 30), square(2, 2, 26), square(4, 4, 22), square(6, 6, 2)]],
  ["identical rings", [square(0, 0, 10), square(0, 0, 10)]],
  ["ring drawn the other way", [square(0, 0, 10), [...square(2, 2, 4)].reverse()]],
  ["empty ring", [[], square(0, 0, 10)]],
  ["one-corner and two-corner rings", [[{ x: 1, y: 1 }], [{ x: 0, y: 0 }, { x: 5, y: 5 }], square(0, 0, 10)]],
  ["NaN corners", [square(0, 0, 10), [{ x: Number.NaN, y: 2 }, { x: 4, y: 2 }, { x: 4, y: 4 }]]],
  ["infinite corner", [square(0, 0, 10), [{ x: Number.POSITIVE_INFINITY, y: 2 }, { x: 4, y: 2 }, { x: 4, y: 4 }]]],
  ["-0 corners", [square(-0, -0, 10), square(2, 2, 4)]],
];

let compared = 0;
let firstDiff = "";
function compare(where: string, rings: Pt[][]): void {
  compared++;
  const a = mergeRingsTs(rings);
  const b = viaWasm(rings);
  if (b === NO_WASM) {
    if (!firstDiff) firstDiff = `handed back in ${where}`;
    return;
  }
  const d = differ(a, b);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${where}`;
}

for (const [name, rings] of cases) compare(name, rings);

const rounds = Number(process.env.MERGE_ROUNDS ?? 300);
for (let seed = 1; seed <= rounds; seed++) {
  const r = rng(seed);
  const n = Math.floor(r() * 12);
  const rings: Pt[][] = [];
  const nested = r() < 0.5;
  for (let i = 0; i < n; i++) {
    if (nested) {
      const s = 40 - i * 3 + Math.floor(r() * 3);
      rings.push(square(i * 1.5 + Math.floor(r() * 2), i * 1.5, Math.max(0, s)));
    } else {
      const m = r() < 0.2 ? Math.floor(r() * 3) : 3 + Math.floor(r() * 2);
      rings.push(Array.from({ length: m }, () => ({ x: Math.round((r() - 0.5) * 60) / 4, y: Math.round((r() - 0.5) * 60) / 4 })));
    }
  }
  compare(`made-up group ${seed}`, rings);
}
check(compared > 0 && firstDiff === "", `${compared} made-up groups: the module's outlines and holes are the TypeScript's`);
if (firstDiff) console.log(`     first difference: ${firstDiff}`);

// a big group: nested rings in rings, and scattered quads: timed warm, best of three, the answers compared
const big: Pt[][] = [];
{
  const r = rng(99);
  for (let i = 0; i < 1500; i++) big.push(square(Math.floor(r() * 4000), Math.floor(r() * 4000), 2 + Math.floor(r() * 40)));
}
for (const m of [big.slice(0, 300), big]) {
  const tsAns = mergeRingsTs(m);
  const wasmAns = viaWasm(m);
  const d = wasmAns === NO_WASM ? "handed back" : differ(tsAns, wasmAns);
  check(!d, `${m.length} rings: same outlines and holes (${tsAns.length} polygons)`);
  let tsBest = Infinity;
  let wasmBest = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    let t0 = performance.now();
    mergeRingsTs(m);
    tsBest = Math.min(tsBest, performance.now() - t0);
    t0 = performance.now();
    viaWasm(m);
    wasmBest = Math.min(wasmBest, performance.now() - t0);
  }
  console.log(`     ${m.length} rings: TypeScript ${tsBest.toFixed(2)} ms, module ${wasmBest.toFixed(2)} ms (warm, best of 3)`);
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all ok");
