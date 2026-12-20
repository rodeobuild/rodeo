// Checks stage.wasm (the Rust in ../rust, module 15, op 1508: circuit_redraw.rs) against circuitRedrawTs (the TypeScript
// body of circuitRedraw.ts), to the bit, on seeded made-up circuits: devices with sockets on their sides turned any angle,
// circuits crossing and hopping others, buses with breakout nodes, corners, last runs with and without ends, arrows, both
// numbers and cables, every display, and a few inputs the module hands to the TypeScript (non-finite numbers, a 45 degree
// tie that the TypeScript's manhattan never leaves). Each made-up circuit must reach the module (checked strictly) except
// the handed ones. Then times the TypeScript against the module for a typical circuit (a 4-point run with 2 hops) and for
// a large made-up schematic (3,000 circuits redrawn in turn). Run from web/:
//   npx tsx packages/stage/src/circuitRedrawWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { circuitRedraw, circuitRedrawTs, encodeCircuitRedraw, type CircuitRedrawInput, type RedrawEnd } from "./circuitRedraw.ts";
import { NUMBER_DISPLAYS, slotEnd, type NumberDisplay, type Side } from "./ccadShapes.ts";

let failures = 0;
let cases = 0;
const reached = { n: 0, arrows: 0, runs: 0, warnings: 0, numbers: 0, cables: 0, hopsDone: 0 };
const handed = { n: 0 };
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../stage.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `stage.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** Equal to the bit, key by key in order (Object.is for numbers, so -0 and 0 differ). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Whether the module hands the input to the TypeScript (strict, so a hand-off shows). */
function handedBy(input: CircuitRedrawInput): boolean {
  try {
    wasm.strict(1508, encodeCircuitRedraw(input));
    return false;
  } catch (err) {
    if (err instanceof HandedToTypeScript) return true;
    throw err;
  }
}

const DISPLAYS = NUMBER_DISPLAYS as readonly NumberDisplay[];
const PITCHES = [5, 2.5, 10, 6.25];
const SIDES: Side[] = ["L", "R", "T", "B"];

/** A made-up circuit: a device at a random place turned by a random angle, its sockets on a side, the circuit from one to another. */
function circuit(seed: number): CircuitRedrawInput {
  const rnd = prng(seed);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
  const between = (lo: number, hi: number): number => lo + (hi - lo) * rnd();
  const pitch = pick(PITCHES);
  const arrow = rnd() < 0.15;
  const angle = pick([0, 90, 180, 270, -90, 45, 30.5, -0, between(-360, 360)]);
  const at = { x: between(-400, 400), y: between(-400, 400) };
  const frame = { at, angle: pick([angle, angle, 0]) };
  const t = (angle * Math.PI) / 180;
  const rot = (p: Pt): Pt => ({ x: p.x * Math.cos(t) - p.y * Math.sin(t), y: p.x * Math.sin(t) + p.y * Math.cos(t) });
  const world = (p: Pt): Pt => {
    const q = rot(p);
    return { x: at.x + q.x, y: at.y + q.y };
  };
  const device = (): { end: RedrawEnd; box: { lo: Pt; hi: Pt } } => {
    const width = pick([4, 8, 12, 2 * pitch]);
    const height = pick([3, 6, 9, 2 * pitch]);
    const e = slotEnd({ width, height }, pick(SIDES), Math.floor(rnd() * 4), pitch);
    const corners = [world({ x: 0, y: -height }), world({ x: width, y: -height }), world({ x: width, y: 0 }), world({ x: 0, y: 0 })];
    return {
      end: { tip: world(e.tip), out: rot(e.out) },
      box: { lo: { x: Math.min(...corners.map((c) => c.x)), y: Math.min(...corners.map((c) => c.y)) }, hi: { x: Math.max(...corners.map((c) => c.x)), y: Math.max(...corners.map((c) => c.y)) } },
    };
  };
  const sourceDevice = rnd() < 0.9 ? device() : null;
  const destDevice = rnd() < 0.9 ? device() : null;
  const points = (n: number, spread: number): Pt[] => Array.from({ length: n }, () => ({ x: at.x + between(-spread, spread), y: at.y + between(-spread, spread) }));
  const corners = rnd() < 0.5 ? points(Math.floor(rnd() * 5), 60) : [];
  // a bus: breakout nodes along a run of corners
  const bus = rnd() < 0.2;
  const nodes = bus ? points(1 + Math.floor(rnd() * 2), 40) : rnd() < 0.2 ? points(1, 30) : [];
  const last = rnd() < 0.5 ? points(Math.floor(rnd() * 7), 80) : [];
  const hops = Array.from({ length: Math.floor(rnd() * 4) }, () => ({ radius: pitch * between(0.2, 1.5), down: rnd() < 0.5, run: points(Math.floor(rnd() * 6), 90) }));
  return {
    arrow,
    pitch,
    origin: at,
    frame,
    display: pick(DISPLAYS),
    number: rnd() < 0.6,
    cable: rnd() < 0.4,
    source: sourceDevice ? sourceDevice.end : null,
    destination: destDevice ? destDevice.end : null,
    boxes: sourceDevice && destDevice && !arrow ? [sourceDevice.box, destDevice.box] : [],
    corners,
    nodes,
    last,
    hops,
  };
}

/** A circuit a schematic would hold, the typical object. */
const typical: CircuitRedrawInput = {
  arrow: false,
  pitch: 5,
  origin: { x: 0, y: 0 },
  frame: { at: { x: 40, y: -20 }, angle: 0 },
  display: "Auto",
  number: true,
  cable: true,
  source: { tip: { x: 0, y: -7.5 }, out: { x: -1, y: 0 } },
  destination: { tip: { x: 120, y: -7.5 }, out: { x: 1, y: 0 } },
  boxes: [
    { lo: { x: -40, y: -40 }, hi: { x: 0, y: 0 } },
    { lo: { x: 120, y: -40 }, hi: { x: 160, y: 0 } },
  ],
  corners: [],
  nodes: [],
  last: [],
  hops: [{ radius: 2, down: false, run: [{ x: 60, y: -30 }, { x: 60, y: 10 }] }],
};

// seeded circuits: the module takes each (checked strictly), and its answer is the TypeScript's to the bit
for (let seed = 1; seed <= 2500; seed++) {
  const input = circuit(seed);
  cases++;
  const ts = circuitRedrawTs(input);
  if (handedBy(input)) {
    handed.n++;
    check(same(ts, circuitRedraw(input)), `seed ${seed}: handed answer equals the TypeScript`);
    continue;
  }
  reached.n++;
  check(same(ts, circuitRedraw(input)), `seed ${seed}: module equals the TypeScript`);
  if (input.arrow) reached.arrows++;
  if (ts.run) reached.runs++;
  if (ts.warnings.length) reached.warnings++;
  if (ts.numbers.length) reached.numbers++;
  if (ts.cable) reached.cables++;
  if (input.hops.length && ts.run) reached.hopsDone++;
}
check(reached.n > 2200, `most seeded circuits reach the module (${reached.n} of ${cases})`);
check(reached.arrows > 100 && reached.runs > 1500 && reached.warnings > 100 && reached.numbers > 800 && reached.cables > 300 && reached.hopsDone > 400, `the mix covers arrows, runs, warnings, numbers, cables and hops (${JSON.stringify(reached)})`);

// the hard cases: no ends and no run, a run of one point, two ends on one point, a middle display with a corner off the line, zero pitch
const bad: CircuitRedrawInput[] = [
  { ...typical, source: null, destination: null, last: [] },
  { ...typical, source: null, destination: null, last: [{ x: 1, y: 2 }] },
  { ...typical, source: { tip: { x: 5, y: 5 }, out: { x: 0, y: 1 } }, destination: { tip: { x: 5, y: 5 }, out: { x: 0, y: -1 } }, boxes: [] },
  { ...typical, arrow: true, display: "None" },
  { ...typical, display: "Mid", corners: [{ x: 70, y: -80 }] },
  { ...typical, pitch: 0 },
  { ...typical, frame: { at: { x: 0, y: 0 }, angle: 0 }, number: true, source: { tip: { x: 0, y: 0 }, out: { x: 1, y: 0 } }, destination: { tip: { x: 0, y: 0 }, out: { x: -1, y: 0 } }, boxes: [] },
];
for (const input of bad) {
  cases++;
  check(same(circuitRedrawTs(input), circuitRedraw(input)), `bad case ${cases}: equals the TypeScript`);
}

// a non-finite number is handed to the TypeScript
for (const input of [{ ...typical, pitch: Number.NaN }, { ...typical, last: [{ x: Number.POSITIVE_INFINITY, y: 0 }] }]) {
  cases++;
  handed.n++;
  check(handedBy(input), "a non-finite input is handed to the TypeScript");
}
// a 45 degree tie that the manhattan route never leaves: the TypeScript throws, and the module hands it there
{
  const h = Math.SQRT1_2;
  const tie: CircuitRedrawInput = { ...typical, source: { tip: { x: 0, y: 0 }, out: { x: h, y: h } }, destination: { tip: { x: 100, y: 0 }, out: { x: -h, y: h } }, boxes: [] };
  cases++;
  let tsErr = "";
  try {
    circuitRedrawTs(tie);
  } catch (err) {
    tsErr = (err as Error).name;
  }
  let modErr = "";
  try {
    circuitRedraw(tie);
  } catch (err) {
    modErr = (err as Error).name;
  }
  check(tsErr !== "" && tsErr === modErr, `the diagonal tie throws alike (TypeScript ${tsErr || "none"}, module ${modErr || "none"})`);
}

// timing: a typical circuit, then a large made-up schematic redrawn circuit by circuit (best of several runs)
function best(runs: number, fn: () => void): number {
  let b = Infinity;
  for (let r = 0; r < runs; r++) {
    const t0 = performance.now();
    fn();
    b = Math.min(b, performance.now() - t0);
  }
  return b;
}
const N = 20000;
const typicalTs = best(5, () => {
  for (let i = 0; i < N; i++) circuitRedrawTs(typical);
});
const typicalMod = best(5, () => {
  for (let i = 0; i < N; i++) circuitRedraw(typical);
});
console.log(`typical circuit x${N}: TypeScript ${((typicalTs * 1000) / N).toFixed(2)} us, module ${((typicalMod * 1000) / N).toFixed(2)} us`);
const large = Array.from({ length: 3000 }, (_, i) => circuit(10000 + i));
const largeTs = best(3, () => {
  for (const input of large) circuitRedrawTs(input);
});
const largeMod = best(3, () => {
  for (const input of large) circuitRedraw(input);
});
console.log(`large schematic (3,000 circuits, best of 3): TypeScript (its routed helpers in stage.wasm) ${largeTs.toFixed(1)} ms, module ${largeMod.toFixed(1)} ms`);
// the same TypeScript with stage.wasm off, so its helpers run in TypeScript too
await wasm.use(null);
const pureTs = best(3, () => {
  for (const input of large) circuitRedrawTs(input);
});
const pureTypical = best(5, () => {
  for (let i = 0; i < N; i++) circuitRedrawTs(typical);
});
await wasm.use(bytes);
console.log(`pure TypeScript (stage.wasm off): typical ${((pureTypical * 1000) / N).toFixed(2)} us, large schematic ${pureTs.toFixed(1)} ms`);

console.log(`${cases} cases: ${reached.n} seeded through the module, ${handed.n} handed to the TypeScript; ${reached.arrows} arrows, ${reached.runs} runs, ${reached.warnings} with warnings, ${reached.numbers} numbered, ${reached.cables} cabled, ${reached.hopsDone} hopping`);
console.log(failures ? `${failures} FAILED` : "all checks pass");
process.exitCode = failures ? 1 : 0;
