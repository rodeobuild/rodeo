// Checks stage.wasm (the Rust in ../rust/src/shop_cutlist.rs, module 52, ops 5201 to 5204) against shopCutlist.ts's
// TypeScript bodies (cutStockTs, nestSheetsTs, costOfTs, cutListOfTs), on seeded made-up cut lists: none, one piece,
// pieces longer than the stock, kerfs of 0, 3, 0.5 and -3, many equal lengths (ties), huge counts, sheets that don't
// fit, stock lengths that are odd (zero, negative, duplicated, Infinity), and NaN and Infinity (quantities that are
// not finite are left out by both). Compares the routed exports with the TypeScript bodies, the same to the bit (every
// number, the objects' keys in order), and with main's cutlist.ts (shopCutlistMain.ref.ts, frozen) wherever main
// finishes. Counts the module's answers and its hand-offs (through wasm.call). Then times the TypeScript against
// the module for a large list.
// Run from web/:
//   npx tsx packages/stage/src/shopCutlistWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  costOf,
  costOfTs,
  cutListOf,
  cutListOfTs,
  cutStock,
  cutStockTs,
  nestSheets,
  nestSheetsTs,
  type CostLine,
  type CutPiece,
  type NestRect,
  type SheetJob,
} from "./shopCutlist.ts";
import {
  costOf as costOfMain,
  cutStock as cutStockMain,
  nestSheets as nestSheetsMain,
  type CutPiece as MainPiece,
  type NestRect as MainRect,
} from "./shopCutlistMain.ref.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const moduleCalls = new Map<number, number>();
let handed = 0;
const realCall = wasm.call.bind(wasm);
(wasm as unknown as { call: unknown }).call = (op: number, args: unknown[]) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  const out = realCall(op, args as never);
  if (out === NO_WASM) handed++;
  return out;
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

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const MATERIALS = ["1x3 (19 x 64 mm)", "2x4 (38 x 89 mm)", "x", "lauan 3 mm"];
const STOCK_SETS: number[][] = [[2438], [2438, 3048, 3658, 4877], [1000], [600, 900, 1200, 2400], [], [0, -5, 2438, 2438, 3048.4, NaN]];
const KERFS = [0, 3, 0.5, -3, 1.5];

/** Seeded made-up pieces: lengths 1 to 5,000 (some odd), counts 0 to 6 (some fractional, some NaN). */
function piecesOf(rnd: () => number, n: number, odd: boolean): CutPiece[] {
  const out: CutPiece[] = [];
  for (let k = 0; k < n; k++) {
    const material = MATERIALS[Math.floor(rnd() * MATERIALS.length)];
    let lengthMm = 1 + Math.floor(rnd() * 5000);
    let qty = Math.floor(rnd() * 7);
    if (odd && rnd() < 0.1) lengthMm = [0, -4, NaN, Infinity][Math.floor(rnd() * 4)];
    if (odd && rnd() < 0.1) qty = [2.5, NaN, Infinity, -1][Math.floor(rnd() * 4)];
    out.push({ mark: `P${k}`, material, lengthMm, qty });
  }
  return out;
}

function rectsOf(rnd: () => number, n: number, odd: boolean): NestRect[] {
  const out: NestRect[] = [];
  for (let k = 0; k < n; k++) {
    let widthMm = 20 + Math.floor(rnd() * 2600);
    let heightMm = 20 + Math.floor(rnd() * 2600);
    if (odd && rnd() < 0.1) widthMm = [NaN, Infinity, 0][Math.floor(rnd() * 3)];
    out.push({ mark: `R${k}`, widthMm, heightMm });
  }
  return out;
}

const SHEETS: [number, number][] = [
  [1219, 2438],
  [2438, 2438],
  [600, 900],
  [1, 1],
  [3000, 1000],
];

/** Pieces whose quantities are all finite: main's cutlist.ts finishes on these, so they are checked against it too. */
const finiteQty = (pieces: readonly CutPiece[]): boolean => pieces.every((p) => Number.isFinite(p.qty));

let cutCases = 0;
let nestCases = 0;
let mainCuts = 0;
let mainNests = 0;

/** Each cut and nest case: the routed export and the TypeScript body agree, and main's answer where main finishes. */
function checkCut(pieces: CutPiece[], stocks: number[], kerf: number, what: string): void {
  cutCases++;
  const routed = cutStock(pieces, stocks, kerf);
  const ts = cutStockTs(pieces, stocks, kerf);
  check(same(routed, ts), `cutStock module against TypeScript: ${what}`);
  if (finiteQty(pieces)) {
    mainCuts++;
    const main = cutStockMain(pieces as MainPiece[], stocks, kerf);
    check(same(routed, main), `cutStock against main: ${what}`);
  }
}

function checkNest(rects: NestRect[], sheetW: number, sheetH: number, kerf: number, what: string): void {
  nestCases++;
  const routed = nestSheets(rects, sheetW, sheetH, kerf);
  const ts = nestSheetsTs(rects, sheetW, sheetH, kerf);
  check(same(routed, ts), `nestSheets module against TypeScript: ${what}`);
  mainNests++;
  const main = nestSheetsMain(rects as MainRect[], sheetW, sheetH, kerf);
  check(same(routed, main), `nestSheets against main: ${what}`);
}

