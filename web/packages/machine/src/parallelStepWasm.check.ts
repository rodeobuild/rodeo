// Checks machine.wasm's parallel step (module 22, op 2203: rust/src/fastener_step.rs's parallel_step) against pinShapes.ts's
// parallelStepTs, the same values to the bit, on seeded made-up parallel pins of the DIN 7 sizes and made-up ones: both
// forms (A, domed, and B, chamfers only), the two views (side and end) and an unknown one, with and without centre lines,
// zero, negative, tiny and huge lengths (the ones shorter than the ends are refused), a placed drawing (any point, any
// angle), and bad input (a missing or non-finite number). A call the module hands over (NO_WASM) is counted, not compared.
// Then times the TypeScript step against the module for a typical pin. Run from web/:
//   npx tsx packages/machine/src/parallelStepWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { PARALLEL_DIN, parallelStep, parallelStepTs, type ParallelForm, type ParallelPin, type PinEndView, type PinStep } from "./pinShapes.ts";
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

function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const FORMS: readonly ParallelForm[] = ["a", "b"];
const VIEWS: readonly PinEndView[] = ["side", "end"];

/** A seeded made-up step's arguments: a parallel pin, its view, beyond and a placement. */
function draw(r: () => number): { pin: ParallelPin; view: PinEndView; beyond: number | null; at: Pt; angle: number } {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  let diameter: number;
  let chamfer: number;
  if (r() < 0.8) {
    const s = pick(PARALLEL_DIN);
    diameter = s.diameter;
    chamfer = s.chamfer;
  } else {
    // a made-up size: the diameter and chamfer scaled, now and then a silly one
    const s = pick(PARALLEL_DIN);
    const k = r() < 0.1 ? pick([0, -1, 1e-6, 1e4]) : 0.2 + r() * 2;
    diameter = s.diameter * k;
    chamfer = s.chamfer * k;
  }
  const length = r() < 0.1 ? pick([0, -5, 1e-9, 1e4]) : r() * 60 - 3;
  const form = pick(FORMS);
  const view = r() < 0.9 ? pick(VIEWS) : ("unknown" as PinEndView);
  const beyond = r() < 0.5 ? null : r() < 0.1 ? 0 : r() * 20;
  const at = { x: r() * 400 - 200, y: r() * 400 - 200 };
  const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
  return { pin: { diameter, chamfer, form, length }, view, beyond, at, angle };
}

function run(name: string, args: ReturnType<typeof draw>): void {
  const t = row(name);
  t.cases++;
  const { pin, view, beyond, at, angle } = args;
  const ts: PinStep = parallelStepTs(pin, view, beyond, at, angle);
  // the module's raw answer, for the handed-over count
  const raw = wasm.call(2203, [pin.diameter, pin.chamfer, pin.form, pin.length, view, beyond, at.x, at.y, angle]);
  if (raw === NO_WASM) {
    t.handed++;
    return;
  }
  const mod = parallelStep(pin, view, beyond, at, angle);
  if (ts.status === 0) t.drawn++;
  else t.refused++;
  check(same(ts, mod), `${name}: ${JSON.stringify(args).slice(0, 300)} TS ${JSON.stringify(ts).slice(0, 200)} module ${JSON.stringify(mod).slice(0, 200)}`);
}

const bytes = readFileSync(new URL("../machine.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `machine.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const r = prng(20262203);
for (let i = 0; i < 6000; i++) run("parallelStep", draw(r));

// the bad input: a missing or non-finite number goes to the TypeScript (handed) and agrees there
for (const bad of [NaN, Infinity]) {
  const base = draw(prng(7));
  run("nonfinite at", { ...base, at: { x: bad, y: 0 } });
  run("nonfinite angle", { ...base, angle: bad });
  run("nonfinite length", { ...base, pin: { ...base.pin, length: bad } });
  run("nonfinite beyond", { ...base, beyond: bad });
}
run("form unknown", { pin: { diameter: 6, chamfer: 1.2, form: "c" as ParallelForm, length: 20 }, view: "side", beyond: 3, at: { x: 0, y: 0 }, angle: 0 });

for (const [name, n] of [...tally.entries()]) console.log(`${name}: ${n.cases} cases, ${n.drawn} drawn, ${n.refused} refused, ${n.handed} handed`);

// timings: one step, TypeScript against the module, the step's arguments fixed
const typical: ParallelPin = { diameter: 6, chamfer: 1.2, form: "a", length: 20 };
{
  const reps = 4000;
  let sink = 0;
  let t0 = performance.now();
  for (let i = 0; i < reps; i++) sink += parallelStepTs(typical, "side", 3, { x: 5, y: 5 }, 0.5).status;
  const tsUs = ((performance.now() - t0) * 1000) / reps;
  t0 = performance.now();
  for (let i = 0; i < reps; i++) sink += parallelStep(typical, "side", 3, { x: 5, y: 5 }, 0.5).status;
  const modUs = ((performance.now() - t0) * 1000) / reps;
  console.log(`time parallel step (6 mm form A, side): TS ${tsUs.toFixed(2)} us, module ${modUs.toFixed(2)} us per call (sink ${sink > 0})`);
}

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
