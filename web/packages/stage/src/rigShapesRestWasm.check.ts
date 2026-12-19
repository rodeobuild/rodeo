// Checks stage.wasm (the Rust in ../rust/src/rig_shapes.rs, module 21, ops 2105 to 2114) against rigShapes.ts's TypeScript
// bodies, on seeded made-up inputs: flatLadder, standingLadder, lightingPipe (its offsets from geom, which the TypeScript
// makes before the call), distributedLoad, bridle, and the symbols riggingPoint, hoist, hoistOrigin, pointLoad and basePlate
// (their geometry from the module, their texts from TypeScript). Compares each routed export with its TypeScript body, the
// same to the bit, and counts the module's answers (through wasm.call), so a silent hand-off cannot pass. Messages are
// compared too. Then times the TypeScript against the module for a typical object.
// Run from web/:
//   npx tsx packages/stage/src/rigShapesRestWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import {
  basePlate,
  basePlateTs,
  bridle,
  bridleTs,
  distributedLoad,
  distributedLoadTs,
  flatLadder,
  flatLadderTs,
  hoist,
  hoistOrigin,
  hoistOriginTs,
  hoistTs,
  lightingPipe,
  lightingPipeTs,
  pointLoad,
  pointLoadTs,
  riggingPoint,
  riggingPointTs,
  standingLadder,
  standingLadderTs,
  type BridleHeights,
  type BridleType,
  type HoistPosition,
  type Ladder,
  type LadderGuide,
  type LadderVerticals,
  type Pipe,
  type PipeEnds,
  type TickKind,
  type TickOrigin,
} from "./rigShapes.ts";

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

/** Counts the module's answers per operation: the calls go through wasm.call, so a hand-off to TypeScript shows. */
const moduleCalls = new Map<number, number>();
const realCall = wasm.call.bind(wasm);
(wasm as unknown as { call: unknown }).call = (op: number, args: unknown[]) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  return realCall(op, args as never);
};
const callsOf = (op: number): number => moduleCalls.get(op) ?? 0;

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

const rnd = prng(21005);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const chance = (p: number): boolean => rnd() < p;
type Pt = { x: number; y: number };

const COORDS = [0, 50, 120.5, 400, 800, -250, 1500, 3000, 4200.5, -900];
const LABELS = [[], ["LX1"], ["Ab", "  ", "C-22"], ["one", "two", "three"], [""]];
/** Mostly valid numbers, sometimes not (so the messages and the bad-number paths are compared too). */
const num = (valid: readonly number[], bad: readonly number[], p = 0.85): number => (chance(p) ? pick(valid) : pick(bad));
const pt = (): Pt => ({ x: num(COORDS, [NaN, Infinity]), y: num(COORDS, [NaN, Infinity]) });
/** a path of 2 to 5 points: mostly spread out, sometimes two the same */
function pathCase(): Pt[] {
  const n = pick([2, 2, 3, 4, 5, 1]);
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) pts.push(i > 0 && chance(0.05) ? { ...pts[i - 1]! } : pt());
  return pts;
}

// flatLadder and standingLadder
const VERTICALS: LadderVerticals[] = ["both", "left", "right", "none"];
const GUIDES: LadderGuide[] = ["centre", "inside", "outside"];
function ladderCase(): Ladder {
  return {
    rungs: num([1, 2, 3, 8, 12.5, 40, 500], [0, 501, NaN, -3]),
    double: chance(0.5),
    rungDiameter: num([20, 35, 50], [0, -4, NaN]),
    sideDiameter: num([40, 60, 90], [0, -2, NaN]),
    verticals: pick(VERTICALS),
    guides: pick(GUIDES),
  };
}

