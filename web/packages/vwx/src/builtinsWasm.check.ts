// Checks builtins_templates.rs (ops 1340, 1342 and 1343) against builtins.ts's ...Ts bodies: symbolLibraryTemplate,
// worksheetImageTemplate and recordFormatTemplate take no input, so each is compared once per round, to the bit, byte
// for byte in every record and parent link, and the time of both sides, warm. Run from web/:
// node --expose-gc --import tsx packages/vwx/src/builtinsWasm.check.ts </dev/null (TEMPLATE_ROUNDS, default 2,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { recordFormatTemplateTs, symbolLibraryTemplateTs, worksheetImageTemplateTs } from "./builtins.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.TEMPLATE_ROUNDS ?? 2000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };

const CASES: { op: number; name: string; ts: () => unknown }[] = [
  { op: 1340, name: "symbolLibraryTemplate", ts: symbolLibraryTemplateTs },
  { op: 1342, name: "worksheetImageTemplate", ts: worksheetImageTemplateTs },
  { op: 1343, name: "recordFormatTemplate", ts: recordFormatTemplateTs },
];

for (const c of CASES) {
  for (let round = 0; round < ROUNDS; round++) {
    let got: unknown;
    try {
      got = wasm.strict(c.op, []);
    } catch (e) {
      if (e instanceof HandedToTypeScript) {
        counts.handedOver++;
        continue;
      }
      failures++;
      if (shown.length < 10) shown.push(`${c.name} round ${round}: the module threw (${(e as Error).message})`);
      break;
    }
    counts.compared++;
    counts.nonEmpty++;
    const want = c.ts();
    const d = differ(got, want);
    if (d) {
      failures++;
      if (shown.length < 10) shown.push(`${c.name} round ${round}: ${d}`);
      break;
    }
  }
}

console.log(`builtinsWasm: ${counts.compared} cases compared with the module, ${counts.handedOver} handed over, ${counts.nonEmpty} with an answer`);
for (const s of shown) console.log(`  ${s}`);
if (failures) {
  console.log(`builtinsWasm: ${failures} failures`);
  process.exitCode = 1;
} else console.log("builtinsWasm: all match");

// timings, warm
for (const c of CASES) {
  for (let i = 0; i < 200; i++) {
    c.ts();
    wasm.strict(c.op, []);
  }
  const N = 5000;
  let t0 = performance.now();
  for (let i = 0; i < N; i++) c.ts();
  const tsUs = ((performance.now() - t0) * 1000) / N;
  t0 = performance.now();
  for (let i = 0; i < N; i++) wasm.strict(c.op, []);
  const modUs = ((performance.now() - t0) * 1000) / N;
  console.log(`  ${c.name}: ${tsUs.toFixed(2)} us TS / ${modUs.toFixed(2)} us module, per call`);
}
