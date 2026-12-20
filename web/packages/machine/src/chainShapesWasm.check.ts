// Checks machine.wasm (the Rust in ../rust, module 4: chain_shapes.rs, ops 401 to 406) against chainShapes.ts's TypeScript
// bodies (the *Ts functions): the same values to the bit, on seeded made-up chains, sprockets, straight and round chains and
// offset links: the catalogue sizes and made-up ones, one to eight rows, one to 150 teeth, the wheel's holes, bores and
// recesses, the beyonds, the start pins and directions; tiny, huge, zero, negative and non-finite sizes. A call the module
// hands over (strict) is counted, not compared. Then times the TypeScript against the module for a typical part of each
// kind. Run from web/:
//   npx tsx packages/machine/src/chainShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wheelArgs, type Wheel } from "./gearShapes.ts";
import { wasm } from "./wasm.ts";
import {
  CHAINS,
  circularChain,
  circularChainTs,
  linearChain,
  linearChainTs,
  offsetLinkSide,
  offsetLinkSideTs,
  offsetLinkTop,
  offsetLinkTopTs,
  sprocketFront,
  sprocketFrontTs,
  sprocketSide,
  sprocketSideTs,
  standardToothWidth,
  type ChainSize,
  type Sprocket,
} from "./chainShapes.ts";
import type { HoleDrawing } from "./machineShapes.ts";

