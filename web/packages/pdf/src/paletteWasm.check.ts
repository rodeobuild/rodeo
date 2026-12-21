// Checks pdf.wasm's nearestColours (rust/src/palette.rs, operation 254) against nearestColoursTs (the colour search of
// app/pdfImport.ts colorMatcher): the same palette index for every colour, to the bit, over made-up palettes (empty, one
// entry, duplicates, ties, 255 entries) and colours (channels inside 0..1, just outside, halves that round up, NaN,
// infinities, negative zero). Then a 256-entry palette against 100,000 colours is timed both ways, warm, best of three.
// Run from web/:
//   node --expose-gc --import tsx packages/pdf/src/paletteWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { nearestColours, nearestColoursTs, type PaletteEntry } from "./palette.ts";
import { wasm } from "./wasm.ts";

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

const edge = [0, 1, -0, 0.5, 1 / 510, 3 / 510, 0.5 / 255, 1.2, -0.3, NaN, Infinity, -Infinity, 128 / 255];

function palette(n: number, rand: () => number, dupes: boolean): PaletteEntry[] {
  const out: PaletteEntry[] = [];
  for (let i = 0; i < n; i++) {
    if (dupes && i > 0 && rand() < 0.3) {
      const p = out[Math.floor(rand() * out.length)];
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
    a[i] = roll < 0.15 ? edge[Math.floor(rand() * edge.length)] : roll < 0.9 ? rand() : rand() * 4 - 2;
  }
  return a;
}

/** A tie-heavy palette: greys, so equal distances come up often. */
const greys: PaletteEntry[] = Array.from({ length: 16 }, (_, i) => ({ index: 100 + i, r: i * 17, g: i * 17, b: i * 17 }));

let compared = 0;
let differences = 0;
const cases: { name: string; pal: PaletteEntry[]; cols: Float64Array }[] = [
  { name: "empty palette", pal: [], cols: colours(20, rng(1)) },
  { name: "one entry", pal: [{ index: 7, r: 10, g: 20, b: 30 }], cols: colours(20, rng(2)) },
  { name: "greys (ties)", pal: greys, cols: colours(200, rng(3)) },
  { name: "no colours", pal: palette(10, rng(4), false), cols: new Float64Array(0) },
];
for (let seed = 10; seed < 40; seed++) {
  const rand = rng(seed);
  const n = [2, 5, 17, 64, 255][seed % 5];
  cases.push({ name: `palette ${n} (seed ${seed})`, pal: palette(n, rand, seed % 2 === 0), cols: colours(300, rand) });
}
cases.push({ name: "palette 256 (seed 99)", pal: palette(256, rng(99), false), cols: colours(500, rng(100)) });

for (const c of cases) {
  const ts = nearestColoursTs(c.pal, c.cols);
  const flat = Float64Array.from(c.pal.flatMap((p) => [p.index, p.r, p.g, p.b]));
  const raw = wasm.call(254, [flat, c.cols]);
  check(raw !== NO_WASM, `${c.name}: answered by the module`);
  const got = raw === NO_WASM ? ts : (raw as Float64Array);
  let diff = 0;
  if (got.length !== ts.length) diff = Math.max(got.length, ts.length);
  else for (let i = 0; i < ts.length; i++) if (!Object.is(got[i], ts[i])) diff++;
  compared += ts.length;
  differences += diff;
  check(diff === 0, `${c.name}: ${ts.length} colours, ${diff} differences`);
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
const big = palette(256, rng(7), false);
const bigCols = colours(100_000, rng(8));
const tsMs = time(() => nearestColoursTs(big, bigCols));
const modMs = time(() => nearestColours(big, bigCols));
console.log(`time 256 palette x 100,000 colours: TypeScript ${tsMs.toFixed(1)} ms, module ${modMs.toFixed(1)} ms (warm, best of 3)`);
console.log(`compared ${compared} colours, ${differences} differences`);
if (failures > 0) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log("all ok");
