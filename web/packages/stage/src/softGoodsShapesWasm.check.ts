// Checks stage.wasm (the Rust in ../rust/src/soft_goods_shapes.rs, module 27, op 2701) against softGoodsShapes.ts's
// softGoodsTs, on seeded made-up runs: curtains (opening none, left, right, centre), borders (either side, adjusted ends),
// pipe drapes (single and double wall, sliders, base plates round and square, the ends' hardware), simple and pleated,
// flipped, ghosted, with and without breaks, overlaps, tracks and centre lines, open and closed paths (with repeated
// points). Also the refusals: a path of one point, a settings problem, too many pleats, too many uprights, too many drapes
// (the TypeScript refuses the same), and bad numbers (handed to the TypeScript). Compares the routed export with the
// TypeScript body, the same to the bit, and counts the module's answers (a call the module hands back is not an answer).
// Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/softGoodsShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { softGoods, softGoodsTs, type SoftGoods, type SoftGoodsFunction, type CurtainOpening, type EndMarks } from "./softGoodsShapes.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// calls made, and the ones the module answered (not handed back to the TypeScript)
const calls = new Map<number, number>();
const answers = new Map<number, number>();
const realCall = wasm.call.bind(wasm);
(wasm as unknown as { call: unknown }).call = (op: number, args: unknown[]) => {
  calls.set(op, (calls.get(op) ?? 0) + 1);
  const out = realCall(op, args as never);
  if (out !== NO_WASM) answers.set(op, (answers.get(op) ?? 0) + 1);
  return out;
};

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Two values the same to the bit (NaN and -0 included), arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const rnd = prng(27001);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const chance = (p: number): boolean => rnd() < p;
const finite = (xs: readonly number[]): boolean => xs.every(Number.isFinite);

type P = { x: number; y: number };
const COORDS = [0, 1500, 3000, 4200.5, 6000, -900, 800];
const FUNCTIONS: SoftGoodsFunction[] = ["curtain", "border", "pipeDrape"];
const OPENINGS: CurtainOpening[] = ["none", "left", "right", "centre"];
const ENDS: EndMarks[] = ["none", "start", "end", "both"];

/** a made-up run of 2 to 5 points, sometimes repeating a point or closing back on its first */
function path(valid: boolean): P[] {
  const n = 2 + Math.floor(rnd() * 4);
  const pts: P[] = [];
  for (let i = 0; i < n; i++) {
    if (i > 0 && chance(0.1)) pts.push({ ...pts[i - 1]! });
    else pts.push({ x: pick(COORDS), y: pick(COORDS) });
  }
  if (chance(0.25) && pts.length > 2) pts.push({ ...pts[0]! });
  if (!valid && chance(0.4)) pts[Math.floor(rnd() * pts.length)] = { x: NaN, y: 0 };
  return pts;
}

/** made-up settings: valid most of the time, with the limits and problems reached now and then */
function settings(valid: boolean): SoftGoods {
  const fn = pick(FUNCTIONS);
  return {
    fn,
    centreline: chance(0.3),
    markers: pick(ENDS),
    pipe: chance(0.3),
    track: chance(0.3),
    trackWidth: valid ? pick([200, 400]) : pick([0, -10]),
    opening: pick(OPENINGS),
    openingWidth: pick([0, 1000, 2500, 10000]),
    centreOverlap: pick([0, 200, 600]),
    ghost: chance(0.4),
    reverse: chance(0.5),
    adjustStart: pick([0, 300, -100]),
    adjustEnd: pick([0, 300, 150]),
    stockWidth: valid ? pick([300, 600, 900, 1200]) : pick([0, 40, 0.5]),
    minOverlap: pick([0, 50, 100]),
    fullness: pick([0, 25, 50, 100]),
    breaks: chance(0.5),
    overlaps: chance(0.5),
    simple: chance(0.3),
    pleatWidth: valid ? pick([50, 100, 200]) : pick([0, 0.5]),
    pleatDepth: valid ? pick([50, 100, 150]) : pick([0, -40]),
    flip: chance(0.3),
    doubleWall: fn === "pipeDrape" && chance(0.4),
    sliders: chance(0.6),
    sliderLength: valid ? pick([1000, 2500, 4000]) : pick([0, 1]),
    baseSize: valid ? pick([100, 300]) : pick([0, 50]),
    baseRound: chance(0.5),
    endHardware: pick(ENDS),
  };
}

const TARGET = 1500;
let cases = 0;
let valid = 0;
let answered = 0;
let planned = 0;
let refused = 0;
let refusedBy = new Map<string, number>();
for (let n = 0; n < 60000 && (cases < TARGET || valid < 1000); n++) {
  const isValid = chance(0.92);
  const pts = path(isValid);
  const closed = chance(0.35);
  const g = settings(isValid);
  const before = answers.get(2701) ?? 0;
  const ts = softGoodsTs(pts, closed, g);
  const routed = softGoods(pts, closed, g);
  check(same(routed, ts), `softGoods ${JSON.stringify([pts, closed, g])}`);
  const got = (answers.get(2701) ?? 0) - before;
  answered += got;
  cases++;
  // by what the numbers are, not by the case's label
  const flat = [...pts.flatMap((q) => [q.x, q.y]), g.stockWidth, g.fullness, g.minOverlap, g.pleatWidth, g.pleatDepth, g.sliderLength, g.baseSize, g.trackWidth, g.openingWidth, g.centreOverlap, g.adjustStart, g.adjustEnd];
  if (finite(flat)) {
    valid++;
    check(got === 1, `softGoods went to the module (${JSON.stringify([pts, closed, g])})`);
  } else {
    check(got === 0, `softGoods with a bad number was handed to the TypeScript (${JSON.stringify(g)})`);
  }
  if (typeof ts === "string") {
    refused++;
    refusedBy.set(ts.slice(0, 40), (refusedBy.get(ts.slice(0, 40)) ?? 0) + 1);
  } else {
    planned++;
  }
}