let failures = 0;
const tally = new Map<string, { cases: number; nonEmpty: number; handed: number }>();
function row(name: string) {
  let r = tally.get(name);
  if (!r) {
    r = { cases: 0, nonEmpty: 0, handed: 0 };
    tally.set(name, r);
  }
  return r;
}
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../machine.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `machine.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Whether a drawing has anything in it. */
function drawingFull(d: HoleDrawing | null): boolean {
  return d !== null && (d.outlines.length + d.lines.length + d.circles.length + d.arcs.length > 0);
}

/** Whether machine.wasm hands this call over to the TypeScript (the call is made strictly, so the hand-off throws). */
function handedOver(op: number, args: unknown[]): boolean {
  try {
    wasm.strict(op, args);
    return false;
  } catch (err) {
    if (err instanceof HandedToTypeScript) return true;
    throw err;
  }
}

/** A seeded made-up size: zero, negative, tiny, huge, a typical millimetre figure, or not a number. */
function size(r: () => number): number {
  const k = r();
  if (k < 0.03) return 0;
  if (k < 0.06) return -(r() * 40);
  if (k < 0.08) return 1e-7 * (1 + r());
  if (k < 0.1) return 1e5 * (1 + r());
  if (k < 0.11) return NaN;
  return Math.round(r() * 8000) / 100 + 0.5;
}
function nullableSize(r: () => number, pNull: number): number | null {
  return r() < pNull ? null : size(r);
}
function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}
function flag(r: () => number): boolean {
  return r() < 0.5;
}
/** A count: zero, minus one, a fraction, or a whole number up to max. */
function count(r: () => number, max: number): number {
  const k = r();
  if (k < 0.05) return 0;
  if (k < 0.08) return -1;
  if (k < 0.1) return 2.5;
  return 1 + Math.floor(r() * max);
}

/** A chain size: a catalogue one half the time, made up otherwise (the pitch, roller, width, plate and strands). */
function chainOf(r: () => number): ChainSize {
  if (r() < 0.5) return pick(r, CHAINS);
  return { id: "made", label: "made", pitch: size(r), roller: size(r), width: size(r), plate: size(r), transverse: size(r) };
}

/** A wheel's parts: each part there or absent (null), its sizes made up. */
function wheelOf(r: () => number): Wheel {
  const recess = r() < 0.4 ? null : { web: size(r), diameter: size(r) };
  const hub = r() < 0.5 ? null : { diameter: size(r), left: size(r), right: size(r) };
  const bore = r() < 0.3 ? null : { diameter: size(r), key: r() < 0.5 ? null : { width: size(r), depth: size(r) } };
  const holes = r() < 0.5 ? null : { count: count(r, 8), centreDistance: size(r), diameter: size(r) };
  return { faceWidth: size(r), recess, hub, bore, holes };
}

function sprocketOf(r: () => number): Sprocket {
  const chain = chainOf(r);
  const k = r();
  const teeth = k < 0.04 ? 0 : k < 0.06 ? -4 : k < 0.08 ? 200 : k < 0.1 ? 2.5 : 6 + Math.floor(r() * 60);
  const rows = count(r, 8);
  return { ...wheelOf(r), chain, teeth, rows, toothWidth: size(r), spacing: size(r) };
}

function chainArgs(c: ChainSize): number[] {
  return [c.pitch, c.roller, c.width, c.plate, c.transverse];
}
function sprocketArgs(s: Sprocket, beyond: number | null): unknown[] {
  return [chainArgs(s.chain), s.teeth, s.rows, s.toothWidth, s.spacing, wheelArgs(s), beyond];
}

const CASES = 900;

// 401: sprocketFront
{
  const rng = prng(401);
  const r1 = row("sprocketFront");
  for (let i = 0; i < CASES; i++) {
    const s = sprocketOf(rng);
    const beyond = nullableSize(rng, 0.4);
    r1.cases++;
    if (handedOver(401, sprocketArgs(s, beyond))) r1.handed++;
    const want = sprocketFrontTs(s, beyond);
    check(same(sprocketFront(s, beyond), want), `sprocketFront case ${i}`);
    if (drawingFull(want)) r1.nonEmpty++;
  }
}

// 402: sprocketSide
{
  const rng = prng(402);
  const r2 = row("sprocketSide");
  for (let i = 0; i < CASES; i++) {
    const s = sprocketOf(rng);
    const beyond = nullableSize(rng, 0.4);
    r2.cases++;
    if (handedOver(402, sprocketArgs(s, beyond))) r2.handed++;
    const want = sprocketSideTs(s, beyond);
    check(same(sprocketSide(s, beyond), want), `sprocketSide case ${i}`);
    if (drawingFull(want)) r2.nonEmpty++;
  }
}

// 403: linearChain
{
  const rng = prng(403);
  const r3 = row("linearChain");
  for (let i = 0; i < CASES; i++) {
    const chain = chainOf(rng);
    const links = count(rng, 40);
    const startPin = flag(rng);
    r3.cases++;
    if (handedOver(403, [chainArgs(chain), links, startPin ? 1 : 0])) r3.handed++;
    const want = linearChainTs(chain, links, startPin);
    check(same(linearChain(chain, links, startPin), want), `linearChain case ${i}`);
    if (drawingFull(want)) r3.nonEmpty++;
  }
}

// 404: circularChain
{
  const rng = prng(404);
  const r4 = row("circularChain");
  for (let i = 0; i < CASES; i++) {
    const chain = chainOf(rng);
    const teeth = count(rng, 60) + (rng() < 0.1 ? 0 : 6);
    const links = count(rng, 60);
    const startAngle = rng() < 0.05 ? NaN : Math.round(rng() * 1400) / 100 - 7;
    const clockwise = flag(rng);
    const startPin = flag(rng);
    r4.cases++;
    if (handedOver(404, [chainArgs(chain), teeth, links, startAngle, clockwise ? 1 : 0, startPin ? 1 : 0])) r4.handed++;
    const want = circularChainTs(chain, teeth, links, startAngle, clockwise, startPin);
    check(same(circularChain(chain, teeth, links, startAngle, clockwise, startPin), want), `circularChain case ${i}`);
    if (drawingFull(want)) r4.nonEmpty++;
  }
}

// 405: offsetLinkSide, 406: offsetLinkTop
for (const [op, name, ts, routed] of [
  [405, "offsetLinkSide", offsetLinkSideTs, offsetLinkSide],
  [406, "offsetLinkTop", offsetLinkTopTs, offsetLinkTop],
] as const) {
  const rng = prng(op);
  const rr = row(name);
  for (let i = 0; i < CASES; i++) {
    const chain = chainOf(rng);
    const beyond = nullableSize(rng, 0.4);
    rr.cases++;
    if (handedOver(op, [chainArgs(chain), beyond])) rr.handed++;
    const want = ts(chain, beyond);
    check(same(routed(chain, beyond), want), `${name} case ${i}`);
    if (drawingFull(want)) rr.nonEmpty++;
  }
}

for (const [name, r] of tally) {
  console.log(`${name}: ${r.cases} cases, ${r.nonEmpty} non-empty, ${r.handed} handed`);
}

// Timing: a typical part of each kind, the TypeScript body against the routed export (module in use).
function time(label: string, n: number, ts: () => unknown, mod: () => unknown): void {
  for (let i = 0; i < 50; i++) {
    ts();
    mod();
  }
  let t0 = performance.now();
  for (let i = 0; i < n; i++) ts();
  const tsMs = (performance.now() - t0) / n;
  t0 = performance.now();
  for (let i = 0; i < n; i++) mod();
  const modMs = (performance.now() - t0) / n;
  console.log(`time ${label}: TS ${(tsMs * 1000).toFixed(2)} us, module ${(modMs * 1000).toFixed(2)} us per call`);
}
{
  const ansi40 = CHAINS.find((c) => c.id === "ansi40") ?? CHAINS[0]!;
  const sprocket: Sprocket = {
    chain: ansi40, teeth: 17, rows: 1, toothWidth: standardToothWidth(ansi40, 1), spacing: 0, faceWidth: 12,
    recess: null, hub: { diameter: 30, left: 2, right: 2 }, bore: { diameter: 16, key: { width: 5, depth: 2.3 } }, holes: null,
  };
  time("sprocketFront (17 teeth, ANSI 40)", 1000, () => sprocketFrontTs(sprocket, 5), () => sprocketFront(sprocket, 5));
  time("sprocketSide (17 teeth, ANSI 40)", 1000, () => sprocketSideTs(sprocket, 5), () => sprocketSide(sprocket, 5));
  time("linearChain (10 links, ANSI 40)", 4000, () => linearChainTs(ansi40, 10, true), () => linearChain(ansi40, 10, true));
  time("circularChain (17 teeth, 8 links)", 2000, () => circularChainTs(ansi40, 17, 8, 0, false, true), () => circularChain(ansi40, 17, 8, 0, false, true));
  time("offsetLinkSide (ANSI 40)", 4000, () => offsetLinkSideTs(ansi40, 3), () => offsetLinkSide(ansi40, 3));
  time("offsetLinkTop (ANSI 40)", 4000, () => offsetLinkTopTs(ansi40, 3), () => offsetLinkTop(ansi40, 3));
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
if (failures > 0) process.exit(1);
