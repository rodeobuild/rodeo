// Checks jt.wasm's lzmaPropsFromByte (operation 7) against lzma.ts's lzmaPropsFromByteTs: every byte 0 to 255, a seeded
// run of made-up numbers (negative, fractions, large), and odd values (-0, NaN, Infinity) that the module must hand over.
// Each value the module reads is compared with Object.is field by field; each refusal must be the TypeScript's refusal in
// the same words. Run from web/:
//   npx tsx packages/jt/src/lzmaWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { HandedToTypeScript, differ } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { lzmaPropsFromByteTs } from "./lzma.ts";

await wasm.use(readFileSync(new URL("../jt.wasm", import.meta.url)));

type Outcome = { kind: "handed" } | { kind: "value"; value: unknown } | { kind: "throws"; message: string };

function module(b: number): Outcome {
  try {
    return { kind: "value", value: wasm.strict(7, b) };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return { kind: "handed" };
    return { kind: "throws", message: (e as Error).message };
  }
}
function ts(b: number): Outcome {
  try {
    return { kind: "value", value: lzmaPropsFromByteTs(b) };
  } catch (e) {
    return { kind: "throws", message: (e as Error).message };
  }
}

let compared = 0;
let read = 0;
let handed = 0;
let refused = 0;
let failures = 0;
function fail(what: string): void {
  failures++;
  if (failures <= 20) console.log(`FAIL ${what}`);
}
function check(b: number, what: string): void {
  compared++;
  const m = module(b);
  if (m.kind === "handed") {
    handed++;
    return;
  }
  const t = ts(b);
  if (m.kind === "throws") {
    if (t.kind !== "throws" || t.message !== m.message) fail(`${what} ${b}: module throws ${m.message}, TypeScript ${JSON.stringify(t)}`);
    else refused++;
    return;
  }
  if (t.kind !== "value") {
    fail(`${what} ${b}: module gave a value, TypeScript ${JSON.stringify(t)}`);
    return;
  }
  const d = differ(m.value, t.value, `${what} ${b}`);
  if (d) fail(d);
  else read++;
}

for (let b = 0; b < 256; b++) check(b, "byte");
for (const b of [-1, -0, 0.5, 255.5, 256, 1000, -256, NaN, Infinity, -Infinity, 1e300, 224.0000001]) check(b, "odd");

let seed = 11;
const rand = (): number => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return seed / 4294967296;
};
for (let i = 0; i < 100000; i++) check(rand() < 0.5 ? Math.floor(rand() * 300) - 20 : (rand() - 0.5) * 600, "made-up");

console.log(`lzmaPropsFromByte: ${compared} compared, ${read} read by the module, ${refused} refused alike, ${handed} handed to the TypeScript`);
if (failures) {
  console.log(`${failures} failures`);
  process.exit(1);
}
console.log("lzmaWasm: all matched");
