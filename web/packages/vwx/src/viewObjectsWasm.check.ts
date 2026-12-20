// Checks view_objects.rs (op 1360) against viewObjects.ts's cameraDrawingTs: seeded reaches and angles, including zero,
// negatives, right angles, the full circle, NaN and infinities, and non-numbers, which the module hands over. Then the time
// of both sides, warm. Run from web/: node --expose-gc --import tsx packages/vwx/src/viewObjectsWasm.check.ts </dev/null (VIEW_ROUNDS, default 5,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { cameraDrawingTs } from "./viewObjects.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.VIEW_ROUNDS ?? 5000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };

const rnd = rng(1360);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

const EDGE_REACH = [0, -0, 1, -1, 1000, 12345.678, 1e9, -3000, NaN, Infinity, -Infinity];
const EDGE_ANGLE = [0, 60, 90, 180, 270, 360, 45.5, -60, NaN, 720, 1e-9];

function oneCase(reach: unknown, angle: unknown, label: string): void {
  let got: unknown;
  try {
    got = wasm.strict(1360, [reach, angle]);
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
  const want = cameraDrawingTs(reach as number, angle as number);
  if (want.length > 0) counts.nonEmpty++;
  const d = differ(got, want);
  if (d) {
    failures++;
    shown.push(`${label}: ${d}`);
  }
}

for (const r of EDGE_REACH) for (const a of EDGE_ANGLE) oneCase(r, a, `edge reach ${r} angle ${a}`);
for (let i = 0; i < ROUNDS; i++) {
  const reach = rnd() < 0.1 ? pick(EDGE_REACH) : (rnd() - 0.3) * 50000;
  const angle = rnd() < 0.1 ? pick(EDGE_ANGLE) : rnd() * 400 - 40;
  oneCase(reach, angle, `case ${i}`);
}
oneCase("1000", 60, "string reach");
oneCase(1000, undefined, "missing angle");

// the time of both sides, warm
const TIME_ROUNDS = 20000;
let t0 = performance.now();
for (let i = 0; i < TIME_ROUNDS; i++) cameraDrawingTs(1000 + i, 60);
const tsMs = performance.now() - t0;
t0 = performance.now();
for (let i = 0; i < TIME_ROUNDS; i++) wasm.call(1360, [1000 + i, 60]);
const wasmMs = performance.now() - t0;

console.log(`viewObjectsWasm: ${counts.compared} compared, ${counts.handedOver} handed over, ${counts.nonEmpty} non-empty`);
console.log(`time ${TIME_ROUNDS} warm calls: TypeScript ${tsMs.toFixed(1)} ms, module ${wasmMs.toFixed(1)} ms`);
for (const s of shown.slice(0, 10)) console.log("  FAIL " + s);
console.log(failures === 0 ? "all match" : `${failures} mismatches`);
if (failures) process.exit(1);
