// Checks machine.wasm's rivet step (module 10, op 1003: rust/src/rivet_shapes.rs's rivet_step) against rivetShapes.ts's
// rivetStepTs, the same values to the bit, on seeded made-up rivets of all three families (large, small, DIN): every head
// type and the DIN sizes and made-up ones, with and without a second head, both views, the beyond options, zero, negative,
// tiny and huge lengths and diameters, a turned and placed drawing (any point, any angle), and bad input (a missing or
// non-finite number, an unknown word). A call the module hands over (NO_WASM) is counted, not compared. Then times
// the TypeScript step against the module for a typical rivet of each family. Run from web/:
//   npx tsx packages/machine/src/rivetStepWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { DIN_RIVET_SIZES, rivetStep, rivetStepTs, type HeadType, type RivetFamily, type RivetStep, type RivetView } from "./rivetShapes.ts";
import type { Pt } from "@rodeo.build/vwx";

let failures = 0;
const tally = new Map<string, { cases: number; drawn: number; refused: number; handed: number }>();
function row(name: string) {
  let r = tally.get(name);
  if (!r) {
    r = { cases: 0, drawn: 0, refused: 0, handed: 0 };
    tally.set(name, r);
  }
  return r;
}
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../machine.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `machine.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const HEADS: Record<RivetFamily, readonly HeadType[]> = {
  large: ["button", "highbutton", "cone", "pan", "countersunk", "oval"],
  small: ["button", "flat", "smallpan", "truss", "countersunk"],
  din: ["round", "countersunk", "mushroom", "flatround"],
};
const ANY_HEAD: readonly HeadType[] = ["button", "highbutton", "cone", "pan", "smallpan", "flat", "truss", "countersunk", "oval", "round", "flatround", "mushroom"];
const LARGE_MM = [12.7, 15.875, 19.05, 22.225, 25.4, 28.575, 31.75, 34.925, 38.1, 41.275, 44.45];
const SMALL_MM = [1.5875, 2.381, 3.175, 3.969, 4.7625, 5.556, 6.35, 7.144, 7.9375, 8.731, 9.525, 10.319, 11.1125];

/** A seeded made-up step's arguments: the family, its size, lengths, heads, view, beyond, and a placement. */
function draw(r: () => number): { family: RivetFamily; mm: number; length: number; head: HeadType; second: HeadType | null; view: RivetView; beyond: number | null; at: Pt; angle: number } {
  const families: RivetFamily[] = ["large", "small", "din"];
  const family = families[Math.floor(r() * 3)]!;
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const kind = r();
  // mostly the family's own sizes and heads; now and then a made-up size or a head of another family, to meet the refusals
  let mm: number;
  if (kind < 0.7) mm = family === "large" ? pick(LARGE_MM) : family === "small" ? pick(SMALL_MM) : pick(DIN_RIVET_SIZES);
  else if (kind < 0.85) mm = r() * 40;
  else mm = pick([0, -3, 1e-6, 1e6, 0.5]);
  const heads = r() < 0.8 ? HEADS[family] : ANY_HEAD;
  const length = r() < 0.1 ? pick([0, -5, 1e-9, 1e4]) : r() * 60 - 5;
  const second = r() < 0.4 ? pick(heads) : null;
  const view: RivetView = r() < 0.5 ? "front" : "top";
  const beyond = r() < 0.5 ? null : r() < 0.1 ? 0 : r() * 20;
  const at = { x: r() * 400 - 200, y: r() * 400 - 200 };
  const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
  return { family, mm, length, head: pick(heads), second, view, beyond, at, angle };
}

function run(name: string, args: ReturnType<typeof draw>): void {
  const t = row(name);
  t.cases++;
  const ts: RivetStep = rivetStepTs(args.family, args.mm, args.length, args.head, args.second, args.view, args.beyond, args.at, args.angle);
  // the module's raw answer, for the handed-over count
  const raw = wasm.call(1003, [args.family, args.mm, args.length, args.head, args.second ?? "", args.view, args.beyond, args.at.x, args.at.y, args.angle]);
  if (raw === NO_WASM) {
    t.handed++;
    return;
  }
  const mod = rivetStep(args.family, args.mm, args.length, args.head, args.second, args.view, args.beyond, args.at, args.angle);
  if (ts.status === 0) t.drawn++;
  else t.refused++;
  check(same(ts, mod), `${name}: ${JSON.stringify(args)} TS ${JSON.stringify(ts).slice(0, 200)} module ${JSON.stringify(mod).slice(0, 200)}`);
}

const r = prng(20261220);
for (let i = 0; i < 6000; i++) run("rivetStep", draw(r));

// the bad input: a missing or non-finite number, and an unknown word, go to the TypeScript (handed) and agree there
for (const bad of [NaN, Infinity]) {
  const base = draw(prng(7));
  run("nonfinite at", { ...base, at: { x: bad, y: 0 } });
  run("nonfinite angle", { ...base, angle: bad });
  run("nonfinite length", { ...base, length: bad });
}
for (const family of ["large", "small", "din", "unknown"] as RivetFamily[]) {
  for (const head of ["button", "unknown-head"] as HeadType[]) {
    run(`family ${family} head ${head}`, { family, mm: 6, length: 20, head, second: null, view: "front", beyond: 4, at: { x: 0, y: 0 }, angle: 0 });
  }
}

for (const [name, n] of [...tally.entries()]) console.log(`${name}: ${n.cases} cases, ${n.drawn} drawn, ${n.refused} refused, ${n.handed} handed`);

// timings: one step per family, TypeScript against the module, the step's arguments fixed
const typical: Record<RivetFamily, Parameters<typeof rivetStepTs>> = {
  large: ["large", 19.05, 50.8, "button", null, "front", 3, { x: 10, y: 20 }, 0.5],
  small: ["small", 4.7625, 25.4, "countersunk", "button", "top", null, { x: 0, y: 0 }, 0],
  din: ["din", 6, 12, "round", null, "front", 2, { x: 5, y: 5 }, 1],
};
for (const family of ["large", "small", "din"] as RivetFamily[]) {
  const [f, mm, len, head, second, view, beyond, at, angle] = typical[family];
  const reps = 4000;
  let sink = 0;
  let t0 = performance.now();
  for (let i = 0; i < reps; i++) sink += rivetStepTs(f, mm, len, head, second, view, beyond, at, angle).status;
  const tsUs = ((performance.now() - t0) * 1000) / reps;
  t0 = performance.now();
  for (let i = 0; i < reps; i++) sink += rivetStep(f, mm, len, head, second, view, beyond, at, angle).status;
  const modUs = ((performance.now() - t0) * 1000) / reps;
  console.log(`time rivet step (${family}, ${head}, ${mm} mm, ${view}): TS ${tsUs.toFixed(2)} us, module ${modUs.toFixed(2)} us per call (sink ${sink > 0})`);
}

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
