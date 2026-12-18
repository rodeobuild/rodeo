// Checks helvetica.rs (op 1407) against helvetica.ts's helveticaWidthTs, to the bit: made-up lines of printable ASCII, control
// codes, the edges of the table (31, 32, 126, 127), accented and astral characters (a surrogate pair is one code point),
// lone surrogates, the empty line, and both fonts (bold true, false and omitted). A hand-off counts and is not compared.
// Run from web/: node --expose-gc --import tsx packages/vwx/src/helveticaWasm.check.ts </dev/null (HELV_ROUNDS, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { helveticaWidthTs } from "./helvetica.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

// an unpaired surrogate: a high one not followed by a low one, or a low one not preceded by a high one
const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

const rnd = rng(1407);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const EDGE = [" ", "\u0000", "\u001f", " ", "~", "\u007f", "é", "ÿ", "’", "😀", "\ud800", "\udfff", "\n", "\t"];

function randomText(): string {
  const n = Math.floor(rnd() * 24);
  let s = "";
  for (let i = 0; i < n; i++) {
    const r = rnd();
    if (r < 0.7) s += String.fromCharCode(32 + Math.floor(rnd() * 95));
    else if (r < 0.9) s += pick(EDGE);
    else s += String.fromCharCode(Math.floor(rnd() * 0x10000));
  }
  return s;
}

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, handedOver: 0, nonEmpty: 0 };

const fixed = ["", "Hello, world", "0123456789", "AaZz", "😀😀", "x\ud800y", "~\u007f\u0080"];
const cases: [string, boolean | undefined][] = [];
for (const t of fixed) for (const b of [false, true, undefined]) cases.push([t, b]);
for (let i = 0; i < Number(process.env.HELV_ROUNDS ?? 20000); i++) {
  const bold = rnd() < 0.5 ? undefined : rnd() < 0.5;
  cases.push([randomText(), bold]);
}

for (const [text, bold] of cases) {
  // a string with an unpaired surrogate cannot be passed to the module: the bridge hands it to the TypeScript (NO_WASM,
  // as wasm.call gives), so it counts as a hand-over; strict would throw a TypeError for it
  if (LONE.test(text)) {
    counts.handedOver++;
    if (wasm.call(1407, bold === undefined ? [text, undefined] : [text, bold]) !== NO_WASM) {
      failures++;
      if (shown.length < 10) shown.push(`${JSON.stringify(text)}: the bridge did not hand a lone surrogate over`);
    }
    continue;
  }
  let got: unknown;
  try {
    got = wasm.strict(1407, bold === undefined ? [text, undefined] : [text, bold]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      counts.handedOver++;
      continue;
    }
    failures++;
    if (shown.length < 10) shown.push(`${JSON.stringify(text)} bold ${bold}: the module threw (${(e as Error).message})`);
    continue;
  }
  counts.compared++;
  const want = helveticaWidthTs(text, bold);
  if (want !== 0) counts.nonEmpty++;
  if (!Object.is(got, want)) {
    failures++;
    if (shown.length < 10) shown.push(`${JSON.stringify(text)} bold ${bold}: module ${String(got)}, TypeScript ${want}`);
  }
}

console.log(`helveticaWasm: ${counts.compared} cases compared with the module, ${counts.handedOver} handed over, ${counts.nonEmpty} non-zero widths`);
for (const s of shown) console.log(`  ${s}`);
if (failures) {
  console.log(`helveticaWasm: ${failures} failures`);
  process.exitCode = 1;
} else console.log("helveticaWasm: all match");

// timings, warm
{
  const text = "The quick brown fox jumps over the lazy dog 0123456789 ".repeat(20);
  for (let i = 0; i < 200; i++) {
    helveticaWidthTs(text, false);
    wasm.strict(1407, [text, false]);
  }
  const N = 5000;
  let t0 = performance.now();
  for (let i = 0; i < N; i++) helveticaWidthTs(text, false);
  const tsUs = ((performance.now() - t0) * 1000) / N;
  t0 = performance.now();
  for (let i = 0; i < N; i++) wasm.strict(1407, [text, false]);
  const modUs = ((performance.now() - t0) * 1000) / N;
  console.log(`  helveticaWidth (1,180 characters): ${tsUs.toFixed(2)} us TS / ${modUs.toFixed(2)} us module, per call`);
}
