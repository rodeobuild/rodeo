// Checks site.wasm's Parking Spaces plan (the Rust in ../rust/src/parking_spaces.rs, module 12, op 1203) against the
// TypeScript it replaces (parkingShapes.ts's parkingSpacesTs), the same values to the bit: every style, aisle side, aisle
// fill and flag, with the count and the accessible count empty, one, many, zero, negative, fractional, Infinity and NaN,
// the widths and lengths zero, negative and tiny, the angles zero, acute, right and over a right angle, and the bounds
// (too many spaces, an aisle of stripes too long to draw). Each case must be answered by the module (wasm.strict does
// not hand it back) and must match the TypeScript, messages included; the routed parkingSpaces() matches the TypeScript
// too. Then times the TypeScript against the module on typical objects. Run from web/:
//   npx tsx packages/site/src/parkingSpacesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { polylinesOf } from "./curbShapes.ts";
import { parkingSpaces, parkingSpacesArgs, parkingSpacesTs, type AisleFill, type AisleSide, type ParkingSpaces, type SpaceStyle } from "./parkingShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../site.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `site.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Made-up sizes: mostly ordinary, sometimes zero, negative, tiny or large. */
function size(r: () => number, lo: number, hi: number): number {
  const pick = r();
  if (pick < 0.05) return 0;
  if (pick < 0.1) return -(lo + r() * hi);
  if (pick < 0.13) return 1e-9 + r() * 1e-7;
  if (pick < 0.16) return 1e4 * (1 + r());
  return lo + r() * (hi - lo);
}

const STYLES: SpaceStyle[] = ["single", "double", "parallel"];
const SIDES: AisleSide[] = ["left", "right", "both"];
const FILLS: AisleFill[] = ["none", "solid", "stripes"];
const COUNTS = [0, 1, 2, 3, 5, 7, 0.5, 2.5, -1, -0.5, Infinity, NaN, 1e9];
const ANGLES = [0, 1e-12, 30, 45, 60, 89.9, 90, 90.0000001, 120, -10];

function randomSpaces(r: () => number): ParkingSpaces {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const count = r() < 0.85 ? Math.floor(r() * 8) : pick(COUNTS);
  const accessible = r() < 0.7 ? Math.floor(r() * 3) : pick(COUNTS);
  return {
    style: pick(STYLES),
    count: count!,
    width: size(r, 1500, 3000),
    length: size(r, 2000, 6000),
    angle: r() < 0.7 ? pick([30, 45, 60, 90]) : pick(ANGLES),
    angledHeader: r() < 0.5,
    accessible,
    accessibleWidth: size(r, 2500, 4000),
    accessibleAtEnd: r() < 0.5,
    accessibleSymbol: r() < 0.5,
    aisles: r() < 0.5,
    aisleWidth: r() < 0.03 ? 1e12 : size(r, 1000, 2000),
    aisleSide: pick(SIDES),
    aisleFill: pick(FILLS),
    header: r() < 0.7,
    startStripe: r() < 0.5,
    endStripe: r() < 0.5,
    numbering: r() < 0.6,
    startAt: r() < 0.5 ? 1 : 3.7,
    bumpers: r() < 0.5,
  };
}

const base: ParkingSpaces = {
  style: "single",
  count: 3,
  width: 2500,
  length: 5000,
  angle: 90,
  angledHeader: false,
  accessible: 1,
  accessibleWidth: 3600,
  accessibleAtEnd: false,
  accessibleSymbol: true,
  aisles: true,
  aisleWidth: 1500,
  aisleSide: "right",
  aisleFill: "stripes",
  header: true,
  startStripe: true,
  endStripe: true,
  numbering: true,
  startAt: 1,
  bumpers: true,
};

function runSpaces(p: ParkingSpaces, what: string): void {
  cases++;
  const ts = parkingSpacesTs(p);
  check(same(parkingSpaces(p), ts), `${what}: parkingSpaces() matches parkingSpacesTs`);
  let raw: unknown;
  try {
    raw = wasm.strict(1203, parkingSpacesArgs(p));
  } catch {
    handed++;
    return;
  }
  const v = raw as [number, unknown, unknown, unknown, unknown, unknown, ArrayLike<number>, number];
  if (typeof ts === "string") {
    check(v[0] === 1 && v[1] === ts, `${what}: the message`);
    return;
  }
  check(v[0] === 0, `${what}: the module draws it`);
  const lists = [ts.stripes, ts.aisles, ts.hatch, ts.bumpers, ts.symbols];
  for (let k = 0; k < lists.length; k++) {
    const l = v[k + 1] as [ArrayLike<number>, ArrayLike<number>];
    check(same(polylinesOf(l[0], l[1]), lists[k]), `${what}: module matches TypeScript list ${k}`);
  }
  const flat = v[6];
  check(flat.length === 2 * ts.numbers.length, `${what}: the module's number count`);
  for (let i = 0; i < ts.numbers.length; i++) {
    const n = ts.numbers[i]!;
    check(flat[2 * i] === n.at.x && flat[2 * i + 1] === n.at.y, `${what}: number ${i} place`);
  }
  check(v[7] === ts.stalls, `${what}: stall count`);
  nonEmpty++;
}

