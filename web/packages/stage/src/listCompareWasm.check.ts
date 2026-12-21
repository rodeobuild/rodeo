// Checks stage.wasm (the Rust in ../rust/src/list_compare.rs, module 61, op 6101) against listShapes.ts's compareListTs, on
// seeded made-up cable lists and drawings: circuits on the same pair of sockets (once, twice, three times), in either
// direction and with names of other cases, numbers that match, differ, are blank, or repeat; lists with rows the drawing
// lacks, rows whose sockets are not on the drawing, and drawings with circuits the list doesn't name; ids that repeat;
// empty lists and drawings. Compares compareList to compareListTs to the bit (differ, the checks and the unlisted circuits
// in order), and counts the module's own answers. Then times the TypeScript against the module for 300 circuits.
// Run from web/:
//   npx tsx packages/stage/src/listCompareWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { differ, NO_WASM } from "@rodeo.build/format";
import { compareList, compareListTs, type DrawnCircuit, type ListCircuit, type ListEnd } from "./listShapes.ts";
import { wasm } from "./wasm.ts";

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
if (wasm.call(6101, [new Float64Array(0), new Float64Array(0)]) === NO_WASM) {
  console.log("FAIL stage.wasm did not take op 6101: the module is not in use");
  process.exit(1);
}

// count the module's own answers
let moduleAnswers = 0;
const routedCall = wasm.call;
wasm.call = (op, input, options) => {
  const got = routedCall(op, input, options);
  if (got !== NO_WASM) moduleAnswers++;
  return got;
};

let failures = 0;
let compared = 0;
let matched = 0;
let differing = 0;
let missing = 0;
let absent = 0;
function same(what: string, got: unknown, want: unknown): void {
  compared++;
  const d = differ(got, want);
  if (d !== "") {
    failures++;
    if (failures <= 20) console.log(`FAIL ${what}: ${d}`);
  }
}

// seeded made-up inputs (mulberry32)
let seed = 67;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

const DEVICES = ["Dimmer 1", "dimmer 1", "FOH Rack", "Amp", "Mixer", "", "  Stage Box "];
const SOCKETS = ["1", "2", "A", "a", "3", " 2 ", "", "Out"];
const NUMBERS = ["", "1", "2", "10", "1", "3A", " 1 ", "2"];
const ids = Array.from({ length: 40 }, (_, k) => `c${k}`);

function endOf(): ListEnd {
  return { device: pick(DEVICES), socket: pick(SOCKETS) };
}

function makeDrawn(n: number): DrawnCircuit[] {
  const out: DrawnCircuit[] = [];
  for (let k = 0; k < n; k++) {
    out.push({
      id: rnd() < 0.05 && k > 0 ? out[0].id : pick(ids),
      number: pick(NUMBERS),
      source: endOf(),
      destination: endOf(),
      mid: { x: 0, y: 0 },
    });
  }
  return out;
}

function makeList(drawn: readonly DrawnCircuit[], n: number): ListCircuit[] {
  const out: ListCircuit[] = [];
  for (let k = 0; k < n; k++) {
    // most rows name a circuit the drawing has (in either direction), the rest name ones it doesn't
    const base = drawn.length > 0 && rnd() < 0.7 ? pick(drawn) : null;
    const flip = rnd() < 0.5;
    out.push({
      row: k + 1,
      number: pick(NUMBERS),
      cable: pick(["", "XLR", "SC"]),
      source: base ? (flip ? base.destination : base.source) : endOf(),
      destination: base ? (flip ? base.source : base.destination) : endOf(),
    });
  }
  return out;
}

// has: whether a socket is on the drawing (a set of the drawing's ends, in some runs)
function hasOf(drawn: readonly DrawnCircuit[]): (e: ListEnd) => boolean {
  const on = new Set<string>();
  for (const c of drawn) {
    on.add(`${c.source.device.trim().toLowerCase()}\n${c.source.socket.trim().toLowerCase()}`);
    if (rnd() < 0.9) on.add(`${c.destination.device.trim().toLowerCase()}\n${c.destination.socket.trim().toLowerCase()}`);
  }
  return (e) => on.has(`${e.device.trim().toLowerCase()}\n${e.socket.trim().toLowerCase()}`);
}

for (let iter = 0; iter < 800; iter++) {
  const drawn = makeDrawn(pick([0, 1, 2, 4, 9, 30]));
  const list = makeList(drawn, pick([0, 1, 3, 8, 25]));
  const has = hasOf(drawn);
  const got = compareList(list, drawn, has);
  const want = compareListTs(list, drawn, has);
  for (const c of got.checks) {
    if (c.kind === "ok") matched++;
    else if (c.kind === "number") differing++;
    else if (c.kind === "missing") missing++;
    else absent++;
  }
  same(`compareList ${iter}`, got, want);
}

console.log(`${compared} comparisons, ${matched} ok, ${differing} numbers differ, ${missing} missing, ${absent} absent among the rows, ${moduleAnswers} module answers, ${failures} differences`);
if (moduleAnswers === 0) {
  failures++;
  console.log("FAIL the module never answered: it was not compared");
}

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
  const drawn: DrawnCircuit[] = Array.from({ length: 300 }, (_, k) => ({ id: `c${k}`, number: String(k + 1), source: { device: `D${k % 40}`, socket: String(k % 7) }, destination: { device: `E${k % 53}`, socket: String(k % 5) }, mid: { x: 0, y: 0 } }));
  const list: ListCircuit[] = drawn.map((d, k) => ({ row: k + 1, number: d.number, cable: "", source: d.source, destination: d.destination }));
  const has = (e: ListEnd): boolean => e.device.length > 1;
  timeIt("compareList 300 circuits, TypeScript", () => compareListTs(list, drawn, has), 50);
  timeIt("compareList 300 circuits, module", () => compareList(list, drawn, has), 50);
}

if (failures > 0) {
  console.log(`${failures} differences`);
  process.exit(1);
}
console.log("listCompareWasm.check: all equal");
