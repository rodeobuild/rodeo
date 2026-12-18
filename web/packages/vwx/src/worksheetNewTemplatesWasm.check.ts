// Checks worksheet_new.rs (ops 1413 blockTemplate, 1414 blankWorksheetTemplate) against blockTemplateTs and
// blankWorksheetTemplateTs, to the bit: the block's three records for bodies, order lists and object lists of 0 to 300
// made-up bytes (and the empty ones), and the blank worksheet and its two children. A hand-off counts and is not compared.
// Run from web/: node --expose-gc --import tsx packages/vwx/src/worksheetNewTemplatesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HandedToTypeScript } from "@rodeo.build/format";
import { blankWorksheetTemplateTs, blockTemplateTs } from "./worksheetNew.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const rnd = rng(1413);

function deepSame(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b) || a.constructor !== b.constructor) return false;
    const x = a as unknown as ArrayLike<number>;
    const y = b as unknown as ArrayLike<number>;
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return false;
    return true;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => deepSame(v, b[i]));
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
    return ka.every((k) => deepSame((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return false;
}

function bytesOf(n: number): Uint8Array {
  return new Uint8Array(Array.from({ length: n }, () => Math.floor(rnd() * 256)));
}

let compared = 0;
let handedOver = 0;
let nonEmpty = 0;
let failures = 0;
const shown: string[] = [];

function check(op: 1413 | 1414, args: unknown[], want: () => unknown, label: string): void {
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
  const w = want();
  nonEmpty++;
  if (!deepSame(got, w)) {
    failures++;
    if (shown.length < 8) shown.push(`${label}: module and TS differ`);
  }
}

const SIZES: [number, number, number][] = [
  [0, 0, 0],
  [0, 1, 2],
  [1, 0, 0],
  [14, 0, 1],
  [300, 300, 300],
  [86, 12, 7],
];
for (const [a, b, c] of SIZES) {
  const body = bytesOf(a);
  const order = bytesOf(b);
  const objects = bytesOf(c);
  check(1413, [body, order, objects], () => blockTemplateTs(body, order, objects), `block ${a}/${b}/${c}`);
}
const ROUNDS = 400;
for (let i = 0; i < ROUNDS; i++) {
  const body = bytesOf(Math.floor(rnd() * 300));
  const order = bytesOf(Math.floor(rnd() * 40));
  const objects = bytesOf(Math.floor(rnd() * 40));
  check(1413, [body, order, objects], () => blockTemplateTs(body, order, objects), `block round ${i}`);
}
for (let i = 0; i < 20; i++) check(1414, [], () => blankWorksheetTemplateTs(), `blank ${i}`);

console.log(`worksheetNewTemplatesWasm: ${compared} cases compared with the module, ${handedOver} handed over, ${nonEmpty} non-empty`);
for (const s of shown) console.log(`  ${s}`);
if (failures) {
  console.log(`worksheetNewTemplatesWasm: ${failures} failures`);
  process.exitCode = 1;
} else console.log("worksheetNewTemplatesWasm: all match");

// timings, warm
{
  const body = bytesOf(120);
  const order = bytesOf(20);
  const objects = bytesOf(20);
  for (let i = 0; i < 200; i++) {
    blankWorksheetTemplateTs();
    wasm.strict(1414, []);
  }
  const N = 5000;
  let t0 = performance.now();
  for (let i = 0; i < N; i++) blankWorksheetTemplateTs();
  const tsUs = ((performance.now() - t0) * 1000) / N;
  t0 = performance.now();
  for (let i = 0; i < N; i++) wasm.strict(1414, []);
  const modUs = ((performance.now() - t0) * 1000) / N;
  console.log(`  blankWorksheetTemplate: ${tsUs.toFixed(2)} us TS / ${modUs.toFixed(2)} us module, per call`);
  t0 = performance.now();
  for (let i = 0; i < N; i++) blockTemplateTs(body, order, objects);
  const bTs = ((performance.now() - t0) * 1000) / N;
  t0 = performance.now();
  for (let i = 0; i < N; i++) wasm.strict(1413, [body, order, objects]);
  const bMod = ((performance.now() - t0) * 1000) / N;
  console.log(`  blockTemplate: ${bTs.toFixed(2)} us TS / ${bMod.toFixed(2)} us module, per call`);
}
