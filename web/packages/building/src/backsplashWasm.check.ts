// Checks building.wasm (the Rust in ../rust, module 20: fixture.rs, op 2002 backsplashLine) against fixtureShapes.ts's
// TypeScript body (backsplashLineTs): the same flat line to the bit, or the same message, on seeded made-up countertops:
// star-shaped outlines of 3 to 10 corners in both windings, rectangles, edges counts from 0 past the last corner (some
// fractional, some infinite), backsplash depths from 0 to 1.5 m. A field that is not a number is handed over. Then checks the
// routed export and times the TypeScript against the module for a typical countertop. Run from web/:
//   npx tsx packages/building/src/backsplashWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { backsplashLine, backsplashLineTs } from "./fixtureShapes.ts";

let failures = 0;
let valid = 0;
let lines = 0;
let messages = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../building.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `building.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

const HANDED: symbol = Symbol("handed");
/** A strict call's answer, or HANDED when the module hands its input to the TypeScript. */
function strictOr(op: number, input: unknown[]): unknown {
  try {
    return wasm.strict(op, input);
  } catch (err) {
    if (err instanceof HandedToTypeScript) return HANDED;
    throw err;
  }
}

/** The TypeScript's answer, or undefined when it throws. */
function tsOr<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}

const rand = prng(0xf1c5);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;

/** The outline as the module takes it: a Float64Array of x, y pairs. */
const flatOf = (ps: readonly Pt[]): Float64Array => Float64Array.from(ps.flatMap((q) => [q.x, q.y]));

function starOutline(): Pt[] {
  const n = 3 + Math.floor(rand() * 8);
  const angles = Array.from({ length: n }, () => rand() * 2 * Math.PI).sort((a, b) => a - b);
  const pts = angles.map((a) => {
    const r = between(200, 2000);
    return { x: r * Math.cos(a), y: r * Math.sin(a) };
  });
  return rand() < 0.5 ? pts.reverse() : pts;
}

function rectOutline(): Pt[] {
  const w = between(300, 3000);
  const d = between(300, 1200);
  const ox = between(-500, 500);
  const oy = between(-500, 500);
  const pts = [
    { x: ox, y: oy },
    { x: ox + w, y: oy },
    { x: ox + w, y: oy + d },
    { x: ox, y: oy + d },
  ];
  return rand() < 0.5 ? pts.reverse() : pts;
}

function checkOne(outline: Pt[], edges: number, thickness: number, isValid: boolean): void {
  const tsOut = tsOr(() => backsplashLineTs(outline, edges, thickness));
  const raw = strictOr(2002, [flatOf(outline), edges, thickness]);
  const routed = tsOr(() => backsplashLine(outline, edges, thickness));
  if (raw === HANDED) {
    handed++;
    check(same(routed, tsOut), `backsplash: handed input gives the TypeScript's answer`);
    return;
  }
  if (isValid) valid++;
  check(tsOut !== undefined, `backsplash: the TypeScript answers`);
  if (tsOut === undefined) return;
  if (typeof tsOut === "string") {
    messages++;
    check(raw === tsOut, `backsplash: the module gives the message "${tsOut}"`);
  } else {
    lines++;
    check(same(Array.from(raw as ArrayLike<number>), tsOut.flatMap((q) => [q.x, q.y])), `backsplash: module agrees with backsplashLineTs`);
  }
  check(same(routed, tsOut), `backsplash: routed backsplashLine agrees with backsplashLineTs`);
}

const edgeChoices = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 2.5, 3.9, -1, Infinity];
const depths = [0, 15, 40, 80, 150, 300, 600, 1500, -20];
for (let i = 0; i < 2600; i++) {
  const outline = rand() < 0.6 ? starOutline() : rectOutline();
  // the edges count runs to the corners and past them, so most cases are in range
  const edges = rand() < 0.85 ? pick(edgeChoices.slice(0, 11)) : pick(edgeChoices);
  checkOne(outline, edges, pick(depths), true);
}
// the whole way round: every edge has a backsplash, and a deeper one than the countertop
for (let i = 0; i < 300; i++) {
  const outline = rand() < 0.5 ? starOutline() : rectOutline();
  checkOne(outline, outline.length, pick([40, 150, 400, 2000]), true);
}
// handed: a field that is not a number goes to the TypeScript, which gives its answer
for (let i = 0; i < 30; i++) {
  const outline = rectOutline();
  checkOne(outline, "2" as unknown as number, 40, false);
  checkOne(outline, 2, "40" as unknown as number, false);
}

// a typical countertop: routed equals TypeScript, and timings
const typical: Pt[] = [
  { x: 0, y: 0 },
  { x: 3000, y: 0 },
  { x: 3000, y: 900 },
  { x: 0, y: 900 },
];
check(same(backsplashLine(typical, 2, 40), backsplashLineTs(typical, 2, 40)), "typical countertop: routed equals TypeScript");

function time(label: string, f: () => unknown, n: number): void {
  for (let i = 0; i < 200; i++) f();
  let best = Infinity;
  for (let rep = 0; rep < 3; rep++) {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) f();
    best = Math.min(best, (performance.now() - t0) / n);
  }
  console.log(`time ${label}: ${(best * 1000).toFixed(1)} us`);
}
time("backsplash, 4 corners, two edges, TypeScript", () => backsplashLineTs(typical, 2, 40), 3000);
time("backsplash, 4 corners, two edges, module (routed)", () => backsplashLine(typical, 2, 40), 3000);

console.log(`backsplash: ${valid} valid compared (${lines} lines, ${messages} messages), ${handed} handed, ${failures} failures`);
console.log(failures === 0 ? `backsplash line: all ${valid} valid and ${handed} handed inputs agree with the TypeScript` : `backsplash line: ${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
