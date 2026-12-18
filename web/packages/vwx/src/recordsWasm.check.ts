// Checks records_guid.rs (op 1250) against records.ts's uuidStringTs, to the bit: seeded 16-byte GUIDs (random, all one
// byte value, and every value 0 to 255 in a row), and inputs that are not 16 bytes (handed over, counted). Then the time of
// both sides, warm. Run from web/: node --expose-gc --import tsx packages/vwx/src/recordsWasm.check.ts </dev/null
// (RECORDS_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { uuidStringTs } from "./records.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.RECORDS_ROUNDS ?? 20000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };

function compare(input: Uint8Array, label: string): void {
  let got: unknown;
  try {
    got = wasm.strict(1250, [input]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) counts.handedOver++;
    else {
      failures++;
      shown.push(`${label}: the module threw (${(e as Error).message})`);
    }
    return;
  }
  counts.compared++;
  const want = uuidStringTs(input);
  if (want.length) counts.nonEmpty++;
  const d = differ(got, want);
  if (d) {
    failures++;
    if (shown.length < 40) shown.push(`${label}: ${d}`);
  }
}

const rnd = rng(0x9e1d);
for (let round = 0; round < ROUNDS; round++) {
  const x = rnd();
  let b: Uint8Array;
  if (x < 0.8) {
    b = new Uint8Array(16);
    for (let i = 0; i < 16; i++) b[i] = Math.floor(rnd() * 256);
  } else if (x < 0.9) {
    b = new Uint8Array(16).fill(rnd() < 0.5 ? 0 : 255);
  } else {
    b = new Uint8Array(Math.floor(rnd() * 20));
  }
  compare(b, "uuid");
}
for (let i = 0; i < 256; i++) compare(new Uint8Array(16).fill(i), `fill ${i}`);

if (shown.length) console.log(shown.join("\n"));
console.log(`recordsWasm: ${counts.compared} cases compared with the module, ${counts.handedOver} handed over, ${counts.nonEmpty} with a non-empty result`);
if (failures) {
  console.log(`recordsWasm: ${failures} mismatches`);
  process.exitCode = 1;
} else {
  console.log("recordsWasm: all match");
}

const g = new Uint8Array(16).map((_, i) => i * 17);
const time = (label: string, f: () => unknown): void => {
  for (let i = 0; i < 2000; i++) f();
  const n = 100000;
  const t0 = performance.now();
  for (let i = 0; i < n; i++) f();
  console.log(`  ${label}: ${(((performance.now() - t0) * 1000) / n).toFixed(2)} us per call`);
};
time("uuidString TS", () => uuidStringTs(g));
time("uuidString module", () => wasm.call(1250, [g]));
