// Checks machine.wasm's tubular step (module 22, op 2206: rust/src/fastener_step.rs's tubular_step) against rivetShapes.ts's
// tubularStepTs, the same values to the bit, on seeded DIN 7340 tubular rivets (every TUBULAR_DIN size) and made-up ones: both
// forms (a, and b with rounded flanges), the uncompressed length drawn or not, the two views (side and top) and an unknown one,
// with and without centre lines, lengths below the setting allowance (refused), zero, negative, tiny and huge lengths, the
// hidden lines dashed or in the document's dashed line type, a placed drawing (any point, any angle), and bad input (a missing
// or non-finite number). A call the module hands over (NO_WASM) is counted, not compared. Then times the TypeScript step
// against the module for a typical set. Run from web/:
//   npx tsx packages/machine/src/tubularStepWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { TUBULAR_DIN, tubularStep, tubularStepTs, type TubularDashing, type TubularForm, type TubularRivet, type TubularStep, type TubularView } from "./rivetShapes.ts";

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

const FORMS: readonly TubularForm[] = ["a", "b"];
const VIEWS: readonly TubularView[] = ["side", "top"];

/** A seeded made-up step's arguments: a tubular rivet set, its view, beyond, a placement and the dashing. */
function draw(r: () => number): { t: TubularRivet; view: TubularView; beyond: number | null; at: Pt; angle: number; dashing: TubularDashing } {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  let size: TubularRivet["size"];
  if (r() < 0.8) size = pick(TUBULAR_DIN);
  else {
    // a made-up size: each dimension scaled from a real one, now and then a silly one
    const base = pick(TUBULAR_DIN);
    const k = r() < 0.1 ? pick([0, -1, 1e-6, 1e4]) : 0.2 + r() * 2;
    size = { ...base, outside: base.outside * k, flange: base.flange * k, wall: base.wall * k, height: base.height * k };
  }
  const length = r() < 0.1 ? pick([0, -5, 1e-9, 1e4]) : r() * 40 - 3;
  const form = pick(FORMS);
  const uncompressed = r() < 0.6;
  const view = r() < 0.9 ? pick(VIEWS) : ("unknown" as TubularView);
  const beyond = r() < 0.5 ? null : r() < 0.1 ? 0 : r() * 20;
  const at = { x: r() * 400 - 200, y: r() * 400 - 200 };
  const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
  const dash = r() < 0.1 ? 0 : 1 + r() * 6;
  const dashing: TubularDashing = { dash, period: dash + (r() < 0.1 ? 0 : r() * 4), dashed: r() < 0.2 };
  return { t: { size, length, form, uncompressed }, view, beyond, at, angle, dashing };
}

function run(name: string, args: ReturnType<typeof draw>): void {
  const t = row(name);
  t.cases++;
  const { t: rivet, view, beyond, at, angle, dashing } = args;
  const ts: TubularStep = tubularStepTs(rivet, view, beyond, at, angle, dashing);
  const s = rivet.size;
  // the module's raw answer, for the handed-over count
  const raw = wasm.call(2206, [s.outside, s.flange, s.wall, s.height, rivet.length, rivet.form, rivet.uncompressed ? 1 : 0, view, beyond, at.x, at.y, angle, dashing.dash, dashing.period, dashing.dashed ? 1 : 0]);
  if (raw === NO_WASM) {
    t.handed++;
    return;
  }
  const mod = tubularStep(rivet, view, beyond, at, angle, dashing);
  if (ts.status === 0) t.drawn++;
  else t.refused++;
  check(same(ts, mod), `${name}: ${JSON.stringify(args).slice(0, 300)} TS ${JSON.stringify(ts).slice(0, 200)} module ${JSON.stringify(mod).slice(0, 200)}`);
}

const bytes = readFileSync(new URL("../machine.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `machine.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const r = prng(20262206);
for (let i = 0; i < 6000; i++) run("tubularStep", draw(r));

// the bad input: a missing or non-finite number goes to the TypeScript (handed) and agrees there
for (const bad of [NaN, Infinity]) {
  const base = draw(prng(7));
  run("nonfinite at", { ...base, at: { x: bad, y: 0 } });
  run("nonfinite angle", { ...base, angle: bad });
  run("nonfinite length", { ...base, t: { ...base.t, length: bad } });
  run("nonfinite dash", { ...base, dashing: { ...base.dashing, dash: bad } });
}
run("view unknown", { t: { size: TUBULAR_DIN[10]!, length: 12, form: "a", uncompressed: true }, view: "unknown" as TubularView, beyond: 3, at: { x: 0, y: 0 }, angle: 0, dashing: { dash: 3, period: 5, dashed: false } });

for (const [name, n] of [...tally.entries()]) console.log(`${name}: ${n.cases} cases, ${n.drawn} drawn, ${n.refused} refused, ${n.handed} handed`);

// timings: one step, TypeScript against the module, the step's arguments fixed
const typical: TubularRivet = { size: TUBULAR_DIN[10]!, length: 12, form: "a", uncompressed: true };
const dashing: TubularDashing = { dash: 3, period: 5, dashed: false };
{
  const reps = 4000;
  let sink = 0;
  let t0 = performance.now();
  for (let i = 0; i < reps; i++) sink += tubularStepTs(typical, "side", 3, { x: 5, y: 5 }, 0.5, dashing).status;
  const tsUs = ((performance.now() - t0) * 1000) / reps;
  t0 = performance.now();
  for (let i = 0; i < reps; i++) sink += tubularStep(typical, "side", 3, { x: 5, y: 5 }, 0.5, dashing).status;
  const modUs = ((performance.now() - t0) * 1000) / reps;
  console.log(`time tubular step (DIN 7340, side): TS ${tsUs.toFixed(2)} us, module ${modUs.toFixed(2)} us per call (sink ${sink > 0})`);
}

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
if (failures > 0) process.exitCode = 1;
