// Checks helvetica.rs's batch op (1428 helveticaWidths) against helveticaWidthTs mapped over the same lines, to the bit: empty
// lists, one line, 10,000 lines, the edges of the table, astral characters, and strings with an unpaired surrogate (these
// hand over to the TypeScript, as the single call does). A hand-off counts and is not compared.
// Run from web/: node --expose-gc --import tsx packages/vwx/src/helveticaBatchWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { helveticaWidthsTs } from "./helvetica.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

// an unpaired surrogate: a high one not followed by a low one, or a low one not preceded by a high one
const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

const rnd = rng(1428);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const EDGE = [" ", "\u0000", "\u001f", "~", "\u007f", "é", "ÿ", "’", "😀", "\ud800", "\udfff", "\n", "\t", ""];

function randomLine(): string {
  const n = Math.floor(rnd() * 20);
  let s = "";
  for (let i = 0; i < n; i++) {
    const r = rnd();
    if (r < 0.7) s += String.fromCharCode(32 + Math.floor(rnd() * 95));
    else if (r < 0.9) s += pick(EDGE);
    else s += String.fromCharCode(Math.floor(rnd() * 0x10000));
  }
  return s;
}

const counts = { batches: 0, lines: 0, handedOver: 0, compared: 0 };
let failures = 0;
const shown: string[] = [];

function check(texts: string[], bold: boolean | undefined, label: string): void {
  const args = bold === undefined ? [texts, undefined] : [texts, bold];
  const hasLone = texts.some((t) => LONE.test(t));
  if (hasLone) {
    counts.handedOver++;
    if (wasm.call(1428, args) !== NO_WASM) {
      failures++;
      if (shown.length < 10) shown.push(`${label}: a list with an unpaired surrogate did not hand over`);
    }
    return;
  }
  counts.batches++;
  counts.lines += texts.length;
  let got: unknown;
  try {
    got = wasm.strict(1428, args);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      counts.handedOver++;
      return;
    }
    failures++;
    if (shown.length < 10) shown.push(`${label}: the module threw (${(e as Error).message})`);
    return;
  }
  counts.compared++;
  const want = helveticaWidthsTs(texts, bold);
  const g = got as number[];
  let same = Array.isArray(g) && g.length === want.length;
  for (let i = 0; same && i < want.length; i++) if (!Object.is(g[i], want[i])) same = false;
  if (!same) {
    failures++;
    if (shown.length < 10) shown.push(`${label}: module and TypeScript differ (${g?.length} against ${want.length} lines)`);
  }
}

// fixed cases
check([], false, "empty list, regular");
check([], true, "empty list, bold");
check([], undefined, "empty list, bold omitted");
check([""], false, "one empty line");
check(["Hello, world"], true, "one line, bold");
check(["AaZz", "0123456789", "", "~\u007f\u0080", "😀😀"], undefined, "several lines, bold omitted");
check([" ", "\u0000", "\u001f", "\u007f", "é", "ÿ"], false, "edges of the table and above it");
check(["x\ud800y"], false, "an unpaired surrogate hands over");
check(["fine", "\udfff"], true, "a low surrogate on its own hands over");

// random lists, both fonts
for (let i = 0; i < 300; i++) {
  const n = Math.floor(rnd() * 12);
  const lines = Array.from({ length: n }, randomLine);
  check(lines, rnd() < 0.5 ? undefined : rnd() < 0.5, `random list ${i}`);
}

// 10,000 lines in one call
{
  // the big lists keep to whole characters, so the module (not the hand-over) takes them
  const big = Array.from({ length: 10000 }, () => randomLine().replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "?"));
  check(big, false, "10,000 lines, regular");
  check(big, true, "10,000 lines, bold");
}

console.log(`helveticaBatch: ${counts.compared} lists compared with the module (${counts.lines} lines), ${counts.handedOver} handed over`);
for (const s of shown) console.log(`  ${s}`);
if (failures) {
  console.log(`helveticaBatch: ${failures} failures`);
  process.exitCode = 1;
} else console.log("helveticaBatch: all match");
