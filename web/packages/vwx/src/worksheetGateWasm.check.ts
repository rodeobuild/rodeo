// Checks worksheet_gate.rs (ops 1411 sheetEntriesFilled, 1412 isFormulaCell) against sheetEntriesFilledTs and isFormulaCellTs,
// to the bit. The records are the blank worksheet from worksheetNew.ts (the TypeScript template), its bytes changed at random,
// cut short and lengthened, the cell's kind set to a formula, and made-up bytes. Cells asked for: (0, 0), (0, 1), (1, 0),
// -1, 0.5, NaN, a big index, -0. A hand-off counts and is not compared. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/worksheetGateWasm.check.ts </dev/null (GATE_ROUNDS, default 6,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HandedToTypeScript } from "@rodeo.build/format";
import { FORMAT_SIZE, KIND_FORMULA, SHEET_TABLE, sheetEntriesFilledTs } from "./worksheet.ts";
import { isFormulaCellTs } from "./worksheetLive.ts";
import { blankWorksheetTemplateTs } from "./worksheetNew.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const rnd = rng(1411);
const blank = blankWorksheetTemplateTs().sheet;
// the blank sheet's one cell item starts after its header (0x22a), the table's 4 entries (32 bytes), the column (6) and the row (8)
const CELL_AT = SHEET_TABLE + 32 + 6 + 8;

function asFormula(d: Uint8Array): Uint8Array {
  const out = d.slice();
  out[CELL_AT + FORMAT_SIZE] = KIND_FORMULA;
  out[CELL_AT + FORMAT_SIZE + 2] = 2;
  return out;
}

function mutate(d: Uint8Array): Uint8Array {
  const out = d.slice();
  const r = rnd();
  if (r < 0.4) {
    for (let k = 0, n = 1 + Math.floor(rnd() * 4); k < n; k++) out[Math.floor(rnd() * out.length)] = Math.floor(rnd() * 256);
  } else if (r < 0.6) return out.subarray(0, Math.floor(rnd() * out.length));
  else if (r < 0.8) {
    const extra = new Uint8Array(1 + Math.floor(rnd() * 40));
    return new Uint8Array([...out, ...extra]);
  } else {
    // change one table entry's offset
    const at = SHEET_TABLE + 8 * Math.floor(rnd() * 4) + 4;
    if (at + 4 <= out.length) new DataView(out.buffer, out.byteOffset, out.length).setUint32(at, Math.floor(rnd() * 400), true);
  }
  return out;
}

let compared = 0;
let handedOver = 0;
let nonEmpty = 0;
let failures = 0;
const shown: string[] = [];

function run<T>(op: 1411 | 1412, args: unknown[], want: () => T, label: string): void {
  // a TypeScript that throws on this record must be handed over too (the module can't give an error to the bit)
  let w: T;
  let threw = false;
  try {
    w = want();
  } catch {
    threw = true;
    w = undefined as T;
  }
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
  if (threw) {
    failures++;
    if (shown.length < 8) shown.push(`${label}: TS throws but the module returned ${String(got)}`);
    return;
  }
  if (typeof got === "number" ? got !== 0 : got === true) nonEmpty++;
  if (!Object.is(got, w)) {
    failures++;
    if (shown.length < 8) shown.push(`${label}: module ${String(got)} TS ${String(w)}`);
  }
}

function checkRecord(d: Uint8Array, label: string): void {
  run(1411, [d], () => sheetEntriesFilledTs(d), `${label} entries`);
  for (const [row, col] of [[0, 0], [0, 1], [1, 0], [-1, 0], [0.5, 0], [NaN, 0], [0, 1e9], [-0, -0]] as const) {
    run(1412, [d, row, col], () => isFormulaCellTs(d, row, col), `${label} cell ${row},${col}`);
  }
}

checkRecord(blank, "blank");
checkRecord(asFormula(blank), "formula");
checkRecord(new Uint8Array(0), "empty");
checkRecord(new Uint8Array(4), "four bytes");
checkRecord(blank.subarray(0, SHEET_TABLE), "head only");

const ROUNDS = Number(process.env.GATE_ROUNDS ?? 6000);
for (let i = 0; i < ROUNDS; i++) {
  const base = rnd() < 0.5 ? blank : asFormula(blank);
  const d = rnd() < 0.85 ? mutate(base) : new Uint8Array(Array.from({ length: Math.floor(rnd() * 600) }, () => Math.floor(rnd() * 256)));
  checkRecord(d, `round ${i}`);
}

console.log(`worksheetGateWasm: ${compared} cases compared with the module, ${handedOver} handed over, ${nonEmpty} non-zero or true`);
for (const s of shown) console.log(`  ${s}`);
if (failures) {
  console.log(`worksheetGateWasm: ${failures} failures`);
  process.exitCode = 1;
} else console.log("worksheetGateWasm: all match");

// timings, warm
{
  const d = asFormula(blank);
  for (let i = 0; i < 200; i++) {
    sheetEntriesFilledTs(d);
    wasm.strict(1411, [d]);
  }
  const N = 20000;
  let t0 = performance.now();
  for (let i = 0; i < N; i++) sheetEntriesFilledTs(d);
  const tsUs = ((performance.now() - t0) * 1000) / N;
  t0 = performance.now();
  for (let i = 0; i < N; i++) wasm.strict(1411, [d]);
  const modUs = ((performance.now() - t0) * 1000) / N;
  console.log(`  sheetEntriesFilled (blank sheet): ${tsUs.toFixed(3)} us TS / ${modUs.toFixed(3)} us module, per call`);
}
