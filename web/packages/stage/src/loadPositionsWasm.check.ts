// Checks stage.wasm (the Rust in ../rust/src/load_positions.rs, module 50, op 5001) against loadPositions.ts's positionsOfTs,
// on seeded made-up rigs: positions of one to twelve instruments, on a line (the axis is fitted), spread out, all at one
// point (the axis runs across the stage), up and down the stage, stage frames turned by every angle, stored lengths set and
// not, hoists set (some outside the batten, some out of order) and not, instruments with no position, and weights and points
// that are not finite. Compares the routed positionsOf with the TypeScript body, the same to the bit (every number, every
// hang's fixture and order, the objects' keys in order), and counts the module's answers and its hand-offs (through
// wasm.call). Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/stage/src/loadPositionsWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { positionsOf, positionsOfTs, NO_POSITION } from "./loadPositions.ts";
import type { Fixture } from "./fixture.ts";
import type { PositionInfo } from "./showTypes.ts";
import type { StageFrame } from "./stageFrame.ts";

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

const moduleCalls = new Map<number, number>();
let handed = 0;
const realCall = wasm.call.bind(wasm);
(wasm as unknown as { call: unknown }).call = (op: number, args: unknown[]) => {
  moduleCalls.set(op, (moduleCalls.get(op) ?? 0) + 1);
  const out = realCall(op, args as never);
  if (out === NO_WASM) handed++;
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

const rnd = prng(50001);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const chance = (p: number): boolean => rnd() < p;
const num = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const TARGET = 1500;

function rigCase(valid: boolean): { fixtures: Fixture[]; infos: PositionInfo[]; frame: StageFrame } {
  const names = ["1", "2", "10", "Lx", "Drop A", " 3 ", ""];
  const count = int(0, 12);
  // one shape for all: on a line, spread, all at one point, or a short run up the stage
  const shape = pick(["line", "spread", "point", "upstage"]);
  const ax = num(-6000, 6000);
  const ay = num(-6000, 6000);
  const angle = num(0, 6.3);
  const fixtures: Fixture[] = Array.from({ length: count }, (_, k) => {
    const t = k * num(100, 900);
    let at: { x: number; y: number };
    if (shape === "line") at = { x: ax + t * Math.cos(angle), y: ay + t * Math.sin(angle) };
    else if (shape === "spread") at = { x: num(-8000, 8000), y: num(-8000, 8000) };
    else if (shape === "point") at = { x: ax, y: ay };
    else at = { x: ax + num(-50, 50), y: ay + k * 300 };
    const weight = valid ? num(0, 60) : pick([NaN, Infinity, 5]);
    const position = pick(names);
    return { id: `f${k}`, position, weightKg: weight, at } as unknown as Fixture;
  });
  const infos: PositionInfo[] = names
    .filter(() => chance(0.5))
    .map((name) => ({
      name,
      capacityKg: chance(0.3) ? 0 : num(100, 4000),
      lengthMm: chance(0.5) ? 0 : num(500, 9000),
      supportsMm: Array.from({ length: int(0, 4) }, () => pick([num(-200, 9500), 0, 1000, 4000, num(0, 8000)])),
      supportCapacityKg: chance(0.4) ? 0 : num(50, 800),
    }));
  const frame: StageFrame = { x: num(-2000, 2000), y: num(-2000, 2000), upDeg: pick([90, 0, 45, 180, 270, num(-720, 720)]) };
  return { fixtures, infos, frame };
}

let cases = 0;
let validCompared = 0;
let withHangs = 0;
for (let n = 0; n < 60000 && (cases < TARGET || validCompared < 1000); n++) {
  const valid = chance(0.92);
  const c = rigCase(valid);
  cases++;
  const before = moduleCalls.get(5001) ?? 0;
  const ts = positionsOfTs(c.fixtures, c.infos, c.frame);
  const routed = positionsOf(c.fixtures, c.infos, c.frame);
  check(same(routed, ts), `positionsOf ${JSON.stringify([c.fixtures.length, c.infos, c.frame])}`);
  check((moduleCalls.get(5001) ?? 0) === before + 1, "positionsOf went to the module");
  if (valid) validCompared++;
  if (ts.some((p) => p.hangs.length > 0)) withHangs++;
  check(ts.every((p) => p.name !== NO_POSITION || p.supportsMm.length === 0), "NO_POSITION has no hoists");
}

// timings: a typical rig, twelve instruments on four positions, a proscenium frame
const typicalFixtures: Fixture[] = Array.from({ length: 12 }, (_, k) => ({ id: `t${k}`, position: `${(k % 4) + 1}`, weightKg: 4 + (k % 3), at: { x: k * 600, y: -(k % 4) * 900 } }) as unknown as Fixture);
const typicalInfos: PositionInfo[] = [{ name: "1", capacityKg: 900, lengthMm: 0, supportsMm: [], supportCapacityKg: 300 }];
const typicalFrame: StageFrame = { x: 0, y: 0, upDeg: 90 };
const reps = 2000;
function timeOf(f: () => unknown): number {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
}
const tsTime = timeOf(() => positionsOfTs(typicalFixtures, typicalInfos, typicalFrame));
const wasmTime = timeOf(() => positionsOf(typicalFixtures, typicalInfos, typicalFrame));
console.log(`timing, positionsOf (12 instruments on 4 positions): ${(tsTime * 1000).toFixed(2)} µs TypeScript, ${(wasmTime * 1000).toFixed(2)} µs module (routed)`);
console.log(`positionsOf cases ${cases}, valid compared ${validCompared}, with hangs ${withHangs}`);
console.log(`module handed ${handed} of ${moduleCalls.get(5001) ?? 0} calls`);
console.log(failures === 0 ? "all checks passed" : `${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
