// Checks splice.rs (ops 1220 to 1227) against splice.ts's ...Ts bodies, to the bit: spanOfRuns, joinSpans, transformSplice,
// inOrder, based, sequenced, joinRuns and transformRuns on seeded runs and spans: small whole positions where runs touch,
// overlap, nest and tie, fractions, negatives, -0, NaN, and empty lists. Where the module hands a value over the check counts
// it. Then the time of both sides, warm. Run from web/: node --expose-gc --import tsx packages/vwx/src/spliceWasm.check.ts </dev/null
// (SPLICE_ROUNDS seeded cases of each, default 20,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { based, basedTs, inOrder, inOrderTs, joinRuns, joinRunsTs, joinSpansTs, sequenced, sequencedTs, spanOfRuns, spanOfRunsTs, transformRuns, transformRunsTs, transformSpliceTs, type Span, type Splice } from "./splice.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.SPLICE_ROUNDS ?? 20000);

let failures = 0;
const shown: string[] = [];
const fail = (what: string): void => {
  failures++;
  if (shown.length < 40) shown.push(what);
};
const counts = { compared: 0, handedOver: 0 };

function compare(op: number, input: unknown[], want: () => unknown, label: string): void {
  let got: unknown;
  try {
    got = wasm.strict(op, input);
  } catch (e) {
    if (e instanceof HandedToTypeScript) counts.handedOver++;
    else fail(`${label}: the module threw (${(e as Error).message})`);
    return;
  }
  counts.compared++;
  const d = differ(got, want());
  if (d) fail(`${label}: ${d}`);
}

const rnd = rng(0x5b1c);
const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
const NUMS = [0, -0, 1, 2, 3, 5, -1, -2, 0.5, 7, 10, Number.NaN];
function num(): number {
  const x = rnd();
  if (x < 0.8) return Math.floor(rnd() * 12) - 2;
  if (x < 0.9) return pick(NUMS);
  return (rnd() - 0.5) * 40;
}
function splice(): Splice {
  return { start: num(), del: rnd() < 0.3 ? 0 : Math.floor(rnd() * 5), add: rnd() < 0.3 ? 0 : Math.floor(rnd() * 5) };
}
function runsOf(): Splice[] {
  const n = Math.floor(rnd() * 5);
  return Array.from({ length: n }, () => (rnd() < 0.7 ? splice() : { start: num(), del: num(), add: num() }));
}
function orderedRuns(): Splice[] {
  let at = 0;
  const out: Splice[] = [];
  const n = Math.floor(rnd() * 5);
  for (let i = 0; i < n; i++) {
    const del = rnd() < 0.3 ? 0 : Math.floor(rnd() * 4);
    const add = rnd() < 0.3 ? 0 : Math.floor(rnd() * 4);
    out.push({ start: at + Math.floor(rnd() * 3), del, add });
    at = out[out.length - 1]!.start + add;
  }
  return out;
}
function span(): Span {
  return { s: num(), eb: num(), ea: num() };
}

for (const n of NUMS) {
  compare(1220, [[], n], () => spanOfRunsTs([], n), `spanOfRuns empty ${n}`);
}
for (let k = 0; k < ROUNDS; k++) {
  const runs = rnd() < 0.5 ? orderedRuns() : runsOf();
  const n = num();
  compare(1220, [runs, n], () => spanOfRunsTs(runs, n), `spanOfRuns ${JSON.stringify(runs)} ${n}`);
  const a = span();
  const b = rnd() < 0.2 ? { s: 5, eb: 5, ea: 5 } : span();
  compare(1221, [a, b], () => joinSpansTs(a, b), `joinSpans ${JSON.stringify([a, b])}`);
  const op = splice();
  const prior = splice();
  const opFirst = rnd() < 0.5;
  compare(1222, [op, prior, opFirst], () => transformSpliceTs(op, prior, opFirst), `transformSplice ${JSON.stringify([op, prior, opFirst])}`);
  const rr = rnd() < 0.5 ? orderedRuns() : runsOf();
  compare(1223, [rr], () => inOrderTs(rr), `inOrder ${JSON.stringify(rr)}`);
  compare(1224, [rr], () => basedTs(rr), `based ${JSON.stringify(rr)}`);
  compare(1225, [rr], () => sequencedTs(rr), `sequenced ${JSON.stringify(rr)}`);
  const oa = orderedRuns();
  const ob = rnd() < 0.5 ? orderedRuns() : runsOf();
  compare(1226, [oa, ob], () => joinRunsTs(oa, ob), `joinRuns ${JSON.stringify([oa, ob])}`);
  const ta = rnd() < 0.5 ? orderedRuns() : runsOf();
  const tb = rnd() < 0.5 ? orderedRuns() : runsOf();
  const tOpFirst = rnd() < 0.5;
  compare(1227, [ta, tb, tOpFirst], () => transformRunsTs(ta, tb, tOpFirst), `transformRuns ${JSON.stringify([ta, tb, tOpFirst])}`);
}

// the routed exports agree with their TypeScript bodies too (the module is in use)
for (let k = 0; k < 2000; k++) {
  const runs = orderedRuns();
  if (differ(spanOfRuns(runs, 9), spanOfRunsTs(runs, 9))) fail(`spanOfRuns export ${JSON.stringify(runs)}`);
}
for (let k = 0; k < 2000; k++) {
  const oa = orderedRuns();
  const ob = orderedRuns();
  if (differ(joinRuns(oa, ob), joinRunsTs(oa, ob))) fail(`joinRuns export ${JSON.stringify([oa, ob])}`);
  if (differ(based(oa), basedTs(oa))) fail(`based export ${JSON.stringify(oa)}`);
  if (differ(inOrder(oa), inOrderTs(oa))) fail(`inOrder export ${JSON.stringify(oa)}`);
  if (differ(sequenced(oa), sequencedTs(oa))) fail(`sequenced export ${JSON.stringify(oa)}`);
  if (differ(transformRuns(oa, ob, true), transformRunsTs(oa, ob, true))) fail(`transformRuns export ${JSON.stringify([oa, ob])}`);
}

console.log(`splice: ${counts.compared} compared with the module, ${counts.handedOver} handed to the TypeScript`);

function warm(f: () => unknown): number {
  let best = Infinity;
  for (let round = 0; round < 3; round++) {
    let calls = 0;
    const s = performance.now();
    do {
      f();
      calls++;
    } while (performance.now() - s < 200);
    best = Math.min(best, (performance.now() - s) / calls);
  }
  return best;
}
const RUNS = [
  { start: 3, del: 2, add: 4 },
  { start: 10, del: 0, add: 1 },
  { start: 14, del: 3, add: 0 },
];
const TIMED: [string, () => unknown, () => unknown][] = [
  ["spanOfRuns", () => spanOfRunsTs(RUNS, 40), () => wasm.strict(1220, [RUNS, 40])],
  ["joinRuns", () => joinRunsTs(RUNS, RUNS), () => wasm.strict(1226, [RUNS, RUNS])],
];
for (const [label, ts, mod] of TIMED) {
  const tsUs = warm(ts) * 1000;
  const modUs = warm(mod) * 1000;
  console.log(`${label}: TypeScript ${tsUs.toFixed(3)} µs, module ${modUs.toFixed(3)} µs (warm)`);
}

for (const s of shown) console.log(`FAIL ${s}`);
console.log(failures ? `spliceWasm: ${failures} failures` : "spliceWasm: all match");
if (failures) process.exit(1);
