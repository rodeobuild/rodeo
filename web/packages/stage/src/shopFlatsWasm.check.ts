// Checks stage.wasm (the Rust in ../rust/src/shop_flats.rs, module 52, ops 5205 to 5209) against shopFlats.ts's
// TypeScript bodies (flatPartsTs, platformPartsTs, legPositionsTs, joistCountTs, sheetPiecesTs), on seeded made-up
// flats and platforms: Hollywood and Broadway, widths on both sides of 1219 (the centre stile), stock of each size,
// skins in one sheet and several, platforms with legs at the corners and on a grid, stands over and under 600 mm, and
// odd sizes (zero, negative, NaN, Infinity). Compares the routed exports with the TypeScript bodies, the same to the bit
// (every number, the parts' keys in order), and with main's flats.ts (shopFlatsMain.ref.ts, frozen) wherever main
// finishes. Counts the module's answers and its hand-offs (through wasm.call). Then times the TypeScript against the
// module for a large set of platforms.
// Run from web/:
//   npx tsx packages/stage/src/shopFlatsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  flatParts,
  flatPartsTs,
  joistCount,
  joistCountTs,
  legPositions,
  legPositionsTs,
  platformParts,
  platformPartsTs,
  sheetPieces,
  sheetPiecesTs,
  STOCK,
  type FlatSpec,
  type PlatformSpec,
  type Stock,
} from "./shopFlats.ts";
import {
  flatParts as flatPartsMain,
  joistCount as joistCountMain,
  legPositions as legPositionsMain,
  platformParts as platformPartsMain,
  sheetPieces as sheetPiecesMain,
  STOCK as STOCK_MAIN,
  type FlatSpec as MainFlat,
  type PlatformSpec as MainPlatform,
} from "./shopFlatsMain.ref.ts";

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

const STOCKS: Stock[] = [STOCK["1x3"], STOCK["1x4"], STOCK["2x4"], STOCK["4x4"]];
const ODD = [0, -40, NaN, Infinity];

/** A seeded flat: widths 150 to 2,600 (both sides of the centre stile), heights 300 to 3,000. */
function flatOf(rnd: () => number, odd: boolean): FlatSpec {
  let widthMm = 150 + Math.floor(rnd() * 2450);
  let heightMm = 300 + Math.floor(rnd() * 2700);
  if (odd && rnd() < 0.2) widthMm = ODD[Math.floor(rnd() * ODD.length)];
  if (odd && rnd() < 0.2) heightMm = ODD[Math.floor(rnd() * ODD.length)];
  const stock = STOCKS[Math.floor(rnd() * STOCKS.length)];
  const style = rnd() < 0.5 ? "hollywood" : "broadway";
  const skin = rnd() < 0.7 ? "lauan" : "none";
  const skinThickMm = rnd() < 0.5 ? 3 : 6;
  const toggleMaxMm = rnd() < 0.3 ? 800 : undefined;
  return { name: "F", widthMm, heightMm, style, stock, skin, skinThickMm, toggleMaxMm };
}

/** A seeded platform: widths 300 to 3,000, depths 300 to 4,500, stands 100 to 1,100. */
function platformOf(rnd: () => number, odd: boolean): PlatformSpec {
  let widthMm = 300 + Math.floor(rnd() * 2700);
  let depthMm = 300 + Math.floor(rnd() * 4200);
  if (odd && rnd() < 0.2) depthMm = ODD[Math.floor(rnd() * ODD.length)];
  const standMm = 100 + Math.floor(rnd() * 1000);
  const joistMaxMm = rnd() < 0.3 ? 300 : undefined;
  const lidThickMm = rnd() < 0.3 ? 12 : undefined;
  const frameStock = STOCKS[Math.floor(rnd() * STOCKS.length)];
  const legStock = STOCKS[Math.floor(rnd() * STOCKS.length)];
  const legsPer = rnd() < 0.5 ? "corners" : "grid";
  if (odd && rnd() < 0.1) widthMm = NaN;
  return { name: "P", widthMm, depthMm, standMm, joistMaxMm, lidThickMm, frameStock, legStock, legsPer };
}

/** Main's answer is only meaningful where main finishes: finite sizes, and a joist spacing above zero. */
const mainFinishes = (s: FlatSpec | PlatformSpec): boolean =>
  !("style" in s) ? Number.isFinite(s.depthMm) && (s.joistMaxMm ?? 406) > 0 : true;

let flatCases = 0;
let platformCases = 0;
let mainFlat = 0;
let mainPlatform = 0;

function checkFlat(spec: FlatSpec, what: string): void {
  flatCases++;
  const routed = flatParts(spec);
  const ts = flatPartsTs(spec);
  check(same(routed, ts), `flatParts module against TypeScript: ${what}`);
  if (Number.isFinite(spec.widthMm) && Number.isFinite(spec.heightMm)) {
    mainFlat++;
    check(same(routed, flatPartsMain(spec as MainFlat)), `flatParts against main: ${what}`);
  }
}

function checkPlatform(spec: PlatformSpec, what: string): void {
  platformCases++;
  const routed = platformParts(spec);
  const ts = platformPartsTs(spec);
  check(same(routed, ts), `platformParts module against TypeScript: ${what}`);
  if (mainFinishes(spec) && Number.isFinite(spec.widthMm)) {
    mainPlatform++;
    check(same(routed, platformPartsMain(spec as MainPlatform)), `platformParts against main: ${what}`);
  }
}