// lightingPipe
const ENDS: PipeEnds[] = ["none", "start", "end", "both"];
const TICKS: TickKind[] = ["none", "line", "dot"];
const ORIGINS: TickOrigin[] = ["centre", "split"];
function pipeCase(): Pipe {
  return {
    double: chance(0.5),
    diameter: num([50, 100, 200.5], [0, -10, NaN]),
    ends: pick(ENDS),
    centreline: chance(0.5),
    direction: chance(0.5),
    ticks: pick(TICKS),
    centers: num([300, 500, 1200], [0, -1, NaN, 0.5], 0.9),
    tickSize: num([20, 60, 120], [0, -3, NaN]),
    offset: pick([0, 100, -200, 1000]),
    origin: pick(ORIGINS),
  };
}

// bridle
const BRIDLE_TYPES: BridleType[] = ["two", "three", "reversed"];
const LEG_COUNTS: Record<BridleType, number> = { two: 2, three: 3, reversed: 2 };
function bridleCase(): { type: BridleType; apex: Pt; legs: Pt[]; h: BridleHeights } {
  const type = pick(BRIDLE_TYPES);
  const legs: Pt[] = [];
  for (let i = 0; i < LEG_COUNTS[type]; i++) legs.push(chance(0.9) ? { x: pick([-2500, -1200, 1200, 2600, 3300]), y: pick([0, 400, -800, 1500]) } : pt());
  return {
    type,
    apex: { x: pick([0, 300, -400]), y: pick([0, 500]) },
    legs,
    h: { rigging: num([3000, 4500, 6000], [NaN, 1000]), apex: num([2000, 3500], [NaN, 5000]), trim: num([800, 1200], [NaN, 4000]) },
  };
}

// the symbols
const HOIST_POSITIONS: HoistPosition[] = ["up", "down", "none"];
const LABEL_IDS = ["", "H1", " H-22 ", "hoist"];
const LEGENDS = ["", "2T", " 1.2 kN "];

let flatValid = 0;
let flatDrawn = 0;
let standingValid = 0;
let standingDrawn = 0;
let pipeValid = 0;
let pipeDrawn = 0;
let loadValid = 0;
let loadDrawn = 0;
let bridleValid = 0;
let bridleDrawn = 0;
let symbolsValid = 0;
let symbolsDrawn = 0;

const TARGET = 1200;

