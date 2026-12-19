// Checks stage.wasm (the Rust in ../rust, module 15: ccad_shapes.rs, ops 1506 and 1507) against ccadShapes.ts's *Ts bodies:
// loopArc and rowSlots give the same answer to the bit and in the same order, on seeded made-up inputs: loops between
// sockets on every side (slots from -1 to 25, some fractional), boxes from 0 to 2000 mm, pitches from 0 to 60, and steps of
// 1, 2, 5, 12 and 30 (the default is 12); rows over sockets taken on the side (none, one, many, all of them), spans from
// reversed to 40 slots, looped and not. Odd inputs (zero, fractional or NaN steps, a NaN slot, a span past a million) are
// checked for the same answer too. Each valid call must reach the module (checked strictly). Then times the TypeScript
// against the module for a typical loop and a typical run of rows. Run from web/:
//   npx tsx packages/stage/src/ccadShapesLoopWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { loopArc, loopArcTs, rowSlots, rowSlotsTs, type Side, type Socket, type SocketType } from "./ccadShapes.ts";

let failures = 0;
let cases = 0;
const nonEmpty = { arcs: 0, rows: 0, rowsDeep: 0 };
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Equal to the bit, key by key in order (Object.is for numbers, so -0 and 0 differ). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Whether the module hands the input to the TypeScript (strict, so a hand-off shows). */
function handedBy(op: number, input: unknown[]): boolean {
  try {
    wasm.strict(op, input);
    return false;
  } catch (err) {
    if (err instanceof HandedToTypeScript) return true;
    throw err;
  }
}

const r = prng(1506);
const SIDES: Side[] = ["L", "R", "T", "B"];
const TYPES: SocketType[] = ["IN", "OUT", "IO"];
const UNICODE = ["Küche", "室内", "🏠"];
const code = (s: Side): number => (s === "L" ? 0 : s === "R" ? 1 : s === "T" ? 2 : 3);

function num(lo: number, hi: number): number {
  return lo + r() * (hi - lo);
}
function slot(): number {
  return r() < 0.1 ? num(-1, 25) : Math.floor(r() * 26) - 1;
}
function socket(id: number, side: Side, at: number): Socket {
  return {
    id,
    name: r() < 0.1 ? UNICODE[Math.floor(r() * UNICODE.length)]! : String(id),
    tag: String(id),
    type: TYPES[Math.floor(r() * 3)]!,
    side,
    slot: at,
    signal: "Mic",
    connector: "XLR",
    terminated: false,
  };
}

// loopArc: a loop between two sockets on any sides, in a box from none to 2000 mm, at a pitch from none to 60
const STEPS = [1, 2, 5, 12, 12, 12, 30];
for (let i = 0; i < 500; i++) {
  const a = socket(1, SIDES[Math.floor(r() * 4)]!, slot());
  const b = socket(2, SIDES[Math.floor(r() * 4)]!, slot());
  const box = { width: r() < 0.1 ? 0 : num(0, 2000), height: r() < 0.1 ? 0 : num(0, 2000) };
  const pitch = r() < 0.1 ? 0 : num(0, 60);
  const n = STEPS[Math.floor(r() * STEPS.length)]!;
  cases++;
  check(!handedBy(1506, [code(a.side), a.slot, code(b.side), b.slot, box.width, box.height, pitch, n]), `loopArc ${i}: handed to TypeScript`);
  const got = loopArc(a, b, box, pitch, n);
  const want = loopArcTs(a, b, box, pitch, n);
  if (want.length > 1) nonEmpty.arcs++;
  check(same(got, want), `loopArc ${i} (${a.side} ${a.slot} to ${b.side} ${b.slot}, box ${box.width} by ${box.height}, pitch ${pitch}, ${n} steps): module and TypeScript differ`);
}
// odd steps and numbers: the module hands these on, and the answers still match
const odd: [number, number][] = [
  [0, 0],
  [12.5, 0],
  [-3, 0],
];
for (const [n, p] of odd) {
  const a = socket(1, "L", 2);
  const b = socket(2, "R", 4);
  cases++;
  const got = loopArc(a, b, { width: 300, height: 200 }, 5 + p, n);
  const want = loopArcTs(a, b, { width: 300, height: 200 }, 5 + p, n);
  check(same(got, want), `loopArc odd steps ${n}: module and TypeScript differ`);
}
{
  const a = socket(1, "T", Number.NaN);
  const b = socket(2, "B", 1);
  cases++;
  check(same(loopArc(a, b, { width: 300, height: 200 }, 5), loopArcTs(a, b, { width: 300, height: 200 }, 5)), "loopArc NaN slot: module and TypeScript differ");
}

