// Checks stage.wasm (the Rust in ../rust/src/dmx_patch.rs, module 54, ops 5401 to 5405) against dmxPatch.ts's TypeScript
// bodies (patchIssuesTs and so on), on seeded made-up patch rows: devices unpatched (universe or address 0), addresses on
// both sides of 512, footprints of 0 to 600 (a device wider than a universe is left out of a run), fractional footprints,
// channels with spaces, blanks, numbers and duplicates, ids that repeat, runs with every field choice, start values of 0,
// fractions, negatives and NaN, skip sets and missing ids. Compares the routed exports with the TypeScript bodies and with
// main's dmxPatch.ts (dmxPatchMain.ref.ts, frozen) to the bit (Maps and Sets in order, every number, keys in order, via
// differ). Counts the answers the module gave (not NO_WASM). Then times the TypeScript against the module for patchIssues of
// 2,000 rows, with universeCells, freeStart and nextConflict beside it.
// Run from web/:
//   npx tsx packages/stage/src/dmxPatchWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  freeStart,
  freeStartTs,
  nextConflict,
  nextConflictTs,
  type PatchFields,
  type PatchRow,
  patchIssues,
  patchIssuesTs,
  patchRun,
  patchRunTs,
  type PatchSettings,
  universeCells,
  universeCellsTs,
} from "./dmxPatch.ts";
import * as main from "./dmxPatchMain.ref.ts";

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
// freeStart's fast lane (5404): every call must be answered by the module, none handed back to the TypeScript
let freeStartCalls = 0;
let freeStartHandOvers = 0;
// universeCells' fast lane (5402) likewise
let cellsCalls = 0;
let cellsHandOvers = 0;
const realFastInto = wasm.fastInto.bind(wasm);
(wasm as unknown as { fastInto: unknown }).fastInto = (op: number, input: ArrayLike<number>, out: Float64Array, strict?: boolean) => {
  const n = realFastInto(op, input, out, strict);
  if (op === 5404) {
    freeStartCalls++;
    if (n < 0) freeStartHandOvers++;
  }
  if (op === 5402) {
    cellsCalls++;
    if (n < 0 || n > out.length) cellsHandOvers++;
  }
  return n;
};
const probe = wasm.call(5405, [Float64Array.of(0, 1), Float64Array.of(-1)]);
if (probe === NO_WASM) {
  console.log("FAIL stage.wasm did not take op 5405: the module is not in use");
  process.exit(1);
}

let failures = 0;
let answers = 0;
let compared = 0;
let issuesFound = 0;
let landed = 0;
function same(what: string, got: unknown, want: unknown): void {
  compared++;
  const d = differ(got, want);
  if (d !== "") {
    failures++;
    if (failures <= 20) console.log(`FAIL ${what}: ${d}`);
  }
}

// seeded made-up inputs (mulberry32)
let seed = 7;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

const CHANNELS = ["1", "2", "10", " 1", "1 ", "A", "", "  ", "3", "12", "0", "007"];
function makeRows(n: number, universes: number, span: number): PatchRow[] {
  const out: PatchRow[] = [];
  for (let i = 0; i < n; i++) {
    const r = rnd();
    const universe = r < 0.08 ? 0 : r < 0.1 ? NaN : Math.floor(rnd() * universes) + 1;
    const address = rnd() < 0.08 ? 0 : rnd() < 0.02 ? NaN : Math.floor(rnd() * span) + 1;
    const footprint = rnd() < 0.05 ? 0 : rnd() < 0.04 ? 600 : rnd() < 0.05 ? 2.5 : pick([1, 1, 2, 3, 4, 5, 8, 12, 24]);
    const id = rnd() < 0.04 && i > 0 ? out[0].id : `d${i}`; // a few repeated ids
    out.push({ id, channel: pick(CHANNELS), universe, address, footprint });
  }
  return out;
}

const FIELDS: PatchFields[] = ["all", "channel", "address"];

// 1. patchIssues and the cells, across universes
for (let iter = 0; iter < 400; iter++) {
  const rows = makeRows(pick([0, 1, 2, 4, 9, 30, 120]), pick([1, 2, 3]), pick([20, 300, 520]));
  const issues = patchIssues(rows);
  answers++;
  same(`patchIssues ${iter}`, issues, patchIssuesTs(rows));
  same(`patchIssues main ${iter}`, issues, main.patchIssues(rows));
  for (const [, set] of issues) issuesFound += set.size;
  for (const u of [0, 1, 2, 3, NaN]) {
    const cells = universeCells(rows, u);
    answers++;
    same(`universeCells ${iter} u=${u}`, cells, universeCellsTs(rows, u));
    same(`universeCells main ${iter} u=${u}`, cells, main.universeCells(rows, u));
  }
}