for (let n = 0; n < 60000 && (flatValid < TARGET || standingValid < TARGET || pipeValid < TARGET || loadValid < TARGET || bridleValid < TARGET || symbolsValid < TARGET); n++) {
  // flat ladder: the rectangle from two corners
  const a = pt();
  const b = pt();
  const l = ladderCase();
  if (flatValid < TARGET) {
    const before = callsOf(2105);
    const ts = flatLadderTs(a, b, l);
    const routed = flatLadder(a, b, l);
    check(same(routed, ts), `flatLadder ${JSON.stringify([a, b, l])}`);
    if (typeof ts !== "string") {
      flatDrawn++;
      check(callsOf(2105) === before + 1, "flatLadder went to the module");
    }
    if ([a.x, a.y, b.x, b.y, l.rungs, l.rungDiameter, l.sideDiameter].every(Number.isFinite)) flatValid++;
  }
  // standing ladder: its width
  const width = num([200, 600, 1500, 3000], [0, -40, NaN], 0.9);
  if (standingValid < TARGET) {
    const before = callsOf(2106);
    const ts = standingLadderTs(width, l);
    const routed = standingLadder(width, l);
    check(same(routed, ts), `standingLadder ${JSON.stringify([width, l])}`);
    if (typeof ts !== "string") {
      standingDrawn++;
      check(callsOf(2106) === before + 1, "standingLadder went to the module");
    }
    if ([width, l.rungs, l.rungDiameter, l.sideDiameter].every(Number.isFinite)) standingValid++;
  }
  // lighting pipe: the offsets (from geom) are made before the call, as the editor does
  if (pipeValid < TARGET) {
    const path = pathCase();
    const closed = chance(0.3);
    const p = pipeCase();
    const before = callsOf(2107);
    const ts = lightingPipeTs(path, closed, p);
    const routed = lightingPipe(path, closed, p);
    check(same(routed, ts), `lightingPipe ${JSON.stringify([path, closed, p])}`);
    if (typeof ts !== "string") {
      pipeDrawn++;
      check(callsOf(2107) === before + 1, "lightingPipe went to the module");
    }
    if (path.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y)) && Number.isFinite(p.diameter) && Number.isFinite(p.centers) && Number.isFinite(p.tickSize)) pipeValid++;
  }
  // distributed load
  if (loadValid < TARGET) {
    const path = pathCase();
    const label = pick(LABELS);
    const textSize = num([50, 100, 180.5], [0, NaN], 0.9);
    const before = callsOf(2108);
    const ts = distributedLoadTs(path, label, textSize);
    const routed = distributedLoad(path, label, textSize);
    check(same(routed, ts), `distributedLoad ${JSON.stringify([path, label, textSize])}`);
    if (typeof ts !== "string") {
      loadDrawn++;
      check(callsOf(2108) === before + 1, "distributedLoad went to the module");
    }
    if (path.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y)) && Number.isFinite(textSize)) loadValid++;
  }
  // bridle
  if (bridleValid < TARGET) {
    const c = bridleCase();
    const before = callsOf(2109);
    const ts = bridleTs(c.type, c.apex, c.legs, c.h);
    const routed = bridle(c.type, c.apex, c.legs, c.h);
    check(same(routed, ts), `bridle ${JSON.stringify(c)}`);
    if (typeof ts !== "string") {
      bridleDrawn++;
      check(callsOf(2109) === before + 1, "bridle went to the module");
    }
    if ([c.apex.x, c.apex.y, c.h.rigging, c.h.apex, c.h.trim, ...c.legs.flatMap((q) => [q.x, q.y])].every(Number.isFinite)) bridleValid++;
  }
  // the symbols: their size, and the texts from TypeScript
  if (symbolsValid < TARGET) {
    const size = num([20, 60, 150, 400, 600.5], [0, -5, NaN]);
    const label = pick(LABELS);
    const legend = pick(LEGENDS);
    const textSize = num([50, 100, 180.5], [0, NaN], 0.9);
    const angle = pick([0, 30, 90, -45.5]);
    const id = pick(LABEL_IDS);
    const measure = pick(LABELS);
    const position = pick(HOIST_POSITIONS);
    const at = pt();
    const cases: [number, () => unknown, () => unknown][] = [
      [2110, () => riggingPointTs(size, label), () => riggingPoint(size, label)],
      [2111, () => hoistTs(size, position, id, measure), () => hoist(size, position, id, measure)],
      [2112, () => hoistOriginTs(size, id, at), () => hoistOrigin(size, id, at)],
      [2113, () => pointLoadTs(size, legend, label, textSize, angle), () => pointLoad(size, legend, label, textSize, angle)],
      [2114, () => basePlateTs(size), () => basePlate(size)],
    ];
    for (const [op, tsOf, routedOf] of cases) {
      const before = callsOf(op);
      const ts = tsOf();
      const routed = routedOf();
      check(same(routed, ts), `symbol op ${op} ${size}`);
      if (typeof ts !== "string") {
        symbolsDrawn++;
        check(callsOf(op) === before + 1, `symbol op ${op} went to the module`);
      }
    }
    if (Number.isFinite(size) && Number.isFinite(textSize) && Number.isFinite(at.x) && Number.isFinite(at.y)) symbolsValid++;
  }
}