// every combination of the enums and the flags, on a single row and a double bay, with two accessible spaces
for (const style of STYLES)
  for (const side of SIDES)
    for (const fill of FILLS)
      for (const angledHeader of [false, true])
        for (const accessibleSymbol of [false, true])
          for (const numbering of [false, true])
            runSpaces(
              { ...base, style, aisleSide: side, aisleFill: fill, angledHeader, accessibleSymbol, numbering, accessible: 2, count: 3, angle: 60 },
              `grid ${style}/${side}/${fill}/${angledHeader}/${accessibleSymbol}/${numbering}`,
            );

// the kinds of count, width, length and angle, one at a time, and the bounds
const EDGE: Partial<ParkingSpaces>[] = [
  { count: 0, accessible: 0 },
  { count: 1, accessible: 0 },
  { count: 0, accessible: 1 },
  { count: 0.5, accessible: 0.5 },
  { count: 0.3, accessible: 0.3 },
  { count: 2.5 },
  { count: -1 },
  { count: NaN },
  { count: Infinity },
  { count: 1e9 },
  { count: 2000, accessible: 0, aisles: false, style: "single" },
  { count: 2001, accessible: 0, aisles: false, style: "single" },
  { count: 1000, accessible: 0, aisles: false, style: "double" },
  { count: 1001, accessible: 0, aisles: false, style: "double" },
  { count: 1, accessible: Infinity },
  { width: 0 },
  { width: -3 },
  { width: 1e-300 },
  { length: 0 },
  { length: 1e-12 },
  { angle: 0 },
  { angle: 90.5 },
  { angle: 1e-300, style: "single" },
  { accessibleWidth: 0 },
  { aisleWidth: 0 },
  { aisleWidth: 1e12, aisleFill: "stripes" },
  { aisleWidth: 1e12, aisleFill: "solid" },
  { aisleWidth: 1e-3, aisleFill: "stripes", accessible: 3 },
  { accessible: 0, aisles: true, aisleFill: "stripes" },
  { style: "parallel", angle: 0 },
  { style: "parallel", angledHeader: true, accessible: 0 },
  { style: "double", angledHeader: true, count: 4 },
  { header: false, startStripe: false, endStripe: false },
];
for (const [i, e] of EDGE.entries()) runSpaces({ ...base, ...e }, `edge ${i}`);

// made-up random objects
for (let seed = 1; seed <= 3000; seed++) {
  const r = prng(seed * 9301);
  runSpaces(randomSpaces(r), `random seed ${seed}`);
}

console.log(`parking spaces module cases: ${cases}, non-empty: ${nonEmpty}, handed back: ${handed}`);
check(handed === 0, "no case handed back to TypeScript");

// timing: typical objects (a double bay of five 2.5 m by 5 m spaces, one accessible with an aisle and symbol, numbered; and a single row of ten)
const bay: ParkingSpaces = { ...base, style: "double", count: 5, accessible: 1, angle: 60, angledHeader: true };
const row: ParkingSpaces = { ...base, style: "single", count: 10, accessible: 0, aisles: false, angle: 90 };
function time(run: () => unknown): number {
  for (let i = 0; i < 50; i++) run();
  const reps = 2000;
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) run();
  return (performance.now() - t0) / reps;
}
const bTs = time(() => parkingSpacesTs(bay));
const bMod = time(() => parkingSpaces(bay));
console.log(`timing parkingSpaces (ms per call, double bay of six at 60 degrees, numbered, aisle stripes): TypeScript ${bTs.toFixed(4)}, module ${bMod.toFixed(4)}`);
const rTs = time(() => parkingSpacesTs(row));
const rMod = time(() => parkingSpaces(row));
console.log(`timing parkingSpaces (ms per call, single row of ten at 90 degrees, numbered): TypeScript ${rTs.toFixed(4)}, module ${rMod.toFixed(4)}`);

if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("parkingSpaces wasm ok");
