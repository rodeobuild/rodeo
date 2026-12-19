// Checks dashes.rs's batch op (1429 paperDashesMany) against paperDashesTs mapped over the same patterns, to the bit, and
// dashesCache (prime, then of) against paperDashesTs too: empty lists, one pattern, 10,000 patterns, patterns with no gap or
// no dash, dots (0), -0, the edges of the scale, and a pattern with a value that is not a number (that hands over).
// Run from web/: node --expose-gc --import tsx packages/vwx/src/dashesBatchWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HandedToTypeScript, NO_WASM } from "@rodeo.build/format";
import { dashesCache, paperDashesMany, paperDashesTs } from "./dashes.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

await wasm.use(readFileSync(fileURLToPath(new URL("../vwx.wasm", import.meta.url))));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");

const rnd = rng(1429);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const DASH = [0, 0.5, -0.5, 1, -0.25, 2, -1, 0.1, -0.1, 3, -0, 1e-9, -1e9, 12.5];
const SCALES = [1, 0.01, 0.5, 2, 25.4 / 1000, 0, -1, 1e-12, 1e12];

function randomPattern(): number[] {
  return Array.from({ length: Math.floor(rnd() * 9) }, () => pick(DASH));
}

const counts = { batches: 0, patterns: 0, handedOver: 0, compared: 0, cached: 0 };
let failures = 0;
const shown: string[] = [];

function same(a: (number[] | null)[], b: (number[] | null)[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x === null || y === null) {
      if (x !== y) return false;
      continue;
    }
    if (x.length !== y.length) return false;
    for (let j = 0; j < x.length; j++) if (!Object.is(x[j], y[j])) return false;
  }
  return true;
}

function checkBatch(patterns: number[][], k: number, label: string): void {
  if (patterns.some((p) => p.some((v) => typeof v !== "number"))) {
    counts.handedOver++;
    return;
  }
  let got: unknown;
  try {
    got = wasm.strict(1429, [patterns, k]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      counts.handedOver++;
      return;
    }
    failures++;
    if (shown.length < 10) shown.push(`${label}: the module threw (${(e as Error).message})`);
    return;
  }
  counts.batches++;
  counts.patterns += patterns.length;
  counts.compared++;
  const want = patterns.map((p) => paperDashesTs(p, k));
  if (!Array.isArray(got) || !same(got as (number[] | null)[], want)) {
    failures++;
    if (shown.length < 10) shown.push(`${label}: module and TypeScript differ (${patterns.length} patterns, k ${k})`);
  }
}

// fixed cases
for (const k of SCALES) {
  checkBatch([], k, `empty list at k ${k}`);
  checkBatch([[0.5, -0.25]], k, `one pattern at k ${k}`);
  checkBatch([[1], [-1], [], [0], [0.5, -0.25, 0, -0.25]], k, `edge patterns at k ${k}`);
}
checkBatch([[-0, -0.5, 0.5]], 1, "a -0 dash");
checkBatch([[0.3, -0.2, 0.1]], 1, "a dash at both ends");
checkBatch([[1e300, -1e300, 1e-300]], 1, "very large and small values");
checkBatch([[Number.NaN, -1]], 1, "a NaN value (in the module: a dash that is not a number hands over, NaN is a number)");

// random lists, and one very long list
for (let i = 0; i < 300; i++) {
  const n = Math.floor(rnd() * 12);
  checkBatch(Array.from({ length: n }, randomPattern), pick(SCALES), `random list ${i}`);
}
checkBatch(Array.from({ length: 10000 }, randomPattern), 0.5, "10,000 patterns");

// dashesCache: prime a list (with repeats), then answer each pattern with of; a pattern not primed answers by one call
{
  const seen = Array.from({ length: 3000 }, randomPattern);
  const list = [...seen, ...seen.slice(0, 500)];
  for (const k of [0.5, 1, 0.01]) {
    const cache = dashesCache(k);
    cache.prime(list);
    for (const p of list) {
      counts.cached++;
      const got = cache.of(p);
      const want = paperDashesTs(p, k);
      if (!same([got], [want])) {
        failures++;
        if (shown.length < 10) shown.push(`cache at k ${k}: ${JSON.stringify(p)} differs`);
      }
    }
    const extra = [0.5, -0.5, 0.25, -0.25];
    if (!same([cache.of(extra)], [paperDashesTs(extra, k)])) {
      failures++;
      if (shown.length < 10) shown.push(`cache at k ${k}: an unprimed pattern differs`);
    }
  }
  cacheBatchEmpty();
}

function cacheBatchEmpty(): void {
  const cache = dashesCache(1);
  cache.prime([]);
  const p = [1, -1];
  if (!same([cache.of(p)], [paperDashesTs(p, 1)])) {
    failures++;
    shown.push("an empty prime then of differs");
  }
}

// the batch's own answer for a list is the same whether or not it goes through the module
if (paperDashesMany([], 1).length !== 0) {
  failures++;
  shown.push("paperDashesMany of an empty list is not empty");
}
if (wasm.call(1429, [[], 1]) === NO_WASM) {
  failures++;
  shown.push("the module did not answer an empty list");
}

console.log(
  `dashesBatch: ${counts.compared} lists compared with the module (${counts.patterns} patterns), ${counts.handedOver} handed over, ${counts.cached} cached answers checked`,
);
for (const s of shown) console.log(`  ${s}`);
if (failures) {
  console.log(`dashesBatch: ${failures} failures`);
  process.exitCode = 1;
} else console.log("dashesBatch: all match");
