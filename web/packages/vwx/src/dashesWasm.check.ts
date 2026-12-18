// Checks dashes.rs (op 1400) against dashes.ts's paperDashesTs: seeded patterns of dashes, gaps and dots (zeros, negative
// zeros), runs that repeat, patterns with no gap, no dash or no length, patterns of more than ten pieces, scales from 1 to
// 1/25.4 and beyond, and NaN, string and sparse entries, which the module hands over. Then the time of both sides, warm.
// Run from web/: node --expose-gc --import tsx packages/vwx/src/dashesWasm.check.ts </dev/null (DASH_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { paperDashesTs } from "./dashes.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.DASH_ROUNDS ?? 20000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };

const rnd = rng(1400);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

const SCALES = [1, 1 / 25.4, 0.001, 0.01 / 25.4, 2.5, 1e-7, 1e7, 0, -1];

function oneCase(pattern: unknown[], k: unknown, label: string): void {
  let got: unknown;
  try {
    got = wasm.strict(1400, [pattern, k]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      counts.handedOver++;
      return;
    }
    failures++;
    shown.push(`${label}: the module threw (${(e as Error).message})`);
    return;
  }
  counts.compared++;
  const want = paperDashesTs(pattern as number[], k as number);
  if (want) counts.nonEmpty++;
  const d = differ(got, want);
  if (d) {
    failures++;
    shown.push(`${label}: ${d}`);
  }
}

function randomPattern(): number[] {
  const n = Math.floor(rnd() * 14);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const r = rnd();
    if (r < 0.15) out.push(0);
    else if (r < 0.18) out.push(-0);
    else if (r < 0.5) out.push(Math.round(rnd() * 100) / 10);
    else if (r < 0.9) out.push(-Math.round(rnd() * 100) / 10);
    else out.push(rnd() * 3 - 1.5);
  }
  return out;
}

oneCase([], 1, "empty pattern");
oneCase([1], 1, "one dash");
oneCase([-1], 1, "one gap");
oneCase([0], 1, "one dot");
oneCase([1, -1], 1, "dash gap");
oneCase([-1, 1], 1, "gap dash");
oneCase([1, -1, 1], 1, "dash gap dash, a dash at both ends");
oneCase([-1, 1, -1], 1, "gap dash gap");
oneCase([0, -1], 1, "dot gap");
oneCase([1, 0, -1, 0], 1, "dash dot gap dot");
oneCase([2, -1, 2, -1, 2, -1, 2, -1, 2, -1, 2, -1, 2, -1], 1 / 25.4, "more than ten pieces");
oneCase([1, 1, -1, -1, 1, -0.5], 0.1, "merged runs");
oneCase([NaN, -1, 1], 1, "NaN entry");
oneCase(["1", -1], 1, "string entry");
oneCase([1, -1], "1" as unknown, "string scale");
oneCase([1, , -1] as unknown[], 1, "sparse entry");
oneCase([1, -1], NaN, "NaN scale");
oneCase([1, -1], Infinity, "infinite scale");

for (let i = 0; i < ROUNDS; i++) {
  oneCase(randomPattern(), pick(SCALES), `case ${i}`);
}

// the time of both sides, warm
const TIME_ROUNDS = 20000;
const sample = [3.5, 0, -1.25, 0.5, -0.75, 2];
let t0 = performance.now();
for (let i = 0; i < TIME_ROUNDS; i++) paperDashesTs(sample, 1 / 25.4);
const tsMs = performance.now() - t0;
t0 = performance.now();
for (let i = 0; i < TIME_ROUNDS; i++) wasm.call(1400, [sample, 1 / 25.4]);
const wasmMs = performance.now() - t0;

console.log(`dashesWasm: ${counts.compared} compared, ${counts.handedOver} handed over, ${counts.nonEmpty} non-empty`);
console.log(`time ${TIME_ROUNDS} warm calls: TypeScript ${tsMs.toFixed(1)} ms, module ${wasmMs.toFixed(1)} ms`);
for (const s of shown.slice(0, 10)) console.log("  FAIL " + s);
console.log(failures === 0 ? "all match" : `${failures} mismatches`);
if (failures) process.exit(1);