// the refusals in a row, each both bodies (a message, or a plan the limit allows)
const base: SoftGoods = {
  fn: "curtain", centreline: false, markers: "none", pipe: false, track: false, trackWidth: 0, opening: "none", openingWidth: 0,
  centreOverlap: 0, ghost: false, reverse: false, adjustStart: 0, adjustEnd: 0, stockWidth: 600, minOverlap: 50, fullness: 50,
  breaks: true, overlaps: true, simple: false, pleatWidth: 100, pleatDepth: 80, flip: false, doubleWall: false, sliders: false,
  sliderLength: 2500, baseSize: 100, baseRound: false, endHardware: "none",
};
const longRun: P[] = [{ x: 0, y: 0 }, { x: 60000, y: 0 }];
const cases2: [string, P[], boolean, SoftGoods][] = [
  ["one point", [{ x: 0, y: 0 }], false, base],
  ["a problem: no pleat width", [{ x: 0, y: 0 }, { x: 3000, y: 0 }], false, { ...base, pleatWidth: 0 }],
  ["too many pleats", longRun, false, { ...base, pleatWidth: 0.01, stockWidth: 600 }],
  ["too many uprights", longRun, false, { ...base, fn: "pipeDrape", sliderLength: 1 }],
  ["too many drapes", longRun, false, { ...base, stockWidth: 0.01, minOverlap: 0, fullness: 0 }],
  ["a pipe drape, double wall, closed", [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 0 }], true, { ...base, fn: "pipeDrape", doubleWall: true, sliders: true, sliderLength: 1500, baseRound: true, centreline: true, pipe: true, track: true, trackWidth: 300, endHardware: "both" }],
  ["a border on the right, adjusted ends", [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 2000 }], false, { ...base, fn: "border", reverse: true, adjustStart: 200, adjustEnd: 400, markers: "both", ghost: true, opening: "left", openingWidth: 800 }],
  ["a centre opening, ghost", [{ x: 0, y: 0 }, { x: 6000, y: 0 }], false, { ...base, opening: "centre", openingWidth: 1500, centreOverlap: 200, ghost: true, centreline: true, pipe: true }],
];
for (const [what, pts, closed, g] of cases2) {
  const before = answers.get(2701) ?? 0;
  const ts = softGoodsTs(pts, closed, g);
  const routed = softGoods(pts, closed, g);
  check(same(routed, ts), `softGoods (${what})`);
  check((answers.get(2701) ?? 0) === before + 1, `softGoods (${what}) went to the module`);
  if (typeof ts === "string") console.log(`  ${what}: ${ts.slice(0, 70)}`);
  else console.log(`  ${what}: ${ts.drapes} drapes, ${ts.uprights} uprights, ${ts.lines.length} lines, ${ts.outlines.length} outlines`);
}

// timing: a typical curtain (a 6 m run, opening, pleated) and a typical pipe drape (a 4-corner run)
const typicalCurtain: SoftGoods = { ...base, opening: "centre", openingWidth: 1500, centreOverlap: 100, ghost: true, pleatWidth: 100, pleatDepth: 80, stockWidth: 600, fullness: 50, minOverlap: 50 };
const typicalPath: P[] = [{ x: 0, y: 0 }, { x: 6000, y: 0 }];
const typicalPipe: SoftGoods = { ...base, fn: "pipeDrape", sliders: true, sliderLength: 2500, baseSize: 100, endHardware: "none", doubleWall: true, pleatDepth: 60 };
const typicalPipePath: P[] = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 9000, y: 4000 }];
const reps = 300;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const curtainTs = timeOf(() => softGoodsTs(typicalPath, false, typicalCurtain));
const curtainWasm = timeOf(() => softGoods(typicalPath, false, typicalCurtain));
const pipeTs = timeOf(() => softGoodsTs(typicalPipePath, false, typicalPipe));
const pipeWasm = timeOf(() => softGoods(typicalPipePath, false, typicalPipe));
check(same(softGoods(typicalPath, false, typicalCurtain), softGoodsTs(typicalPath, false, typicalCurtain)), "the typical curtain agrees");
check(same(softGoods(typicalPipePath, false, typicalPipe), softGoodsTs(typicalPipePath, false, typicalPipe)), "the typical pipe drape agrees");
console.log(`timing, softGoods typical curtain (6 m, centre opening, pleated, ghost): ${(curtainTs * 1000).toFixed(2)} µs TypeScript, ${(curtainWasm * 1000).toFixed(2)} µs module (routed)`);
console.log(`timing, softGoods typical pipe drape (4-corner run, double wall, sliders): ${(pipeTs * 1000).toFixed(2)} µs TypeScript, ${(pipeWasm * 1000).toFixed(2)} µs module (routed)`);
console.log(`softGoods: ${cases} cases, ${planned} planned, ${refused} refused (${[...refusedBy].map(([k, v]) => `${v} "${k.slice(0, 24)}"`).join(", ")}), ${valid} valid compared, module answers ${answers.get(2701) ?? 0} (calls ${calls.get(2701) ?? 0})`);
console.log(`softGoods: failures ${failures}`);
if (failures) process.exit(1);
console.log("all checks passed");
