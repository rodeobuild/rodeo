// Checks marionette_gate.rs (ops 1421 moduleReadsNodes, 1422 moduleReadsWires) against moduleReadsNodesTs and
// moduleReadsWiresTs, to the bit: every combination of the flags (with `at` omitted and given), and counts on and either
// side of each threshold, NaN and infinities among them. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/marionetteGateWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HandedToTypeScript } from "@rodeo.build/format";
import { moduleReadsNodesTs, moduleReadsWiresTs } from "./marionette.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const rnd = rng(1421);
const COUNTS = [0, 1, 3, 4, 9, 10, 11, 99, 100, 101, 3999, 4000, 4001, 24999, 25000, 25001, -1, NaN, Infinity, -Infinity, 1e6, 0.5];
const BOOLS = [true, false];

let compared = 0;
let handedOver = 0;
let nonEmpty = 0;
let failures = 0;
const shown: string[] = [];

function check(op: 1421 | 1422, args: unknown[], want: boolean, label: string): void {
  let got: unknown;
  try {
    got = wasm.strict(op, args);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handedOver++;
      return;
    }
    throw e;
  }
  compared++;
  if (got === true) nonEmpty++;
  if (got !== want) {
    failures++;
    if (shown.length < 6) shown.push(`${label}: module ${String(got)} TS ${String(want)}`);
  }
}

for (const n of COUNTS) {
  for (const built of BOOLS) {
    for (const warm of BOOLS) {
      check(1422, [n, built, warm], moduleReadsWiresTs(n, built, warm), `wires ${n} ${built} ${warm}`);
      check(1421, [n, built, warm, false], moduleReadsNodesTs(n, built, warm, false), `nodes ${n} ${built} ${warm}`);
      check(1421, [n, built, warm, true], moduleReadsNodesTs(n, built, warm, true), `nodes at ${n} ${built} ${warm}`);
      check(1421, [n, built, warm, undefined], moduleReadsNodesTs(n, built, warm), `nodes omitted ${n} ${built} ${warm}`);
    }
  }
}
for (let i = 0; i < 3000; i++) {
  const n = Math.floor(rnd() * 60000) - 100;
  const built = rnd() < 0.5;
  const warm = rnd() < 0.5;
  const at = rnd() < 0.5;
  check(1422, [n, built, warm], moduleReadsWiresTs(n, built, warm), `random wires ${n}`);
  check(1421, [n, built, warm, at], moduleReadsNodesTs(n, built, warm, at), `random nodes ${n}`);
}

console.log(`marionetteGateWasm: ${compared} cases compared with the module, ${handedOver} handed over, ${nonEmpty} true`);
for (const s of shown) console.log(`  ${s}`);
if (failures) {
  console.log(`marionetteGateWasm: ${failures} failures`);
  process.exitCode = 1;
} else console.log("marionetteGateWasm: all match");

// timings, warm
{
  const N = 50000;
  for (let i = 0; i < 200; i++) wasm.strict(1421, [5000, true, true, false]);
  let t0 = performance.now();
  for (let i = 0; i < N; i++) moduleReadsNodesTs(5000, true, true, false);
  const tsUs = ((performance.now() - t0) * 1000) / N;
  t0 = performance.now();
  for (let i = 0; i < N; i++) wasm.strict(1421, [5000, true, true, false]);
  const modUs = ((performance.now() - t0) * 1000) / N;
  console.log(`  moduleReadsNodes: ${tsUs.toFixed(3)} us TS / ${modUs.toFixed(3)} us module, per call`);
}