// a typical object of each, timed: TypeScript body against the module (routed)
const typicalLadder: Ladder = { rungs: 8, double: true, rungDiameter: 35, sideDiameter: 60, verticals: "both", guides: "outside" };
const typicalPipe: Pipe = { double: true, diameter: 100, ends: "both", centreline: true, direction: true, ticks: "dot", centers: 500, tickSize: 60, offset: 0, origin: "split" };
const typicalPath: Pt[] = [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 2500 }];
const typicalOffsetL: Pt[] = [{ x: 0, y: 50 }, { x: 3000, y: 50 }, { x: 3000, y: 2500 }];
const typicalOffsetR: Pt[] = [{ x: 0, y: -50 }, { x: 3000, y: -50 }, { x: 3000, y: 2500 }];
const reps = 400;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const typical: [string, () => unknown, () => unknown][] = [
  ["flatLadder, 8 rungs, both sides", () => flatLadderTs({ x: 0, y: 0 }, { x: 1200, y: 2400 }, typicalLadder), () => flatLadder({ x: 0, y: 0 }, { x: 1200, y: 2400 }, typicalLadder)],
  ["standingLadder, 8 rungs", () => standingLadderTs(600, typicalLadder), () => standingLadder(600, typicalLadder)],
  ["lightingPipe, double, dots, 6 m", () => lightingPipeTs(typicalPath, false, typicalPipe), () => lightingPipe(typicalPath, false, typicalPipe)],
  ["distributedLoad, 2 lines", () => distributedLoadTs(typicalPath, ["LX", "load"], 100), () => distributedLoad(typicalPath, ["LX", "load"], 100)],
  ["bridle, three legs", () => bridleTs("three", { x: 0, y: 0 }, [{ x: -2500, y: 0 }, { x: 2500, y: 0 }, { x: 0, y: 1500 }], { rigging: 4500, apex: 3000, trim: 1000 }), () => bridle("three", { x: 0, y: 0 }, [{ x: -2500, y: 0 }, { x: 2500, y: 0 }, { x: 0, y: 1500 }], { rigging: 4500, apex: 3000, trim: 1000 })],
  ["riggingPoint, label", () => riggingPointTs(200, ["Name", "ID"]), () => riggingPoint(200, ["Name", "ID"])],
  ["hoist, up, id and measure", () => hoistTs(200, "up", "H1", ["1.2 m", "0.4 m"]), () => hoist(200, "up", "H1", ["1.2 m", "0.4 m"])],
  ["hoistOrigin, name", () => hoistOriginTs(200, "Origin", { x: 10, y: 20 }), () => hoistOrigin(200, "Origin", { x: 10, y: 20 })],
  ["pointLoad, legend and label", () => pointLoadTs(300, "2T", ["Load", "2 kN"], 100, 30), () => pointLoad(300, "2T", ["Load", "2 kN"], 100, 30)],
  ["basePlate", () => basePlateTs(400), () => basePlate(400)],
];
for (const [name, ts, routed] of typical) {
  const a = timeOf(ts);
  const b = timeOf(routed);
  check(same(ts(), routed()), `typical ${name} agrees`);
  console.log(`timing, ${name}: ${(a * 1000).toFixed(2)} µs TypeScript, ${(b * 1000).toFixed(2)} µs module (routed)`);
}
check(same(lightingPipe(typicalOffsetL, false, typicalPipe), lightingPipeTs(typicalOffsetL, false, typicalPipe)), "an offset path agrees");
check(same(lightingPipe(typicalOffsetR, false, typicalPipe), lightingPipeTs(typicalOffsetR, false, typicalPipe)), "the other offset path agrees");

console.log(`flatLadder: ${flatValid} valid compared, ${flatDrawn} drawn`);
console.log(`standingLadder: ${standingValid} valid compared, ${standingDrawn} drawn`);
console.log(`lightingPipe: ${pipeValid} valid compared, ${pipeDrawn} drawn`);
console.log(`distributedLoad: ${loadValid} valid compared, ${loadDrawn} drawn`);
console.log(`bridle: ${bridleValid} valid compared, ${bridleDrawn} drawn`);
console.log(`symbols (riggingPoint, hoist, hoistOrigin, pointLoad, basePlate): ${symbolsValid} valid compared, ${symbolsDrawn} drawn`);
console.log(`module calls by op: ${[...moduleCalls.entries()].sort((x, y) => x[0] - y[0]).map(([op, k]) => `${op}=${k}`).join(" ")}, failures ${failures}`);
if (failures) process.exit(1);
console.log("all checks passed");