// 2. nextConflict: from each row and from null or a missing id
for (let iter = 0; iter < 300; iter++) {
  const rows = makeRows(pick([0, 1, 3, 10, 40]), pick([1, 2, 3]), pick([30, 520]));
  const issues = patchIssues(rows);
  const afters: (string | null)[] = [null, "nope", ...rows.map((r) => r.id)];
  for (const after of afters) {
    const got = nextConflict(rows, issues, after);
    answers++;
    same(`nextConflict ${iter} after=${after}`, got, nextConflictTs(rows, issues, after));
    same(`nextConflict main ${iter} after=${after}`, got, main.nextConflict(rows, main.patchIssues(rows), after));
  }
}

// 3. patchRun: every field choice, starts and increments of odd values, missing and repeated ids, wide devices
for (let iter = 0; iter < 500; iter++) {
  const rows = makeRows(pick([1, 3, 8, 25, 60]), pick([1, 2, 3]), pick([40, 520]));
  const ids: string[] = [];
  const count = pick([0, 1, 3, 10, rows.length + 2]);
  for (let k = 0; k < count; k++) ids.push(rnd() < 0.06 ? "missing" : pick(rows).id);
  const s: PatchSettings = {
    fields: pick(FIELDS),
    channel: pick([1, 0, 12, 2.7, -3, NaN, 500]),
    increment: pick([1, 2, 0, -1, 1.5, NaN, 3]),
    universe: pick([1, 0, 2.7, 3, NaN, 40]),
    address: pick([1, 0, 300, 512, 600, 2.5, NaN]),
  };
  const got = patchRun(rows, ids, s);
  answers++;
  same(`patchRun ${iter}`, got, patchRunTs(rows, ids, s));
  same(`patchRun main ${iter}`, got, main.patchRun(rows, ids, s));
  landed += got.hits.length;
}

// 4. freeStart: spans of odd sizes, skip sets, and rows all of one universe
for (let iter = 0; iter < 500; iter++) {
  const rows = makeRows(pick([0, 1, 4, 20, 90]), pick([1, 2, 4]), pick([30, 520]));
  const skip = new Set<string>();
  for (const r of rows) if (rnd() < 0.2) skip.add(r.id);
  for (const span of [0, 1, 3, 5.5, 64, 512, 600, NaN]) {
    const got = freeStart(rows, span, skip);
    answers++;
    same(`freeStart ${iter} span=${span}`, got, freeStartTs(rows, span, skip));
    same(`freeStart main ${iter} span=${span}`, got, main.freeStart(rows, span, skip));
  }
}
same("freeStart went to the module and was not handed over", freeStartCalls > 0 && freeStartHandOvers === 0, true);
same("universeCells went to the module and was not handed over", cellsCalls > 0 && cellsHandOvers === 0, true);

console.log(`${compared} comparisons, ${answers} routed answers, ${issuesFound} problems and ${landed} landing devices among them, ${failures} differences`);

// Timing: best of 3 warm runs in Node, TypeScript (the bodies) against the module.
function timeIt(label: string, run: () => void, reps: number): void {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) run();
    best = Math.min(best, performance.now() - t0);
  }
  console.log(`${label}: ${((best / reps) * 1000).toFixed(1)} µs per call`);
}
{
  // a patch of 2,000 devices across 4 universes, most of them placed apart
  const big: PatchRow[] = [];
  for (let i = 0; i < 2000; i++) big.push({ id: `b${i}`, channel: String(i + 1), universe: 1 + (i % 4), address: 1 + ((i * 7) % 500), footprint: 1 + (i % 6) });
  timeIt("patchIssues 2,000 rows, TypeScript", () => patchIssuesTs(big), 20);
  timeIt("patchIssues 2,000 rows, module", () => patchIssues(big), 20);
  timeIt("universeCells 2,000 rows, TypeScript", () => universeCellsTs(big, 1), 20);
  timeIt("universeCells 2,000 rows, module", () => universeCells(big, 1), 20);
  const bigIssues = patchIssues(big);
  timeIt("nextConflict 2,000 rows, TypeScript", () => nextConflictTs(big, bigIssues, null), 20);
  timeIt("nextConflict 2,000 rows, module", () => nextConflict(big, bigIssues, null), 20);
  timeIt("freeStart 2,000 rows, TypeScript", () => freeStartTs(big, 24), 200);
  timeIt("freeStart 2,000 rows, module", () => freeStart(big, 24), 200);
}

if (failures > 0) {
  console.log(`${failures} differences`);
  process.exit(1);
}
console.log("dmxPatchWasm.check: all equal");
