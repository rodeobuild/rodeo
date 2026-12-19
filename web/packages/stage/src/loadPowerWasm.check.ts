// Checks stage.wasm (the Rust in ../rust/src/power_balance.rs, module 43, op 4301) against loadPower.ts's balancePhasesTs, on
// seeded made-up supplies: one to forty loads of watts (ties, zeros and many equal loads included), one, two, three, four and
// six phases, and bad inputs (NaN loads, and phase counts that are not whole numbers from 1, which the TypeScript answers in
// its own way: it throws for some of them). Compares the routed export with the TypeScript body, the same to the bit (the
// assignment, the watts per phase and the imbalance), and counts the module's answers and its hand-offs (through wasm.call).
// Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/loadPowerWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { balancePhases, balancePhasesTs, type Balance } from "./loadPower.ts";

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

/** The answer, or the message it throws. */
function outcome(f: () => Balance): { ok: Balance } | { err: string } {
  try {
    return { ok: f() };
  } catch (e) {
    return { err: (e as Error).message };
  }
}

const rnd = prng(43001);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const chance = (p: number): boolean => rnd() < p;
const TARGET = 1500;

function supplyCase(): { loads: number[]; phases: number; valid: boolean } {
  const valid = chance(0.92);
  const n = pick([0, 1, 2, 3, 5, 8, 12, 20, 40]);
  const loads: number[] = [];
  for (let k = 0; k < n; k++) {
    if (valid) {
      // ties and zeros now and then
      loads.push(chance(0.15) ? pick([0, 600, 1200]) : Math.round(rnd() * 6000 * 10) / 10);
    } else {
      loads.push(pick([NaN, 0, 1500]));
    }
  }
  const phases = valid ? pick([1, 2, 3, 3, 4, 6]) : pick([0, 2.5, NaN, -1, Infinity]);
  return { loads, phases, valid };
}

let cases = 0;
let validCompared = 0;
let balancedTotal = 0;
for (let n = 0; n < 60000 && (cases < TARGET || validCompared < 1000); n++) {
  const c = supplyCase();
  cases++;
  const before = moduleCalls.get(4301) ?? 0;
  const ts = outcome(() => balancePhasesTs(c.loads, c.phases));
  const routed = outcome(() => balancePhases(c.loads, c.phases));
  check(same(routed, ts), `balancePhases ${JSON.stringify(c)}`);
  if (c.valid && c.loads.every(Number.isFinite)) {
    check((moduleCalls.get(4301) ?? 0) === before + 1, "balancePhases went to the module");
    validCompared++;
    if ("ok" in ts) balancedTotal += ts.ok.assignment.length;
  }
}

const typical = Array.from({ length: 24 }, (_, i) => 200 + ((i * 937) % 17) * 130);
const reps = 2000;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const tsTime = timeOf(() => balancePhasesTs(typical, 3));
const wasmTime = timeOf(() => balancePhases(typical, 3));
check(same(balancePhases(typical, 3), balancePhasesTs(typical, 3)), "the typical supply agrees");
console.log(`cases ${cases}, valid compared ${validCompared}, loads placed ${balancedTotal}, module handed ${handed} of ${moduleCalls.get(4301) ?? 0} calls`);
console.log(`timing, balancePhases typical (24 loads, 3 phases): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);
console.log(failures === 0 ? "all checks passed" : `${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
