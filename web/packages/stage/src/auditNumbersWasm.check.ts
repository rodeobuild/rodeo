// Checks stage.wasm (the Rust in ../rust/src/audit_numbers.rs, module 62, ops 6201 and 6202) against auditNumbers.ts's
// TypeScript bodies (overlapsOfTs, doorOversOfTs), on seeded made-up input: DMX ranges on a few universes, sorted by
// universe then address as the audit sorts them, some overlapping and some not, with footprints of none to 40 channels;
// scenery pieces, flats and platforms, with sides that tie, sides of none, and sides that are not finite. Compares the
// routed exports with the TypeScript bodies to the bit (the pairs in order, each piece's two overs), counts the module's
// answers and its hand-offs (through wasm.call), and times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/auditNumbersWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { doorOversOf, doorOversOfTs, overlapsOf, overlapsOfTs, type DmxRange, type DoorPiece } from "./auditNumbers.ts";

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

// the fast lane (wasm.fast / fastNumber / fastInto) counts as a module call too: the routed functions use it
const realFast = wasm.fast.bind(wasm);
const realFastNumber = wasm.fastNumber.bind(wasm);
const realFastInto = wasm.fastInto.bind(wasm);
(wasm as unknown as { fast: unknown }).fast = (op: number, input: ArrayLike<number>, strict?: boolean) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  const out = realFast(op, input, strict);
  if (out === NO_WASM) handed++;
  return out;
};
(wasm as unknown as { fastNumber: unknown }).fastNumber = (op: number, input: ArrayLike<number>, strict?: boolean) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  const out = realFastNumber(op, input, strict);
  if (out === NO_WASM) handed++;
  return out;
};
(wasm as unknown as { fastInto: unknown }).fastInto = (op: number, input: ArrayLike<number>, out: Float64Array, strict?: boolean) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  const n = realFastInto(op, input, out, strict);
  if (n < 0) handed++;
  return n;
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

function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const TARGET = 1500;
let overlapCases = 0;
let overlapPairs = 0;
let doorCases = 0;
let doorOver = 0;

for (let seed = 1; seed <= TARGET; seed++) {
  const rnd = prng(seed + 6200);
  // DMX ranges, sorted by universe then address, as audit.ts sorts them
  const count = Math.floor(rnd() * 60);
  const ranges: DmxRange[] = Array.from({ length: count }, () => {
    const universe = 1 + Math.floor(rnd() * 3);
    const address = 1 + Math.floor(rnd() * 500);
    const footprint = rnd() < 0.1 ? 0 : Math.floor(rnd() * 40);
    return { universe, address, end: address + Math.max(footprint, 1) - 1 };
  });
  ranges.sort((a, b) => a.universe - b.universe || a.address - b.address);
  overlapCases++;
  const before = moduleCalls.get(6201) ?? 0;
  const ts = overlapsOfTs(ranges);
  const routed = overlapsOf(ranges);
  check(same(routed, ts), `overlapsOf ${seed} (${count} ranges)`);
  check((moduleCalls.get(6201) ?? 0) === before + 1, `overlapsOf ${seed} went to the module`);
  overlapPairs += ts.length;

  // scenery pieces against a door, with some sides that tie and some that are not finite
  const doorA = 500 + Math.floor(rnd() * 1500);
  const doorB = 1500 + Math.floor(rnd() * 1500);
  const doorSmall = Math.min(doorA, doorB);
  const doorBig = Math.max(doorA, doorB);
  const pieces: DoorPiece[] = Array.from({ length: Math.floor(rnd() * 25) }, () => {
    const pick = (): number => (rnd() < 0.03 ? NaN : rnd() < 0.05 ? 0 : rnd() < 0.2 ? 1000 : Math.floor(rnd() * 3000));
    return { flat: rnd() < 0.6, widthMm: pick(), heightMm: pick(), standMm: rnd() < 0.5 ? 0 : pick() };
  });
  doorCases++;
  const beforeDoor = moduleCalls.get(6202) ?? 0;
  const tsDoor = doorOversOfTs(doorSmall, doorBig, pieces);
  const routedDoor = doorOversOf(doorSmall, doorBig, pieces);
  check(same(routedDoor, tsDoor), `doorOversOf ${seed}`);
  check((moduleCalls.get(6202) ?? 0) === beforeDoor + 1, `doorOversOf ${seed} went to the module`);
  doorOver += tsDoor.filter(([a, b]) => a > 0 || b > 0).length;
}

// Timing: a typical show (40 ranges on two universes, 12 pieces against a door)
const typicalRanges: DmxRange[] = Array.from({ length: 40 }, (_, k) => ({ universe: 1 + (k % 2), address: 1 + 12 * Math.floor(k / 2), end: 1 + 12 * Math.floor(k / 2) + 11 }));
const typicalPieces: DoorPiece[] = Array.from({ length: 12 }, (_, k) => ({ flat: k % 2 === 0, widthMm: 1200 + 50 * k, heightMm: 2400, standMm: 600 }));
function timeOf(f: () => unknown): number {
  f();
  const reps = 2000;
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const tsOverlap = timeOf(() => overlapsOfTs(typicalRanges));
const wasmOverlap = timeOf(() => overlapsOf(typicalRanges));
const tsDoorTime = timeOf(() => doorOversOfTs(900, 2400, typicalPieces));
const wasmDoorTime = timeOf(() => doorOversOf(900, 2400, typicalPieces));
console.log(`timing, overlapsOf (40 ranges): ${(tsOverlap * 1000).toFixed(2)} µs TypeScript, ${(wasmOverlap * 1000).toFixed(2)} µs module (routed)`);
console.log(`timing, doorOversOf (12 pieces): ${(tsDoorTime * 1000).toFixed(2)} µs TypeScript, ${(wasmDoorTime * 1000).toFixed(2)} µs module (routed)`);
console.log(`cases ${overlapCases} (overlaps, ${overlapPairs} pairs found), ${doorCases} (door, ${doorOver} pieces over); module handed ${handed} of ${(moduleCalls.get(6201) ?? 0) + (moduleCalls.get(6202) ?? 0)} calls`);
console.log(failures === 0 ? "all checks passed" : `${failures} failure(s)`);
if (failures) process.exit(1);
