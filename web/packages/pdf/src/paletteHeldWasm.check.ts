// Checks pdf.wasm's held palettes (rust/src/palette.rs, ops 256, 257, 259 and the fast lane of 259) against nearestColoursTs
// to the bit (Object.is): nearestColourHeld for made-up palettes (empty, one entry, duplicates, ties, 255 entries) and
// colours (channels inside 0..1, just outside, halves that round up, NaN, infinities, negative zero), including after a
// renewal (a fresh module holds nothing, so each key answers -1 and is held again). Then timings, warm, best of three:
// one colour a call against a palette of 100 entries, the TypeScript, the held form (palette reused for 10,000
// colours), and a fresh palette per colour (the colorMatcher() closure the editor makes per call).
// Run from web/:
//   node --expose-gc --import tsx packages/pdf/src/paletteHeldWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { nearestColours, nearestColoursTs, nearestColourHeld, type PaletteEntry } from "./palette.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
let compared = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    failures++;
    console.log(`FAIL ${what}`);
  }
}

const bytes = readFileSync(new URL("../pdf.wasm", import.meta.url));
await wasm.use(bytes);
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

const edge = [0, 1, -0, 0.5, 1 / 510, 3 / 510, 0.5 / 255, 1.2, -0.3, NaN, Infinity, -Infinity, 128 / 255];

function palette(n: number, rand: () => number, dupes: boolean): PaletteEntry[] {
  const out: PaletteEntry[] = [];
  for (let i = 0; i < n; i++) {
    if (dupes && i > 0 && rand() < 0.3) {
      const p = out[Math.floor(rand() * out.length)]!;
      out.push({ index: i * 3 + 1, r: p.r, g: p.g, b: p.b });
      continue;
    }
    out.push({ index: i * 3 + 1, r: Math.floor(rand() * 256), g: Math.floor(rand() * 256), b: Math.floor(rand() * 256) });
  }
  return out;
}

function colours(n: number, rand: () => number): Float64Array {
  const a = new Float64Array(3 * n);
  for (let i = 0; i < a.length; i++) {
    const roll = rand();
    a[i] = roll < 0.15 ? edge[Math.floor(rand() * edge.length)]! : roll < 0.9 ? rand() : rand() * 4 - 2;
  }
  return a;
}

const greys: PaletteEntry[] = Array.from({ length: 16 }, (_, i) => ({ index: 100 + i, r: i * 17, g: i * 17, b: i * 17 }));

function compareAll(pal: PaletteEntry[], cols: Float64Array, label: string): void {
  for (let k = 0; k < cols.length / 3; k++) {
    const r = cols[3 * k]!;
    const g = cols[3 * k + 1]!;
    const b = cols[3 * k + 2]!;
    const want = nearestColoursTs(pal, Float64Array.of(r, g, b))[0]!;
    const got = nearestColourHeld(pal, r, g, b);
    compared++;
    check(Object.is(got, want), `${label} colour ${k}: ${got} against ${want}`);
  }
}

const cases: { name: string; pal: PaletteEntry[]; cols: Float64Array }[] = [
  { name: "empty palette", pal: [], cols: colours(20, rng(1)) },
  { name: "one entry", pal: [{ index: 7, r: 10, g: 20, b: 30 }], cols: colours(20, rng(2)) },
  { name: "greys (ties)", pal: greys, cols: colours(200, rng(3)) },
];
for (let seed = 10; seed < 40; seed++) {
  const rand = rng(seed);
  const n = [2, 5, 17, 64, 255][seed % 5]!;
  cases.push({ name: `palette ${n} (seed ${seed})`, pal: palette(n, rand, seed % 2 === 0), cols: colours(300, rand) });
}
cases.push({ name: "palette 256 (seed 99)", pal: palette(256, rng(99), false), cols: colours(500, rng(100)) });

for (const c of cases) compareAll(c.pal, c.cols, c.name);
check(wasm.held() > 0, "the module holds palettes (the held route answered)");

// renewal: a fresh module holds no palette, so every key answers -1 and is held again; the answers stay the same
const held = cases[cases.length - 1]!;
await wasm.use(bytes);
compareAll(held.pal, held.cols, "after renewal");

// no module: the TypeScript answers
await wasm.use(null);
compareAll(held.pal, held.cols.subarray(0, 60), "no module");
await wasm.use(bytes);

// timings: warm, best of three
function time(label: string, runs: number, body: () => void): number {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < runs; i++) body();
    best = Math.min(best, (performance.now() - t0) * 1000 / runs);
  }
  console.log(`time ${label}: ${best.toFixed(3)} µs a call`);
  return best;
}
const pal100 = palette(100, rng(7), false);
const one = Float64Array.of(0.31, 0.62, 0.9);
nearestColourHeld(pal100, 0.31, 0.62, 0.9);
nearestColourHeld(pal100, 0.31, 0.62, 0.9);
time("one colour, TypeScript (100 entries)", 20000, () => nearestColoursTs(pal100, one));
time("one colour, the general call before (nearestColours: palette crosses per call)", 20000, () => nearestColours(pal100, one));
time("one colour, held (palette reused)", 20000, () => nearestColourHeld(pal100, 0.31, 0.62, 0.9));
time("one colour, fresh palette each call, held (first colour TypeScript)", 5000, () => {
  const fresh = pal100.slice();
  nearestColourHeld(fresh, 0.31, 0.62, 0.9);
});
time("two colours, fresh palette each call, held (second holds the palette)", 5000, () => {
  const fresh = pal100.slice();
  nearestColourHeld(fresh, 0.31, 0.62, 0.9);
  nearestColourHeld(fresh, 0.31, 0.62, 0.9);
});
time("two colours, fresh palette each call, TypeScript", 5000, () => {
  const fresh = pal100.slice();
  nearestColoursTs(fresh, one);
  nearestColoursTs(fresh, one);
});

console.log(`${compared} colours compared, ${failures} differences`);
if (failures) process.exitCode = 1;
