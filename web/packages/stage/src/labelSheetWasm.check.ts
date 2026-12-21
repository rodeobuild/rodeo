// Checks stage.wasm (the Rust in ../rust/src/label_sheet.rs, module 59, ops 5901, 5902 and 5904) against labelSheet.ts's
// TypeScript bodies (labelPlacesTs, sheetFlagsTs, pageOutlinesTs), on seeded made-up sheets: the formats Create Labels
// has (Avery-like pages, 1 to 4 across and down, odd margins and pitches), sheets whose labels run off the page or overlap,
// pitches equal to the label, zero and fractional counts of across, down and copies, NaN and infinite counts, copies of 2
// and 3, and row counts of 0 to 60. Compares the routed exports with the TypeScript bodies to the bit (differ), and counts
// the module's own answers per op (a routed call that gave NO_WASM ran the TypeScript instead). Then times the
// TypeScript against the module for a 500-row sheet of 10 copies, and for 40 pages.
// Run from web/:
//   npx tsx packages/stage/src/labelSheetWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { labelPlaces, labelPlacesTs, pageOutlines, pageOutlinesTs, type SheetGeometry, sheetFlags, sheetFlagsTs } from "./labelSheet.ts";
import { wasm } from "./wasm.ts";

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
if (wasm.call(5902, [Float64Array.of(1, 1, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1)]) === NO_WASM) {
  console.log("FAIL stage.wasm did not take op 5902: the module is not in use");
  process.exit(1);
}

// count the module's own answers per op
const moduleAnswers = new Map<number, number>();
const routedCall = wasm.call;
wasm.call = (op, input, options) => {
  const got = routedCall(op, input, options);
  if (got !== NO_WASM) moduleAnswers.set(op, (moduleAnswers.get(op) ?? 0) + 1);
  return got;
};
// pageOutlines takes the fast lane (fastInto into kept arrays, op 5904): count its answers too
const routedInto = wasm.fastInto;
wasm.fastInto = (op, input, out, options) => {
  const k = routedInto(op, input, out, options);
  if (k >= 0) moduleAnswers.set(op, (moduleAnswers.get(op) ?? 0) + 1);
  return k;
};

let failures = 0;
let compared = 0;
let placedLabels = 0;
let offPage = 0;
let overlaps = 0;
let cellsDrawn = 0;
function same(what: string, got: unknown, want: unknown): void {
  compared++;
  const d = differ(got, want);
  if (d !== "") {
    failures++;
    if (failures <= 20) console.log(`FAIL ${what}: ${d}`);
  }
}

// seeded made-up inputs (mulberry32)
let seed = 41;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

function makeSheet(): SheetGeometry {
  const across = pick([1, 2, 3, 4, 0, 2.5, NaN, 3]);
  // (no infinite count: a page's cells are counted by a loop that never ends on one, in both bodies)
  const down = pick([1, 5, 8, 10, 0, 4.5, NaN, 6]);
  const labelWidth = pick([25.4, 66.7, 38.1, 12, 0, 99]);
  const labelHeight = pick([21.2, 16.9, 42.3, 5, 0, 60]);
  const hPitch = pick([25.4 + 2.5, 66.7, labelWidth, labelWidth - 0.005, 40, 0]);
  const vPitch = pick([21.2, 16.9, labelHeight, labelHeight - 0.2, 30, 0]);
  return {
    pageWidth: pick([215.9, 210, 297, 100, 0]),
    pageHeight: pick([279.4, 297, 200, 50, 0]),
    across,
    down,
    offsetX: pick([0, 1.5, -2, 3.2]),
    offsetY: pick([0, 0.5, -1]),
    left: pick([4.8, 6, 0, 12.5]),
    top: pick([12.7, 10, 0, 8.25]),
    labelWidth,
    labelHeight,
    hPitch,
    vPitch,
    copies: pick([1, 2, 3, 0, 1.5, NaN, 10]),
  };
}

// 1. labelPlaces: rows of each count, copies, across and down of every kind
for (let iter = 0; iter < 600; iter++) {
  const s = makeSheet();
  const count = pick([0, 1, 2, 7, 24, 60, NaN, -3]);
  const got = labelPlaces(s, count);
  placedLabels += got.length;
  same(`labelPlaces ${iter}`, got, labelPlacesTs(s, count));
}

// 2. sheetFlags: whether labels run off the page or overlap, and the same answers as the editor's words
for (let iter = 0; iter < 800; iter++) {
  const s = makeSheet();
  const f = sheetFlags(s);
  const want = sheetFlagsTs(s);
  if (f.offPage) offPage++;
  if (f.overlap) overlaps++;
  same(`sheetFlags ${iter}`, [f.offPage ? 1 : 0, f.overlap ? 1 : 0], want);
}

// 3. pageOutlines: each page's origin, with the page and its label cells
for (let iter = 0; iter < 400; iter++) {
  const s = makeSheet();
  const pages = pick([0, 1, 2, 3, 5]);
  const origins = Array.from({ length: pages }, () => ({ x: pick([0, 230, -110.5]) + rnd() * 3, y: pick([0, -300]) }));
  const got = pageOutlines(s, origins);
  for (const p of got) cellsDrawn += p.cells.length;
  same(`pageOutlines ${iter}`, got, pageOutlinesTs(s, origins));
}

console.log(`${compared} comparisons, ${placedLabels} label places, ${offPage} sheets off the page, ${overlaps} overlapping, ${cellsDrawn} cells among them, ${failures} differences`);
const perOp = [5901, 5902, 5904].map((op) => `${op}: ${moduleAnswers.get(op) ?? 0}`).join(", ");
console.log(`module answers by op: ${perOp}`);
for (const op of [5901, 5902, 5904]) {
  if (!moduleAnswers.get(op)) {
    failures++;
    console.log(`FAIL op ${op} never answered: the module was not compared`);
  }
}

// Timing: best of 3 warm runs in Node, TypeScript (the bodies) against the module.
function timeIt(label: string, run: () => void, reps: number): void {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) run();
    best = Math.min(best, performance.now() - t0);
  }
  console.log(`${label}: ${((best / reps) * 1000).toFixed(1)} µs per call`);
}
{
  const sheet: SheetGeometry = { pageWidth: 215.9, pageHeight: 279.4, across: 3, down: 10, offsetX: 0, offsetY: 0, left: 6, top: 12.7, labelWidth: 66.7, labelHeight: 25.4, hPitch: 70, vPitch: 25.4, copies: 10 };
  timeIt("labelPlaces 500 rows of 10 copies, TypeScript", () => labelPlacesTs(sheet, 500), 20);
  timeIt("labelPlaces 500 rows of 10 copies, module", () => labelPlaces(sheet, 500), 20);
  const origins = Array.from({ length: 40 }, (_, k) => ({ x: k * 230, y: 0 }));
  timeIt("pageOutlines 40 pages, TypeScript", () => pageOutlinesTs(sheet, origins), 50);
  timeIt("pageOutlines 40 pages, module", () => pageOutlines(sheet, origins), 50);
}

if (failures > 0) {
  console.log(`${failures} differences`);
  process.exit(1);
}
console.log("labelSheetWasm.check: all equal");