// Hand cases first: the ones the brief lists.
checkCut([], [2438], 3, "no pieces");
checkCut([{ mark: "A", material: "x", lengthMm: 1000, qty: 1 }], [2438], 3, "one piece");
checkCut([{ mark: "L", material: "x", lengthMm: 5000, qty: 1 }], [2438, 3048], 3, "longer than the stock");
checkCut([{ mark: "L", material: "x", lengthMm: 5000, qty: 2 }], [], 3, "no stock at all");
for (const kerf of KERFS) checkCut([{ mark: "K", material: "x", lengthMm: 1219, qty: 4 }], [2438, 4877], kerf, `kerf ${kerf}`);
checkCut([{ mark: "T", material: "x", lengthMm: 600, qty: 200 }], [2438], 3, "200 equal pieces (ties)");
checkCut([{ mark: "H", material: "x", lengthMm: 100, qty: 5000 }], [2438], 3, "5,000 of one length");
checkCut([{ mark: "N", material: "x", lengthMm: NaN, qty: 2 }, { mark: "I", material: "x", lengthMm: Infinity, qty: 2 }], [2438], 3, "lengths NaN and Infinity");
checkCut([{ mark: "Q", material: "x", lengthMm: 500, qty: NaN }, { mark: "R", material: "x", lengthMm: 500, qty: Infinity }, { mark: "S", material: "x", lengthMm: 500, qty: 2 }], [2438], NaN, "quantities NaN and Infinity, kerf NaN");
checkNest([{ mark: "A", widthMm: 1219, heightMm: 1219 }], 1219, 2438, 0, "one rectangle");
checkNest([], 1219, 2438, 3, "no rectangles");
for (const [w, h] of SHEETS) checkNest(rectsOf(prng(w + h), 60, false), w, h, 3, `${w} x ${h} sheet`);

// Seeded cases.
for (let seed = 1; seed <= 240; seed++) {
  const rnd = prng(seed * 7919);
  const pieces = piecesOf(rnd, 1 + Math.floor(rnd() * 40), seed % 3 === 0);
  const stocks = STOCK_SETS[seed % STOCK_SETS.length];
  checkCut(pieces, stocks, KERFS[seed % KERFS.length], `seed ${seed}`);
  const rects = rectsOf(rnd, Math.floor(rnd() * 30), seed % 4 === 0);
  const [sw, sh] = SHEETS[seed % SHEETS.length];
  checkNest(rects, sw, sh, KERFS[seed % KERFS.length], `seed ${seed}`);
}

// costOf, and the whole cut list in one call.
const lines: CostLine[] = [{ count: 3, unit: 12 }, { count: 2, unit: 40 }];
check(costOf(lines) === 116 && costOf(lines) === costOfTs(lines), "costOf 116 as the module and TypeScript both give");
check(same(costOf([]), costOfTs([])) && same(costOf([]), costOfMain([])), "costOf of nothing");
for (let seed = 1; seed <= 60; seed++) {
  const rnd = prng(seed * 104729);
  const costs: CostLine[] = Array.from({ length: seed % 6 }, () => ({ count: Math.floor(rnd() * 9), unit: rnd() * 100 }));
  check(same(costOf(costs), costOfTs(costs)), `costOf module against TypeScript, seed ${seed}`);
  check(same(costOf(costs), costOfMain(costs)), `costOf against main, seed ${seed}`);
  const pieces = piecesOf(rnd, 1 + (seed % 25), false);
  const sheet: SheetJob | null = seed % 2 === 0 ? { rects: rectsOf(rnd, 12, false), widthMm: 1219, heightMm: 2438 } : null;
  const routed = cutListOf(pieces, [2438, 3048], 3, sheet, costs);
  const ts = cutListOfTs(pieces, [2438, 3048], 3, sheet, costs);
  check(same(routed, ts), `cutListOf module against TypeScript, seed ${seed}`);
  check(same(routed.cut, cutStockMain(pieces as MainPiece[], [2438, 3048], 3)), `cutListOf's cut against main, seed ${seed}`);
  check(routed.nest === null ? sheet === null : same(routed.nest, nestSheetsMain(sheet!.rects as MainRect[], sheet!.widthMm, sheet!.heightMm, 3)), `cutListOf's nest against main, seed ${seed}`);
}

// Timing: a large cut list, the TypeScript body against the module (best of 3, warm).
function timeBest(f: () => unknown): number {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    f();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}
const big = piecesOf(prng(99), 3000, false).map((p, k) => ({ ...p, qty: 1 + (k % 4) }));
const bigRects = rectsOf(prng(77), 2000, false);
const tsCut = timeBest(() => cutStockTs(big, [2438, 3048, 3658], 3));
const modCut = timeBest(() => cutStock(big, [2438, 3048, 3658], 3));
const tsNest = timeBest(() => nestSheetsTs(bigRects, 1219, 2438, 3));
const modNest = timeBest(() => nestSheets(bigRects, 1219, 2438, 3));
check(same(cutStock(big, [2438, 3048, 3658], 3), cutStockTs(big, [2438, 3048, 3658], 3)), "large cut list agrees");
check(same(nestSheets(bigRects, 1219, 2438, 3), nestSheetsTs(bigRects, 1219, 2438, 3)), "large nest agrees");
console.log(`timing (best of 3, ms): cutStock 3,000 pieces TypeScript ${tsCut.toFixed(2)} module ${modCut.toFixed(2)}; nestSheets 2,000 rectangles TypeScript ${tsNest.toFixed(2)} module ${modNest.toFixed(2)}`);

console.log(`cutCases ${cutCases} (main ${mainCuts}), nestCases ${nestCases} (main ${mainNests}), module calls ${[...moduleCalls].map(([op, n]) => `${op}:${n}`).join(" ")}, handed to TypeScript ${handed}`);
check(moduleCalls.get(5201) !== undefined && moduleCalls.get(5202) !== undefined, "the module answered cutStock and nestSheets");
if (failures > 0) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("shopCutlistWasm.check: all checks passed");
