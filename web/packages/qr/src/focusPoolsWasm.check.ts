// Checks qr.wasm (the Rust in ../rust/src/focus_pools.rs, operation 3) against focusPools.ts's focusPoolsTs, on seeded made-up
// focus cards: hangs and foci anywhere (some level with the hang, some the same point), elevations from below the floor to
// straight up, fields and beams from none to ten metres, and values that are not finite. Compares the routed focusPools with
// focusPoolsTs to the bit (each pool's four numbers, in order, or none), counts the module's answers and its hand-offs
// (through wasm.call), and times the TypeScript against the module. Run from web/:
//   npx tsx packages/qr/src/focusPoolsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure qr.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { focusPools, focusPoolsTs, type Pool } from "./focusPools.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../qr.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `qr.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

const TARGET = 2000;
let cases = 0;
let pooled = 0;
let level = 0;
for (let seed = 1; seed <= TARGET; seed++) {
  const rnd = prng(seed + 2300);
  const pick = (xs: readonly number[]): number => xs[Math.floor(rnd() * xs.length)]!;
  const hang = { across: (rnd() - 0.5) * 20000, up: (rnd() - 0.5) * 20000 };
  const focus =
    rnd() < 0.05
      ? { ...hang }
      : rnd() < 0.1
        ? { across: hang.across + (rnd() - 0.5) * 9000, up: hang.up }
        : { across: hang.across + (rnd() - 0.5) * 9000, up: hang.up + (rnd() - 0.5) * 9000 };
  const elevation = rnd() < 0.03 ? NaN : pick([-30, -1, 0, 0.5, 1.1, 2, 10, 30, 45, 60, 89, 90, 120, Math.round((rnd() - 0.3) * 200)]);
  const field = pick([0, 300, 1200, 4000, 9000, 10000, Math.round(rnd() * 10000)]);
  const beam = pick([0, 200, 900, 3000, 8000, Math.round(rnd() * 8000)]);
  cases++;
  const before = moduleCalls.get(3) ?? 0;
  const ts: Pool[] = focusPoolsTs(hang, focus, elevation, field, beam);
  const routed = focusPools(hang, focus, elevation, field, beam);
  check(same(routed, ts), `focusPools ${seed}`);
  check((moduleCalls.get(3) ?? 0) === before + 1, `focusPools ${seed} went to the module`);
  if (ts.length) pooled++;
  if (focus.up === hang.up && focus.across === hang.across) level++;
}

// Timing: a typical focus card (a beam at 40 degrees, a 6 m field and a 2 m beam)
const typHang = { across: 0, up: 0 };
const typFocus = { across: 2400, up: 3000 };
function timeOf(f: () => unknown): number {
  f();
  const reps = 20000;
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const tsTime = timeOf(() => focusPoolsTs(typHang, typFocus, 40, 6000, 2000));
const wasmTime = timeOf(() => focusPools(typHang, typFocus, 40, 6000, 2000));
console.log(`timing, focusPools (two pools): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);
console.log(`cases ${cases} (${pooled} with pools, ${level} with the focus on the hang); module handed ${handed} of ${moduleCalls.get(3) ?? 0} calls`);
console.log(failures === 0 ? "all checks passed" : `${failures} failure(s)`);
if (failures) process.exit(1);
