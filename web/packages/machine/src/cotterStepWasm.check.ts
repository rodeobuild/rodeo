// Checks machine.wasm's cotter step (module 22, op 2205: rust/src/fastener_step.rs's cotter_step) against pinShapes.ts's
// cotterStepTs, the same values to the bit, on seeded cotter pins of the ASME B18.8.1 sizes and made-up ones: the two types
// (square cut and hammer lock), the five views (front, left, right, top, bottom) and an unknown one, bends from 0° to 180°
// (and outside that, refused), grips with and without bends, zero, negative, tiny and huge lengths, a placed drawing (any
// point, any angle), and bad input (a missing or non-finite number). A call the module hands over (NO_WASM) is counted, not
// compared. Then times the TypeScript step against the module for a typical pin. Run from web/:
//   npx tsx packages/machine/src/cotterStepWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import { COTTER_INCH, type CotterPin, type CotterSize, type CotterType, type CotterView, cotterStep, cotterStepTs, type PinStep } from "./pinShapes.ts";
import { wasm } from "./wasm.ts";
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

const TYPES: readonly CotterType[] = ["square", "hammer"];
const VIEWS: readonly CotterView[] = ["front", "left", "right", "top", "bottom"];

/** A seeded made-up step's arguments: a cotter pin, its view and a placement. */
function draw(r: () => number): { pin: CotterPin; view: CotterView; at: Pt; angle: number } {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  let size: CotterSize;
  if (r() < 0.8) size = pick(COTTER_INCH);
  else {
    // a made-up size: each dimension scaled from a real one, now and then a silly one
    const base = pick(COTTER_INCH);
    const k = r() < 0.1 ? pick([0, -1, 1e-6, 1e4]) : 0.2 + r() * 2;
    size = { ...base, shank: base.shank * k, width: base.width * k, eye: base.eye * k, prong: base.prong * k, hole: base.hole * k };
  }
  const length = r() < 0.1 ? pick([0, -5, 1e-9, 1e4]) : r() * 60 - 3;
  const grip = r() < 0.2 ? pick([0, -1, 1e4]) : r() * 30;
  const bend = (): number => (r() < 0.4 ? 0 : r() < 0.1 ? pick([-10, 181, 180]) : r() * 180);
  const type = pick(TYPES);
  const view = r() < 0.9 ? pick(VIEWS) : ("unknown" as CotterView);
  const at = { x: r() * 400 - 200, y: r() * 400 - 200 };
  const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
  return { pin: { type, size, length, grip, bendTop: bend(), bendBottom: bend() }, view, at, angle };
}

function run(name: string, args: ReturnType<typeof draw>): void {
  const t = row(name);
  t.cases++;
  const { pin, view, at, angle } = args;
  const ts: PinStep = cotterStepTs(pin, view, at, angle);
  const s = pin.size;
  // the module's raw answer, for the handed-over count
  const raw = wasm.call(2205, [pin.type, s.shank, s.width, s.eye, s.prong, pin.length, pin.grip, pin.bendTop, pin.bendBottom, view, at.x, at.y, angle]);
  if (raw === NO_WASM) {
    t.handed++;
    return;
  }
  const mod = cotterStep(pin, view, at, angle);
  if (ts.status === 0) t.drawn++;
  else t.refused++;
  check(same(ts, mod), `${name}: ${JSON.stringify(args).slice(0, 300)} TS ${JSON.stringify(ts).slice(0, 200)} module ${JSON.stringify(mod).slice(0, 200)}`);
}

const bytes = readFileSync(new URL("../machine.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `machine.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const r = prng(20262205);
for (let i = 0; i < 6000; i++) run("cotterStep", draw(r));

// the bad input: a missing or non-finite number goes to the TypeScript (handed) and agrees there
for (const bad of [NaN, Infinity]) {
  const base = draw(prng(7));
  run("nonfinite at", { ...base, at: { x: bad, y: 0 } });
  run("nonfinite angle", { ...base, angle: bad });
  run("nonfinite length", { ...base, pin: { ...base.pin, length: bad } });
  run("nonfinite bend", { ...base, pin: { ...base.pin, bendTop: bad } });
}
run("view unknown", { pin: { type: "square", size: COTTER_INCH[6]!, length: 25, grip: 19, bendTop: 0, bendBottom: 0 }, view: "unknown" as CotterView, at: { x: 0, y: 0 }, angle: 0 });

for (const [name, n] of [...tally.entries()]) console.log(`${name}: ${n.cases} cases, ${n.drawn} drawn, ${n.refused} refused, ${n.handed} handed`);

// timings: one step, TypeScript against the module, the step's arguments fixed
const typical: CotterPin = { type: "square", size: COTTER_INCH[6]!, length: 25.4, grip: 19, bendTop: 30, bendBottom: 0 };
{
  const reps = 4000;
  let sink = 0;
  let t0 = performance.now();
  for (let i = 0; i < reps; i++) sink += cotterStepTs(typical, "front", { x: 5, y: 5 }, 0.5).status;
  const tsUs = ((performance.now() - t0) * 1000) / reps;
  t0 = performance.now();
  for (let i = 0; i < reps; i++) sink += cotterStep(typical, "front", { x: 5, y: 5 }, 0.5).status;
  const modUs = ((performance.now() - t0) * 1000) / reps;
  console.log(`time cotter step (1/4 in square cut, front): TS ${tsUs.toFixed(2)} us, module ${modUs.toFixed(2)} us per call (sink ${sink > 0})`);
}

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