// rowSlots: sockets taken on the side (none, one, many, all), a span from reversed to 40 slots, looped or not
for (let i = 0; i < 500; i++) {
  const side = SIDES[Math.floor(r() * 4)]!;
  const takenN = r() < 0.1 ? 0 : r() < 0.2 ? 1 : Math.floor(r() * 12);
  const sockets: Socket[] = Array.from({ length: takenN }, (_, k) => socket(k + 1, r() < 0.8 ? side : "T", r() < 0.05 ? num(0, 20) : Math.floor(r() * 20)));
  const from = r() < 0.05 ? 0 : r() < 0.1 ? num(-2, 30) : Math.floor(r() * 30) - 2;
  const to = r() < 0.2 ? from - Math.floor(r() * 6) : from + Math.floor(r() * 40);
  const looped = r() < 0.5;
  const taken = sockets.filter((x) => x.side === side).map((x) => x.slot);
  cases++;
  check(!handedBy(1507, [from, to, looped ? 1 : 0, ...taken]), `rowSlots ${i}: handed to TypeScript`);
  const got = rowSlots(sockets, side, from, to, looped);
  const want = rowSlotsTs(sockets, side, from, to, looped);
  if (want.length > 0) nonEmpty.rows++;
  if (want.some((row) => row.length === 2)) nonEmpty.rowsDeep++;
  check(same(got, want), `rowSlots ${i} (${side} ${from} to ${to}, looped ${looped}, ${takenN} taken): module and TypeScript differ`);
}
// odd spans: a NaN bound and a span past a million (no rows in either body)
for (const [from, to] of [
  [Number.NaN, 4],
  [0, 2_000_000],
  [5, 5],
] as const) {
  cases++;
  const got = rowSlots([], "L", from, to, true);
  const want = rowSlotsTs([], "L", from, to, true);
  check(same(got, want), `rowSlots odd span ${from} to ${to}: module and TypeScript differ`);
}

// timing: the TypeScript bodies against the module for a typical loop and a typical run of rows
function time(fn: () => unknown, n: number): number {
  for (let i = 0; i < 200; i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn();
  return (performance.now() - t0) / n;
}
const typical = socket(1, "L", 2);
const partner = socket(2, "L", 3);
const box = { width: 300, height: 200 };
const loopTs = time(() => loopArcTs(typical, partner, box, 5), 5000);
const loopWasm = time(() => loopArc(typical, partner, box, 5), 5000);
const rowsTaken = [socket(1, "R", 0), socket(2, "R", 3), socket(3, "R", 6)];
const rowsTs = time(() => rowSlotsTs(rowsTaken, "R", 0, 10, true), 5000);
const rowsWasm = time(() => rowSlots(rowsTaken, "R", 0, 10, true), 5000);

console.log(
  `ccadShapes loops: cases ${cases}, non-empty loopArc ${nonEmpty.arcs}, rowSlots ${nonEmpty.rows} (with loops ${nonEmpty.rowsDeep}), failures ${failures}`,
);
console.log(`timing (ms per call): loopArc 12 steps TypeScript ${loopTs.toFixed(5)}, module ${loopWasm.toFixed(5)}`);
console.log(`timing (ms per call): rowSlots 11 slots, 3 taken, looped TypeScript ${rowsTs.toFixed(5)}, module ${rowsWasm.toFixed(5)}`);
if (failures > 0) process.exit(1);
console.log("ccadShapes loops: all checks passed");
