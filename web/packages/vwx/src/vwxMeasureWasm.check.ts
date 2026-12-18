// Checks vwx_measure.rs (op 1370) against vwxMeasure.ts's sweepAnglesTs: seeded records of 0x160 to 0x200 bytes (random
// bytes, so NaNs, infinities and subnormals appear in the angles), exactly 0x160 bytes, and shorter records, which the
// TypeScript reads past the end (its error is the one the module hands over). Then the time of both sides, warm.
// Run from web/: node --expose-gc --import tsx packages/vwx/src/vwxMeasureWasm.check.ts </dev/null (MEASURE_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { sweepAnglesTs } from "./vwxMeasure.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.MEASURE_ROUNDS ?? 20000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };

const rnd = rng(1370);

/** The TypeScript's answer, or the message of the error it throws. */
function tsAnswer(d: Uint8Array): unknown {
  try {
    return sweepAnglesTs(d);
  } catch (e) {
    return { err: (e as Error).message };
  }
}

function compare(d: Uint8Array, label: string): void {
  let got: unknown;
  try {
    got = wasm.strict(1370, [d]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) counts.handedOver++;
    else {
      failures++;
      shown.push(`${label}: the module threw (${(e as Error).message})`);
    }
    return;
  }
  counts.compared++;
  const want = tsAnswer(d);
  if (!("err" in (want as object))) counts.nonEmpty++;
  const d2 = differ(got, want);
  if (d2) {
    failures++;
    if (shown.length < 10) shown.push(`${label}: ${d2}`);
  }
}

for (let round = 0; round < ROUNDS; round++) {
  const len = round % 10 === 0 ? Math.floor(rnd() * 0x160) : 0x160 + Math.floor(rnd() * 0xa0);
  const d = new Uint8Array(len);
  for (let i = 0; i < len; i++) d[i] = Math.floor(rnd() * 256);
  compare(d, `round ${round} (${len} bytes)`);
}
// the angles as doubles: each of the four written as a real value, and as the edge values
for (const v of [0, -0, 1.5, Math.PI, -1e300, 5e-324, NaN, Infinity, -Infinity]) {
  const d = new Uint8Array(0x160);
  const dv = new DataView(d.buffer);
  for (const at of [0x140, 0x148, 0x150, 0x158]) dv.setFloat64(at, v, true);
  compare(d, `angles ${v}`);
}

if (shown.length) console.log(shown.join("\n"));
console.log(
  `vwxMeasureWasm: ${counts.compared} cases compared with the module, ${counts.handedOver} handed over, ${counts.nonEmpty} with an answer`,
);
if (failures) {
  console.log(`vwxMeasureWasm: ${failures} mismatches`);
  process.exit(1);
}
console.log("vwxMeasureWasm: all match");

{
  const n = 20000;
  const d = new Uint8Array(0x200);
  for (let i = 0; i < d.length; i++) d[i] = Math.floor(rnd() * 256);
  const time = (f: () => unknown): number => {
    for (let i = 0; i < 200; i++) f();
    const t0 = performance.now();
    for (let i = 0; i < n; i++) f();
    return ((performance.now() - t0) * 1000) / n;
  };
  const ts = time(() => sweepAnglesTs(d));
  const mod = time(() => wasm.call(1370, [d]));
  console.log(`  sweepAngles: ${ts.toFixed(2)} us TS / ${mod.toFixed(2)} us module, per call`);
}