// Hand cases: a flat and a platform the brief's sizes name, and the helpers on their own.
checkFlat({ name: "Holly", widthMm: 1500, heightMm: 2438, style: "hollywood", stock: STOCK["1x3"], skin: "lauan", skinThickMm: 3 }, "a 1500 Hollywood on 1x3, lauan");
checkFlat({ name: "Broad", widthMm: 600, heightMm: 1200, style: "broadway", stock: STOCK["2x4"], skin: "none", skinThickMm: 3 }, "a Broadway with no skin");
checkFlat({ name: "Empty", widthMm: 0, heightMm: 0, style: "hollywood", stock: STOCK["1x3"], skin: "lauan", skinThickMm: 3 }, "zero size");
checkPlatform({ name: "Deck", widthMm: 2438, depthMm: 3000, standMm: 760, frameStock: STOCK["2x4"], legStock: STOCK["4x4"], legsPer: "grid" }, "a 2438 by 3000 deck, grid legs, guard rail height");
checkPlatform({ name: "Low", widthMm: 1200, depthMm: 1200, standMm: 100, frameStock: STOCK["2x4"], legStock: STOCK["2x4"], legsPer: "corners" }, "a stand too low for legs");
checkPlatform({ name: "Tall", widthMm: 1200, depthMm: 4000, standMm: 900, frameStock: STOCK["2x4"], legStock: STOCK["2x4"], legsPer: "corners" }, "a tall deck, braces");
checkPlatform({ name: "Zero", widthMm: 1200, depthMm: 0, standMm: 900, frameStock: STOCK["2x4"], legStock: STOCK["2x4"], legsPer: "grid" }, "zero depth");
checkPlatform({ name: "Inf", widthMm: 1200, depthMm: Infinity, standMm: 900, frameStock: STOCK["2x4"], legStock: STOCK["2x4"], legsPer: "grid" }, "infinite depth");
for (const [d, j] of [[3000, 7], [1219, 3], [2438, 0], [0, 0], [NaN, 2], [3000, NaN], [3000, Infinity]] as const) {
  check(same(legPositions("grid", d, j), legPositionsTs("grid", d, j)), `legPositions grid ${d} ${j}, module against TypeScript`);
  check(same(legPositions("corners", d, j), legPositionsTs("corners", d, j)), `legPositions corners ${d} ${j}, module against TypeScript`);
  if (Number.isFinite(d) && Number.isFinite(j)) {
    check(same(legPositions("grid", d, j), legPositionsMain("grid", d, j)), `legPositions grid ${d} ${j}, against main`);
    check(same(legPositions("corners", d, j), legPositionsMain("corners", d, j)), `legPositions corners ${d} ${j}, against main`);
  }
}
check(same(legPositions("corners", 3000, 7), [0, 1500, 3000]), "legPositions: corners at 3000 with 7 joists are at the ends and the middle");
for (const [d, m] of [[3000, 406], [1219, 406], [0, 406], [NaN, 406], [1000, 0], [1000, Infinity], [-5, 406]] as const) {
  check(same(joistCount(d, m), joistCountTs(d, m)), `joistCount ${d} ${m}, module against TypeScript`);
  if (Number.isFinite(d) && m > 0) check(same(joistCount(d, m), joistCountMain(d, m)), `joistCount ${d} ${m}, against main`);
}
for (const [w, h] of [[1219, 2438], [2438, 1219], [2438, 2438], [1219, 3000], [3000, 3000], [0, 500], [NaN, 500], [Infinity, 500], [500, -4]] as const) {
  check(same(sheetPieces(w, h), sheetPiecesTs(w, h)), `sheetPieces ${w} ${h}, module against TypeScript`);
  if (Number.isFinite(w) && Number.isFinite(h)) check(same(sheetPieces(w, h), sheetPiecesMain(w, h)), `sheetPieces ${w} ${h}, against main`);
}
check(sheetPieces(1219, 2438).length === 1 && sheetPieces(2438, 1219).length === 1, "a sheet fits either way round");
check(STOCK_MAIN["1x3"].faceMm === STOCK["1x3"].faceMm, "STOCK matches main");

// Seeded cases.
for (let seed = 1; seed <= 400; seed++) {
  const rnd = prng(seed * 6151);
  checkFlat(flatOf(rnd, seed % 5 === 0), `seed ${seed}`);
  checkPlatform(platformOf(rnd, seed % 5 === 0), `seed ${seed}`);
}

// Timing: 2,000 platforms and 2,000 flats, the TypeScript body against the module (best of 3, warm).
function timeBest(f: () => unknown): number {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    f();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}
const rnd = prng(4242);
const plats: PlatformSpec[] = Array.from({ length: 2000 }, () => platformOf(rnd, false));
const flats: FlatSpec[] = Array.from({ length: 2000 }, () => flatOf(rnd, false));
const tsPlat = timeBest(() => plats.map(platformPartsTs));
const modPlat = timeBest(() => plats.map(platformParts));
const tsFlat = timeBest(() => flats.map(flatPartsTs));
const modFlat = timeBest(() => flats.map(flatParts));
check(same(plats.map(platformParts), plats.map(platformPartsTs)), "2,000 platforms agree");
check(same(flats.map(flatParts), flats.map(flatPartsTs)), "2,000 flats agree");
console.log(`timing (best of 3, ms): 2,000 platformParts TypeScript ${tsPlat.toFixed(2)} module ${modPlat.toFixed(2)}; 2,000 flatParts TypeScript ${tsFlat.toFixed(2)} module ${modFlat.toFixed(2)}`);

console.log(`flatCases ${flatCases} (main ${mainFlat}), platformCases ${platformCases} (main ${mainPlatform}), module calls ${[...moduleCalls].map(([op, n]) => `${op}:${n}`).join(" ")}, handed to TypeScript ${handed}`);
check((moduleCalls.get(5205) ?? 0) > 0 && (moduleCalls.get(5206) ?? 0) > 0, "the module answered flatParts and platformParts");
if (failures > 0) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("shopFlatsWasm.check: all checks passed");
