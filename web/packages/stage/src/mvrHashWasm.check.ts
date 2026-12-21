// Checks stage.wasm (the Rust in ../rust/src/mvr_hash.rs, module 64, op 6401) against mvrHash.ts's uuidHashesTs, on seeded
// made-up texts: empty, short, long, with characters past the ASCII range and with odd ones, and the layer and fixture
// keys the MVR writer makes. Compares the routed uuidHashes with uuidHashesTs to the bit (the four hashes, in order),
// counts the module's answers and its hand-offs (through wasm.call), and times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/mvrHashWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { uuidHashes, uuidHashesTs } from "./mvrHash.ts";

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

const ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_:. /é€ü字";
const TARGET = 2000;
let cases = 0;
let longest = 0;
for (let seed = 1; seed <= TARGET; seed++) {
  const rnd = prng(seed + 6400);
  const length = seed % 50 === 0 ? 0 : Math.floor(rnd() * (seed % 7 === 0 ? 400 : 40));
  const text = Array.from({ length }, () => ALPHABET[Math.floor(rnd() * ALPHABET.length)]).join("");
  cases++;
  longest = Math.max(longest, text.length);
  const before = moduleCalls.get(6401) ?? 0;
  const ts = uuidHashesTs(text);
  const routed = uuidHashes(text);
  check(routed.length === 4 && routed.every((h, i) => Object.is(h, ts[i])), `uuidHashes ${JSON.stringify(text)}`);
  check((moduleCalls.get(6401) ?? 0) === before + 1, `uuidHashes ${seed} went to the module`);
}

// the keys the MVR writer makes: fixtures by id, and layers by name
for (const key of ["fixture-1", "fixture-2", "layer:FOH", "layer:Stage Left", "layer:"]) {
  const ts = uuidHashesTs(key);
  const routed = uuidHashes(key);
  check(routed.every((h, i) => Object.is(h, ts[i])), `uuidHashes ${key}`);
}

// Timing: a typical fixture id (about 20 characters)
const typical = "fixture-3f2a9c81-44";
function timeOf(f: () => unknown): number {
  f();
  const reps = 20000;
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const tsTime = timeOf(() => uuidHashesTs(typical));
const wasmTime = timeOf(() => uuidHashes(typical));
console.log(`timing, uuidHashes (${typical.length} characters): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);
console.log(`cases ${cases} (longest ${longest} characters); module handed ${handed} of ${moduleCalls.get(6401) ?? 0} calls`);
console.log(failures === 0 ? "all checks passed" : `${failures} failure(s)`);
if (failures) process.exit(1);
